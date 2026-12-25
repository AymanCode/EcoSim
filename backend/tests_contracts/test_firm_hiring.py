"""Owners choose who to hire and who to let go (``firms.owners_choose_staff``)."""

import contextlib
import io
from types import SimpleNamespace

import numpy as np
import pytest

from config import CONFIG, clone_config, use_config
from firm_hiring import misjudgement, pick_applicants, value_for_pay, weakest_first
from payment_payroll import enforce_private_payroll
from sim_setup import build_economy_from_setup

UNITS = (1.0, 7.0)


@pytest.fixture
def exact():
    """Owners who judge strangers perfectly, so a test can say who wins."""
    cfg = clone_config()
    cfg.firms.applicant_misjudgement = 0.0
    with use_config(cfg):
        yield cfg


def _shop(factory, firm_id=9, category="Food", picks=True, **fields):
    shop = factory.firm(firm_id=firm_id, category=category, is_baseline=False, **fields)
    shop.owner_picks_staff = picks
    return shop


def _match(eco, hires, plans=None, offer=40.0, matcher="_match_labor_fast", both=False):
    production = {f.firm_id: {"planned_hires_count": hires.get(f.firm_id, 0), "planned_layoffs_ids": []} for f in eco.firms}
    wages = {f.firm_id: {"wage_offer_next": offer} for f in eco.firms}
    plans = plans or {}
    labor = {h.household_id: {"searching_for_job": True, "reservation_wage": 1.0, "skills_level": h.skills_level,
                              "medical_only": False, **plans.get(h.household_id, {})} for h in eco.households}
    result = getattr(eco, matcher)(production, wages, labor)
    return result if both else result[0]


def test_on_by_default():
    assert clone_config().firms.owners_choose_staff is True


def test_food_skill_is_worth_its_pay_and_trade_years_are_worth_more():
    beginner, skilled, experienced, both = value_for_pay(False, [0.0, 1.0, 0.0, 1.0], [0, 0, 5, 5], 0.5, UNITS)
    assert beginner == pytest.approx(skilled)
    assert experienced == pytest.approx(both)
    assert experienced > beginner


def test_services_skill_is_worth_more_than_its_pay():
    beginner, skilled, experienced = value_for_pay(True, [0.0, 1.0, 0.0], [0, 0, 5], 0.5, UNITS)
    assert skilled > beginner
    assert experienced == pytest.approx(beginner)


def test_a_shop_keeps_its_first_impression_and_shops_disagree():
    ids = np.arange(5_000)
    first = misjudgement(42, 7, ids, 0.10)
    assert np.array_equal(first[100:110], misjudgement(42, 7, ids[100:110], 0.10))
    assert not np.array_equal(first, misjudgement(42, 8, ids, 0.10))
    assert 0.9 <= first.min() < 0.901 and 1.099 < first.max() <= 1.1
    assert abs(first.mean() - 1.0) < 0.003
    assert np.all(misjudgement(42, 7, ids, 0.0) == 1.0)


@pytest.mark.parametrize("matcher", ["_match_labor_fast", "_match_labor"])
def test_food_hires_the_one_who_knows_the_trade_and_services_the_skilled_one(factory, exact, matcher):
    cook = factory.household(household_id=1, skills_level=0.2, category_experience={"Food": 260})
    clever = factory.household(household_id=2, skills_level=0.9)
    food = _shop(factory, 8)
    services = _shop(factory, 9, "Services")
    eco = factory.economy(households=[cook, clever], firms=[food, services], government=factory.government())
    assert _match(eco, {8: 1}, matcher=matcher)[8]["hired_households_ids"] == [1]
    assert _match(eco, {9: 1}, matcher=matcher)[9]["hired_households_ids"] == [2]


