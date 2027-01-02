"""Workers leave a shop that does not pay them (``households.quit_when_unpaid``)."""

import contextlib
import io
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from config import CONFIG, clone_config, use_config
from frame_events import TickEventCollector
from payment_payroll import enforce_private_payroll, leave_unpaid_jobs
from payments import PaymentBook
from sim_setup import build_economy_from_setup

LOW, HIGH = CONFIG.households.frugality_range


def _shop(factory, streaks, *, weeks_after_warmup=50, sequence="income_first", moved=(), let_go=(), **person):
    people = [factory.household(household_id=i, employer_id=9, wage=36.0, frugality=LOW, **person) for i in streaks]
    shop = factory.firm(firm_id=9, employees=list(streaks), actual_wages={i: 36.0 for i in streaks})
    eco = factory.economy(households=people, firms=[shop], government=factory.government())
    eco.payment_sequence, eco.in_warmup = sequence, weeks_after_warmup < 0
    eco.current_tick = eco.warmup_ticks + weeks_after_warmup
    eco.payment_state["unpaid_streaks"] = dict(streaks)
    outcomes = {i: {"employer_id": 9, "wage": 36.0, "employer_category": "Food"} for i in streaks}
    for i in moved:
        outcomes[i] = {"employer_id": 8, "wage": 50.0, "employer_category": "Food"}
    firms = {9: {"hired_households_ids": [], "confirmed_layoffs_ids": list(let_go)}}
    leave_unpaid_jobs(eco, firms, outcomes)
    assert firms[9]["confirmed_layoffs_ids"].count(1) <= 1
    shop.apply_labor_outcome(firms[9])
    return eco, shop, outcomes


def test_on_by_default():
    assert clone_config().households.quit_when_unpaid is True


def test_a_worker_leaves_once_they_have_waited_long_enough(factory):
    eco, shop, outcomes = _shop(factory, {1: 1, 2: 2})
    assert shop.employees == [1] and list(shop.actual_wages) == [1]
    assert eco.payment_state["unpaid_streaks"] == {1: 1}
    assert outcomes[2]["employer_id"] is None and outcomes[1]["employer_id"] == 9
    assert [(e["household_id"], e["event_type"], e["reason_code"]) for e in eco.last_labor_events] == [(2, "layoff", "unpaid")]


def test_patient_workers_wait_longer(factory):
    shortest, longest = CONFIG.households.unpaid_weeks_range
    assert _shop(factory, {1: longest - 1})[1].employees == []
    people = {weeks: factory.household(household_id=1, employer_id=9, wage=36.0, frugality=HIGH) for weeks in (longest - 1, longest)}
    for weeks, person in people.items():
        shop = factory.firm(firm_id=9, employees=[1], actual_wages={1: 36.0})
        eco = factory.economy(households=[person], firms=[shop], government=factory.government())
        eco.payment_sequence, eco.in_warmup, eco.current_tick = "income_first", False, eco.warmup_ticks + 50
        eco.payment_state["unpaid_streaks"] = {1: weeks}
        outcomes = {1: {"employer_id": 9, "wage": 36.0, "employer_category": "Food"}}
        leave_unpaid_jobs(eco, {9: {"confirmed_layoffs_ids": []}}, outcomes)
        assert outcomes[1]["employer_id"] == (9 if weeks < longest else None)


@pytest.mark.parametrize("case", [
    {"weeks_after_warmup": -1}, {"weeks_after_warmup": 1}, {"sequence": "income_late"},
    {"medical_training_status": "doctor"}, {"medical_training_status": "resident"},
])
def test_who_stays(factory, case):
    assert _shop(factory, {1: 9}, **case)[1].employees == [1]


def test_a_new_job_starts_a_new_count(factory):
    eco, _, outcomes = _shop(factory, {1: 5}, moved=(1,))
    assert outcomes[1]["employer_id"] == 8
    assert eco.payment_state["unpaid_streaks"] == {} and eco.last_labor_events == []


@pytest.mark.parametrize("weeks, back", [(1, True), (2, False)])
def test_when_a_better_job_falls_through_only_those_still_willing_to_wait_go_back(factory, weeks, back):
    person = factory.household(household_id=1, employer_id=9, wage=36.0, frugality=LOW)
    old = factory.firm(firm_id=9, category="Food", is_baseline=False, employees=[1], actual_wages={1: 36.0}, cash_balance=1000.0)
    new = factory.firm(firm_id=8, category="Food", is_baseline=False, cash_balance=0.0)
    eco = factory.economy(households=[person], firms=[new, old], government=factory.government())
    eco.payment_sequence, eco.in_warmup, eco.current_tick, eco.bank = "income_first", False, eco.warmup_ticks + 50, None
    eco.payment_state["unpaid_streaks"], eco.payment_book = {1: weeks}, PaymentBook(eco)
    eco._left_for_better_job = {1: (9, 36.0, 50.0)}
    outcomes = {1: {"employer_id": 8, "wage": 50.0, "employer_category": "Food"}}
    firms = {8: {"hired_households_ids": [1], "confirmed_layoffs_ids": [], "actual_wages": {1: 50.0}},
             9: {"hired_households_ids": [], "confirmed_layoffs_ids": [1], "actual_wages": {}}}
    leave_unpaid_jobs(eco, firms, outcomes)
    for firm in (new, old):
        firm.apply_labor_outcome(firms[firm.firm_id])
    person.employer_id, person.wage = 8, 50.0
    enforce_private_payroll(eco, firms, outcomes)
    assert new.employees == [] and old.employees == ([1] if back else [])
    assert person.employer_id == (9 if back else None)
    assert eco.payment_state["unpaid_streaks"] == ({1: weeks} if back else {})


