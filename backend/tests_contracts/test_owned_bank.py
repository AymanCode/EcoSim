"""A bank owned by a few families: lending, guarantees, rates and the weekly payout."""
import pytest
from pydantic import ValidationError

from agents import BankAgent, LoanContract
from config import SimulationConfig, clone_config, use_config
from economy import Economy
from owned_bank import close_bank_week, lending_rate, set_up_owned_bank
from payment_loans import _write_off, collect_firm_dues, quoted_annual_rate
from payment_projects import start_payment_mortgage_project
from payments import PaymentBook
from server import SetupConfig
from sim_setup import build_economy_from_setup
from tests_contracts.conftest import total_money_net_of_injections, total_money_with_bank


@pytest.fixture(params=["income_first", "income_late"])
def world(factory, request):
    cfg = clone_config()
    cfg.payment_sequence = request.param
    with use_config(cfg):
        families = [factory.household(household_id=i, cash_balance=0.0) for i in range(5)]
        firm = factory.firm(firm_id=91, category="Food", is_baseline=False, cash_balance=0.0)
        bank = BankAgent()
        set_up_owned_bank(bank, 5, seed=42, guarantee_share=0.8)
        bank.cash_reserves = 100_000.0
        ec = Economy(families, [firm], factory.government(cash_balance=50_000.0), bank=bank)
        ec.payment_book = PaymentBook(ec, timing=request.param)
        ec.current_tick = 11
        firm.trailing_revenue_12t = 1_000.0
        yield ec, firm, bank


def borrow(ec, firm, amount, purpose="working_capital"):
    return ec._issue_firm_loan(firm, amount=amount, term_ticks=52, govt_rate=0.03, purpose=purpose)


def give_cash_flow(ec, firm, weekly):
    ec.payment_state["prior_settled_firm_operating_cashflow"] = {firm.firm_id: weekly}


def test_sound_firm_borrows_from_the_bank_without_a_guarantee(world):
    ec, firm, bank = world
    give_cash_flow(ec, firm, 1_000.0)
    treasury = ec.government.cash_balance
    assert borrow(ec, firm, 5_000.0) == 5_000.0
    loan = bank.active_loans[0]
    assert (loan["funder"], loan["guarantee_share"]) == ("bank", 0.0)
    assert bank.cash_reserves == 95_000.0
    assert ec.government.cash_balance == treasury


def test_refused_firm_gets_a_guaranteed_bank_loan_not_treasury_cash(world):
    ec, firm, bank = world
    treasury = ec.government.cash_balance
    assert borrow(ec, firm, 5_000.0) == 5_000.0
    loan = bank.active_loans[0]
    assert (loan["funder"], loan["guarantee_share"]) == ("bank", 0.8)
    assert ec.government.cash_balance == treasury
    assert firm.government_loan_remaining == 0.0
    # The guarantee also makes the loan cheaper than the same risk without one.
    assert loan["rate"] < bank._risk_adjusted_rate(0.5)


@pytest.mark.parametrize("block", ["no_guarantee", "recent_default", "wage_arrears", "reserves"])
def test_refusals_move_no_money(world, block):
    ec, firm, bank = world
    purpose = "working_capital"
    if block == "no_guarantee": bank.guarantee_share = 0.0
    if block == "recent_default": ec.payment_state["loan_credit_cooldown_until"] = {("firm", 91): 12}
    if block == "wage_arrears": firm.payment_wage_arrears, purpose = 1.0, "investment"
    if block == "reserves": bank.cash_reserves = 10.0
    before = (firm.cash_balance, bank.cash_reserves, ec.government.cash_balance)
    assert borrow(ec, firm, 5_000.0, purpose) == 0.0
    assert (firm.cash_balance, bank.cash_reserves, ec.government.cash_balance) == before
    assert not bank.active_loans


