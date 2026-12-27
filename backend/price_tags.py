"""When a Food owner changes the price on the shelf (``firms.owners_have_character``).

An owner thinks about the price every week and changes the tag only now and then.
``FirmAgent.price`` is the tag, what customers pay. ``price_in_mind`` is what the
owner would charge if new tags cost no trouble. It follows sales, profit and
costs week by week, so mixed weeks move it up and back, and only a clear shift
takes it far enough from the tag to be worth changing it.
"""

from __future__ import annotations

from typing import Any

from owner_trade_lessons import highest_price


def holds_price(firm: Any, cfg: Any) -> bool:
    """Whether the owner leaves the tag alone for a while. A new shop, or one running out of money, tries things."""
    return (
        firm.owner is not None and not firm._is_generic_services_firm()
        and firm.age_in_ticks > cfg.owner_new_shop_weeks
        and not firm.survival_mode and firm.zero_cash_streak == 0
    )


def price_in_mind(firm: Any) -> float:
    return firm.price if firm.price_in_mind is None else firm.price_in_mind


def tag_price(firm: Any, wanted: float, clearing: bool, cfg: Any) -> float:
    """The price on the shelf this week, when the owner would like ``wanted``. ``clearing`` is a pile of unsold food."""
    if firm.price < firm.pricing_operating_unit_cost or firm.price > highest_price(firm):
        return wanted  # losing money on every sale, or taking back a rise that drove customers away
    most = cfg.owner_price_change_most
    wanted = min(max(wanted, firm.price * (1.0 - most)), firm.price * (1.0 + most))
    firm.price_in_mind = wanted
    wait = cfg.owner_clearance_weeks if clearing else cfg.owner_price_hold_weeks
    if firm.price_held_weeks < wait or abs(wanted / firm.price - 1.0) < cfg.owner_price_worth_changing - 1e-9:
        return firm.price
    return wanted


def note_tag(firm: Any, old_price: float, meant: float) -> None:
    """After the week's price is set: a new tag starts a new wait, unless a price rule let only part of it through."""
    if abs(firm.price - old_price) <= 1e-9:
        firm.price_held_weeks += 1
    elif firm.price >= meant - 1e-9:
        firm.price_held_weeks, firm.price_in_mind = 0, None
