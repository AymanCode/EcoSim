"""income_first households shop cheaper as their cushion empties, and differ in how readily they see a doctor."""

import contextlib
import io

import numpy as np
import pytest

from agents import HouseholdAgent
from config import clone_config, use_config
from household_cushion import cushion_gap
from payment_sectors import _care_willingness, enqueue_payment_care_requests
from tests_contracts.test_household_cushion import _live_town

CHEAP, NICE = 1, 2


def _basket(gap, price_sensitivity=1.0, cheap_price=4.0, category="food"):
    household = HouseholdAgent(household_id=7, skills_level=0.5, age=30, cash_balance=100.0)
    household.price_sensitivity, household.quality_lavishness = price_sensitivity, 1.0
    household.food_consumed_last_tick = household.services_consumed_last_tick = 10.0
    household.awareness_pool = {category: [CHEAP, NICE]}
    prices, qualities = np.array([cheap_price, 6.0]), np.array([6.0, 8.0])
    cache = {category: {"firm_ids": np.array([CHEAP, NICE]), "prices": prices, "qualities": qualities,
                        "indices_by_firm_id": {CHEAP: (0,), NICE: (1,)}}}
    with use_config(clone_config()):
        planned = household._plan_category_purchases(
            20.0, {category: (cheap_price, 5.0, 6.0)}, category_fraction_override={category: 1.0},
            category_array_cache=cache, cushion_gap=gap)
    spent = {CHEAP: planned.get(CHEAP, 0.0) * cheap_price, NICE: planned.get(NICE, 0.0) * 6.0}
    return spent[CHEAP] / sum(spent.values()), sum(planned.values()), sum(spent.values())


def test_gap_runs_from_a_full_cushion_to_an_empty_one():
    assert cushion_gap(np.array([0.0, 2.0, 8.0, 30.0]), np.full(4, 8.0)).tolist() == [1.0, 0.75, 0.0, 0.0]


@pytest.mark.parametrize("category", ["food", "services"])
def test_an_emptier_cushion_sends_more_money_to_the_cheaper_shop(category):
    full, half, empty = (_basket(gap, category=category) for gap in (0.0, 0.5, 1.0))
    assert full[0] < half[0] < empty[0]
    assert full[1] < empty[1]  # the same money buys more
    assert empty[2] <= 20.0 + 1e-9


def test_price_minded_people_trade_down_further():
    assert _basket(1.0, price_sensitivity=0.6)[0] < _basket(1.0, price_sensitivity=1.5)[0]


def test_nobody_trades_down_when_prices_and_quality_already_favor_one_shop():
    assert _basket(1.0, cheap_price=6.0)[0] < 0.5  # same price, worse quality




def _town(**switches):
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    for name, value in switches.items():
        setattr(cfg.households, name, value)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        for _ in range(40):
            economy.step()
    return economy


def test_live_town_with_the_switch_off_keeps_no_gaps():
    assert _town(trade_down=False)._cushion_gaps is None


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_never_trade_down(sequence):
    assert _live_town(sequence, True, weeks=6)._cushion_gaps is None


def _care_town(preference, health=0.6, sequence="income_first", attitude=True):
    economy = _live_town("income_first", True, weeks=1)
    economy.payment_sequence = sequence
    cfg = clone_config()
    cfg.households.care_attitude = attitude
    for household in economy.households:
        household.healthcare_preference, household.health = preference, health
        household.healthcare_critical_threshold = 0.4
        household.cash_balance = 5_000.0
        household.queued_healthcare_firm_id, household.next_healthcare_request_tick = None, 0
        household.pending_healthcare_visits, household.payment_care_due_tick = 1, economy.current_tick
        household.payment_care_due_retry = False
    for firm in economy._healthcare_firms():
        firm.healthcare_queue.clear()
    with use_config(cfg):
        enqueue_payment_care_requests(economy)
    return sum(h.queued_healthcare_firm_id is not None for h in economy.households) / len(economy.households)


def test_willing_people_go_now_and_reluctant_people_mostly_wait():
    early, middle, late = (_care_town(preference) for preference in (1.2, 1.0, 0.8))
    assert early > 0.95
    assert late == pytest.approx(0.30, abs=0.12)
    assert late < middle < early


def test_someone_in_danger_goes_at_once_whatever_their_attitude():
    assert _care_town(0.8, health=0.3) == 1.0


def test_attitude_changes_nothing_with_the_switch_off_or_on_income_late():
    assert _care_town(0.8, attitude=False) == _care_town(1.2, attitude=False)
    assert _care_town(0.8, sequence="income_late") == _care_town(1.2, sequence="income_late")


def test_willingness_spans_the_configured_range():
    class Person:
        healthcare_preference = 0.8

    with use_config(clone_config()):
        assert _care_willingness(Person) == pytest.approx(0.30)
        Person.healthcare_preference = 5.0
        assert _care_willingness(Person) == pytest.approx(1.0)