def test_town_hall_pays_its_share_of_lost_principal_and_owes_what_it_cannot_pay(world):
    ec, firm, bank = world
    borrow(ec, firm, 5_000.0)
    money = total_money_with_bank(ec)
    _write_off(ec, bank.active_loans[0])
    assert bank.guarantee_owed == pytest.approx(4_000.0)
    ec.government.cash_balance = 1_500.0
    money -= 48_500.0
    close_bank_week(ec)
    assert ec.government.cash_balance == pytest.approx(0.0)
    assert bank.guarantee_owed == pytest.approx(2_500.0)
    assert bank.undistributed_profit == pytest.approx(-3_500.0)
    assert total_money_with_bank(ec) == pytest.approx(money)
    ec.government.cash_balance = 10_000.0
    bank.reset_tick_telemetry()
    close_bank_week(ec)
    assert ec.government.cash_balance == pytest.approx(7_500.0)
    assert bank.undistributed_profit == pytest.approx(-1_000.0)


def test_owners_share_profit_only_after_losses_are_earned_back(world):
    ec, firm, bank = world
    bank.book_profit(-100.0)
    bank.book_profit(70.0)
    close_bank_week(ec)
    assert all(h.cash_balance == 0.0 for h in ec.households)
    bank.book_profit(90.0)
    close_bank_week(ec)
    paid = {h.household_id: h.cash_balance for h in ec.households if h.cash_balance}
    assert set(paid) == set(bank.owner_household_ids) and len(paid) == 3
    assert sum(paid.values()) == pytest.approx(60.0)
    owner = ec.household_lookup[bank.owner_household_ids[0]]
    assert owner.last_tick_ledger["dividends"] == owner.last_dividend_income == pytest.approx(20.0)
    assert bank.undistributed_profit == 0.0


def test_thin_equity_holds_the_payout_back(world):
    ec, _, bank = world
    bank.total_deposits = 95_000.0
    bank.book_profit(500.0)
    close_bank_week(ec)
    assert bank.last_tick_owner_payout == 0.0
    assert bank.undistributed_profit == pytest.approx(500.0)


def test_rates_rise_with_risk_and_savers_share_recent_profit(world):
    ec, _, bank = world
    assert lending_rate(0.03, 0.2) > lending_rate(0.03, 0.9) > 0.03
    assert lending_rate(0.03, 0.2, guarantee_share=0.8) < lending_rate(0.03, 0.2)
    bank.total_deposits = 50_000.0
    bank.update_deposit_rate()
    assert bank.deposit_rate == 0.0
    bank.book_profit(20.0)
    close_bank_week(ec)
    bank.update_deposit_rate()
    assert bank.deposit_rate == pytest.approx(20.0 * 52 * 0.4 / 50_000.0)
    close_bank_week(ec)
    assert bank.base_interest_rate > 0.03


def test_repayments_and_running_costs_keep_money_constant(world):
    ec, firm, bank = world
    borrow(ec, firm, 5_000.0)
    money = total_money_with_bank(ec)
    ec.current_tick += 1
    assert collect_firm_dues(ec) > 0.0
    assert bank.undistributed_profit == pytest.approx(bank.last_tick_interest_income)
    close_bank_week(ec)
    interest = bank.last_tick_interest_income
    cost = 0.01 / 52 * bank.total_loans_outstanding
    assert bank.last_tick_owner_payout == pytest.approx(interest - cost)
    assert sum(h.cash_balance for h in ec.households) == pytest.approx(interest - cost)
    assert bank.equity == pytest.approx(100_000.0)
    assert total_money_with_bank(ec) == pytest.approx(money)


def test_savers_are_paid_their_share_even_in_a_week_without_loan_income(world):
    ec, _, bank = world
    saver = ec.households[0]
    saver.bank_deposit = 10_000.0
    bank.accept_deposit(0, 10_000.0)
    bank.book_profit(20.0)
    close_bank_week(ec)
    bank.reset_tick_telemetry()
    bank.update_deposit_rate()
    due = 10_000.0 * bank.deposit_rate / 52
    cash, equity, money = saver.cash_balance, bank.equity, total_money_with_bank(ec)
    ec._process_bank_deposits()
    assert due == pytest.approx(8.0)
    assert saver.cash_balance - cash == pytest.approx(due)
    assert bank.equity == pytest.approx(equity - due)
    assert total_money_with_bank(ec) == pytest.approx(money)
    close_bank_week(ec)
    assert bank.undistributed_profit == pytest.approx(-due)


def test_rate_cap_holds_after_the_quote_shift(world):
    ec, _, bank = world
    bank.base_interest_rate = 0.15
    ec.config.payment_annual_quote_shift = 0.05
    assert quoted_annual_rate(ec, bank._risk_adjusted_rate(0.15)) == pytest.approx(0.20)


