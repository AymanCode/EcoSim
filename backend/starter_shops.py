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
    ordinary_entitlement: int | None = None
    protected_workers: set[int] = field(default_factory=set)
    expansion_claims: dict[int, float] = field(default_factory=dict)
    program_was_in_warmup: bool = False
    ordinary_orders: list[float | None] | None = None


def is_public_grocer(economy: Any, firm: Any) -> bool:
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
        if not is_public_grocer(economy, firm):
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
        order = own + turned_away
        grocer.orders = [*grocer.orders, order][-ORDER_WEEKS:]
        if grocer.ordinary_orders is not None:
            observed = order if configured_program(economy, firm) is None else None
            grocer.ordinary_orders = [*grocer.ordinary_orders, observed][-ORDER_WEEKS:]
        if not economy.in_warmup:
            private = sum(float(per_firm_sales.get(shop.firm_id, {}).get("units_sold", 0.0))
                          for shop in _private_grocers(economy))
            grocer.town_sales = [*grocer.town_sales, (private, private + own)][-CONFIG.firms.public_grocer_look_weeks:]


def plan_staff(firm: Any, households: int, *, current: int | None = None, orders: list[float] | None = None) -> Tuple[int, int, int]:
    """Staff the public grocer wants, and the most it takes on and lets go this week."""
    cfg, grocer = CONFIG.firms, firm.public_grocer
    current = len(firm.employees) if current is None else current
    orders = grocer.orders if orders is None else orders
    smallest = max(2, math.ceil(households / cfg.public_grocer_households_per_place))
    step = math.ceil(cfg.public_grocer_weekly_change * current)
    if grocer.fallback:
        return smallest, max(5, step), current
    weekly_orders = sum(orders) / max(1, len(orders))
    wanted = firm._workers_for_sales(cfg.public_grocer_spare_staff * weekly_orders)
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
        grocer = firm.public_grocer
        if grocer is None:
            continue
        program = configured_program(economy, firm)
        if program is not None or grocer.expansion_claims:
            settle_program_pay(economy, firm, frozen_wages, program)
            continue
        if not grocer.covered:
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
        week = getattr(economy, "government_food_week", None)
        if week:
            week["ordinary_support"] += town_hall
            week["recovered_wages"] += total


def configured_program(economy: Any, firm: Any) -> dict | None:
    program = getattr(economy.government, "public_grocer", None)
    return program if program is not None and is_public_grocer(economy, firm) else None


def plan_program_staff(economy: Any, firm: Any, plan: dict, program: dict) -> None:
    """Set headcount from gross output and retain ordinary jobs before program jobs."""
    grocer = firm.public_grocer
    current = len(firm.employees)
    ordinary_layoffs = plan["planned_layoffs_ids"]
    if grocer.ordinary_entitlement is None:
        if grocer.ordinary_orders is None:
            grocer.ordinary_orders = list(grocer.orders)
        if economy.in_warmup:
            ordinary_next = current + plan["planned_hires_count"]
            ordinary_layoffs = ()
        else:
            orders = [order for order in grocer.ordinary_orders if order is not None]
            ordinary, hire_limit, fire_limit = plan_staff(firm, len(economy.households), orders=orders)
            ordinary_next = max(current - fire_limit, min(ordinary, current + hire_limit))
        grocer.ordinary_entitlement = ordinary_next
        leaving = set(ordinary_layoffs)
        incumbents = sorted(firm.employees, key=lambda hid: hid in leaving)
        grocer.protected_workers = set(incumbents[:ordinary_next])
    elif grocer.fallback or (grocer.program_was_in_warmup and not economy.in_warmup):
        protected = [hid for hid in firm.employees if hid in grocer.protected_workers]
        ordinary, hires, fires = plan_staff(firm, len(economy.households), current=len(protected), orders=[])
        entitlement = max(len(protected) - fires, min(ordinary, len(protected) + hires))
        grocer.ordinary_entitlement = min(grocer.ordinary_entitlement, entitlement)
        grocer.protected_workers = set(protected[:grocer.ordinary_entitlement])

    grocer.program_was_in_warmup = economy.in_warmup
    _, hire_limit, fire_limit = plan_staff(firm, len(economy.households))
    target = min(program["weekly_units"], firm.production_capacity_units)
    desired = max(grocer.ordinary_entitlement, firm._workers_for_sales(target))
    # Warmup staffing still honors the ordinary opening labor plan.
    if economy.in_warmup:
        hire_limit = max(hire_limit, plan["planned_hires_count"])
    leaving = sorted(firm.employees, key=lambda hid: hid in grocer.protected_workers)
    leaving = leaving[:min(fire_limit, max(0, current - desired))]
    hires = min(hire_limit, max(0, desired - current))
    plan.update(planned_hires_count=hires, planned_layoffs_ids=leaving,
                planned_production_units=target, public_desired_staff=desired)
    firm.planned_hires_count = firm.last_tick_planned_hires = hires
    firm.planned_layoffs_ids = leaving