def test_other_shops_still_take_the_most_skilled(factory, exact):
    cook = factory.household(household_id=1, skills_level=0.2, category_experience={"Food": 260})
    clever = factory.household(household_id=2, skills_level=0.9)
    eco = factory.economy(households=[cook, clever], firms=[_shop(factory, 8, picks=False)], government=factory.government())
    assert _match(eco, {8: 1})[8]["hired_households_ids"] == [2]


@pytest.mark.parametrize("fix_switchers", [True, False])
def test_a_shop_never_hires_its_own_worker_and_nobody_is_hired_twice(factory, exact, fix_switchers):
    exact.labor_market.fix_switcher_vacancies = fix_switchers
    people = [factory.household(household_id=i, skills_level=0.1 * i) for i in range(1, 6)]
    people[4].employer_id, people[4].wage = 8, 40.0
    shops = [_shop(factory, 8), _shop(factory, 9, "Services"), _shop(factory, 10, picks=False)]
    shops[0].employees = [5]
    eco = factory.economy(households=people, firms=shops, government=factory.government())
    result = _match(eco, {8: 2, 9: 2, 10: 2}, {5: {"job_switching": True}})
    hired = [hid for firm_id in (8, 9, 10) for hid in result[firm_id]["hired_households_ids"]]
    assert 5 not in result[8]["hired_households_ids"]
    assert sorted(hired) == [1, 2, 3, 4, 5]


def test_applicants_who_want_more_than_the_offer_are_left_out(factory, exact):
    people = [factory.household(household_id=1, category_experience={"Food": 520}), factory.household(household_id=2)]
    eco = factory.economy(households=people, firms=[_shop(factory, 8)], government=factory.government())
    result = _match(eco, {8: 2}, {1: {"reservation_wage": 90.0}})
    assert result[8]["hired_households_ids"] == [2]


def test_pick_gives_the_best_few_in_order(factory):
    shop = _shop(factory, 8, "Services")
    rng = np.random.default_rng(1)
    ids, skills = np.arange(200), rng.random(200)
    args = (shop, {}, CONFIG.firms, 42, ids, skills, np.zeros(200))
    assert pick_applicants(*args, 7).tolist() == pick_applicants(*args, 500).tolist()[:7]


def test_weakest_fit_goes_first_and_years_at_the_shop_protect(factory):
    people = {i: factory.household(household_id=i, skills_level=skill, employer_id=9)
              for i, skill in ((1, 0.9), (2, 0.1), (3, 0.1), (4, 0.0), (5, 0.5))}
    shop = _shop(factory, category="Services", employees=list(people), staff_weeks={1: 1, 2: 1, 3: 520, 4: 1})
    assert weakest_first(shop, people, CONFIG.firms, shop.employees) == [4, 2, 5, 1, 3]


def test_a_shop_counts_its_own_staffs_weeks_and_forgets_those_who_left(factory):
    shop = _shop(factory, employees=[1, 2])
    shop.count_staff_weeks()
    shop.employees = [2, 3]
    shop.count_staff_weeks()
    assert shop.staff_weeks == {2: 2, 3: 1}


def test_payroll_shortfall_lets_the_weakest_fit_go(factory):
    people = [factory.household(household_id=i, skills_level=s, employer_id=9, wage=40.0, category_experience={"Food": weeks})
              for i, s, weeks in ((1, 0.5, 520), (2, 0.5, 0), (3, 0.5, 260))]
    for picks, kept in ((True, [1]), (False, [3])):
        shop = _shop(factory, picks=picks, employees=[1, 2, 3], actual_wages={1: 40.0, 2: 40.0, 3: 40.0}, cash_balance=45.0)
        eco = factory.economy(households=people, firms=[shop], government=factory.government())
        eco.payment_sequence, eco.bank = "income_first", None
        for h in people:
            h.employer_id = 9
        outcome = {9: {"hired_households_ids": [], "confirmed_layoffs_ids": [], "actual_wages": {}}}
        eco.payment_book = SimpleNamespace(funded_payroll_firms=set())
        enforce_private_payroll(eco, outcome, {})
        assert shop.employees == kept


