"""Running a shop is work: people quit the day job for it, get no benefit and pay tax on what it pays them."""

import contextlib
import io
from types import SimpleNamespace

import pytest

from config import clone_config, use_config
from economy import Economy
from founders import living_pay
from frame_events import TickEventCollector
from frame_projection import build_curated_metrics
from owner_character import OwnerCharacter
from payment_payroll import leave_unpaid_jobs
from payments import PaymentBook
from people_stream import WORKS, people_columns
from shopkeepers import leave_day_jobs, note_manager_pay, note_who_runs_a_shop, plan_own_work, weeks_to_be_sure
from sim_setup import build_economy_from_setup
from tools.benchmarks.panel_money import total_money_net_of_injections
from tools.runners.run_large_simulation import compute_household_stats

OFFER = 40.0  # what every private shop offers


def _owner(caution):
    return OwnerCharacter(ambition=0.5, caution=caution, patience=0.5, care=0.5)


@pytest.fixture
def settings():
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg):
        yield cfg


@pytest.fixture
def town(factory, settings):
    """Person 1 runs shop 8, and works for shop 9 unless ``job`` is ``None``. Person 2 works at shop 8."""
    def build(*, job=50.0, manager_pay=0.0, caution=0.0, shop=None, warmup=False, sequence="income_first", **person):
        settings.payment_sequence = sequence
        employer = {} if job is None else {"employer_id": 9, "wage": job}
        keeper = factory.household(household_id=1, **{**employer, **person})
        worker = factory.household(household_id=2, employer_id=8, wage=OFFER)
        common = {"category": "Food", "is_baseline": False, "wage_offer": OFFER}
        own = factory.firm(**{
            "firm_id": 8, "owners": [1], "ceo_household_id": 1, "owner": _owner(caution), "employees": [2],
            "actual_wages": {2: OFFER}, "age_in_ticks": 30, **common, **(shop or {}),
        })
        other = factory.firm(firm_id=9, employees=[] if job is None else [1],
                             actual_wages={} if job is None else {1: job}, **common)
        economy = Economy([keeper, worker], [own, other], factory.government(), bank=None)
        economy.current_tick, economy.in_warmup, economy.warmup_ticks = 200, warmup, 10
        economy.payment_book = PaymentBook(economy, timing=sequence)
        note_who_runs_a_shop(economy)
        keeper.manager_pay = manager_pay
        return economy, keeper, own, other
    return build


def _week(economy):
    """Plan one week and change jobs. Returns the person's plan, their week's job and who left shop 9."""
    plans = {h.household_id: {"searching_for_job": True, "job_switching": True, "reservation_wage": 99.0}
             for h in economy.households}
    economy._normalize_household_labor_plans(plans, {})
    plan_own_work(economy, plans)
    economy.last_labor_events = []
    jobs = {h.household_id: {"employer_id": h.employer_id, "wage": h.wage, "employer_category": "Food"}
            for h in economy.households}
    firms = {firm.firm_id: {"hired_households_ids": [], "confirmed_layoffs_ids": []} for firm in economy.firms}
    leave_unpaid_jobs(economy, firms, jobs)
    leave_day_jobs(economy, plans, firms, jobs)
    return plans[1], jobs[1], firms[9]["confirmed_layoffs_ids"]


# --- the day job ---------------------------------------------------------------

def test_they_quit_after_enough_better_weeks_in_a_row(town):
    economy, keeper, _, _ = town(manager_pay=60.0)
    for week in range(1, 4):
        plan, job, left = _week(economy)
        assert (keeper.shop_pay_streak, job["employer_id"], left) == (week, 9, []) and plan["searching_for_job"]
    plan, job, left = _week(economy)
    assert job == {"employer_id": None, "wage": 0.0, "employer_category": None} and left == [1]
    assert not plan["searching_for_job"] and not plan["job_switching"]  # nobody hires them away in the same week
    assert [(e["household_id"], e["firm_id"], e["event_type"], e["reason_code"]) for e in economy.last_labor_events] == [
        (1, 9, "layoff", "runs_own_shop")]