@dataclass
class CurrentPayroll:
    paid: dict[int, float]
    expansion_workers: set[int]
    ordinary_support: float
    expansion_support: float
    shop_cash_left: float


def allocate_current_pay(due: dict[int, float], protected: set[int], cash: float, treasury: float,
                         covered: bool, budget: float) -> CurrentPayroll:
    """Quote current payroll once in protected, then expansion order."""
    ordinary = {hid: wage for hid, wage in due.items() if hid in protected}
    expansion = {hid: wage for hid, wage in due.items() if hid not in protected}
    ordinary_due, expansion_due = math.fsum(ordinary.values()), math.fsum(expansion.values())
    own_ordinary = min(cash, ordinary_due)
    cash -= own_ordinary
    ordinary_support = min(treasury, ordinary_due - own_ordinary) if covered else 0.0
    own_expansion = min(cash, expansion_due)
    cash -= own_expansion
    expansion_support = min(budget, treasury - ordinary_support, expansion_due - own_expansion)
    return CurrentPayroll(
        {**proportional(ordinary, own_ordinary + ordinary_support),
         **proportional(expansion, own_expansion + expansion_support)},
        set(expansion), ordinary_support, expansion_support, cash,
    )


def fund_program_vacancies(economy: Any, firm: Any, plan: dict, program: dict, offer: float) -> None:
    requested = plan["planned_hires_count"]
    if not requested:
        return
    grocer = firm.public_grocer
    leaving = set(plan["planned_layoffs_ids"])
    retained = {hid: firm.actual_wages.get(hid, firm.wage_offer) for hid in firm.employees if hid not in leaving}
    protected = grocer.protected_workers.intersection(retained)
    cash = max(0.0, firm.cash_balance)
    treasury = economy._payment_free_treasury_cash()
    cost = max(1.0, offer * (1 + firm._expected_skill_premium()))
    ordinary_open = min(requested, max(0, grocer.ordinary_entitlement - len(protected)))
    # Reserve current contracts before making new ones, including unfunded contracts.
    ordinary_due = math.fsum(retained[hid] for hid in protected)
    expansion_due = math.fsum(retained[hid] for hid in retained if hid not in protected)
    current = allocate_current_pay(retained, protected, cash, treasury, grocer.covered, program["weekly_budget"])
    cash = current.shop_cash_left
    treasury -= current.ordinary_support + current.expansion_support
    budget = program["weekly_budget"] - current.expansion_support
    ordinary_money = cash + (treasury if grocer.covered else 0.0)
    ordinary = min(ordinary_open, int(ordinary_money / cost))
    if economy.in_warmup:
        ordinary = ordinary_open
    ordinary_spend = ordinary * cost
    treasury = max(0.0, treasury - max(0.0, ordinary_spend - cash))
    cash = max(0.0, cash - ordinary_spend)
    unpaid = ordinary_due + expansion_due - math.fsum(current.paid.values())
    extra = 0
    if ordinary == ordinary_open and unpaid <= MONEY_EPS:
        extra = min(requested - ordinary, int((cash + min(treasury, budget)) / cost))
    hires = ordinary + extra
    plan["public_hiring_limited"] = plan.get("public_hiring_limited", False) or hires < requested
    plan["planned_hires_count"] = firm.planned_hires_count = firm.last_tick_planned_hires = hires


def assign_protected_jobs(firm: Any, hired: list[int]) -> None:
    grocer = firm.public_grocer
    employees = set(firm.employees)
    grocer.protected_workers.intersection_update(employees)
    vacancies = max(0, grocer.ordinary_entitlement - len(grocer.protected_workers))
    new_workers = [hid for hid in hired if hid in employees and hid not in grocer.protected_workers]
    grocer.protected_workers.update(new_workers[:vacancies])


def quote_program_pay(economy: Any, firm: Any, frozen_wages: dict[int, float],
                      program: dict | None) -> CurrentPayroll:
    due = {hid: frozen_wages.get(hid, 0.0) for hid in firm.employees}
    protected = firm.public_grocer.protected_workers if program is not None else set(due)
    return allocate_current_pay(
        due, protected, max(0.0, firm.cash_balance), economy._payment_free_treasury_cash(),
        firm.public_grocer.covered, program["weekly_budget"] if program is not None else 0.0,
    )


