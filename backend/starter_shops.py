"""The public grocer steps back once private grocers sell the food.

It opens the town, so it starts out large. After warm-up it keeps the people
its orders call for. Once private shops sell most of the food it shrinks to a
handful of people, and it grows again if those shops fail. From its first look
at the trade on, town hall pays the part of its wages that its own sales cannot.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field, replace
from statistics import median
from typing import Any, Callable, Dict, List, Tuple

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


def _private_share_review(economy: Any, grocer: PublicGrocer) -> bool | None:
    cfg = CONFIG.firms
    if len(grocer.town_sales) < cfg.public_grocer_look_weeks:
        return None
    private = sum(week[0] for week in grocer.town_sales)
    sold = sum(week[1] for week in grocer.town_sales)
    needed = cfg.public_grocer_return_share if grocer.fallback else cfg.public_grocer_step_back_share
    open_shops = any(shop.employees or shop.inventory_units > 0.0 for shop in _private_grocers(economy))
    return open_shops and sold > 0.0 and private >= needed * sold


def review_public_grocer(economy: Any) -> None:
    """Start of the week: decide whether private shops still cover the need."""
    if economy.payment_sequence != "income_first":
        return
    for firm in economy.firms:
        if not is_public_grocer(economy, firm):
            continue
        if firm.public_grocer is None:
            firm.public_grocer = PublicGrocer()
        grocer = firm.public_grocer
        stays_back = _private_share_review(economy, grocer)
        if stays_back is None:
            continue
        grocer.covered = True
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


def _ordinary_minimum(households: int) -> int:
    return max(2, math.ceil(households / CONFIG.firms.public_grocer_households_per_place))


def plan_staff(firm: Any, households: int, *, current: int | None = None,
               orders: list[float] | None = None, grocer: PublicGrocer | None = None) -> Tuple[int, int, int]:
    """Staff the public grocer wants, and the most it takes on and lets go this week."""
    cfg = CONFIG.firms
    grocer = firm.public_grocer if grocer is None else grocer
    current = len(firm.employees) if current is None else current
    if orders is None:
        orders = grocer.orders if grocer.ordinary_orders is None else [
            order for order in grocer.ordinary_orders if order is not None
        ]
    smallest = _ordinary_minimum(households)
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
        if program is not None or has_expansion_payroll(firm):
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


def has_expansion_payroll(firm: Any) -> bool:
    grocer = firm.public_grocer
    return grocer is not None and (
        bool(grocer.expansion_claims) or (
            grocer.ordinary_entitlement is not None
            and any(hid not in grocer.protected_workers for hid in firm.employees)
        )
    )


def _update_ordinary_jobs(firm: Any, grocer: PublicGrocer, households: int,
                          in_warmup: bool, ordinary_hires: int = 0) -> None:
    current = len(firm.employees)
    if grocer.ordinary_entitlement is None:
        if grocer.ordinary_orders is None:
            grocer.ordinary_orders = list(grocer.orders)
        if in_warmup:
            ordinary_next = current + ordinary_hires
            incumbents = firm.employees
        else:
            ordinary, hire_limit, fire_limit = plan_staff(firm, households, grocer=grocer)
            ordinary_next = max(current - fire_limit, min(ordinary, current + hire_limit))
            incumbents = firm.employees[max(0, current - ordinary_next):]
        grocer.ordinary_entitlement = ordinary_next
        grocer.protected_workers = set(incumbents[:ordinary_next])
    elif grocer.covered or (grocer.program_was_in_warmup and not in_warmup):
        protected = [hid for hid in firm.employees if hid in grocer.protected_workers]
        if grocer.fallback or (grocer.program_was_in_warmup and not in_warmup):
            ordinary, hires, fires = plan_staff(firm, households, current=len(protected), orders=[], grocer=grocer)
            entitlement = max(len(protected) - fires, min(ordinary, len(protected) + hires))
            grocer.ordinary_entitlement = min(grocer.ordinary_entitlement, entitlement)
        if grocer.covered:
            _, hires, _ = plan_staff(firm, households, current=len(protected), grocer=grocer)
            floor = min(_ordinary_minimum(households), len(protected) + hires)
            grocer.ordinary_entitlement = max(grocer.ordinary_entitlement, floor)
        grocer.protected_workers = set(protected[:grocer.ordinary_entitlement])
    grocer.program_was_in_warmup = in_warmup


def _expansion_first(firm: Any, grocer: PublicGrocer, count: int) -> list[int]:
    leaving = sorted(firm.employees, key=lambda hid: hid in grocer.protected_workers)
    return leaving[:count]


def plan_program_staff(economy: Any, firm: Any, plan: dict, program: dict) -> None:
    """Set headcount from gross output and retain ordinary jobs before program jobs."""
    grocer = firm.public_grocer
    households = len(economy.households)
    current = len(firm.employees)
    ordinary_hires = plan["planned_hires_count"]
    _update_ordinary_jobs(firm, grocer, households, economy.in_warmup, ordinary_hires)
    _, hire_limit, fire_limit = plan_staff(firm, households)
    target = min(program["weekly_units"], firm.production_capacity_units)
    desired = max(grocer.ordinary_entitlement, firm._workers_for_sales(target))
    if economy.in_warmup:
        hire_limit = max(hire_limit, ordinary_hires)
    leaving = _expansion_first(firm, grocer, min(fire_limit, max(0, current - desired)))
    hires = min(hire_limit, max(0, desired - current))
    plan.update(planned_hires_count=hires, planned_layoffs_ids=leaving,
                planned_production_units=target, public_desired_staff=desired)
    firm.planned_hires_count = firm.last_tick_planned_hires = hires
    firm.planned_layoffs_ids = leaving


def plan_repeal_staff(economy: Any, firm: Any, plan: dict) -> None:
    grocer = firm.public_grocer
    if not has_expansion_payroll(firm):
        grocer.ordinary_entitlement = None
        grocer.protected_workers.clear()
        grocer.program_was_in_warmup = False
        return
    leaving = _expansion_first(firm, grocer, len(plan["planned_layoffs_ids"]))
    plan["planned_layoffs_ids"] = firm.planned_layoffs_ids = leaving
    protected = grocer.protected_workers.intersection(firm.employees)
    retained = len(protected.difference(leaving))
    entitlement = grocer.ordinary_entitlement - (len(protected) - retained)
    if not economy.in_warmup:
        households = len(economy.households)
        wanted, hires, _ = plan_staff(firm, households, current=len(protected))
        entitlement = min(entitlement, max(retained, wanted))
        if grocer.covered:
            entitlement = max(entitlement, min(_ordinary_minimum(households), len(protected) + hires))
    # Ordinary demand can open new jobs again after repeal. Existing extra contracts keep their source.
    grocer.ordinary_entitlement = max(entitlement, retained + plan["planned_hires_count"])
    grocer.program_was_in_warmup = economy.in_warmup


@dataclass
class CurrentPayroll:
    paid: dict[int, float]
    expansion_workers: set[int]
    ordinary_support: float
    expansion_support: float
    shop_cash_left: float


@dataclass
class PayrollFunding:
    ordinary_paid: float
    expansion_paid: float
    ordinary_support: float
    expansion_support: float
    shop_cash_left: float


def _fund_current_pay(ordinary: float, expansion: float, cash: float, treasury: float,
                      covered: bool, budget: float) -> PayrollFunding:
    own_ordinary = min(cash, ordinary)
    cash -= own_ordinary
    ordinary_support = min(treasury, ordinary - own_ordinary) if covered else 0.0
    own_expansion = min(cash, expansion)
    cash -= own_expansion
    expansion_support = min(budget, treasury - ordinary_support, expansion - own_expansion)
    return PayrollFunding(own_ordinary + ordinary_support, own_expansion + expansion_support,
                          ordinary_support, expansion_support, cash)


def allocate_current_pay(due: dict[int, float], protected: set[int], cash: float, treasury: float,
                         covered: bool, budget: float) -> CurrentPayroll:
    """Quote current payroll once in protected, then expansion order."""
    ordinary = {hid: wage for hid, wage in due.items() if hid in protected}
    expansion = {hid: wage for hid, wage in due.items() if hid not in protected}
    funding = _fund_current_pay(math.fsum(ordinary.values()), math.fsum(expansion.values()),
                                cash, treasury, covered, budget)
    return CurrentPayroll(
        {**proportional(ordinary, funding.ordinary_paid), **proportional(expansion, funding.expansion_paid)},
        set(expansion), funding.ordinary_support, funding.expansion_support, funding.shop_cash_left,
    )


def _largest_funded_count(limit: int, affordable: Callable[[int], bool]) -> int:
    low, high = 0, limit
    while low < high:
        count = (low + high + 1) // 2
        if affordable(count):
            low = count
        else:
            high = count - 1
    return low


def _retained_payroll(firm: Any, leaving: set[int], minimum_wage: float, incumbent_offer: float) -> dict[int, float]:
    # Labor outcomes apply the current offer before the next hire offer takes effect.
    floor = incumbent_offer
    if firm.distress_wage_cut_state == 2:
        floor = min(floor, max(CONFIG.firms.minimum_wage_floor, minimum_wage))
    return {
        hid: max(firm.actual_wages.get(hid, incumbent_offer), floor)
        for hid in firm.employees if hid not in leaving
    }


def fund_program_vacancies(economy: Any, firm: Any, plan: dict, program: dict | None, offer: float) -> None:
    requested = plan["planned_hires_count"]
    if not requested:
        return
    grocer = firm.public_grocer
    leaving = set(plan["planned_layoffs_ids"])
    retained = _retained_payroll(firm, leaving, economy.government.get_minimum_wage(), firm.wage_offer)
    protected = grocer.protected_workers.intersection(retained)
    cash = max(0.0, firm.cash_balance)
    treasury = economy._payment_free_treasury_cash()
    cost = max(1.0, offer * (1 + firm._expected_skill_premium()))
    ordinary_open = min(requested, max(0, grocer.ordinary_entitlement - len(protected)))
    budget = program["weekly_budget"] if program is not None else 0.0
    ordinary_due = math.fsum(retained[hid] for hid in protected)
    expansion_due = math.fsum(retained[hid] for hid in retained if hid not in protected)
    current = _fund_current_pay(ordinary_due, expansion_due, cash, treasury, grocer.covered, budget)

    def funds_replacement(count: int) -> bool:
        ordinary = ordinary_due + count * cost
        funding = _fund_current_pay(ordinary, expansion_due, cash, treasury, grocer.covered, budget)
        return (ordinary - funding.ordinary_paid <= MONEY_EPS
                and current.expansion_paid - funding.expansion_paid <= MONEY_EPS)

    ordinary = ordinary_open if economy.in_warmup else _largest_funded_count(ordinary_open, funds_replacement)
    extra = 0
    if program is not None and ordinary == ordinary_open:
        ordinary_total = ordinary_due + ordinary * cost

        def funds_expansion(count: int) -> bool:
            expansion = expansion_due + count * cost
            funding = _fund_current_pay(ordinary_total, expansion, cash, treasury, grocer.covered, budget)
            shortfall = (ordinary_total - funding.ordinary_paid) + (expansion - funding.expansion_paid)
            return shortfall <= MONEY_EPS

        extra = _largest_funded_count(requested - ordinary, funds_expansion)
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
    protected = firm.public_grocer.protected_workers
    return allocate_current_pay(
        due, protected, max(0.0, firm.cash_balance), economy._payment_free_treasury_cash(),
        firm.public_grocer.covered, program["weekly_budget"] if program is not None else 0.0,
    )


@dataclass
class ProgramPay:
    current: CurrentPayroll
    arrears: dict[int, float]
    expansion_remaining: dict[int, float]


def _split_claims(economy: Any, firm: Any, cash: float) -> tuple[dict, dict, dict]:
    claims = {hid: value for (fid, hid), value in economy.payment_state["wage_claims"].items()
              if fid == firm.firm_id}
    own = proportional(claims, cash)
    tags = firm.public_grocer.expansion_claims
    ordinary_left, expansion_left = {}, {}
    for hid, due in claims.items():
        # Repay the two sources in their share of this worker's existing claim.
        fraction = max(0.0, 1.0 - own.get(hid, 0.0) / due) if due > MONEY_EPS else 0.0
        tagged = min(due, tags.get(hid, 0.0))
        ordinary_left[hid] = (due - tagged) * fraction
        expansion_left[hid] = tagged * fraction
    return own, ordinary_left, expansion_left


def settle_program_pay(economy: Any, firm: Any, frozen_wages: dict[int, float], program: dict | None) -> None:
    grocer = firm.public_grocer
    current = quote_program_pay(economy, firm, frozen_wages, program)
    production = economy.payment_book.public_production_pay.get(firm.firm_id)
    if production is not None and production != current:
        raise ValueError("Public grocer payroll changed between production and settlement")
    own, ordinary_left, expansion_left = _split_claims(economy, firm, current.shop_cash_left)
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
               for hid in ordinary_left}
    expansion_remaining = {hid: remaining for hid, due in expansion_left.items()
                           if (remaining := due - expansion_paid.get(hid, 0.0)) > MONEY_EPS}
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


def forecast_ordinary_public_payroll(
    economy: Any, program: dict | None, *, minimum_wage: float | None = None,
) -> float:
    """Next week's nominal ordinary payroll and eligible claims, net of shop cash.

    The caller deducts this need after earlier fiscal reservations. A candidate
    expansion budget is separate. No hiring, future sales or revenue is assumed.
    """
    current_minimum = economy.government.get_minimum_wage()
    minimum_wage = current_minimum if minimum_wage is None else minimum_wage
    total = 0.0
    for firm in economy.firms:
        if not is_public_grocer(economy, firm) or firm.public_grocer is None:
            continue
        grocer = replace(firm.public_grocer)
        fallback = _private_share_review(economy, grocer)
        if fallback is not None:
            if grocer.fallback and not fallback:
                grocer.town_sales = []
            grocer.covered, grocer.fallback = True, fallback
        if not grocer.covered:
            continue
        households = len(economy.households)
        in_warmup = economy.current_tick < economy.warmup_ticks
        wanted, _, fires = plan_staff(firm, households, grocer=grocer)
        separated = program is not None or has_expansion_payroll(firm)
        if program is not None:
            _update_ordinary_jobs(firm, grocer, households, in_warmup)
            target = min(program["weekly_units"], firm.production_capacity_units)
            wanted = max(grocer.ordinary_entitlement, firm._workers_for_sales(target))
        dropping = min(fires, max(0, len(firm.employees) - wanted))
        if program is None and in_warmup:
            dropping = 0
        leaving = set(_expansion_first(firm, grocer, dropping) if separated else firm.employees[:dropping])
        incumbent_offer = firm.wage_offer
        if minimum_wage != current_minimum:
            # Applying a changed minimum-wage policy lifts offers below its floor immediately.
            incumbent_offer = max(incumbent_offer, minimum_wage)
        due = _retained_payroll(firm, leaving, minimum_wage, incumbent_offer)
        cash = firm.cash_balance
        if program is not None or grocer.expansion_claims or (
            separated and any(hid not in grocer.protected_workers for hid in due)
        ):
            ordinary = math.fsum(wage for hid, wage in due.items() if hid in grocer.protected_workers)
            expansion = math.fsum(wage for hid, wage in due.items() if hid not in grocer.protected_workers)
            funding = _fund_current_pay(ordinary, expansion, max(0.0, cash), 0.0, False, 0.0)
            _, ordinary_left, _ = _split_claims(economy, firm, funding.shop_cash_left)
            total += ordinary - funding.ordinary_paid + math.fsum(ordinary_left.get(hid, 0.0) for hid in due)
        else:
            wages = math.fsum(due.values())
            claims = economy.payment_state["wage_claims"]
            prior = math.fsum(claims.get((firm.firm_id, hid), 0.0) for hid in due)
            current_need = max(0.0, wages - cash) if wages > 0.0 else 0.0
            total += current_need + max(0.0, prior - max(0.0, cash - wages))
    return total
