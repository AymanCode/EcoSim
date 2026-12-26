"""Owners learn about people from the ones they hired (``firms.owners_learn_people``)."""

import contextlib
import io
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pytest

from config import CONFIG, clone_config, use_config
from firm_hiring import pick_applicants, value_for_pay, weakest_first
from owner_character import OwnerCharacter
from owner_lessons import count_hires, first_impression_spread, learn_experience_worth
from payment_payroll import enforce_private_payroll
from sim_setup import build_economy_from_setup

MIDDLE = OwnerCharacter(0.5, 0.5, 0.5, 0.5)
UNITS = (1.0, 7.0)


def _shop(factory, category="Food", patience=0.5, picks=True, **fields):
    shop = factory.firm(firm_id=9, category=category, is_baseline=not picks, **fields)
    shop.owner_picks_staff = picks
    shop.owner = replace(MIDDLE, patience=patience) if picks else None
    return shop


def test_on_by_default():
    assert clone_config().firms.owners_learn_people is True


# --- a better eye with practice -----------------------------------------------

def test_first_impressions_get_better_with_every_hire_up_to_a_point(factory):
    spread = [first_impression_spread(_shop(factory, people_hired=n), CONFIG.firms) for n in (0, 20, 60, 5_000)]
    usual = CONFIG.firms.applicant_misjudgement
    assert spread == [usual, pytest.approx(usual / 2), pytest.approx(usual / 4), pytest.approx(usual / 4)]


@pytest.mark.parametrize("category", ["Food", "Services"])
def test_a_practised_owner_picks_better_people_than_a_new_one(factory, category):
    ids = np.arange(400)
    rng = np.random.default_rng(3)
    skills, years = rng.random(400), rng.random(400) * 8.0
    true_worth = value_for_pay(category == "Services", skills, years, 0.5, UNITS)

    def average_pick(hired):
        shop = _shop(factory, category, people_hired=hired)
        return true_worth[pick_applicants(shop, {}, CONFIG.firms, 1, ids, skills, years, 40)].mean()

    assert average_pick(0) < average_pick(60) < np.sort(true_worth)[-40:].mean() + 1e-12


def test_a_hire_the_shop_could_not_pay_is_not_counted(factory):
    people = [factory.household(household_id=i, employer_id=9, wage=40.0) for i in (1, 2, 3)]
    shop = _shop(factory, employees=[1, 2, 3], actual_wages={1: 40.0, 2: 40.0, 3: 40.0}, cash_balance=85.0)
    shop.last_tick_actual_hires = 2
    economy = factory.economy(households=people, firms=[shop], government=factory.government())
    economy.payment_sequence, economy.bank = "income_first", None
    for person in people:
        person.employer_id = 9
    economy.payment_book = SimpleNamespace(funded_payroll_firms=set())
    economy._left_for_better_job = {}
    outcome = {9: {"hired_households_ids": [2, 3], "confirmed_layoffs_ids": [], "actual_wages": {}}}
    enforce_private_payroll(economy, outcome, {})
    count_hires([shop], CONFIG.firms)
    assert len(shop.employees) == 2 and shop.people_hired == 1


# --- what experience is worth here --------------------------------------------

def _make(factory, *, planned, years=5, staff=6, on=True, **shop_fields):
    """One week's production in a shop whose staff all have ``years`` in the trade."""
    people = [factory.household(household_id=i, employer_id=9, skills_level=0.5,
                                category_experience={"Food": 52 * years}) for i in range(1, staff + 1)]
    shop = _shop(factory, employees=[p.household_id for p in people], production_capacity_units=1e6, **shop_fields)
    economy = factory.economy(households=people, firms=[shop], government=factory.government())
    cfg = clone_config()
    cfg.firms.owners_learn_people = on
    with use_config(cfg):
        return shop, economy._calculate_experience_adjusted_production(shop, planned)


def test_the_owner_loses_faith_in_experience_only_where_headcount_is_the_limit(factory):
    crowded, _ = _make(factory, planned=1e5)
    roomy, _ = _make(factory, planned=1.0)
    assert crowded.experience_worth == pytest.approx(1.0 - 0.06)
    assert roomy.experience_worth == pytest.approx(1.0)