def _weeks(shop, targets, staff=10, **now):
    now = {"hire_now": False, "cut_now": False, **now}
    return [shop._steady_staff_target(target, staff, **now) for target in targets]


def test_staff_are_kept_until_they_cost_what_replacing_them_would(factory):
    shop = _shop(factory)
    weeks = CONFIG.firms.replacement_cost_weeks
    assert _weeks(shop, [7] * (weeks - 1)) == [10] * (weeks - 1)
    assert _weeks(shop, [6]) == [7]  # the most it needed in that time


def test_one_busy_week_starts_the_count_again(factory):
    shop = _shop(factory)
    weeks = CONFIG.firms.replacement_cost_weeks
    assert set(_weeks(shop, [7] * (weeks - 1) + [10] + [7] * (weeks - 1))) == {10}


def test_a_gap_has_to_last_before_hiring_unless_customers_are_turned_away(factory):
    assert _weeks(_shop(factory), [12, 14, 9, 13]) == [10, 12, 10, 10]
    assert _weeks(_shop(factory), [14], hire_now=True) == [14]


def test_money_trouble_cuts_at_once_and_an_empty_shop_starts_fresh(factory):
    shop = _shop(factory)
    assert _weeks(shop, [6], cut_now=True) == [6]
    assert _weeks(shop, [2], staff=0) == [2]
    assert shop.recent_staff_targets == []


def _plan(shop, sales=60.0, **kwargs):
    return shop.plan_production_and_labor(sales, total_households=1_000, **kwargs)


def _overstaffed(factory, picks, **fields):
    return _shop(factory, picks=picks, employees=list(range(1, 31)), actual_wages={i: 40.0 for i in range(1, 31)},
                 cash_balance=500_000.0, inventory_units=120.0, smoothed_profit_margin=0.2, revenue_ema=5_000.0, **fields)


def test_a_healthy_overstaffed_shop_waits_and_a_loan_still_sets_the_minimum(factory):
    assert _plan(_overstaffed(factory, False))["planned_layoffs_ids"]
    shop = _overstaffed(factory, True)
    assert not _plan(shop)["planned_layoffs_ids"]
    borrower = _overstaffed(factory, True, loan_required_headcount=33)
    assert _plan(borrower)["planned_hires_count"] > 0


def test_a_loan_minimum_is_not_remembered_as_staff_the_shop_needed(factory):
    shop = _overstaffed(factory, True, loan_required_headcount=30)
    for _ in range(CONFIG.firms.replacement_cost_weeks):
        assert not _plan(shop)["planned_layoffs_ids"]
        shop.cash_balance, shop.survival_mode = 500_000.0, False
    shop.loan_required_headcount = 0
    assert _plan(shop)["planned_layoffs_ids"]


def test_a_loan_minimum_is_not_remembered_when_stock_is_piling_up_either(factory):
    def recorded(loan):
        shop = _shop(factory, employees=list(range(1, 11)), actual_wages={i: 40.0 for i in range(1, 11)}, cash_balance=500_000.0,
                     inventory_units=900.0, expected_sales_units=200.0, smoothed_profit_margin=0.2, revenue_ema=5_000.0,
                     loan_required_headcount=loan)
        _plan(shop, sales=200.0)
        return shop.recent_staff_targets

    assert recorded(12) == recorded(0)


def test_only_a_healthy_shop_with_nobody_spare_sees_job_changers(factory):
    def sees(**fields):
        shop = _shop(factory, **{"employees": [1], "actual_wages": {1: 40.0}, "cash_balance": 500_000.0, "inventory_units": 0.0,
                                 "smoothed_profit_margin": 0.2, "revenue_ema": 5_000.0, "expected_sales_units": 200.0, **fields})
        _plan(shop, sales=200.0)
        return shop.sees_job_changers

    assert sees()
    assert not sees(employees=list(range(1, 31)), actual_wages={i: 40.0 for i in range(1, 31)})  # spare staff
    assert not sees(profit_ema=-1_000.0)  # losing money on average
    assert not sees(cash_balance=10.0)


