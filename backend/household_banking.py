"""Everyday banking on ``income_first`` (``CONFIG.households.everyday_banking``).

A household keeps about a week of its own shopping and rent as cash and leaves
the rest at the bank. Rules that used to look at cash alone then have to count
the money at the bank too, or a careful saver would look poor to them.

With the switch off, and on the other payment sequences, every function here
falls back to cash alone, as before.
"""

from __future__ import annotations

from typing import Any

from config import CONFIG, _ACTIVE_CONFIG
from household_liquidity import DEPOSIT_ACCESS_SHARE, accessible_liquidity, liquid_wealth

_get_active_config = _ACTIVE_CONFIG.get


def everyday_banking() -> bool:
    """Whether households bank everything beyond a week's money."""
    cfg = _get_active_config()
    return cfg.payment_sequence == "income_first" and cfg.households.everyday_banking


def money_in_reach(household: Any) -> float:
    """What a household can use this week: its cash and what the bank would pay out now."""
    cfg = _get_active_config()
    if cfg.payment_sequence == "income_first" and cfg.households.everyday_banking:
        dep = household.bank_deposit
        return household.cash_balance + DEPOSIT_ACCESS_SHARE * (dep if dep > 0.0 else 0.0)
    return household.cash_balance


def savings_held(household: Any) -> float:
    """What a household owns in cash and at the bank, for reported savings, wealth and poverty."""
    cfg = _get_active_config()
    if cfg.payment_sequence == "income_first" and cfg.households.everyday_banking:
        dep = household.bank_deposit
        return household.cash_balance + (dep if dep > 0.0 else 0.0)
    return household.cash_balance


def money_to_bank(cash: float, shopping: float, food_cost: float, rent: float) -> float:
    """Cash beyond next week's money: last week's shopping, or minimum food if that is more, plus rent."""
    need = shopping if shopping >= food_cost else food_cost
    excess = cash - need - rent
    return excess if excess > 0.0 else 0.0