def test_experience_that_starts_to_pay_again_wins_the_owner_back(factory):
    assert _make(factory, planned=1.0, experience_worth=0.6)[0].experience_worth == pytest.approx(0.6 + 0.06 * 0.4)


def test_a_limit_reached_halfway_counts_for_half(factory):
    shop = _shop(factory)
    learn_experience_worth(shop, CONFIG.firms, made=110.0, made_without_years=100.0, extra_expected=0.2)
    assert shop.experience_worth == pytest.approx(1.0 - 0.06 * 0.5)


def test_a_patient_owner_changes_their_mind_slowly(factory):
    slow, fast = (_make(factory, planned=1e5, patience=p)[0].experience_worth for p in (1.0, 0.0))
    assert (slow, fast) == (pytest.approx(0.98), pytest.approx(0.90))


@pytest.mark.parametrize("week", [{"staff": 1}, {"years": 0}, {"planned": 0.0}, {"picks": False}, {"on": False}])
def test_weeks_that_show_nothing_teach_nothing(factory, week):
    shop, _ = _make(factory, **{"planned": 1e5, **week})
    assert shop.experience_worth == 1.0


@pytest.mark.parametrize("planned", [1.0, 37.0, 1e5])
def test_what_the_shop_makes_does_not_change(factory, planned):
    assert _make(factory, planned=planned)[1] == _make(factory, planned=planned, on=False)[1]


def test_an_owner_who_saw_no_gain_from_experience_hires_the_beginner(factory):
    cfg = clone_config()
    cfg.firms.applicant_misjudgement = 0.0
    args = ({}, cfg.firms, 1, np.array([1, 2]), np.array([0.5, 0.5]), np.array([5.0, 0.0]), 1)
    assert pick_applicants(_shop(factory), *args).tolist() == [0]
    assert pick_applicants(_shop(factory, experience_worth=0.5), *args).tolist() == [1]


@pytest.mark.parametrize("patience", [0.0, 0.5, 1.0])
def test_a_loyal_ten_year_worker_always_outlasts_last_weeks_beginner(factory, patience):
    shop = _shop(factory, patience=patience)
    for _ in range(500):
        learn_experience_worth(shop, CONFIG.firms, made=100.0, made_without_years=100.0, extra_expected=0.3)
    assert shop.experience_worth == CONFIG.firms.owner_experience_floor
    people = {1: factory.household(household_id=1, category_experience={"Food": 520}), 2: factory.household(household_id=2)}
    shop.staff_weeks = {1: 520, 2: 1}
    assert weakest_first(shop, people, CONFIG.firms, [1, 2]) == [2, 1]


def test_a_services_owner_does_not_judge_by_it():
    full, half = (value_for_pay(True, [0.2, 0.8], [0, 9], 0.5, UNITS, experience_worth=worth) for worth in (1.0, 0.5))
    assert np.array_equal(full, half)


# --- a whole town -------------------------------------------------------------

def _town(on, sequence="income_first", weeks=70, watch=None):
    cfg = clone_config()
    cfg.firms.owners_learn_people = on
    setup = SimpleNamespace(num_households=150, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 5)
        for _ in range(weeks):
            economy.step()
            if watch:
                watch(economy)
    return economy


def test_owners_count_the_people_they_took_on_after_warm_up_and_nobody_else_learns():
    counted = {}

    def watch(economy):
        for event in economy.last_labor_events:
            firm = economy.firm_lookup.get(event["firm_id"])
            if event["event_type"] == "hire" and firm is not None and firm.owner_picks_staff and not economy.in_warmup:
                counted[firm.firm_id] = counted.get(firm.firm_id, 0) + 1

    economy = _town(True, watch=watch)
    assert sum(counted.values()) > 20
    for firm in economy.firms:
        assert firm.people_hired == counted.get(firm.firm_id, 0)
        if not firm.owner_picks_staff or firm.good_category != "Food":
            assert firm.experience_worth == 1.0
    assert any(firm.experience_worth < 1.0 for firm in economy.firms)


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_untouched(sequence):
    cash = [[(round(agent.cash_balance, 6)) for agent in (*town.households, *town.firms)]
            for town in (_town(on, sequence, 45) for on in (True, False))]
    assert cash[0] == cash[1]
