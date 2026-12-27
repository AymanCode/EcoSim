"""The public grocer steps back once private grocers sell the food.

It opens the town, so it starts out large. After warm-up it keeps the people
its orders call for. Once private shops sell most of the food it shrinks to a
handful of people, and it grows again if those shops fail. From its first look
at the trade on, town hall pays the part of its wages that its own sales cannot.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from statistics import median
from typing import Any, Dict, List, Tuple

from config import CONFIG
from payment_payroll import is_private_payroll_firm
from payments import MONEY_EPS, proportional

ORDER_WEEKS = 4  # weeks of orders it plans staff from


@dataclass
class PublicGrocer:
    orders: List[float] = field(default_factory=list)  # food people asked it for, newest week last
    town_sales: List[Tuple[float, float]] = field(default_factory=list)  # weekly food sold (private shops, all shops)
    fallback: bool = False  # private shops cover the need, so it keeps a handful of people
    covered: bool = False  # town hall pays the wages its own cash cannot


def _is_public_grocer(economy: Any, firm: Any) -> bool:
    return (firm.is_baseline and firm.good_category == "Food"
            and economy.government.is_baseline_firm(firm.firm_id))


def _private_grocers(economy: Any) -> list:
    return [firm for firm in economy.firms if firm.good_category == "Food" and not firm.is_baseline]


def review_public_grocer(economy: Any) -> None:
    """Start of the week: decide whether private shops still cover the need."""
    if economy.payment_sequence != "income_first":
        return
    cfg = CONFIG.firms
    for firm in economy.firms:
        if not _is_public_grocer(economy, firm):
            continue
        if firm.public_grocer is None:
            firm.public_grocer = PublicGrocer()
        grocer = firm.public_grocer
        if len(grocer.town_sales) < cfg.public_grocer_look_weeks:
            continue
        grocer.covered = True
        private = sum(week[0] for week in grocer.town_sales)
        sold = sum(week[1] for week in grocer.town_sales)
        needed = cfg.public_grocer_return_share if grocer.fallback else cfg.public_grocer_step_back_share
        open_shops = any(shop.employees or shop.inventory_units > 0.0 for shop in _private_grocers(economy))
        stays_back = open_shops and sold > 0.0 and private >= needed * sold
        if grocer.fallback and not stays_back:
            grocer.town_sales.clear()  # private shops have to win the trade again
        grocer.fallback = stays_back


def note_food_sales(economy: Any, per_firm_sales: Dict[int, dict]) -> None:
    """End of the week: write down what was asked of the public grocer and who sold the town's food."""
    for firm in economy.firms:
        grocer = firm.public_grocer
        if grocer is None:
            continue
        own = float(per_firm_sales.get(firm.firm_id, {}).get("units_sold", 0.0))
        turned_away = float(economy.current_tick_unmet_demand_by_firm.get(firm.firm_id, 0.0))
        grocer.orders = [*grocer.orders, own + turned_away][-ORDER_WEEKS:]
        if not economy.in_warmup:
            private = sum(float(per_firm_sales.get(shop.firm_id, {}).get("units_sold", 0.0))
                          for shop in _private_grocers(economy))
            grocer.town_sales = [*grocer.town_sales, (private, private + own)][-CONFIG.firms.public_grocer_look_weeks:]


def plan_staff(firm: Any, households: int) -> Tuple[int, int, int]:
    """Staff the public grocer wants, and the most it takes on and lets go this week."""
    cfg, grocer, current = CONFIG.firms, firm.public_grocer, len(firm.employees)
    smallest = max(2, math.ceil(households / cfg.public_grocer_households_per_place))
    step = math.ceil(cfg.public_grocer_weekly_change * current)
    if grocer.fallback:
        return smallest, max(5, step), current
    orders = sum(grocer.orders) / max(1, len(grocer.orders))
    wanted = firm._workers_for_sales(cfg.public_grocer_spare_staff * orders)
    if grocer.covered:
        wanted = max(wanted, smallest)
    if not grocer.covered and not grocer.town_sales:  # the week private shops open, half its warm-up staff leave
        half = current // 2
        return min(wanted, current - half), max(5, step), half
    return wanted, max(5, step), max(1, step)


