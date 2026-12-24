"""income_first households bank all but a week's money, and their bank money counts (``households.everyday_banking``)."""

import contextlib
import io
from types import SimpleNamespace

import pytest

from agents import BankAgent, HouseholdAgent
from config import clone_config, use_config
from household_banking import money_in_reach, money_to_bank, savings_held
from payment_sectors import settle_payment_rent
from payments import PaymentBook
from sim_setup import build_economy_from_setup


def _config(*, on=True, sequence="income_first"):
    cfg = clone_config()
    cfg.payment_sequence = sequence
    cfg.households.everyday_banking = on
    return cfg


def _banked(factory, *, cash=0.0, deposit=0.0, firms=(), **household):
    """A one-household economy with a bank holding that household's deposit."""
    person = factory.household(household_id=1, cash_balance=cash, **household)
    person.bank_deposit = deposit
    bank = BankAgent(cash_reserves=100_000.0 + deposit)
    bank.total_deposits = deposit
    economy = factory.economy(households=[person], firms=list(firms))
    economy.bank = bank
    economy.in_warmup = False
    economy.current_tick = economy.warmup_ticks + 1
    economy.payment_book = PaymentBook(economy)
    return economy, person, bank


def test_on_by_default():
    assert clone_config().households.everyday_banking is True


@pytest.mark.parametrize("cash, shopping, food, rent, banked", [
    (500.0, 30.0, 10.0, 14.0, 456.0),
    (500.0, 0.0, 10.0, 14.0, 476.0),  # a week without shopping still leaves money for minimum food
    (40.0, 30.0, 10.0, 14.0, 0.0),
    (-5.0, 0.0, 10.0, 0.0, 0.0),
])
def test_everything_beyond_a_week_is_banked(cash, shopping, food, rent, banked):
    assert money_to_bank(cash, shopping, food, rent) == pytest.approx(banked)


@pytest.mark.parametrize("on, sequence, reach, held", [
    (True, "income_first", 95.0, 105.0), (False, "income_first", 5.0, 5.0),
    (True, "income_late", 5.0, 5.0), (True, "legacy", 5.0, 5.0),
])
def test_bank_money_counts_only_on_income_first(on, sequence, reach, held):
    person = SimpleNamespace(cash_balance=5.0, bank_deposit=100.0)
    with use_config(_config(on=on, sequence=sequence)):
        assert money_in_reach(person) == pytest.approx(reach)
        assert savings_held(person) == pytest.approx(held)


def _sweep(factory, *, on=True, cash=500.0, shopping=30.0):
    with use_config(_config(on=on)):
        landlord = factory.firm(firm_id=2, category="Housing", price=14.0, current_tenants=[1])
        economy, person, bank = _banked(factory, cash=cash, firms=[landlord])
        person.renting_from_firm_id, person.monthly_rent = 2, 14.0
        person.last_consumption_spending = shopping
        economy._process_bank_deposits()
    return economy, person, bank


def test_a_household_keeps_its_shopping_and_rent_as_cash(factory):
    economy, person, bank = _sweep(factory)
    assert person.cash_balance == pytest.approx(44.0)
    assert person.bank_deposit == bank.total_deposits == economy.last_tick_end_tick_deposit_sweeps == pytest.approx(456.0)
    assert bank.cash_reserves == pytest.approx(100_456.0)


def test_a_dollar_is_not_worth_a_trip_to_the_bank(factory):
    assert _sweep(factory, cash=45.0)[1].bank_deposit == 0.0
    assert _sweep(factory, cash=45.5)[1].bank_deposit == pytest.approx(1.5)


def test_switched_off_most_cash_stays_at_home(factory):
    _, person, _ = _sweep(factory, on=False)
    assert person.cash_balance > 150.0


def _saver(cash, deposit):
    person = HouseholdAgent(household_id=7, skills_level=0.3, age=30, cash_balance=cash)
    person.bank_deposit, person.expected_wage = deposit, 40.0
    return person


def test_a_saver_accepts_the_prices_the_same_cash_would():
    prices = (5.0, 20.0, 400.0)
    with use_config(_config()):
        banked = _saver(40.0, 1_000.0)._get_category_price_cap("services", precomputed_prices=prices)
        in_cash = _saver(940.0, 0.0)._get_category_price_cap("services", precomputed_prices=prices)
        poor = _saver(40.0, 0.0)._get_category_price_cap("services", precomputed_prices=prices)
    assert banked == pytest.approx(in_cash) and banked > poor


def test_a_saver_out_of_work_lowers_their_pay_no_faster_than_with_the_same_cash():
    def hopes(cash, deposit):
        person = _saver(cash, deposit)
        person.apply_labor_outcome({"employer_id": None, "wage": 0.0, "employer_category": None})
        return person.expected_wage

    with use_config(_config()):
        assert hopes(5.0, 1_000.0) == hopes(905.0, 0.0) > hopes(5.0, 0.0)


def _rent_a_home(factory, *, on):
    with use_config(_config(on=on)):
        landlord = factory.firm(firm_id=2, category="Housing", price=60.0, max_rental_units=3, cash_balance=0.0)
        economy, person, bank = _banked(factory, cash=10.0, deposit=1_000.0, firms=[landlord])
        person.renting_from_firm_id, person.owns_housing = None, False
        settle_payment_rent(economy)
    return person, landlord, bank


