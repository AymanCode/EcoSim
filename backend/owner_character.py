"""Who owns a private Food or Services shop, and what profit they want (``firms.owners_have_character``).

Each owner has four traits from 0 to 1, drawn separately, so any mix can turn up.
How much a Food shop's staff produce is drawn on its own: a careful owner is not
a more productive one. The traits set numbers the shop's rules already read, and
the profit goal is the share of sales the owner wants left after every cost.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any, Sequence

TRAITS = ("ambition", "caution", "patience", "care")
LOWEST_PRICE = 0.50
FIRST_SERVICES_PLACES = 5  # places for staff in a new Services shop


@dataclass(frozen=True)
class OwnerCharacter:
    ambition: float  # takes less profit per sale to win customers, grows sooner
    caution: float  # keeps a bigger cushion, waits for more good weeks
    patience: float  # looks back further, moves prices slowly, gives beginners a chance
    care: float  # lets people go later and more slowly, raises pay in good years


def draw_character(seed: int, firm_id: int) -> tuple[OwnerCharacter, float]:
    """The owner's traits and, apart from them, the shop's luck in how productive it is (0 to 1)."""
    rng = random.Random(f"owner:{int(seed)}:{int(firm_id)}")
    return OwnerCharacter(*(rng.random() for _ in TRAITS)), rng.random()


def between(bounds: Sequence[float], position: float) -> float:
    """The value ``position`` (0 to 1) of the way from the first bound to the second."""
    return bounds[0] + (bounds[1] - bounds[0]) * position


def markup_for_goal(goal: float, quality_share: float) -> float:
    """Markup on wages and loan payments that leaves ``goal`` of sales after quality spending too."""
    return 1.0 / max(1.0 - goal - quality_share, 0.10) - 1.0


def price_for_goal(firm: Any, cfg: Any) -> None:
    """Build what the owner wants to be left with into a Services price.

    That is their profit goal, or in a small shop one more wage for themselves
    next to the staff's. Quality spending is on top while there is quality to gain.
    """
    if firm._is_generic_services_firm():
        own_wage = 1.0 / (max(FIRST_SERVICES_PLACES, len(firm.employees)) + 1)
        quality_share = cfg.rd_max_rate if firm.quality_level < 10.0 else 0.0
        firm.service_target_markup_after_tax = markup_for_goal(max(firm.profit_goal, own_wage), quality_share)


def give_character(firm: Any, cfg: Any, seed: int) -> None:
    """Set the shop up the way its owner would run it. Done once, in the owner's first week."""
    firm.owner, luck = draw_character(seed, firm.firm_id)
    owner = firm.owner
    firm.risk_tolerance = between(cfg.owner_risk_tolerance_range, 1.0 - owner.caution)
    firm.sales_expectation_alpha = between(sorted(cfg.sales_expectation_alpha_range), 1.0 - owner.patience)
    firm.price_adjustment_rate = between(cfg.owner_price_step_range, 1.0 - owner.patience)
    firm.max_hires_per_tick = round(between(cfg.owner_weekly_staff_change_range, owner.ambition))
    firm.max_fires_per_tick = round(between(cfg.owner_weekly_staff_change_range, 1.0 - owner.care))
    firm.profit_goal = between(cfg.owner_profit_goal_range, 1.0 - owner.ambition)
    firm.owner_margin = firm.profit_goal
    firm.quality_spending_seen = firm.accumulated_rd_investment
    firm.min_price = LOWEST_PRICE  # what a sale costs the shop is the floor that matters
    price_for_goal(firm, cfg)
    if not firm._is_generic_services_firm():
        firm.units_per_worker = between(cfg.owner_food_units_per_worker_range, luck)


def left_last_week(firm: Any, cfg: Any) -> float:
    """What the shop's last week left its owner, after every cost but the manager's pay."""
    quality = firm.accumulated_rd_investment - firm.quality_spending_seen
    interest = max(0.0, firm.bank_loan_remaining + firm.government_loan_remaining) * firm.current_loan_rate / 52.0
    wear = firm.capital_stock * cfg.capital_depreciation_rate * cfg.capital_cost_per_unit
    return firm.last_profit - quality - interest - wear


def review_profit(firm: Any, cfg: Any) -> None:
    """Bring the owner's view of what is left of each dollar sold up to last week.

    Counts wages, tax, quality spending, loan interest and wear on equipment.
    Paying back a loan or buying equipment is not a cost: the owner still has it.
    Reaching the best quality there is also changes what the price has to cover.
    A week with costs and no sales is as bad as a week gets (``founders_have_reasons``).
    """
    price_for_goal(firm, cfg)
    left = left_last_week(firm, cfg)
    firm.quality_spending_seen = firm.accumulated_rd_investment
    if firm.last_revenue > 1e-6:
        margin = max(-1.0, left / firm.last_revenue)
    elif cfg.founders_have_reasons and firm.last_tick_total_costs > 0.0:
        margin = -1.0
    else:
        return
    firm.owner_margin += cfg.owner_profit_memory * (margin - firm.owner_margin)


def caution_now(firm: Any, cfg: Any) -> float:
    """The owner's caution, higher for a while after a near miss (``owners_learn_trade``)."""
    caution = firm.owner.caution
    return caution + (1.0 - caution) * cfg.owner_setback_caution * firm.owner_setback


def staff_hold_weeks(firm: Any, cfg: Any) -> int:
    """Weeks an owner keeps people the shop does not need: longer when patient, longer when they care."""
    return round(between(cfg.owner_staff_hold_weeks_range, 0.5 * (firm.owner.patience + firm.owner.care)))


def short_staffed_weeks(firm: Any, cfg: Any) -> int:
    """Weeks a gap has to last before the owner hires for it."""
    return round(between(cfg.owner_hire_wait_weeks_range, caution_now(firm, cfg)))


def yearly_raise(firm: Any, cfg: Any) -> float:
    """The regular raise: more from an owner who cares, and more when the shop makes its goal."""
    low, high = cfg.owner_raise_range
    top = high if firm.owner_margin >= firm.profit_goal else 0.5 * (low + high)
    return between((low, top), firm.owner.care)
