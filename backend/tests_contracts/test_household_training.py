"""income_first people out of work train only when it earns back its price (``households.train_when_worth_it``)."""

import contextlib
import io
from types import SimpleNamespace

import numpy as np
import pytest

from agents import HouseholdAgent
from config import CONFIG, clone_config, use_config
from sim_setup import build_economy_from_setup


def _config(*, sequence="income_first", **households):
    cfg = clone_config()
    cfg.payment_sequence = sequence
    for name, value in households.items():
        setattr(cfg.households, name, value)
    return cfg


def _person(*, patience=0.5, expected_wage=45.0, skill=0.3, years=0):
    person = HouseholdAgent(household_id=7, skills_level=skill, age=30, cash_balance=1_000.0)
    low, high = CONFIG.households.frugality_range
    person.frugality, person.expected_wage = low + patience * (high - low), expected_wage
    person.category_experience = {"Food": 52 * years} if years else {}
    return person


def _pays_off(person, cost):
    with use_config(_config(training_cost=cost)):
        return person.training_pays_off()


def test_on_by_default():
    assert clone_config().households.train_when_worth_it is True


@pytest.mark.parametrize("patience, years", [(0.0, 2.0), (0.5, 6.0), (1.0, 10.0)])
def test_worth_it_when_the_extra_pay_covers_the_price_in_time(patience, years):
    person = _person(patience=patience)
    earned = 45.0 / 1.075 * 0.25 * 0.005 * 52 * years
    assert _pays_off(person, earned * 0.999) is True
    assert _pays_off(person, earned * 1.001) is False


def test_experience_is_not_counted_as_a_gain_from_the_lesson():
    earned = 45.0 / 1.225 * 0.25 * 0.005 * 52 * 6
    assert _pays_off(_person(years=5), earned * 0.999) is True
    assert _pays_off(_person(years=5), earned * 1.001) is False


def test_nobody_finds_a_hundred_dollar_lesson_worth_it():
    assert _pays_off(_person(patience=1.0, expected_wage=100.0, skill=0.0), 100.0) is False


def _student(factory, *, cash=1_000.0, deposit=0.0, above=1_000.0, sequence="income_first", **traits):
    person = factory.household(household_id=1, skills_level=0.3, employer_id=None, cash_balance=cash, **traits)
    person.expected_wage, person.bank_deposit = 45.0, deposit
    economy = factory.economy(households=[person], firms=[])
    economy.payment_sequence = sequence
    economy._above_cushion = None if above is None else np.array([above])
    return economy, person


def _train(economy, person, cost=4.0):
    with use_config(_config(training_cost=cost)):
        return economy._train_if_worth_it(0, person)


def test_a_cheap_lesson_is_bought_from_money_above_the_cushion(factory):
    economy, person = _student(factory)
    assert _train(economy, person) == 4.0
    assert person.cash_balance == 996.0 and person.skills_level == pytest.approx(0.305)
    assert person.education_active_this_tick is True


def test_the_cushion_is_never_spent_on_a_lesson(factory):
    economy, person = _student(factory, above=3.9)
    assert _train(economy, person) == 0.0
    assert person.cash_balance == 1_000.0 and person.skills_level == 0.3


@pytest.mark.parametrize("cash, trains", [(300.0, False), (301.0, True)])
def test_before_the_first_shop_it_takes_over_300_dollars(factory, cash, trains):
    economy, person = _student(factory, cash=cash, above=None)
    assert (_train(economy, person) > 0.0) is trains


def _town(*, sequence="income_first", weeks=30, seed=42, before=None, **households):
    """A small town run for some weeks, with every lesson bought as (household, was it a doctor, price)."""
    setup = SimpleNamespace(
        num_households=120, num_firms=3, enable_llm_government=False, initial_policy={},
        disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(_config(sequence=sequence, **households)), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        if before is not None:
            before(economy)
        lessons = []
        for _ in range(weeks):
            economy.step()
            lessons += [h for h in economy.households if h.education_active_this_tick]
    return economy, lessons


def _state(economy):
    return [(h.cash_balance, h.bank_deposit, h.skills_level, h.wage, h.employer_id, h.health) for h in economy.households]


def test_a_live_town_stops_buying_lessons_that_never_pay():
    assert len(_town()[1]) == 0
    assert len(_town(train_when_worth_it=False)[1]) > 0


def test_a_live_town_trains_again_when_lessons_are_cheap():
    economy, lessons = _town(training_cost=3.0)
    assert lessons and all(h.skills_level > 0.2 for h in lessons)
    economy_dear, _ = _town()
    skill = lambda e: sum(h.skills_level for h in e.households)
    assert skill(economy) > skill(economy_dear)


def test_doctors_are_the_same_with_and_without_the_rule():
    def doctors(economy):
        return [(h.household_id, h.skills_level, h.employer_id, h.medical_visit_capacity())
                for h in economy.households if h.medical_training_status == "doctor"]

    on, off = doctors(_town()[0]), doctors(_town(train_when_worth_it=False)[0])
    assert on and on == off


@pytest.mark.parametrize("status", ["student", "resident", "doctor"])
def test_the_rule_never_judges_medical_people(monkeypatch, status):
    judged = []
    monkeypatch.setattr(HouseholdAgent, "training_pays_off", lambda self: judged.append(self.household_id) or False)
    marked = []

    def mark(economy):
        person = next(h for h in economy.households if h.medical_training_status == "none" and h.skills_level < 0.5)
        person.medical_training_status = status
        marked.append(person.household_id)

    _town(weeks=3, before=mark)
    assert judged and marked[0] not in judged


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_unchanged(sequence):
    on, off = _town(sequence=sequence, weeks=12), _town(sequence=sequence, weeks=12, train_when_worth_it=False)
    assert on[1] and _state(on[0]) == _state(off[0])


def test_bank_savings_pay_for_a_lesson_when_cash_is_short():
    seen = {}

    def check(economy):
        index, person = next((i, h) for i, h in enumerate(economy.households) if h.medical_training_status == "none")
        person.employer_id, person.skills_level, person.expected_wage = None, 0.3, 45.0
        person.cash_balance = 1.0
        person.bank_deposit = 500.0
        economy.bank.accept_deposit(person.household_id, 500.0)
        economy._above_cushion = np.full(len(economy.households), 400.0)
        seen["paid"] = economy._train_if_worth_it(index, person)
        seen["cash"], seen["deposit"] = person.cash_balance, person.bank_deposit

    _town(weeks=0, before=check, training_cost=4.0)
    assert seen["paid"] == 4.0
    assert seen["cash"] == pytest.approx(0.0) and seen["deposit"] == pytest.approx(497.0)