def test_someone_already_being_let_go_is_not_counted_twice(factory):
    eco, shop, _ = _shop(factory, {1: 5}, let_go=(1,))
    assert shop.employees == [] and eco.last_labor_events == []


@pytest.mark.parametrize("fix_switchers", [True, False])
@pytest.mark.parametrize("category", ["Food", "Housing"])
def test_nobody_changes_job_to_a_shop_that_owes_wages(factory, category, fix_switchers):
    cfg = clone_config()
    cfg.labor_market.fix_switcher_vacancies = fix_switchers
    with use_config(cfg):
        mover = factory.household(household_id=1, employer_id=9, wage=20.0)
        shop = factory.firm(firm_id=8, category=category, is_baseline=False, sees_job_changers=True)
        old = factory.firm(firm_id=9, category="Services", employees=[1])
        eco = factory.economy(households=[mover], firms=[shop, old], government=factory.government())
        eco.payment_sequence, eco.in_warmup = "income_first", False
        for owed in (10.0, 0.0):
            shop.payment_wage_arrears = owed
            plans = {f: {"planned_hires_count": 0, "planned_layoffs_ids": []} for f in (8, 9)}
            labor = {1: {"searching_for_job": True, "reservation_wage": 1.0, "skills_level": 0.5, "medical_only": False,
                         "job_switching": True}}
            hired = eco._match_labor_fast(plans, {f: {"wage_offer_next": 40.0} for f in (8, 9)}, labor)[0][8]
            assert hired["hired_households_ids"] == ([] if owed else [1])


def test_a_services_project_gets_no_extra_opening_while_wages_are_owed(factory):
    with use_config(clone_config()):
        shop = factory.firm(firm_id=8, category="Services")
        eco = factory.economy(households=[factory.household()], firms=[shop], government=factory.government())
        eco.payment_sequence, eco.in_warmup = "income_first", False
        eco.config.payment_services_project_enabled = True
        seen = []
        eco._run_labor_matching = lambda production, wages, plans: (seen.append(production[8]["planned_hires_count"]), ({}, {}))[1]
        for owed in (10.0, 0.0):
            shop.payment_wage_arrears = owed
            eco.payment_state["services_project"] = {"status": "authorized", "work_tick": eco.current_tick, "firm_id": 8}
            eco._phase_labor_matching(SimpleNamespace(payment_arm=True, firm_production_plans={8: {"planned_hires_count": 0}},
                                                      firm_wage_plans={}, household_labor_plans={}))
    assert seen == [0, 1]


def _town(quit_rule, sequence="income_first", weeks=40):
    cfg = clone_config()
    cfg.households.quit_when_unpaid = quit_rule
    setup = SimpleNamespace(num_households=200, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    longest_wait, left = 0, []
    # Otherwise town hall would pay the staff this town leaves unpaid.
    no_town_hall_pay = patch("economy.review_public_grocer", lambda economy: None)
    with use_config(cfg), no_town_hall_pay, contextlib.redirect_stdout(io.StringIO()):
        eco, _ = build_economy_from_setup(setup, 7)
        for _ in range(weeks):
            owing = {f.firm_id for f in eco.firms if f.payment_wage_arrears > 0.01}
            worked = {h.household_id: h.category_experience.get("Food", 0) for h in eco.households}
            eco.step()
            for event in eco.last_labor_events:
                if event.get("reason_code") == "unpaid":
                    hid, person = event["household_id"], eco.household_lookup[event["household_id"]]
                    assert person.employer_id is None and hid not in eco.firm_lookup[event["firm_id"]].employees
                    left.append((eco.payment_state["wage_claims"].get((event["firm_id"], hid), 0.0),
                                 person.category_experience.get("Food", 0) - worked[hid], person.unemployment_duration))
            if not eco.in_warmup:
                if quit_rule and sequence == "income_first" and eco.current_tick > eco.warmup_ticks + 1:
                    assert not any(e["event_type"] == "hire" and e["firm_id"] in owing for e in eco.last_labor_events)
                longest_wait = max([longest_wait] + [
                    streak for hid, streak in eco.payment_state["unpaid_streaks"].items()
                    if eco.household_lookup[hid].medical_training_status not in {"resident", "doctor"}
                    and eco.current_tick > eco.warmup_ticks + 8])
    return eco, longest_wait, left


def test_nobody_works_unpaid_for_long_and_what_they_are_owed_stays_owed():
    waited, left = _town(True)[1:]
    assert waited <= CONFIG.households.unpaid_weeks_range[1]
    assert _town(False)[1] > 2 * waited
    assert len(left) > 20
    for owed, food_weeks, weeks_out in left:
        assert owed > 0.0
        assert food_weeks == 0 and weeks_out == 1  # no credit for a week they did not work


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_untouched(sequence):
    cash = [[round(h.cash_balance, 6) for h in _town(on, sequence)[0].households] for on in (True, False)]
    assert cash[0] == cash[1]


def test_the_town_story_says_why_they_left(factory):
    eco, _, _ = _shop(factory, {1: 9})
    fired = {**eco.last_labor_events[0], "household_id": 2, "reason_code": "payroll_unfunded"}
    eco.last_labor_events.append(fired)
    collector = TickEventCollector()
    collector.reset(eco)
    events, counts = collector.collect(economy=eco, tick=1, tracked_household_ids={1, 2}, policy_changes=())
    assert [(e["householdId"], e["type"], e["text"]) for e in events] == [(1, "laid_off", "unpaid"), (2, "laid_off", None)]
    assert counts["laidOff"] == 2
