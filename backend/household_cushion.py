"""Weekly spending on ``income_first`` when each household saves toward its own cushion.

A cushion is measured in weeks of the household's own essentials: minimum food
plus rent. Three traits that already exist shape it, each read as 0 to 1 across
its configured range:

- caution (``saving_tendency``): how large a cushion the household wants.
- patience (``frugality``): how slowly it spends money it does not need.
- comfort (``quality_lavishness``): services against food (``comfort_shares``).

A payout from a business, a bank or a clinic counts as pay a week later: the
household puts part of it away, more if it is patient, and shops with the rest.

Worry raises the cushion people want while many are out of work, and more while
that is getting worse. Half of each household's worry is about its own job
instead: out of work or just hired is the most worried, a year in the job the
least, and layoffs among coworkers bring worry back for a while. Weeks spent
out of work and short of savings are remembered for years and keep some of that
worry alive in a safe job. Worry never
raises spending: a slump can deepen because
households hold back, and answering that is a job for policy.

Pure functions; ``Economy._cushion_budgets`` gathers the inputs and keeps state.
"""

from __future__ import annotations

from typing import Any, Dict, Optional, Tuple, Union

import numpy as np


def _between(low_high: Tuple[float, float], position: np.ndarray) -> np.ndarray:
    low, high = low_high
    return low + (high - low) * position


def trait_position(values: np.ndarray, low_high: Tuple[float, float]) -> np.ndarray:
    """Where each value sits in its configured range, from 0 to 1 (0.5 for an empty range)."""
    low, high = sorted(low_high)
    if high <= low:
        return np.full(len(values), 0.5)
    return np.clip((values - low) / (high - low), 0.0, 1.0)


def comfort_shares(shares: Dict[str, float], comfort: float, tilt: float) -> Dict[str, float]:
    """Budget shares without housing, tilted to services for comfort lovers and to food for plain livers.

    Rent is a bill and has already been paid, so the weekly shop sets nothing aside for it.
    """
    lean = tilt * (2.0 * comfort - 1.0)
    factor = {"food": 1.0 - lean, "services": 1.0 + lean, "housing": 0.0}
    tilted = {cat: share * factor.get(cat, 1.0) for cat, share in shares.items()}
    total = sum(tilted.values())
    return {cat: share / total for cat, share in tilted.items() if share > 0.0} if total > 0.0 else {}


def worry_level(unemployment: float, last_year: float, cfg: Any) -> float:
    """Worry about work, 0 to 1: half from how many are out of work, half from how fast that is rising."""
    calm, dire = cfg.worry_unemployment_range
    level = (unemployment - calm) / (dire - calm)
    rise = (unemployment - last_year) / cfg.worry_unemployment_rise
    return 0.5 * min(1.0, max(0.0, level)) + 0.5 * min(1.0, max(0.0, rise))


def own_job_worry(weeks_in_job: np.ndarray, coworkers_let_go: np.ndarray, cfg: Any) -> np.ndarray:
    """Worry about a household's own job, 0 to 1. Zero weeks means out of work or just hired."""
    risk = np.clip(1.0 - weeks_in_job / cfg.job_settle_weeks, 0.0, 1.0)
    return np.where(coworkers_let_go, np.maximum(risk, cfg.layoff_worry), risk)


def hard_times_worry(memory: np.ndarray, cfg: Any) -> np.ndarray:
    """Least worry about its own job a household feels, from the share of hard weeks it remembers."""
    return np.minimum(1.0, cfg.hard_times_worry_gain * memory)


def cushion_target(caution: np.ndarray, worry: Union[float, np.ndarray], cfg: Any) -> np.ndarray:
    """Weeks of its own essentials each household wants to have saved."""
    target = _between(cfg.cushion_weeks_range, caution)
    return target * (1.0 + worry * _between(cfg.worry_cushion_gain_range, caution))


def cushion_gap(weeks: np.ndarray, target: np.ndarray) -> np.ndarray:
    """How empty each cushion is: 0 when full, 1 with nothing saved."""
    return np.clip((target - weeks) / target, 0.0, 1.0)


def held_back_share(weeks: np.ndarray, target: np.ndarray, caution: np.ndarray, cfg: Any) -> np.ndarray:
    """Share of its pay a household holds back: nothing with a full cushion, most with an empty one."""
    return _between(cfg.cushion_fill_range, caution) * cushion_gap(weeks, target)


def payout_as_pay(payout: np.ndarray, savings: np.ndarray, patience: np.ndarray, cfg: Any) -> np.ndarray:
    """The part of last week's payout that counts as pay. The rest is put away and stays in ``savings``.

    ``savings`` already holds the whole payout. Bills may have used some of it,
    so no more than ``savings`` counts.
    """
    return np.minimum(payout, savings) * (1.0 - _between(cfg.payout_saved_range, patience))


def cushion_budgets(
    *,
    income: np.ndarray,
    savings: np.ndarray,
    essentials: np.ndarray,
    min_food_cost: np.ndarray,
    usual_spending: Optional[np.ndarray],
    caution: np.ndarray,
    patience: np.ndarray,
    worry: Union[float, np.ndarray],
    cfg: Any,
) -> np.ndarray:
    """Money each household takes to the shops this week.

    ``income`` is this week's pay and benefits, and ``savings`` is everything
    else it can reach once this week's bills are covered. Bills are paid from
    the money a household does not take to the shops, so its savings only grow
    when it holds back more than its bills.
    ``usual_spending`` is NaN for a household with no history.

    - Below its cushion, a household holds back part of ``income``, less as the cushion fills.
    - Above it, it spends ``income`` and a small part of the excess.
    - When income falls well short of its usual spending, savings cover part of the gap.
    - Minimum food comes first, from savings if needed.
    """
    target = cushion_target(caution, worry, cfg)
    weeks = savings / np.maximum(essentials, 1e-6)

    hold_back = held_back_share(weeks, target, caution, cfg)
    slow, fast = cfg.cushion_excess_spend_range
    excess = np.maximum(0.0, weeks - target) * essentials
    excess_spend = excess * (fast - (fast - slow) * patience) * (1.0 - cfg.worry_excess_hold * worry)
    budget = income * (1.0 - hold_back) + excess_spend

    if usual_spending is not None:
        usual = np.nan_to_num(usual_spending, nan=0.0)
        slow, fast = cfg.cushion_draw_range
        draw = np.minimum(np.maximum(0.0, usual - budget), savings * (fast - (fast - slow) * patience))
        budget = budget + np.where(income < (1.0 - cfg.cushion_income_drop) * usual, draw, 0.0)

    return np.minimum(np.maximum(budget, min_food_cost), income + savings)