def test_older_loan_loses_only_its_principal(world):
    ec, _, bank = world
    loan = bank.originate_loan("firm", 91, 1_000.0, 0.10, 52)
    loan.update(claim_id="old", funder="bank")
    _write_off(ec, loan)
    assert bank.undistributed_profit == pytest.approx(-1_000.0)
    assert bank.equity == pytest.approx(99_000.0)


def test_new_mortgage_and_investment_loan_record_the_owned_bank_rate(world, factory):
    ec, firm, bank = world
    landlord = factory.firm(firm_id=92, category="Housing", cash_balance=0.0, price=500.0)
    landlord.max_rental_units, landlord.current_tenants = 4, [0, 1, 2, 3]
    landlord.needs_housing_expansion_loan, landlord.housing_expansion_loan_amount = True, 1_000.0
    ec.firms.append(landlord)
    ec.firm_lookup[92] = landlord
    expected = bank._risk_adjusted_rate(0.5)
    assert start_payment_mortgage_project(ec, landlord)
    assert landlord.housing_active_loans[0].origination_tick_rate * 52 == pytest.approx(expected)
    firm.needs_investment_loan, firm.investment_loan_amount = True, 1_000.0
    ec._offer_investment_loans()
    assert bank.active_loans[-1]["guarantee_share"] == 0.8
    assert firm.current_loan_rate == bank.active_loans[-1]["rate"]


def test_mortgage_is_a_bank_asset_until_repaid_or_lost(world, factory):
    ec, _, bank = world
    landlord = factory.firm(firm_id=92, category="Housing", cash_balance=1_000.0)
    ec.firms.append(landlord)
    ec.firm_lookup[92] = landlord
    bank.cash_reserves -= 4_000.0
    bank.mortgages_held = 4_000.0
    landlord.housing_active_loans = [LoanContract(
        principal_remaining=4_000.0, pmt_per_tick=100.0, ticks_remaining=52,
        origination_tick_rate=0.001, claim_id="m", contract_version=2, first_due_tick=12)]
    assert bank.equity == pytest.approx(100_000.0)
    ec._service_housing_mortgage_debt()
    assert bank.mortgages_held == pytest.approx(3_904.0)
    assert bank.equity == pytest.approx(100_004.0)
    landlord.cash_balance = 0.0
    ec._payment_settle_exit_creditors(landlord, [])
    assert bank.mortgages_held == 0.0
    assert bank.undistributed_profit == pytest.approx(4.0 - 3_904.0)


def build(**changes):
    setup = SetupConfig(num_households=60, num_firms=2, seed=7, **changes)
    return build_economy_from_setup(setup, 7)[0]


def test_only_payment_towns_with_the_switch_on_get_an_owned_bank():
    with use_config(clone_config()):
        owned = build(payment_sequence="income_first").bank
        assert len(owned.owner_household_ids) == 3 and owned.cash_reserves == 42_000.0
        for changes in ({"payment_sequence": "legacy"},
                        {"payment_sequence": "income_first", "payment_owned_bank_enabled": False}):
            bank = build(**changes).bank
            assert not bank.owner_household_ids and bank.cash_reserves == 90_000.0


@pytest.mark.parametrize("sequence", ["income_first", "income_late"])
def test_town_with_an_owned_bank_keeps_its_money(sequence):
    with use_config(clone_config()):
        ec = build(payment_sequence=sequence)
        start = total_money_net_of_injections(ec)
        paid = 0.0
        for _ in range(60):
            ec.step()
            paid += ec.bank.last_tick_owner_payout
            assert total_money_net_of_injections(ec) == pytest.approx(start, abs=1e-3)
        assert paid > 0.0


def test_invalid_settings_are_rejected():
    with pytest.raises(ValidationError): SetupConfig(payment_loan_guarantee_share=1.1)
    with pytest.raises(ValidationError): SetupConfig(payment_owned_bank_enabled="false")
    with pytest.raises(ValueError): SimulationConfig(payment_loan_guarantee_share=-0.1)
    with pytest.raises(ValueError): SimulationConfig(payment_owned_bank_enabled=1)
