"""What the owner of a private Food or Services shop learns about their trade.

A shop that nearly runs out of money makes its owner more careful for a year or
so. An owner who raised the price checks a few weeks later whether it paid off,
and takes it back if it did not. A few times a year they look at the other shops
and settle for less profit when a cheaper one is taking their customers.

They use only their own books and what anyone can see of another shop: its
price, its quality and how many people work there.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import median
from typing import Any, Dict, List, Optional, Set, Tuple

from owner_character import between, caution_now, price_for_goal

USUAL_WEEKS = 4  # weeks an owner averages to know what is usual for the shop

Trade = Dict[int, Tuple[float, float, int]]  # what anyone sees of each shop: price, quality, staff
Week = Tuple[float, float, float]  # takings, units sold, and 1 if the shop sold out


@dataclass
class PriceTrial:
    """A higher price the owner is trying out."""
    old_price: float
    takings: float  # usual weekly takings at the old price
    units: float  # usual weekly units sold at the old price
    trade: Trade  # the shops of the trade when it began
    weeks: List[Week] = field(default_factory=list)  # weeks sold at the new price


@dataclass
class TradeMemory:
    """What the owner remembers about selling here."""
    settled_price: float  # the last price that was not a trial
    weeks: List[Week] = field(default_factory=list)  # the latest weeks, newest last
    trial: Optional[PriceTrial] = None
    no_raise_weeks: int = 0  # weeks left before they dare to raise the price again
    weeks_since_look: int = 0
    look: Optional[Trade] = None  # the trade at their last look around
    look_units: float = 0.0  # own usual sales at that look


def learn_from_last_week(economy: Any, cfg: Any) -> None:
    """Every owner thinks over last week. Runs once a week, before anything is planned."""
    if economy.in_warmup or economy.current_tick <= economy.warmup_ticks:
        return
    trades: Dict[str, Trade] = {}
    owned = [firm for firm in economy.firms if firm.owner is not None]
    owners = {firm.firm_id: set(firm.owners) for firm in owned}
    for firm in owned:
        trades.setdefault(firm.good_category, {})[firm.firm_id] = (firm.price, firm.quality_level, len(firm.employees))
    for firm in owned:
        feel_setback(firm, cfg)
        if firm.trade_memory is None:
            firm.trade_memory = TradeMemory(settled_price=firm.price)
        memory, trade = firm.trade_memory, _without_own(firm.firm_id, trades[firm.good_category], owners)
        week = (weekly_takings(firm), float(firm.last_units_sold), float(sold_out(firm)))
        memory.weeks = (memory.weeks + [week])[-USUAL_WEEKS:]
        judge_price(firm, memory, trade, week, cfg)
        look_around(firm, memory, trade, cfg)


def _without_own(firm_id: int, trade: Trade, owners: Dict[int, Set[int]]) -> Trade:
    """The trade without the other shops of this shop's owners: they are no rivals."""
    return {shop: seen for shop, seen in trade.items()
            if shop == firm_id or owners[shop].isdisjoint(owners[firm_id])}


def feel_setback(firm: Any, cfg: Any) -> None:
    """Running out of money, or nearly, makes an owner more careful. It wears off once the danger is over."""
    if firm.survival_mode or firm.zero_cash_streak > 0:
        firm.owner_setback = 1.0
    else:
        firm.owner_setback *= 1.0 - 1.0 / cfg.owner_setback_weeks
    firm.risk_tolerance = between(cfg.owner_risk_tolerance_range, 1.0 - caution_now(firm, cfg))


def weekly_takings(firm: Any) -> float:
    """What last week's sales left. Services staff are paid whether or not a seat sells."""
    if firm._is_generic_services_firm():
        return firm.last_revenue - firm.last_tick_total_costs
    return firm.last_revenue - firm.last_units_sold * firm.pricing_operating_unit_cost


def cost_per_unit(firm: Any) -> float:
    if firm._is_generic_services_firm():
        capacity, wages, debt = firm._service_pricing_costs()
        return (wages + debt) / capacity
    return firm.pricing_operating_unit_cost


def sold_out(firm: Any) -> bool:
    """Whether the shop sold nearly all it had last week."""
    had = firm.last_units_produced if firm._is_generic_services_firm() else firm.last_units_sold + firm.inventory_units
    return had > 0.0 and firm.last_units_sold >= 0.95 * had


def average(weeks: List[Week]) -> Week:
    return tuple(sum(column) / len(weeks) for column in zip(*weeks))


