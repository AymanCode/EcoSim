"""income_first weekly shop: minimum food before services, and bank savings count.

Two switches, both default on: ``households.food_before_services`` and
``households.count_bank_savings``. Off, each rule is the previous behavior.
"""

import contextlib
import copy
import io

import numpy as np
import pytest

from agents import BankAgent, HouseholdAgent
from config import CONFIG, clone_config, use_config
from tests_contracts.test_food_first_budget import _food_and_services_world
from tools.checks.run_agent_scenarios import isolated_run


@contextlib.contextmanager
def _sequence(sequence, *, food=True, bank=True):
    with isolated_run(1337):
        CONFIG.payment_sequence = sequence
        CONFIG.households.food_before_services = food
        CONFIG.households.count_bank_savings = bank
        yield


def _shop(budget):
    economy, household = _food_and_services_world(1337)
    planned = economy._batch_plan_consumption(
        {}, economy._build_category_market_snapshot(), economy._build_good_category_lookup(),
        0.0, 30.0, settled_income=True, budgets=np.array([budget]),
    )[1]["planned_purchases"]
    return planned.get(1, 0.0), planned.get(2, 0.0), household.min_food_per_tick


def test_switches_default_on():
    households = clone_config().households
    assert households.food_before_services is True
    assert households.count_bank_savings is True


def test_services_lover_covers_minimum_food_first():
    with _sequence("income_first"):
        food, services, minimum = _shop(25.0)
    assert food >= minimum - 1e-9
    assert 0.0 < services * 10.0 <= 5.0 + 1e-9  # $20 of the $25 is minimum food


def test_budget_under_minimum_food_buys_no_services():
    with _sequence("income_first"):
        food, services, _ = _shop(12.0)
    assert food * 10.0 == pytest.approx(12.0)
    assert services == 0.0


def test_no_budget_still_means_no_food():
    with _sequence("income_first"):
        assert _shop(0.0)[:2] == (0.0, 0.0)


def test_food_switch_off_splits_by_taste():
    with _sequence("income_first", food=False):
        food, services, minimum = _shop(25.0)
    assert food < minimum
    assert services > 0.0


def test_comfortable_household_basket_is_unchanged():
    with _sequence("income_first", food=False):
        by_taste = _shop(400.0)
    with _sequence("income_first"):
        topped_up = _shop(400.0)
    assert by_taste[0] > by_taste[2]  # tastes alone already cover the minimum
    assert topped_up == by_taste


@pytest.mark.parametrize("budget", [1.0, 12.0, 20.0, 25.0, 60.0, 150.0])
def test_top_up_stays_within_the_budget(budget):
    with _sequence("income_first"):
        food, services, minimum = _shop(budget)
    assert (food + services) * 10.0 <= budget + 1e-9
    assert food >= min(minimum, budget / 10.0) - 1e-9


def _shops(food_prices, services_price=10.0):
    prices = {"food": food_prices, "services": {9: services_price}}
    return {category: {"firm_ids": np.array(list(shops)), "prices": np.array(list(shops.values()), dtype=float),
                       "qualities": np.ones(len(shops))} for category, shops in prices.items()}


def _topped_up(planned, budget, food_prices, minimum=2.0):
    household = HouseholdAgent(household_id=1, skills_level=0.5, age=30, cash_balance=0.0, min_food_per_tick=minimum)
    household.awareness_pool = {}
    return household._top_up_minimum_food(planned, budget, _shops(food_prices))


def test_sufficient_basket_is_untouched_when_other_shops_are_dear():
    # Minimum food would cost far more than this at the town's average price.
    planned = {1: 2.1, 9: 0.4}
    assert _topped_up(planned, 14.5, {1: 5.0, 2: 50.0}) is planned


def test_missing_food_comes_from_the_chosen_shops_and_services_pay():
    # 0.5 + 0.5 units cost $7.50; doubling both reaches the minimum of 2.
    topped_up = _topped_up({1: 0.5, 2: 0.5, 9: 1.25}, 20.0, {1: 5.0, 2: 10.0})
    assert topped_up == pytest.approx({1: 1.0, 2: 1.0, 9: 0.5})


def test_unspent_money_is_used_before_services_are_cut():
    assert _topped_up({2: 1.0, 9: 1.0}, 30.0, {1: 5.0, 2: 10.0}) == pytest.approx({2: 2.0, 9: 1.0})


def test_top_up_never_exceeds_a_budget_too_small_for_the_minimum():
    assert _topped_up({2: 0.5, 9: 0.5}, 10.0, {1: 10.0, 2: 10.0}) == pytest.approx({2: 1.0, 9: 0.0})


def test_household_with_no_taste_for_food_buys_the_minimum_at_the_cheapest_shop():
    assert _topped_up({9: 2.0}, 20.0, {1: 5.0, 2: 10.0}) == pytest.approx({1: 2.0, 9: 1.0})