def charge_at_least_cost(firm: Any, price_plan: Dict[str, float]) -> None:
    """A fallback does not undercut private shops: its price covers the pay that goes into each unit."""
    if firm.public_grocer is None or not firm.public_grocer.fallback:
        return
    cost = firm.wage_offer / max(firm._productivity_per_worker(max(1, len(firm.employees))), 1e-6)
    if price_plan["price_next"] < cost:
        price_plan["price_next"] = cost
        price_plan["markup_next"] = firm._markup_for_price(cost)


def hire_within_means(economy: Any, firm: Any, plan: Dict[str, Any]) -> None:
    """Take on only people the shop and town hall can pay this week. An empty treasury promises nothing."""
    if firm.public_grocer is None or not firm.public_grocer.covered or plan["planned_hires_count"] <= 0:
        return
    money = max(0.0, firm.cash_balance) + economy._payment_free_treasury_cash() - firm._current_wage_bill()
    pay = firm.wage_offer * (1.0 + firm._expected_skill_premium())
    hires = min(plan["planned_hires_count"], max(0, int(money / max(pay, 1.0))))
    plan["planned_hires_count"] = firm.planned_hires_count = firm.last_tick_planned_hires = hires


def pay_the_going_wage(economy: Any, firm: Any, wage_plan: Dict[str, Any]) -> None:
    """When nobody took its open places last week, it offers what a usual private shop pays until they are filled."""
    if firm.public_grocer is None or not firm.public_grocer.covered or firm.planned_hires_count <= 0:
        return
    if firm.last_tick_unfilled_vacancies > 0 or firm.wage_offer > wage_plan["wage_offer_next"]:
        offers = [shop.wage_offer for shop in economy.firms if is_private_payroll_firm(economy, shop)]
        wage_plan["wage_offer_next"] = max([wage_plan["wage_offer_next"], *([median(offers)] if offers else [])])


def cover_pay(economy: Any, frozen_wages: Dict[int, float]) -> None:
    """Just before payday, town hall adds what the public grocer is short of for its staff.

    This week's wages come first, then wages still owed to people who work
    there. The shop's own cash is used before the treasury's. People who have
    left wait for the shop's own sales, as before.
    """
    for firm in economy.firms:
        if firm.public_grocer is None or not firm.public_grocer.covered:
            continue
        state = economy.payment_state
        wages = math.fsum(frozen_wages.get(hid, 0.0) for hid in firm.employees)
        treasury = economy._payment_free_treasury_cash()
        for_wages = min(treasury, max(0.0, wages - firm.cash_balance)) if wages > 0.0 else 0.0
        firm.cash_balance += for_wages

        claims = state["wage_claims"]
        owed = {hid: claims[(firm.firm_id, hid)] for hid in firm.employees if (firm.firm_id, hid) in claims}
        spare = max(0.0, firm.cash_balance - wages)
        back_pay = proportional(owed, spare + treasury - for_wages)
        total = math.fsum(back_pay.values())
        from_shop = min(spare, total)
        firm.cash_balance -= from_shop
        for hid, paid in back_pay.items():
            # Paid out, and taxed, with this week's wages.
            state["recovery_holds"][hid] = state["recovery_holds"].get(hid, 0.0) + paid
            claims[(firm.firm_id, hid)] -= paid
            if claims[(firm.firm_id, hid)] <= MONEY_EPS:
                del claims[(firm.firm_id, hid)]

        town_hall = for_wages + total - from_shop
        economy.government.cash_balance -= town_hall
        economy.last_tick_gov_public_grocer_pay += town_hall
