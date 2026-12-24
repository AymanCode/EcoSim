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


def _market(factory, *, trade="Services", offer=39.0, hires=1, cash=10_000.0, old_cash=10_000.0):
    """A cook at firm 1 who looks around, and firm 2 that may take them. Nobody else is looking."""
    cook = factory.household(household_id=1, skills_level=0.5, employer_id=1, wage=50.0)
    cook.category_experience, cook.job_switch_threshold, cook.job_search_cooldown = {"Food": 520}, 0.10, 0
    firms = [
        factory.firm(firm_id=1, good_category="Food", is_baseline=False, employees=[1], actual_wages={1: 50.0},
                     cash_balance=old_cash),
        factory.firm(firm_id=2, good_category=trade, is_baseline=False, employees=[], cash_balance=cash),
    ]
    economy = factory.economy(households=[cook], firms=firms)
    economy.payment_sequence = "income_first"
    production = {fid: {"planned_hires_count": n, "planned_layoffs_ids": []} for fid, n in ((1, 0), (2, hires))}
    wages = {1: {"wage_offer_next": 30.0}, 2: {"wage_offer_next": offer}}
    return economy, cook, production, wages


def _match(economy, cook, production, wages, ask, **switches):
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    for name, value in switches.items():
        setattr(cfg.households, name, value)
    plans = {1: {"household_id": 1, "skills_level": 0.5, "reservation_wage": ask, "searching_for_job": True,
                 "job_switching": True, "medical_only": False}}
    with use_config(cfg):
        firm_outcomes, household_outcomes = economy._run_labor_matching(production, wages, plans)
        economy._settle_job_changes(production, plans, firm_outcomes, household_outcomes)
    return firm_outcomes, household_outcomes


def test_turns_down_a_job_in_another_trade_that_pays_less_than_they_wanted(factory):
    economy, cook, production, wages = _market(factory, offer=39.0)
    ask = 50.0 * 1.10 / cook.pay_on_offer(1.0, "Food")  # aimed at Food, where ten years count
    firm_outcomes, household_outcomes = _match(economy, cook, production, wages, ask)
    assert cook.pay_on_offer(39.0, "Services") < 50.0
    assert household_outcomes[1] == {"employer_id": 1, "wage": 50.0, "employer_category": "Food"}
    assert firm_outcomes[2]["hired_households_ids"] == [] and firm_outcomes[2]["actual_wages"] == {}
    assert firm_outcomes[2]["unfilled_vacancies"] == 1
    assert firm_outcomes[1]["confirmed_layoffs_ids"] == [] and economy.firms[0].worker_turnover_this_tick == 0


def test_housing_firms_are_turned_down_too(factory):
    economy, cook, production, wages = _market(factory, trade="Housing", offer=200.0)
    assert _match(economy, cook, production, wages, 10.0)[1][1]["employer_id"] == 1


def test_takes_the_job_that_pays_enough(factory):
    economy, cook, production, wages = _market(factory, trade="Food", offer=45.0)
    _, household_outcomes = _match(economy, cook, production, wages, 40.0)
    assert household_outcomes[1]["employer_id"] == 2
    assert economy._left_for_better_job == {1: (1, 50.0, household_outcomes[1]["wage"])}


def test_nobody_hiring_leaves_the_worker_in_their_job(factory):
    economy, cook, production, wages = _market(factory, trade="Services", hires=0)
    economy.firms[1].is_baseline = True
    assert _match(economy, cook, production, wages, 20.0)[1][1]["employer_id"] == 1