@dataclass
class ProgramPay:
    current: CurrentPayroll
    arrears: dict[int, float]
    expansion_remaining: dict[int, float]


def settle_program_pay(economy: Any, firm: Any, frozen_wages: dict[int, float], program: dict | None) -> None:
    grocer = firm.public_grocer
    current = quote_program_pay(economy, firm, frozen_wages, program)
    production = economy.payment_book.public_production_pay.get(firm.firm_id)
    if production is not None and production != current:
        raise ValueError("Public grocer payroll changed between production and settlement")
    claims = {hid: value for (fid, hid), value in economy.payment_state["wage_claims"].items()
              if fid == firm.firm_id}
    ordinary = {hid: due - grocer.expansion_claims.get(hid, 0.0) for hid, due in claims.items()}
    expansion = {hid: grocer.expansion_claims[hid] for hid in claims if hid in grocer.expansion_claims}
    own = proportional(claims, current.shop_cash_left)
    ordinary_left, expansion_left = {}, {}
    for hid, due in claims.items():
        # Repay the two sources in their share of this worker's existing claim.
        fraction = max(0.0, 1.0 - own.get(hid, 0.0) / due) if due > MONEY_EPS else 0.0
        ordinary_left[hid] = ordinary[hid] * fraction
        expansion_left[hid] = expansion.get(hid, 0.0) * fraction
    treasury = max(0.0, economy._payment_free_treasury_cash()
                   - current.ordinary_support - current.expansion_support)
    incumbent = set(firm.employees)
    eligible_ordinary = {hid: due for hid, due in ordinary_left.items() if hid in incumbent}
    ordinary_paid = proportional(eligible_ordinary, treasury if grocer.covered else 0.0)
    ordinary_grant = math.fsum(ordinary_paid.values())
    budget = program["weekly_budget"] - current.expansion_support if program is not None else 0.0
    eligible_expansion = {hid: due for hid, due in expansion_left.items() if hid in incumbent}
    expansion_paid = proportional(eligible_expansion, min(budget, max(0.0, treasury - ordinary_grant)))
    expansion_grant = math.fsum(expansion_paid.values())
    arrears = {hid: own.get(hid, 0.0) + ordinary_paid.get(hid, 0.0) + expansion_paid.get(hid, 0.0)
               for hid in claims}
    expansion_remaining = {hid: due - expansion_paid.get(hid, 0.0)
                           for hid, due in expansion_left.items() if due > MONEY_EPS}
    ordinary_support = current.ordinary_support + ordinary_grant
    expansion_support = current.expansion_support + expansion_grant
    town_hall = ordinary_support + expansion_support
    economy.government.cash_balance -= town_hall
    firm.cash_balance += town_hall
    economy.last_tick_gov_public_grocer_pay += town_hall
    economy.payment_book.public_program_pay[firm.firm_id] = ProgramPay(current, arrears, expansion_remaining)
    week = getattr(economy, "government_food_week", None)
    if week:
        week["ordinary_support"] += ordinary_support
        week["expansion_support"] += expansion_support


def forecast_ordinary_public_payroll(economy: Any, program: dict | None) -> float:
    """Next week's nominal ordinary payroll and eligible claims, net of shop cash.

    The caller deducts this need after earlier fiscal reservations. A candidate
    expansion budget is separate. No hiring, future sales or revenue is assumed.
    """
    total = 0.0
    for firm in economy.firms:
        if not is_public_grocer(economy, firm) or firm.public_grocer is None:
            continue
        grocer = firm.public_grocer
        if not grocer.covered and len(grocer.town_sales) < CONFIG.firms.public_grocer_look_weeks:
            continue
        if program is not None and grocer.ordinary_entitlement is not None:
            workers = [hid for hid in firm.employees if hid in grocer.protected_workers]
        elif program is not None:
            observed = grocer.orders if grocer.ordinary_orders is None else grocer.ordinary_orders
            orders = [order for order in observed if order is not None]
            wanted, _, fires = plan_staff(firm, len(economy.households), orders=orders)
            dropping = min(fires, max(0, len(firm.employees) - wanted))
            workers = firm.employees[dropping:]
        else:
            workers = firm.employees
        wages = math.fsum(firm.actual_wages.get(hid, firm.wage_offer) for hid in workers)
        claims = economy.payment_state["wage_claims"]
        prior = math.fsum(max(0.0, claims.get((firm.firm_id, hid), 0.0) - grocer.expansion_claims.get(hid, 0.0))
                          for hid in firm.employees)
        total += max(0.0, wages + prior - max(0.0, firm.cash_balance))
    return total
