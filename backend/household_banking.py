"""Everyday banking on ``income_first`` (``CONFIG.households.everyday_banking``).

A household keeps about a week of its own shopping and rent as cash and leaves
the rest at the bank. Rules that used to look at cash alone then have to count
the money at the bank too, or a careful saver would look poor to them.

With the switch off, and on the other payment sequences, every function here
falls back to cash alone, as before.
"""

from __future__ import annotations

from typing import Any

from config import get_config
from household_liquidity import accessible_liquidity, liquid_wealth


def everyday_banking() -> bool:
    """Whether households bank everything beyond a week's money."""
    config = get_config()
    return config.payment_sequence == "income_first" and config.households.everyday_banking


def money_in_reach(household: Any) -> float:
    """What a household can use this week: its cash and what the bank would pay out now."""
    if everyday_banking():
        return accessible_liquidity(household.cash_balance, household.bank_deposit)
    return household.cash_balance


def savings_held(household: Any) -> float:
    """What a household owns in cash and at the bank, for reported savings, wealth and poverty."""
    if everyday_banking():
        return liquid_wealth(household.cash_balance, household.bank_deposit)
    return household.cash_balance


def money_to_bank(cash: float, shopping: float, food_cost: float, rent: float) -> float:
    """Cash beyond next week's money: last week's shopping, or minimum food if that is more, plus rent."""
    return max(0.0, cash - max(shopping, food_cost) - rent)