def share_lost(before: float, after: float) -> float:
    return 1.0 - after / before if before > 0.0 else 0.0


def trade_share_lost(firm_id: int, before: Trade, now: Trade) -> float:
    """How much smaller the middle one of the other shops looks. One that closed counts as empty."""
    others = [shop for shop in before if shop != firm_id]
    if not others:
        return 0.0
    return share_lost(median(before[shop][2] for shop in others),
                      median(now[shop][2] if shop in now else 0 for shop in others))


def judge_price(firm: Any, memory: TradeMemory, trade: Trade, week: Week, cfg: Any) -> None:
    """Start, follow or end the trial of a higher price. ``firm.price`` is this week's price, ``week`` is last week."""
    if memory.no_raise_weeks > 0:
        memory.no_raise_weeks -= 1
        if memory.no_raise_weeks == 0 or firm.price < memory.settled_price:
            memory.settled_price = firm.price
        return
    trial = memory.trial
    old_price = memory.settled_price
    if firm.price <= old_price or cost_per_unit(firm) >= old_price:
        # A cut needs no trial, and neither does a rise the shop's costs made for it.
        memory.trial, memory.settled_price = None, firm.price
    elif trial is None:
        if len(memory.weeks) < USUAL_WEEKS:
            memory.settled_price = firm.price
        elif firm.price >= old_price * (1.0 + cfg.owner_price_rise_noticed):
            memory.trial = PriceTrial(old_price, *average(memory.weeks)[:2], trade)
    else:
        trial.weeks.append(week)
        if len(trial.weeks) < round(between(cfg.owner_price_trial_weeks_range, firm.owner.patience)):
            return
        memory.trial = None
        if backfired(firm, trial, trade, cfg):
            memory.no_raise_weeks = cfg.owner_no_raise_weeks
        else:
            memory.settled_price = firm.price


def backfired(firm: Any, trial: PriceTrial, trade: Trade, cfg: Any) -> bool:
    """Whether the higher price cost the shop money by driving customers away.

    It is not to blame when no customers were lost, when the shop mostly sold
    out anyway, or when the other shops look emptier by as much.
    """
    takings, units, weeks_sold_out = average(trial.weeks)
    if weeks_sold_out > 0.5 or trial.takings - takings <= cfg.owner_takings_slack * abs(trial.takings):
        return False
    return share_lost(trial.units, units) > max(0.0, trade_share_lost(firm.firm_id, trial.trade, trade))


def highest_price(firm: Any) -> float:
    """The most the owner dares to ask. Costs and legal limits still come first."""
    memory = firm.trade_memory
    return memory.settled_price if memory is not None and memory.no_raise_weeks > 0 else float("inf")


def look_around(firm: Any, memory: TradeMemory, trade: Trade, cfg: Any) -> None:
    """A few times a year, compare the shop with the others and adjust the profit the owner hopes for."""
    memory.weeks_since_look += 1
    if len(memory.weeks) < USUAL_WEEKS:
        return
    last, sold_then = memory.look, memory.look_units
    if last is not None and memory.weeks_since_look < round(between(cfg.owner_look_weeks_range, firm.owner.patience)):
        return
    sold_now = average(memory.weeks)[1]
    memory.look, memory.look_units, memory.weeks_since_look = trade, sold_now, 0
    if last is None or sold_then <= 0.0:
        return
    first_goal = between(cfg.owner_profit_goal_range, 1.0 - firm.owner.ambition)
    goal = firm.profit_goal
    if sold_now > sold_then * (1.0 + cfg.owner_sales_change_noticed):
        goal = min(first_goal, goal + cfg.owner_goal_step)
    elif sold_now < sold_then * (1.0 - cfg.owner_sales_change_noticed) and losing_to_a_cheaper_shop(firm, last, trade, cfg):
        goal = max(first_goal - cfg.owner_goal_most_given_up, cfg.owner_goal_lowest, goal - cfg.owner_goal_step)
    if goal != firm.profit_goal:
        firm.profit_goal = goal
        price_for_goal(firm, cfg)


def losing_to_a_cheaper_shop(firm: Any, before: Trade, now: Trade, cfg: Any) -> bool:
    """Whether a cheaper shop about as good as this one has more staff than at the last look."""
    return any(
        shop != firm.firm_id and shop in before and staff > before[shop][2] and price < firm.price
        and abs(quality - firm.quality_level) <= cfg.owner_similar_quality
        for shop, (price, quality, staff) in now.items()
    )
