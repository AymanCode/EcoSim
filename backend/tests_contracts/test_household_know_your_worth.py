"""income_first workers judge a job by what it would pay them (``households.know_your_worth``)."""

import contextlib
import io

import pytest

from agents import HouseholdAgent
from config import clone_config, use_config


def _cook(*, wage=44.0, years=5, skill=0.5, threshold=0.15):
    worker = HouseholdAgent(household_id=7, skills_level=skill, age=30, cash_balance=500.0)
    worker.employer_id, worker.wage = 10, wage
    worker.job_search_cooldown, worker.job_switch_threshold = 0, threshold
    worker.category_experience = {"Food": 52 * years}
    return worker


def _plan(worker, posted, *, sequence="income_first", employer_category="Food", **switches):
    cfg = clone_config()
    cfg.payment_sequence = sequence
    for name, value in switches.items():
        setattr(cfg.households, name, value)
    with use_config(cfg):
        return worker.plan_labor_supply(
            mean_posted_wage=40.0, category_posted_wages=posted, employer_category=employer_category)


def test_on_by_default():
    assert clone_config().households.know_your_worth is True


def test_pay_on_offer_adds_skill_and_experience_in_that_trade():
    worker = _cook(years=5, skill=0.5)
    assert worker.pay_on_offer(40.0, "Food") == pytest.approx(40.0 * 1.275)
    assert worker.pay_on_offer(40.0, "Services") == pytest.approx(40.0 * 1.125)
    assert _cook(years=20, skill=1.0).pay_on_offer(40.0, "Food") == pytest.approx(40.0 * 1.55)  # experience tops out


def test_a_worker_goes_for_an_offer_that_looks_lower_but_pays_them_more():
    worker = _cook()
    plan = _plan(worker, {"Food": 41.0})  # would pay 52.3, and 50.6 is enough
    assert plan["job_switching"] is True and plan["searching_for_job"] is True
    assert worker.pay_on_offer(plan["reservation_wage"], "Food") == pytest.approx(44.0 * 1.15)
    assert _plan(worker, {"Food": 41.0}, know_your_worth=False)["job_switching"] is False


def test_a_raise_that_is_too_small_is_not_worth_moving_for():
    worker = _cook()
    before = _plan(worker, {})
    assert _plan(worker, {"Food": 39.0}) == before  # would pay 49.7
    assert before["job_switching"] is False


def test_changing_trade_takes_a_bigger_raise():
    worker = _cook(years=0)  # the same extras in both trades, so only the raise differs
    enough_here = 44.0 * 1.16 / 1.125
    assert _plan(worker, {"Food": enough_here})["job_switching"] is True
    assert _plan(worker, {"Services": enough_here})["job_switching"] is False
    far_better = _plan(worker, {"Services": 44.0 * 1.23 / 1.125})
    assert far_better["job_switching"] is True
    assert worker.pay_on_offer(far_better["reservation_wage"], "Services") == pytest.approx(44.0 * (1 + 1.5 * 0.15))


def test_aims_for_the_trade_that_pays_most_over_what_they_want():
    worker = _cook()
    plan = _plan(worker, {"Food": 41.0, "Services": 80.0})
    assert worker.pay_on_offer(plan["reservation_wage"], "Services") == pytest.approx(44.0 * (1 + 1.5 * 0.15))


def test_housing_and_healthcare_are_not_targets():
    assert _plan(_cook(), {"Housing": 200.0, "Healthcare": 200.0})["job_switching"] is False


@pytest.mark.parametrize("change", [
    {"job_search_cooldown": 5}, {"medical_training_status": "resident"}, {"health": 0.0}, {"employer_id": None},
])
def test_who_does_not_shop_around(change):
    worker = _cook()
    for name, value in change.items():
        setattr(worker, name, value)
    assert _plan(worker, {"Food": 80.0})["job_switching"] is False


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_compare_the_basic_offer_as_before(sequence):
    worker = _cook()
    for posted in ({"Food": 41.0}, {"Food": 60.0}, {"Services": 90.0}):
        on = _plan(worker, posted, sequence=sequence)
        assert on == _plan(worker, posted, sequence=sequence, know_your_worth=False)
    assert _plan(worker, {"Food": 60.0}, sequence=sequence)["job_switching"] is True


def test_live_town_hires_at_exactly_the_pay_a_worker_expects():
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    hires = moves = 0
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        match = economy._run_labor_matching

        def check(plans, wage_plans, household_plans, *args, **kwargs):
            nonlocal hires, moves
            result = match(plans, wage_plans, household_plans, *args, **kwargs)
            for firm_id, outcome in result[0].items():
                trade = economy.firm_lookup[firm_id].good_category
                for household_id, pay in outcome["actual_wages"].items():
                    if household_id not in outcome["hired_households_ids"] or trade in ("Housing", "Healthcare"):
                        continue
                    worker = economy.household_lookup[household_id]
                    hires += 1
                    moves += bool(household_plans[household_id]["job_switching"])
                    assert pay == pytest.approx(worker.pay_on_offer(wage_plans[firm_id]["wage_offer_next"], trade), rel=1e-6)
            return result

        economy._run_labor_matching = check
        for _ in range(80):
            economy.step()
    assert hires > 20 and moves > 0
