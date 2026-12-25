"""The list-based seller choice gives the same bits as whole-array NumPy arithmetic.

``HouseholdAgent._plan_category_purchases`` works on plain floats because a
household knows about ten shops. ``_array_reference`` is the array version it
replaced. Both run on this machine, so the comparison is exact (``==``) and does
not depend on how the platform rounds ``exp``.
"""

import copy

import numpy as np
import pytest

from agents import HouseholdAgent
from config import CONFIG, clone_config, use_config


def _arrays(ids, prices, qualities):
    return {
        "firm_ids": np.array(ids, dtype=np.int32),
        "prices": np.array(prices, dtype=np.float64),
        "qualities": np.array(qualities, dtype=np.float64),
    }


def _array_reference(household, budget, price_cache, fractions, market, food_first, cushion_gap):
    """Baskets from vectorized arithmetic, for fractions that need no food or services shift."""
    cfg = CONFIG.households
    lavishness, sensitivity = household.quality_lavishness, household.price_sensitivity
    planned = {}
    total = sum(fractions.values())
    fractions = {category: share / total for category, share in fractions.items()}
    food_price = float(market["food"]["prices"].mean())
    food_cap = cfg.food_health_high_threshold * food_price
    floor_left = max(0.0, min(household.min_food_per_tick * food_price, budget, food_cap)) if food_first else 0.0

    def known(category):
        arrays = market[category]
        pool = set(household.awareness_pool.get(category) or ())
        mask = np.array([not pool or fid in pool for fid in arrays["firm_ids"].tolist()], dtype=bool)
        return arrays["firm_ids"][mask], arrays["prices"][mask], arrays["qualities"][mask]

    def cap(category):
        return household._get_category_price_cap(category, precomputed_prices=price_cache[category])

    def keep_or_switch(category, ids, utilities, best):
        primary = household.current_primary_firm.get(category)
        if primary is not None and primary in ids:
            friction = household._get_switching_friction(category)
            current = float(utilities[int(np.where(ids == primary)[0][0])])
            if not household._beats_primary(float(utilities[best]), current, friction):
                return primary
        household.current_primary_firm[category] = int(ids[best])
        return int(ids[best])

    housing_share = fractions.pop("housing", 0.0)
    housing_budget = max(0.0, (budget - floor_left) * housing_share)
    remaining = budget - floor_left
    if housing_budget > 0 and remaining > 0:
        ids, prices, qualities = known("housing")
        style = household.purchase_styles.get("housing", household.default_purchase_style)
        best = int({"cheap": -prices, "quality": qualities}.get(style, qualities / np.maximum(prices, 1e-9)).argmax())
        utilities = lavishness * qualities - sensitivity * (prices * (1.0 / max(cap("housing"), 1e-6)))
        target = keep_or_switch("housing", ids, utilities, best)
        price = float(prices[int(np.where(ids == target)[0][0])])
        qty = min(1.0, min(remaining, housing_budget) / price)
        remaining = max(0.0, remaining - qty * price)
        planned[target] = qty

    weights_left = sum(fractions.values())
    for category, share in fractions.items():
        floor = floor_left if category == "food" else 0.0
        remaining += floor
        ids, prices, qualities = known(category)
        price_cap = cap(category)
        category_budget = floor + (remaining - floor) * (share / weights_left)
        weights_left -= share
        if category_budget <= 0:
            continue
        if category == "food":
            category_budget = min(category_budget, food_cap)
        utilities = lavishness * qualities - sensitivity * (prices * (1.0 / max(price_cap, 1e-6)))
        if cushion_gap > 0.0:
            utilities -= cushion_gap * (
                cfg.trade_down_quality_drop * lavishness * qualities
                + cfg.trade_down_price_weight * sensitivity * (prices / max(price_cache[category][1], 1e-6))
            )
        if cfg.fix_seller_choice_noise:
            utilities += household._firm_tie_break_noise(category, ids)
        else:
            utilities += household._get_purchase_tie_break_noise(category, len(utilities))
        primary = keep_or_switch(category, ids, utilities, int(utilities.argmax()))
        utilities[ids == primary] += 0.5
        weights = np.exp(utilities - utilities.max())
        quantities = category_budget * (weights / weights.sum()) / prices
        ratio = prices / price_cap
        quantities *= np.where(
            ratio > 0.85, np.maximum(0.15, 1.0 - max(0.2, min(1.5, sensitivity)) * (ratio - 0.85) * 3.0), 1.0,
        )
        spent = float((quantities * prices).sum())
        if 0.0 < spent < floor:
            quantities = quantities * (floor / spent)
            spent = float((quantities * prices).sum())
        planned.update(zip(ids.tolist(), quantities.tolist()))
        remaining = max(0.0, remaining - min(spent, remaining))
    return planned


@pytest.mark.parametrize("per_firm_noise", [False, True])
@pytest.mark.parametrize("food_first,cushion_gap", [(False, 0.0), (True, 0.0), (False, 0.6), (True, 1.0)])
def test_list_planner_matches_the_array_arithmetic_bit_for_bit(per_firm_noise, food_first, cushion_gap):
    rng = np.random.default_rng(20261224)
    with use_config(clone_config()):
        CONFIG.households.fix_seller_choice_noise = per_firm_noise
        # Pools from one shop to past the eight-value block NumPy sums in parallel.
        for household_id in range(150):
            market, price_cache, pools = {}, {}, {}
            for offset, category in enumerate(("housing", "food", "services")):
                count = int(rng.integers(1, 24))
                ids = [100 * (offset + 1) + position for position in range(count)]
                market[category] = _arrays(ids, rng.uniform(2.0, 60.0, count), rng.uniform(0.0, 10.0, count))
                prices = sorted(market[category]["prices"].tolist())
                price_cache[category] = (prices[0], prices[len(prices) // 2], prices[-1])
                pools[category] = rng.permutation(ids)[: int(rng.integers(0, 19))].tolist()
            household = HouseholdAgent(
                household_id=household_id, skills_level=float(rng.uniform()), age=30,
                cash_balance=float(rng.uniform(0.0, 3_000.0)), wage=float(rng.uniform(0.0, 90.0)),
            )
            household.quality_lavishness = float(rng.uniform(0.6, 1.5))
            household.price_sensitivity = float(rng.uniform(0.1, 2.0))
            household.purchase_styles = {"housing": ("cheap", "quality", "value")[household_id % 3]}
            household.food_consumed_last_tick = household.services_consumed_last_tick = 100.0
            household.awareness_pool = pools
            fractions = dict(zip(("services", "food", "housing"), rng.dirichlet([1.0, 1.0, 1.0]).tolist()))
            reference = copy.deepcopy(household)

            # A few weeks in a row, so the kept-shop rule is compared too.
            for _ in range(3):
                budget = float(rng.uniform(5.0, 400.0))
                expected = _array_reference(
                    reference, budget, price_cache, fractions, market, food_first, cushion_gap,
                )
                planned = household._plan_category_purchases(
                    budget, price_cache, category_fraction_override=fractions, category_array_cache=market,
                    min_food_first=food_first, cushion_gap=cushion_gap,
                )
                assert list(planned.items()) == list(expected.items())
                assert household.current_primary_firm == reference.current_primary_firm