def _fall_through(factory, *, old_cash=10_000.0, public=False, floor=30.0, raised_by=None):
    """The better job at firm 2 cannot be paid. Returns the economy, the cook and firm 1's outcome."""
    from payment_payroll import enforce_private_payroll
    from payments import PaymentBook

    economy, cook, production, wages = _market(factory, trade="Food", offer=45.0, cash=0.0, old_cash=old_cash)
    economy.bank, economy.payment_book, economy.current_tick = None, PaymentBook(economy), 50
    old, new = economy.firms
    old.is_baseline, old.wage_offer = public, floor
    firm_outcomes, household_outcomes = _match(economy, cook, production, wages, 40.0)
    economy.last_labor_events = [
        {"event_type": "hire", "firm_id": 2, "household_id": 1}, {"event_type": "layoff", "firm_id": 1, "household_id": 1}]
    for firm in economy.firms:
        firm.apply_labor_outcome(firm_outcomes[firm.firm_id])
    cook.employer_id, cook.wage, cook.last_wage_update_tick = 2, household_outcomes[1]["wage"], 0
    if raised_by:
        new.actual_wages[1] *= raised_by
        cook.last_wage_update_tick = 50
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg):
        enforce_private_payroll(economy, firm_outcomes, household_outcomes)
    assert new.employees == []
    return economy, cook, firm_outcomes[1]


@pytest.mark.parametrize("public", [False, True])
def test_goes_back_when_the_new_firm_cannot_pay_and_the_old_one_can(factory, public):
    economy, cook, outcome = _fall_through(factory, public=public)
    old = economy.firms[0]
    assert cook.employer_id == 1 and old.employees == [1]
    assert cook.wage == 50.0 == old.actual_wages[1]
    assert economy.last_labor_events == [] and outcome["confirmed_layoffs_ids"] == []
    assert old.worker_turnover_this_tick == 0


@pytest.mark.parametrize("public", [False, True])
def test_is_out_of_work_when_neither_firm_can_pay(factory, public):
    economy, cook, _ = _fall_through(factory, old_cash=0.0, public=public)
    assert cook.employer_id is None and cook.wage == 0.0 and economy.firms[0].employees == []


def test_goes_back_at_the_pay_they_would_have_had_by_staying(factory):
    assert _fall_through(factory, raised_by=1.025)[1].wage == pytest.approx(50.0 * 1.025)
    assert _fall_through(factory, floor=55.0)[1].wage == 55.0


def test_a_worker_being_laid_off_takes_the_job_and_leaves_once(factory):
    economy, cook, production, wages = _market(factory, offer=39.0)
    production[1]["planned_layoffs_ids"] = [1]
    firm_outcomes, household_outcomes = _match(economy, cook, production, wages, 30.0)
    assert household_outcomes[1]["employer_id"] == 2
    assert firm_outcomes[1]["confirmed_layoffs_ids"] == [1] and economy.firms[0].worker_turnover_this_tick == 0


def _moves(know_your_worth, weeks=80):
    """Job-to-job moves in a small town, checking each hire's pay and each mover's raise."""
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    cfg.households.know_your_worth = know_your_worth
    hires, moves = 0, []
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        settle, match, offers = economy._settle_job_changes, economy._run_labor_matching, {}

        def remember_offers(production, wage_plans, plans):
            offers.update(wage_plans)
            return match(production, wage_plans, plans)

        def check(production, plans, firm_outcomes, household_outcomes):
            nonlocal hires
            settle(production, plans, firm_outcomes, household_outcomes)
            for firm_id, outcome in firm_outcomes.items():
                trade = economy.firm_lookup[firm_id].good_category
                if trade in ("Housing", "Healthcare"):
                    continue
                for household_id in outcome["hired_households_ids"]:
                    worker, pay = economy.household_lookup[household_id], outcome["actual_wages"][household_id]
                    hires += 1
                    assert pay == pytest.approx(worker.pay_on_offer(offers[firm_id]["wage_offer_next"], trade), rel=1e-6)
                    if plans[household_id]["job_switching"] and worker.employer_id is not None:
                        old = economy.firm_lookup[worker.employer_id].good_category
                        moves.append(pay / worker.wage)
                        if know_your_worth and household_id not in production[worker.employer_id]["planned_layoffs_ids"]:
                            assert pay >= worker.pay_worth_moving_for(trade, old) * (1 - 1e-6)

        economy._settle_job_changes, economy._run_labor_matching = check, remember_offers
        for _ in range(weeks):
            economy.step()
    assert hires > 20
    return moves


def test_live_town_workers_move_only_for_the_raise_they_want():
    moves = _moves(True)
    assert len(moves) >= 10 and min(moves) >= 1.05
    assert len(_moves(False)) < len(moves) / 2  # 2.8 to 6.5 times as many over seeds 42 to 47
