"""Workers leave a shop that does not pay them (``households.quit_when_unpaid``)."""

import contextlib
import io
from types import SimpleNamespace

import pytest

from config import CONFIG, clone_config, use_config
from frame_events import TickEventCollector
from payment_payroll import leave_unpaid_jobs
from sim_setup import build_economy_from_setup

LOW, HIGH = CONFIG.households.frugality_range


def _shop(factory, streaks, *, weeks_after_warmup=50, sequence="income_first", hired=(), **person):
    people = [factory.household(household_id=i, employer_id=9, wage=36.0, frugality=LOW, **person) for i in streaks]
    shop = factory.firm(firm_id=9, employees=list(streaks), actual_wages={i: 36.0 for i in streaks})
    eco = factory.economy(households=people, firms=[shop], government=factory.government())
    eco.payment_sequence, eco.in_warmup = sequence, weeks_after_warmup < 0
    eco.current_tick = eco.warmup_ticks + weeks_after_warmup
    eco.payment_state["unpaid_streaks"] = dict(streaks)
    outcomes = {i: {"employer_id": 9, "wage": 36.0, "employer_category": "Food"} for i in streaks}
    leave_unpaid_jobs(eco, {9: {"hired_households_ids": list(hired)}}, outcomes)
    return eco, shop, outcomes


def test_on_by_default():
    assert clone_config().households.quit_when_unpaid is True


def test_a_worker_leaves_once_they_have_waited_long_enough(factory):
    eco, shop, outcomes = _shop(factory, {1: 1, 2: 2})
    assert shop.employees == [1] and list(shop.actual_wages) == [1]
    assert eco.household_lookup[2].employer_id is None and eco.household_lookup[2].wage == 0.0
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
        leave_unpaid_jobs(eco, {9: {}}, {})
        assert shop.employees == ([1] if weeks < longest else [])


@pytest.mark.parametrize("case", [
    {"weeks_after_warmup": -1}, {"weeks_after_warmup": 1}, {"sequence": "income_late"}, {"hired": (1,)},
    {"medical_training_status": "doctor"}, {"medical_training_status": "resident"},
])
def test_who_stays(factory, case):
    assert _shop(factory, {1: 9}, **case)[1].employees == [1]


def _town(quit_rule, sequence="income_first", weeks=40):
    cfg = clone_config()
    cfg.households.quit_when_unpaid = quit_rule
    setup = SimpleNamespace(num_households=200, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    longest_wait = 0
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        eco, _ = build_economy_from_setup(setup, 7)
        for _ in range(weeks):
            owing = {f.firm_id for f in eco.firms if f.payment_wage_arrears > 0.01}
            eco.step()
            if not eco.in_warmup:
                if quit_rule and sequence == "income_first" and eco.current_tick > eco.warmup_ticks + 1:
                    assert not any(e["event_type"] == "hire" and e["firm_id"] in owing for e in eco.last_labor_events)
                longest_wait = max([longest_wait] + [
                    streak for hid, streak in eco.payment_state["unpaid_streaks"].items()
                    if eco.household_lookup[hid].medical_training_status not in {"resident", "doctor"}
                    and eco.current_tick > eco.warmup_ticks + 8])
    return eco, longest_wait


def test_nobody_works_unpaid_for_long_and_what_they_are_owed_stays_owed():
    eco, waited = _town(True)
    assert waited <= CONFIG.households.unpaid_weeks_range[1]
    assert _town(False)[1] > 2 * waited
    left = [hid for (_, hid), owed in eco.payment_state["wage_claims"].items()
            if owed > 0 and eco.household_lookup[hid].employer_id is None]
    assert left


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