def test_survival_mode_starts_the_count_again(factory):
    shop = _overstaffed(factory, True, recent_staff_targets=[40, 40])
    shop.cash_balance = 10.0
    _plan(shop)
    assert shop.survival_mode and shop.recent_staff_targets == []


@pytest.mark.parametrize("fix_switchers", [True, False])
@pytest.mark.parametrize("worth", [True, False])
def test_a_shop_with_no_room_takes_nobody_and_job_changers_keep_their_jobs(factory, exact, fix_switchers, worth):
    exact.labor_market.fix_switcher_vacancies = fix_switchers
    exact.households.know_your_worth = worth
    mover = factory.household(household_id=1, employer_id=9, wage=20.0)
    shops = [_shop(factory, 8), _shop(factory, 9, "Services", employees=[1])]
    eco = factory.economy(households=[mover], firms=shops, government=factory.government())
    eco.payment_sequence = "income_first"
    firms, people = _match(eco, {}, {1: {"job_switching": True}}, both=True)
    assert firms[8]["hired_households_ids"] == []
    assert people[1]["employer_id"] == 9
    if fix_switchers and worth:
        shops[0].sees_job_changers = True
        assert _match(eco, {}, {1: {"job_switching": True}})[8]["hired_households_ids"] == [1]


def test_a_job_changer_who_would_say_no_does_not_use_up_the_opening(factory, exact):
    server = factory.household(household_id=1, employer_id=9, wage=60.0, category_experience={"Food": 520})
    jobless = factory.household(household_id=2)
    shop, old = _shop(factory, 8), _shop(factory, 9, "Services", employees=[1])
    eco = factory.economy(households=[server, jobless], firms=[shop, old], government=factory.government())
    eco.payment_sequence = "income_first"
    assert server.pay_worth_moving_for("Food", "Services") > server.pay_on_offer(40.0, "Food")
    result = _match(eco, {8: 1}, {1: {"job_switching": True}})
    assert result[8]["hired_households_ids"] == [2]
    server.wage *= server.pay_on_offer(40.0, "Food") * (1 + 5e-7) / server.pay_worth_moving_for("Food", "Services")
    assert _match(eco, {8: 1}, {1: {"job_switching": True}})[8]["hired_households_ids"] == [1]  # settling allows this much
    server.wage = 20.0
    assert _match(eco, {8: 1}, {1: {"job_switching": True}})[8]["hired_households_ids"] == [1]


@pytest.mark.parametrize("own_job_worry", [True, False])
def test_time_at_the_shop_is_known_whatever_households_worry_about(own_job_worry):
    eco = _run_town(True, own_job_worry=own_job_worry)[0]
    assert max(weeks for f in eco.firms if f.owner_picks_staff for weeks in f.staff_weeks.values()) > 10


def _run_town(choose, sequence="income_first", weeks=60, own_job_worry=True):
    cfg = clone_config()
    cfg.households.own_job_worry = own_job_worry
    cfg.firms.owners_choose_staff = choose
    setup = SimpleNamespace(num_households=200, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        eco, _ = build_economy_from_setup(setup, 7)
        flagged = set()
        for _ in range(weeks):
            eco.step()
            flagged |= {(f.good_category, f.is_baseline) for f in eco.firms if f.owner_picks_staff}
    return eco, flagged


def _town(choose, sequence="income_first"):
    eco, flagged = _run_town(choose, sequence)
    return [round(h.cash_balance, 6) for h in eco.households], flagged


def test_only_private_food_and_services_on_income_first():
    on, flagged = _town(True)
    off, nobody = _town(False)
    assert flagged == {("Food", False), ("Services", False)} and nobody == set()
    assert on != off


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_untouched(sequence):
    assert _town(True, sequence) == _town(False, sequence)