def test_one_week_that_pays_no_better_starts_the_count_again(town):
    economy, keeper, _, _ = town(manager_pay=60.0)
    for _ in range(3):
        _week(economy)
    keeper.manager_pay = 50.0
    assert _week(economy)[1]["employer_id"] == 9 and keeper.shop_pay_streak == 0
    keeper.manager_pay = 60.0
    assert [_week(economy)[1]["employer_id"] for _ in range(4)] == [9, 9, 9, None]


def test_the_shop_has_to_pay_more_than_any_ordinary_job_too(town):
    """Otherwise someone in a badly paid job would quit it and look for the next one weeks later."""
    economy, keeper, _, _ = town(job=30.0, manager_pay=35.0)
    assert [_week(economy)[1]["employer_id"] for _ in range(8)] == [9] * 8
    assert keeper.shop_pay_streak == -8


def test_careful_people_wait_longer(town, settings):
    assert [weeks_to_be_sure(*town(caution=c)[1:3]) for c in (0.0, 0.5, 1.0)] == [4, 8, 13]
    settings.households.day_job_weeks_range = (2, 2)
    assert weeks_to_be_sure(*town(caution=1.0)[1:3]) == 2


@pytest.mark.parametrize("status", ["doctor", "resident"])
def test_who_keeps_the_job_whatever_the_shop_pays(town, status):
    economy, keeper, _, _ = town(manager_pay=90.0, medical_training_status=status)
    assert [_week(economy)[1]["employer_id"] for _ in range(20)] == [9] * 20 and keeper.shop_pay_streak == 0


def test_someone_let_go_that_week_does_not_also_quit(town):
    economy, keeper, _, _ = town(manager_pay=60.0)
    keeper.shop_pay_streak = 3
    plans = {i: {"searching_for_job": True, "job_switching": True, "reservation_wage": 99.0} for i in (1, 2)}
    plan_own_work(economy, plans)
    jobs = {1: {"employer_id": None, "wage": 0.0, "employer_category": None}}
    firms = {9: {"confirmed_layoffs_ids": [1]}}
    economy.last_labor_events = []
    leave_day_jobs(economy, plans, firms, jobs)
    assert firms[9]["confirmed_layoffs_ids"] == [1] and economy.last_labor_events == []


def test_without_a_day_job_they_only_look_for_one_once_the_shop_pays_too_little(town):
    economy, keeper, _, _ = town(job=None, manager_pay=45.0)
    assert not any(_week(economy)[0]["searching_for_job"] for _ in range(20))
    keeper.manager_pay = 30.0
    plans = [_week(economy)[0] for _ in range(4)]
    assert [plan["searching_for_job"] for plan in plans] == [False, False, False, True]
    assert plans[-1]["reservation_wage"] == OFFER and keeper.runs_firm_id == 8  # they keep the shop


def test_someone_who_loses_the_day_job_that_fed_them_looks_at_once(town):
    economy, keeper, _, other = town(manager_pay=10.0)
    for _ in range(5):
        _week(economy)
    keeper.employer_id, keeper.wage, other.employees = None, 0.0, []
    assert _week(economy)[0]["searching_for_job"]


def test_starting_or_losing_a_shop_starts_clean(town):
    economy, keeper, own, _ = town(manager_pay=60.0)
    keeper.shop_pay_streak = 3
    note_who_runs_a_shop(economy)
    assert (keeper.runs_firm_id, keeper.manager_pay, keeper.shop_pay_streak) == (8, 60.0, 3)
    economy.firms.remove(own)
    note_who_runs_a_shop(economy)
    assert (keeper.runs_firm_id, keeper.manager_pay, keeper.shop_pay_streak) == (None, 0.0, 0)


def test_a_shop_that_stands_empty_is_no_work(town):
    economy, keeper, own, _ = town(job=None, manager_pay=60.0)
    own.employees = []
    note_who_runs_a_shop(economy)
    assert not keeper.has_work and keeper.manager_pay == 0.0 and _week(economy)[0]["searching_for_job"]
    economy._payment_fiscal_close()
    assert economy.payment_state["restrictions"]["B"] == economy.government.get_unemployment_benefit_level()


def test_the_first_payday_counts(town):
    economy, keeper, own, _ = town(job=None, shop={"employees": [], "actual_wages": {}})
    assert keeper.runs_firm_id is None
    own.employees, keeper.manager_pay = [2], 60.0  # it hired and paid them in its first week
    note_who_runs_a_shop(economy)
    _week(economy)
    assert (keeper.runs_firm_id, keeper.shop_pay_streak) == (8, 1)


