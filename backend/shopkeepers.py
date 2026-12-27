"""Running a shop is work, and it can take the place of a day job.

Most people who open a shop keep their job at first. Once the shop has paid them
more than a job would for some weeks in a row, they quit the job. Someone who
only runs a shop does not look for a job, and does again once the shop has paid
them less than an ordinary wage for as long. They keep the shop meanwhile. How
many weeks it takes depends on how careful they are.

Whoever runs a shop is at work, so they get no unemployment benefit, and what the
shop pays them for it is taxed like a wage. A shop that stands empty, without any
staff, is no work: it makes nothing and pays nobody.
"""

from __future__ import annotations

from typing import Any, Dict

from config import CONFIG
from founders import ordinary_offer
from owner_character import between
from payment_payroll import is_private_payroll_firm, leave_job
from second_shops import character_of


def running_a_shop_is_work(economy: Any) -> bool:
    """Whether this town treats its shopkeepers as people at work this week."""
    return not economy.in_warmup and economy._founders_have_reasons()


def note_who_runs_a_shop(economy: Any) -> None:
    """Bring ``runs_firm_id`` up to date. Someone who starts running a shop, or stops, begins a new count."""
    if not running_a_shop_is_work(economy):
        return
    runs: Dict[int, int] = {}
    for firm in economy.firms:
        if firm.ceo_household_id is not None and firm.employees and is_private_payroll_firm(economy, firm):
            runs.setdefault(firm.ceo_household_id, firm.firm_id)
    for person in economy.households:
        firm_id = runs.get(person.household_id)
        if firm_id != person.runs_firm_id:
            person.runs_firm_id, person.shop_pay_streak = firm_id, 0
            if firm_id is None:
                person.manager_pay = person.manager_take_home = 0.0


def weeks_to_be_sure(person: Any, shop: Any) -> int:
    """How many weeks in a row it takes this person to change what they do: more when they are more careful."""
    own = [shop] if person.household_id in shop.owners else []
    return round(between(CONFIG.households.day_job_weeks_range, character_of(person.household_id, own).caution))


def plan_own_work(economy: Any, labor_plans: Dict[int, Dict[str, Any]]) -> None:
    """Let everyone who runs a shop decide whether to quit their job, or to look for one, before anyone is hired.

    ``shop_pay_streak`` counts the weeks in a row the shop paid them more than a
    job would, and below zero the weeks it paid them less.
    """
    keepers = [person for person in economy.households if person.runs_firm_id is not None]
    if not keepers:
        return
    offer = ordinary_offer([firm for firm in economy.firms if is_private_payroll_firm(economy, firm)])
    for person in keepers:
        shop = economy.firm_lookup[person.runs_firm_id]
        if person.medical_training_status in {"resident", "doctor"}:
            continue  # their job is at the clinic
        if person.manager_pay > max(person.wage, offer):
            person.shop_pay_streak = max(person.shop_pay_streak, 0) + 1
        elif person.manager_pay < offer:
            person.shop_pay_streak = min(person.shop_pay_streak, 0) - 1
        else:
            person.shop_pay_streak = 0
        plan, patience = labor_plans[person.household_id], weeks_to_be_sure(person, shop)
        if person.is_employed:
            if person.shop_pay_streak >= patience:
                plan.update(searching_for_job=False, job_switching=False, quits_for_own_shop=True)
        elif person.shop_pay_streak <= -patience:
            plan["reservation_wage"] = min(plan["reservation_wage"], offer)
        else:
            plan["searching_for_job"] = False


def leave_day_jobs(
    economy: Any, labor_plans: Dict[int, Dict[str, Any]], firm_labor_outcomes: dict, household_labor_outcomes: dict,
) -> None:
    """Take whoever quits for their own shop off their employer's books, as part of this week's job changes."""
    for person_id, plan in labor_plans.items():
        if not plan.get("quits_for_own_shop"):
            continue
        person = economy.household_lookup[person_id]
        if household_labor_outcomes[person_id]["employer_id"] == person.employer_id:
            leave_job(economy, person, firm_labor_outcomes, household_labor_outcomes, "runs_own_shop")


def note_manager_pay(economy: Any) -> None:
    """Remember what running a shop paid everyone this week, before and after tax. It is there for next week's shop."""
    if not running_a_shop_is_work(economy):
        return
    paid = economy.payment_book.paid_income
    for person in economy.households:
        row = paid.get(person.household_id)
        gross, tax = (row["ceo"], row["ceo_tax"]) if row is not None else (0.0, 0.0)
        person.manager_pay, person.manager_take_home = gross, gross - tax