def test_bank_money_rents_a_home(factory):
    person, landlord, bank = _rent_a_home(factory, on=True)
    assert person.renting_from_firm_id == 2 and landlord.cash_balance == pytest.approx(60.0)
    assert person.cash_balance == pytest.approx(0.0)
    assert person.bank_deposit == bank.total_deposits == pytest.approx(950.0)
    assert _rent_a_home(factory, on=False)[0].renting_from_firm_id is None


def test_a_bank_short_of_cash_takes_no_rent_without_giving_a_home(factory):
    with use_config(_config()):
        landlord = factory.firm(firm_id=2, category="Housing", price=60.0, max_rental_units=3, cash_balance=0.0)
        economy, person, bank = _banked(factory, cash=10.0, deposit=1_000.0, firms=[landlord])
        person.renting_from_firm_id, person.owns_housing = None, False
        bank.cash_reserves = 20.0
        settle_payment_rent(economy)
    assert person.renting_from_firm_id is None and landlord.cash_balance == 0.0
    assert person.cash_balance == pytest.approx(30.0) and person.bank_deposit == pytest.approx(980.0)


def _start_a_firm(factory, *, on):
    with use_config(_config(on=on)):
        landlord = factory.firm(firm_id=1, category="Housing", max_rental_units=10)
        economy, person, bank = _banked(factory, cash=100.0, deposit=8_000.0, firms=[landlord])
        economy.config.payment_bank_startup_loans_enabled = False
        economy.government.cash_balance = 0.0
        economy.target_total_firms = 4
        economy._maybe_create_new_firms()
    return economy, person, bank


def test_bank_money_starts_a_firm(factory):
    economy, person, bank = _start_a_firm(factory, on=True)
    assert economy.firms[-1].cash_balance == 5_000.0 and economy.firms[-1].owners == [1]
    assert person.cash_balance == pytest.approx(0.0)
    assert person.bank_deposit == bank.total_deposits == pytest.approx(3_100.0)
    assert len(_start_a_firm(factory, on=False)[0].firms) == 1


@pytest.mark.parametrize("startup_loans", [False, True])
def test_a_bank_short_of_cash_leaves_the_firm_to_someone_who_can_pay(factory, startup_loans):
    with use_config(_config()):
        landlord = factory.firm(firm_id=1, category="Housing", max_rental_units=10)
        economy, saver, bank = _banked(factory, cash=100.0, deposit=8_000.0, firms=[landlord])
        neighbour = factory.household(household_id=2, cash_balance=6_000.0)
        economy.households.append(neighbour)
        economy.household_lookup[2] = neighbour
        economy.config.payment_bank_startup_loans_enabled = startup_loans
        economy.government.cash_balance = 0.0
        bank.cash_reserves = 1_000.0
        economy.target_total_firms = 4
        economy._maybe_create_new_firms()
    assert economy.firms[-1].owners == [2] and neighbour.cash_balance == pytest.approx(1_000.0)
    assert (saver.cash_balance, saver.bank_deposit, bank.cash_reserves) == (100.0, 8_000.0, 1_000.0)


class _BadLuck:
    """A random stream whose only shock takes $40 from everyone."""

    def __init__(self, _seed):
        self.rolls = iter([0.0])

    def random(self):
        return next(self.rolls, 1.0)

    def uniform(self, low, high):
        return -40.0 if low == -50 else high

    def sample(self, people, k):
        return list(people)


@pytest.mark.parametrize("on, paid", [(True, 40.0), (False, 10.0)])
def test_banking_does_not_shield_anyone_from_bad_luck(factory, monkeypatch, on, paid):
    with use_config(_config(on=on)):
        economy, person, _ = _banked(factory, cash=10.0, deposit=1_000.0)
        economy.__dict__.pop("_apply_random_shocks", None)  # the factory disables shocks
        treasury = economy.government.cash_balance
        monkeypatch.setattr("economy.random.Random", _BadLuck)
        economy._apply_random_shocks()
    assert economy.government.cash_balance - treasury == pytest.approx(paid)
    assert person.cash_balance + person.bank_deposit == pytest.approx(1_010.0 - paid)


def test_reported_wealth_and_poverty_count_bank_money(factory):
    def report(on):
        with use_config(_config(on=on)):
            economy, person, _ = _banked(factory, cash=20.0, deposit=980.0)
            economy.government.min_cash_threshold = 100.0
            return economy.get_economic_metrics()

    now, before = report(True), report(False)
    assert (now["wealth_p50"], now["households_below_poverty"]) == (pytest.approx(1_000.0), 0)
    assert (before["wealth_p50"], before["households_below_poverty"]) == (pytest.approx(20.0), 1)
    # Household cash and the money supply already count each dollar once, at home or in the bank's reserves.
    assert now["total_household_cash"] == before["total_household_cash"] == pytest.approx(20.0)
    assert now["total_economy_cash"] == before["total_economy_cash"]


def _town(**switches):
    setup = SimpleNamespace(
        num_households=120, num_firms=3, enable_llm_government=False, initial_policy={},
        disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    with use_config(_config(**switches)), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 42)
        for _ in range(30):
            economy.step()
    return economy


def test_a_live_town_banks_its_savings():
    on, off = _town(), _town(on=False)
    at_home = lambda town: sum(h.cash_balance for h in town.households) / sum(
        h.cash_balance + h.bank_deposit for h in town.households)
    assert at_home(on) < 0.5 * at_home(off)
    for town in (on, off):
        assert sum(h.bank_deposit for h in town.households) == pytest.approx(town.bank.total_deposits)
        assert min(h.cash_balance for h in town.households) >= -1e-6