@pytest.mark.parametrize("case", [{"warmup": True}, {"sequence": "income_late"}, {"shop": {"is_baseline": True}}])
def test_where_running_a_shop_changes_nothing(town, case):
    assert town(**case)[1].runs_firm_id is None


# --- money ---------------------------------------------------------------------

def _settle(economy, benefits=0.0):
    economy.payment_state["restrictions"]["B"] = benefits
    economy.payment_book.settle_income({h.household_id: h.wage for h in economy.households if h.is_employed})
    economy.payment_book.settle_benefits()


def test_no_benefit_for_whoever_runs_a_shop(town):
    economy, keeper, own, _ = town(job=None, shop={"cash_balance": OFFER})
    level = economy.government.get_unemployment_benefit_level()
    economy.government.cash_balance = 1_000.0
    economy._payment_fiscal_close()
    assert level > 0.0 and economy.payment_state["restrictions"]["B"] == 0.0
    _settle(economy, benefits=level)
    assert economy.payment_book.benefits == {} and economy.payment_book.denied_benefits == 0.0

    economy.firms.remove(own)
    note_who_runs_a_shop(economy)
    economy._payment_fiscal_close()
    assert economy.payment_state["restrictions"]["B"] == level


# --- a bad week ----------------------------------------------------------------

NEEDS = 36.0  # what food and rent cost whoever runs shop 8


def _paid(town, *, made=-500.0, till=10_000.0, wants=1_000.0, needs=NEEDS, shop=None, **person):
    """Settle the week after the shop made ``made``. Returns what the shop paid them, and what is left after tax."""
    economy, keeper, own, other = town(shop={"cash_balance": till, "last_profit": made, **(shop or {})},
                                       **{"job": None, "cash_balance": 50.0, **person})
    worker, government, book = economy.households[1], economy.government, economy.payment_book
    worker.wage, other.cash_balance = 100.0, 10_000.0  # someone earns more, so the pay falls in the lowest band
    economy._cushion_wanted, economy._week_essentials = {1: wants}, {} if needs is None else {1: needs}
    everyone = (keeper, worker, own, other, government)
    before = sum(x.cash_balance for x in everyone)
    _settle(economy)
    pay = book.funded_ceo.get(8, 0.0)
    kept = pay - (book.paid_income[1]["ceo_tax"] if pay else 0.0)
    assert economy.payment_state["ceo_holds"].get(1, 0.0) == pytest.approx(kept)
    assert sum(x.cash_balance for x in everyone) + kept == pytest.approx(before)
    return pay, kept


def test_after_a_losing_week_the_shop_still_pays_for_food_and_rent(town):
    pay, kept = _paid(town)
    assert kept == pytest.approx(NEEDS) and pay > NEEDS
    assert _paid(town, made=pay - 5.0)[0] == pytest.approx(pay)  # a poor week is topped up
    assert _paid(town, made=60.0)[0] == pytest.approx(60.0)  # a better one pays what the shop made


@pytest.mark.parametrize("case", [
    {"wants": 50.0 - NEEDS},  # as much saved as they want, after this week's food and rent
    {"job": 50.0},  # a wage from someone else
    {"needs": None},  # nobody has been shopping yet
])
def test_who_leaves_the_money_in_the_shop(town, case):
    assert _paid(town, **case) == (0.0, 0.0)


def test_this_weeks_food_and_rent_are_not_savings(town):
    """Their pay comes after the shop. Counting last week's pay as savings would pay them every other week."""
    assert _paid(town, cash_balance=NEEDS, wants=NEEDS)[1] == pytest.approx(NEEDS)


def test_staff_are_paid_before_the_person_who_runs_the_shop(town):
    assert _paid(town, till=100.0)[0] == 0.0
    assert _paid(town, till=110.0)[0] == pytest.approx(10.0)