def _credit_week(switch, *, credit=10.0, minimum=1.95, cheap_price=5.0, dear_price=10.0, stock=100.0, housing=0.0):
    """One settled week for a penniless services lover on food credit: (plan, food delivered, cash)."""
    from payment_sectors import PaymentGoodsMarket
    from payments import PaymentBook
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    cfg.households.food_before_services = switch
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        household = economy.households[0]
        household.category_weights = {"food": 0.1, "housing": housing, "services": 0.9 - housing}
        household.food_preference = household.services_preference = household.housing_preference = 1.0
        household.min_food_per_tick = minimum
        household.food_consumed_last_tick = household.services_consumed_last_tick = 10.0
        household.cash_balance = 0.0
        household.goods_inventory = {}
        household.last_pool_refresh_tick = economy.current_tick
        household.awareness_pool = {"food": [1, 5], "services": [3], "housing": [2]}
        for category, pool in household.awareness_pool.items():
            household._cache_awareness_pool_set(category, pool)
        cheap, services = economy.firm_lookup[1], economy.firm_lookup[3]
        dear = copy.deepcopy(cheap)
        dear.firm_id, dear.good_name = 5, "OtherFood"
        cheap.price, dear.price, services.price = cheap_price, dear_price, 6.0
        economy.firms = [cheap, dear, services, economy.firm_lookup[2]]
        economy.firm_lookup[5] = dear
        for firm in economy.firms:
            firm.inventory_units = 100.0
        cheap.inventory_units = stock
        economy.payment_state["food_credit"] = {household.household_id: credit}
        plan = economy._batch_plan_consumption(
            {}, economy._build_category_market_snapshot(), {}, 0.0, 30.0,
            settled_income=True, budgets=np.zeros(150), indices=[0],
        )[household.household_id]
        economy.payment_book = book = PaymentBook(economy)
        book.income_settled = book.benefits_settled = True
        market = PaymentGoodsMarket(economy, {household.household_id: plan}, economy.firms)
        market.first_pass()
        market.second_pass()
        market.finish()
        return plan, sum(household.goods_inventory.values()), household.cash_balance


@pytest.mark.parametrize("week", [
    {},  # a dearer second shop
    {"minimum": 1.90, "dear_price": 5.0, "stock": 0.0},  # equal prices, one shop sold out
    {"credit": 15.0, "minimum": 2.0, "housing": 0.25},  # credit left over after the taste split
])
def test_week_already_covered_by_food_credit_is_unchanged(week):
    before, after = _credit_week(False, **week), _credit_week(True, **week)
    assert before[1] > 0.0
    assert after == before


def _live_plans(monkeypatch, sequence, switch):
    """(minimum, food units, services units) for every basket planned in a live town."""
    from economy import Economy
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    baskets = []
    original = Economy._batch_plan_consumption

    def record(self, *args, **kwargs):
        plans = original(self, *args, **kwargs)
        for household in self.households:
            units = {"food": 0.0, "services": 0.0}
            for firm_id, quantity in plans.get(household.household_id, {}).get("planned_purchases", {}).items():
                category = self.firm_lookup[firm_id].good_category.lower()
                if category in units:
                    units[category] += quantity
            baskets.append((household.min_food_per_tick, units["food"], units["services"]))
        return plans

    monkeypatch.setattr(Economy, "_batch_plan_consumption", record)
    cfg = clone_config()
    cfg.payment_sequence = sequence
    cfg.households.food_before_services = switch
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        for _ in range(40):
            economy.step()
    monkeypatch.undo()
    assert baskets
    return baskets


def _short_but_buys_services(baskets):
    return sum(food < minimum - 1e-6 and services > 1e-6 for minimum, food, services in baskets)


def test_live_income_first_town_never_plans_services_while_short_of_food(monkeypatch):
    assert _short_but_buys_services(_live_plans(monkeypatch, "income_first", False)) > 0
    assert _short_but_buys_services(_live_plans(monkeypatch, "income_first", True)) == 0


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_unchanged(monkeypatch, sequence):
    assert _live_plans(monkeypatch, sequence, True) == _live_plans(monkeypatch, sequence, False)


def _worker(cash, deposit, **fields):
    return HouseholdAgent(
        household_id=1, skills_level=0.5, age=30, cash_balance=cash, bank_deposit=deposit,
        subsistence_min_cash=50.0, wage=40.0, employer_id=1, **fields,
    )


def _asks_for_loan(household):
    bank = BankAgent(cash_reserves=10_000.0)
    bank.household_credit_scores[1] = 0.8
    household.maybe_request_consumption_loan(bank=bank)
    return household.needs_consumption_loan


@pytest.mark.parametrize("sequence, switch, deposit, asks", [
    ("income_first", True, 400.0, False),  # savings cover it
    ("income_first", True, 0.0, True),     # nothing saved: still asks
    ("income_first", True, 33.0, True),    # 20 + 90% of 33 = 49.70, still short
    ("income_first", True, 34.0, False),   # 20 + 90% of 34 = 50.60
    ("income_first", False, 400.0, True),
    ("income_late", True, 400.0, True),
    ("legacy", True, 400.0, True),
])
def test_loan_request_counts_bank_savings(sequence, switch, deposit, asks):
    with _sequence(sequence, bank=switch):
        assert _asks_for_loan(_worker(20.0, deposit)) is asks


def _labor(cash, deposit):
    household = _worker(cash, deposit, reservation_wage=40.0, renting_from_firm_id=2)
    return household.plan_labor_supply(category_expected_prices={"housing": 50.0, "food": 5.0})


def test_savings_in_the_bank_calm_money_stress():
    with _sequence("income_first"):
        saver, broke, cash_rich = _labor(0.0, 1000.0), _labor(0.0, 0.0), _labor(900.0, 0.0)
        assert saver["reservation_wage"] == cash_rich["reservation_wage"]
        assert broke["reservation_wage"] < saver["reservation_wage"]
        assert broke["searching_for_job"] and not saver["searching_for_job"]
    with _sequence("income_first", bank=False):
        assert _labor(0.0, 1000.0) == broke


def test_deciding_moves_no_money():
    with _sequence("income_first"):
        household = _worker(20.0, 400.0)
        _asks_for_loan(household)
        household.plan_labor_supply()
        assert (household.cash_balance, household.bank_deposit) == (20.0, 400.0)