def test_nobody_goes_hungry_to_save_for_space(town):
    keen = {"saving_for_space": True, "owner": OwnerCharacter(1.0, 0.0, 0.5, 0.5), "actual_wages": {2: 20.0}}
    assert _paid(town, made=900.0, shop=keen)[1] == pytest.approx(NEEDS)
    assert _paid(town, made=900.0, shop={**keen, "actual_wages": {2: 90.0}})[0] == pytest.approx(90.0)


def test_two_shops_do_not_pay_for_the_same_food_and_rent(town):
    economy, keeper, own, other = town(job=None, cash_balance=0.0)
    economy._cushion_wanted, economy._week_essentials = {1: 500.0}, {1: NEEDS}
    other.owners, other.ceo_household_id, other.employees = [1], 1, [2]
    assert living_pay(economy, own) > NEEDS and living_pay(economy, other) == 0.0


def test_the_shop_remembers_what_a_week_costs_everyone(settings):
    setup = SimpleNamespace(num_households=60, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    with contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 3)
        for week in range(8):
            economy.step()
            assert set(economy._week_essentials) == {h.household_id for h in economy.households}
            assert set(economy._cushion_wanted) == set(economy._week_essentials)
    assert min(economy._week_essentials.values()) > 0.0


@pytest.mark.parametrize("job", [None, 50.0])
def test_one_tax_on_the_wage_and_the_managers_pay_together(town, job):
    economy, keeper, own, other = town(job=job, shop={"cash_balance": 10_000.0, "last_profit": 10_000.0})
    other.cash_balance = 10_000.0
    government, book, wage = economy.government, economy.payment_book, job or 0.0
    before = keeper.cash_balance + government.cash_balance + own.cash_balance + other.cash_balance
    treasury, cash = government.cash_balance, keeper.cash_balance
    _settle(economy)
    pay = book.funded_ceo[8]
    assert pay > OFFER
    together = government.plan_taxes([{"household_id": 1, "wage_income": wage + pay},
                                      {"household_id": 2, "wage_income": OFFER}], [])["wage_taxes"]
    assert book.wage_taxes == pytest.approx(together) and together[1] > 0.0
    row = book.paid_income[1]
    assert row["gross"] == wage and row["tax"] + row["ceo_tax"] == pytest.approx(together[1])
    assert row["tax"] <= row["gross"]  # what people expect to pay on a wage is learned from this pair
    assert government.cash_balance == pytest.approx(treasury + sum(together.values()))

    book.release_late_income()
    note_manager_pay(economy)
    assert (keeper.manager_pay, keeper.manager_take_home) == pytest.approx((pay, pay - row["ceo_tax"]))
    assert keeper.cash_balance == pytest.approx(cash + wage + pay - together[1])
    assert keeper.last_tick_ledger["wage"] == pytest.approx(wage + pay)
    assert keeper.last_tick_ledger["taxes"] == pytest.approx(-together[1])
    worker = economy.household_lookup[2]
    assert worker.cash_balance + worker.manager_pay > 0.0 and worker.manager_pay == 0.0
    after = keeper.cash_balance + government.cash_balance + own.cash_balance + other.cash_balance
    assert after + OFFER - together[2] == pytest.approx(before)


def test_a_week_without_managers_pay_counts_as_nothing(town):
    economy, keeper, _, _ = town(job=None, manager_pay=80.0, shop={"cash_balance": OFFER})
    keeper.manager_take_home = 70.0
    _settle(economy)
    economy.payment_book.release_late_income()
    note_manager_pay(economy)
    assert keeper.manager_pay == keeper.manager_take_home == 0.0


def test_last_weeks_managers_pay_is_spent_like_a_wage(factory, settings):
    """Two people with the same money within reach: $60 of it came from a job this week, or from their shop last week."""
    def budget(received, take_home):
        person = factory.household(household_id=1, usual_spending=55.0, min_food_per_tick=2.0,
                                   renting_from_firm_id=7, monthly_rent=20.0)
        person.manager_take_home = take_home
        shop = factory.firm(firm_id=8, category="Food", is_baseline=False, price=4.0)
        economy = Economy([person], [shop], factory.government(), bank=None)
        economy._remembered_unemployment = 0.05
        pressure = {1: {"received_pre_shopping_income": received, "estimated_discretionary_liquidity": 160.0}}
        value = economy._cushion_budgets(pressure, 0.05)[0]
        return value, economy._payout_budgets[0]
    from_job, from_shop, from_savings = budget(60.0, 0.0), budget(0.0, 60.0), budget(0.0, 0.0)
    assert from_shop[0] > from_savings[0]
    assert from_shop == pytest.approx(from_job)
    assert from_shop[1] == 0.0  # it is regular pay, not a payout
    assert budget(0.0, 9_999.0)[0] <= 160.0


def test_what_they_earn_counts_when_they_rent_or_borrow(town):
    _, keeper, _, _ = town(manager_pay=60.0)
    assert keeper.weekly_earnings(20.0) == 110.0
    keeper.employer_id, keeper.wage = None, 0.0
    assert keeper.weekly_earnings(20.0) == 60.0
    keeper.runs_firm_id = None
    assert keeper.weekly_earnings(20.0) == 20.0


# --- in work -------------------------------------------------------------------

def test_every_count_of_people_out_of_work_leaves_them_out(town):
    economy, keeper, own, _ = town(job=None, manager_pay=45.0)
    metrics = economy.get_economic_metrics()
    assert metrics["unemployed_count"] == 0 and metrics["employed_count"] == 2 and metrics["unemployment_rate"] == 0.0
    assert metrics["mean_wage"] == OFFER  # wages are still what employers pay
    curated = build_curated_metrics(economy=economy, econ_metrics=metrics, tick=1, wealth_as_of_tick=1)
    assert curated["peopleOutOfWorkPer100"] == 0.0
    assert compute_household_stats(economy.households)["unemployed_count"] == 0
    columns = people_columns([1, 2], economy.household_lookup)
    assert columns["work"].tolist() == [WORKS, WORKS] and columns["firm"].tolist() == [8, 8]
    assert columns["pay"].tolist() == [45, 40]


def test_running_a_shop_teaches_the_trade_and_is_no_time_out_of_work(town):
    _, keeper, _, _ = town(job=None, unemployment_duration=6, expected_wage=70.0)
    keeper.apply_labor_outcome({"employer_id": None, "wage": 0.0, "employer_category": "Food"})
    assert keeper.unemployment_duration == 0 and keeper.category_experience["Food"] == 1 and keeper.expected_wage == 70.0
    keeper.runs_firm_id = None
    keeper.apply_labor_outcome({"employer_id": None, "wage": 0.0, "employer_category": None})
    assert keeper.unemployment_duration == 1 and keeper.expected_wage < 70.0


def test_coworkers_do_not_take_it_for_a_layoff(town):
    economy, keeper, _, _ = town(manager_pay=60.0)
    for person in economy.households:
        person.shop_employer_id, person.weeks_in_job = person.employer_id, 60.0
    keeper.employer_id, keeper.wage = None, 0.0
    weeks, let_go = economy._job_news()
    assert let_go == {} and weeks.tolist() == [0.0, 61.0]
    keeper.runs_firm_id = None
    assert economy._job_news()[1] == {9: economy.current_tick}


def test_the_news_says_why_they_left(town):
    economy, keeper, _, _ = town(manager_pay=60.0)
    keeper.shop_pay_streak = 3
    _week(economy)
    collector = TickEventCollector()
    collector.reset(economy)
    events, _ = collector.collect(tick=1, economy=economy, tracked_household_ids={1}, policy_changes=[])
    assert [(event["type"], event["text"]) for event in events] == [("laid_off", "runs_own_shop")]


def test_a_whole_town_of_shopkeepers():
    """300 people for 135 weeks: some quit for their shop, none of them draws the benefit, the money adds up."""
    setup = SimpleNamespace(num_households=300, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    held, quitters = [], set()
    with use_config(clone_config()), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 42)
        for _ in range(135):
            running = {h.household_id for h in economy.households if h.runs_firm_id is not None}
            economy.step()
            held.append(total_money_net_of_injections(economy))
            quitters.update(e["household_id"] for e in economy.last_labor_events if e.get("reason_code") == "runs_own_shop")
            assert not running & set(economy.payment_book.benefits)
        out = sum(not h.has_work for h in economy.households)
        assert economy.get_economic_metrics()["unemployed_count"] == out < sum(not h.is_employed for h in economy.households)
    assert quitters
    assert max(held) - min(held) < 1e-4
