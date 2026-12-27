"""People open a shop for a reason, with their own money, run it, and close it when it pays too little (``firms.founders_have_reasons``)."""

import contextlib
import io
import random
from dataclasses import replace
from types import SimpleNamespace

import pytest

import founders
from agents import BankAgent
from config import CONFIG, clone_config, use_config
from economy import Economy
from owner_character import OwnerCharacter, review_profit
from payments import PaymentBook
from sim_setup import build_economy_from_setup
from tools.benchmarks.panel_money import total_money_net_of_injections

SMALL, MEDIUM, BIG = 0.99, 0.20, 0.01  # rolls that open a shop with $5,000, $20,000 or $30,000


@pytest.fixture
def switch():
    """Settings for a whole test: ``switch(False)`` turns the rule off."""
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg):
        yield lambda on: setattr(CONFIG.firms, "founders_have_reasons", on)


@pytest.fixture
def town(factory, switch, monkeypatch):
    """A small town with an open slot. ``guess`` fixes how hopeful everyone is, ``roll`` the size of the new shop."""
    def build(people, shops=(), *, roll=SMALL, bank_cash=100_000.0, guess=1.0):
        monkeypatch.setattr("economy.random", random)  # the town itself is built with real dice
        bank = BankAgent(cash_reserves=bank_cash)
        economy = Economy(list(people), list(shops), factory.government(), bank=bank)
        bank.total_deposits = sum(person.bank_deposit for person in people)
        economy.payment_book = PaymentBook(economy, timing="income_first")
        economy.current_tick, economy.in_warmup, economy.warmup_ticks = 60, False, 10
        economy.target_total_firms = 50
        monkeypatch.setattr("founders.optimism", lambda *_: guess)
        dice = SimpleNamespace(random=lambda: roll, choice=lambda values: values[0],
                               uniform=lambda low, high: (low + high) / 2,
                               choices=lambda rows, _: rows[:1])
        monkeypatch.setattr("economy.random", SimpleNamespace(Random=lambda *_: dice))
        monkeypatch.setattr("founders.random", SimpleNamespace(Random=lambda *_: dice))
        return economy
    return build


def _person(factory, household_id=1, money=40_000.0, **traits):
    return factory.household(household_id=household_id, cash_balance=money, **traits)


def _rival(factory, firm_id=8, category="Food", staff=4, price=6.0, offer=45.0, **more):
    """A shop anyone can walk past. Its staff do not live in the test town."""
    return factory.firm(firm_id=firm_id, category=category, is_baseline=False, price=price, wage_offer=offer,
                        employees=list(range(900, 900 + staff)), **more)


def _opened(economy):
    before = set(economy.firm_lookup)
    economy._maybe_create_new_firms()
    new = [firm for firm in economy.firms if firm.firm_id not in before]
    return new[0] if new else None


def test_on_by_default():
    assert clone_config().firms.founders_have_reasons is True


# --- who ----------------------------------------------------------------------

def _who_opens(factory, people, weeks=400, **town):
    """How often each person is the one who thinks about opening a shop."""
    economy = Economy(people, [], factory.government(), bank=None)
    counts = {person.household_id: 0 for person in people}
    for economy.current_tick in range(weeks):
        opening = founders.plan_opening(economy, [(p, p.cash_balance) for p in people], dict.fromkeys(founders.TRADES, (5_000.0, False)))
        if opening is not None:
            counts[opening.founder.household_id] += 1
    return counts


def test_off_the_lowest_id_opens_the_shop_and_a_bank_loan_shop_has_no_owner(factory, switch, town):
    switch(False)
    crowd = [_person(factory, i) for i in (1, 2)]
    assert _opened(town(crowd)).owners == [1]
    assert _opened(town(crowd, roll=MEDIUM)).owners == []


def test_years_in_the_trade_make_someone_likelier_to_open(factory, switch):
    crowd = [_person(factory, 1), _person(factory, 2, category_experience={"Food": 5 * 52}),
             _person(factory, 3, category_experience={"Food": 30 * 52})]
    counts = _who_opens(factory, crowd)
    assert counts[1] > 0
    assert 3.5 < counts[2] / counts[1] < 10.0  # six chances to one
    assert counts[3] / counts[2] < 1.5  # more than five years add nothing


def test_who_cannot_open_a_shop(factory, switch):
    crowd = [_person(factory, 1), _person(factory, 2, health=0.05), _person(factory, 3, medical_training_status="student"),
             _person(factory, 4, money=4_000.0), _person(factory, 5)]
    economy = Economy(crowd, [], factory.government(), bank=None,
                      queued_firms=[factory.firm(firm_id=9, is_baseline=False, owners=[5])])
    sizes = dict.fromkeys(founders.TRADES, (5_000.0, False))
    drawn = set()
    for economy.current_tick in range(60):
        drawn.add(founders.plan_opening(economy, [(p, p.cash_balance) for p in crowd], sizes).founder.household_id)
    assert drawn == {1}


# --- what ---------------------------------------------------------------------

@pytest.mark.parametrize("trade", founders.TRADES)
def test_a_founder_opens_in_the_trade_they_know(factory, town, trade):
    other = "Food" if trade == "Services" else "Services"
    shop = _opened(town([_person(factory, category_experience={trade: 60, other: 20})]))
    assert shop.good_category == trade


def test_a_newcomer_goes_where_more_shops_have_a_queue(factory, town):
    shops = [_rival(factory, 8), _rival(factory, 9), _rival(factory, 10, "Services", price=30.0), _rival(factory, 11, "Services", price=30.0)]
    economy = town([_person(factory)], shops)
    economy.current_tick_unmet_demand_by_firm = {8: 1.0, 9: 1.0, 10: 5_000.0}  # a longer queue is not a wider shortage
    assert founders.busier_trade(economy) == "Food"
    economy.current_tick_unmet_demand_by_firm = {}
    economy.firms.pop()
    assert founders.busier_trade(economy) == "Services"  # no queue anywhere: the trade with fewer shops


# --- why ----------------------------------------------------------------------

def test_a_shop_opens_only_when_it_beats_what_the_founder_lives_on(factory, town):
    """Four staff making 21.2 units at $3 and paid $45: about $74 a week left."""
    cook = {"category_experience": {"Food": 100}}
    rival = lambda **more: _rival(factory, staff=4, price=3.0, **more)
    assert founders.expected_to_keep(town([_person(factory)], [rival()]), _person(factory), "Food", 0.0) == pytest.approx(74.4)
    assert _opened(town([_person(factory, **cook)], [rival()])) is not None  # lives on the benefit
    assert _opened(town([_person(factory, employer_id=77, wage=80.0, **cook)], [rival()])) is None  # well paid
    assert _opened(town([_person(factory, employer_id=77, wage=60.0, **cook)], [rival()])) is not None
    assert _opened(town([_person(factory, employer_id=77, wage=80.0, **cook)], [rival()], guess=1.2)) is not None  # hopeful
    assert _opened(town([_person(factory, **cook)], [rival()], guess=0.7)) is None  # sees no profit in it
    assert _opened(town([_person(factory, employer_id=77, wage=500.0, **cook)])) is not None  # nobody sells food


def test_a_founder_judges_the_small_shop_they_can_open_not_the_big_ones_they_see(factory, town):
    def keeps(staff):
        shops = [_rival(factory, category="Services", staff=staff, price=15.0)]
        return founders.expected_to_keep(town([_person(factory)], shops), _person(factory), "Services", 0.0)
    assert keeps(80) == pytest.approx(keeps(5)) and keeps(5) > keeps(3)


def test_land_tax_and_loan_interest_count_against_opening(factory, town):
    person = _person(factory)
    plain, taxed = (founders.expected_to_keep(town([person], [_rival(factory, land_tax_rate=rate)]), person, "Food", 0.0)
                    for rate in (0.0, 2.0))
    assert taxed == pytest.approx(plain - 2.0 * CONFIG.firms.food_shop_land_spaces)
    assert founders.expected_to_keep(town([person], [_rival(factory)]), person, "Food", 25.0) == pytest.approx(plain - 25.0)


def test_how_hopeful_someone_is_stays_theirs():
    bounds = CONFIG.firms.founder_optimism_range
    guesses = [founders.optimism(7, person, bounds) for person in range(500)]
    assert guesses == [founders.optimism(7, person, bounds) for person in range(500)]
    assert min(guesses) < 0.65 and max(guesses) > 1.35 and abs(sum(guesses) / 500 - 1.0) < 0.03


# --- with what money ----------------------------------------------------------

@pytest.mark.parametrize("roll,size", [(MEDIUM, 20_000.0), (BIG, 30_000.0)])
def test_the_founders_part_and_the_loan_go_together(factory, town, roll, size):
    person = _person(factory, money=1_000.0, bank_deposit=9_000.0)
    economy = town([person], roll=roll)
    shop = _opened(economy)
    assert shop.cash_balance == pytest.approx(size)
    assert economy.bank.active_loans[0]["principal"] == pytest.approx(0.9 * size)
    assert person.cash_balance + person.bank_deposit == pytest.approx(10_000.0 - 0.1 * size)
    assert economy.bank.cash_reserves == pytest.approx(100_000.0 - 0.9 * size - (0.1 * size - 1_000.0))
    assert shop.owners == [1] and shop.ceo_household_id == 1


def test_a_refused_loan_leaves_the_founders_money_where_it_was(factory, town):
    person = _person(factory, money=500.0, bank_deposit=3_500.0)
    # The bank could lend the $18,000 until it pays out the founder's own savings.
    economy = town([person], roll=MEDIUM, bank_cash=18_500.0)
    books = lambda: (economy.bank.lendable_cash, economy.bank.cash_reserves, economy.bank.total_deposits, economy._next_private_firm_id)
    held = books()
    assert held[0] >= 18_000.0
    assert _opened(economy) is None
    assert (person.cash_balance, person.bank_deposit) == (500.0, 3_500.0)
    assert books() == held and not economy.bank.active_loans
    assert sum(person.last_tick_ledger.values()) == pytest.approx(0.0)


def test_a_refused_founder_uses_their_own_five_thousand(factory, town):
    person = _person(factory, money=6_000.0)
    shop = _opened(town([person], roll=MEDIUM, bank_cash=0.0))
    assert shop.cash_balance == 5_000.0 and person.cash_balance == 1_000.0 and shop.owners == [1]


@pytest.mark.parametrize("roll", [SMALL, MEDIUM, BIG])
def test_no_founder_no_shop_and_never_one_without_an_owner(factory, town, roll):
    assert _opened(town([_person(factory, money=100.0)], roll=roll)) is None
    economy = town([_person(factory)], roll=roll)
    economy.payment_config_snapshot["payment_bank_startup_loans_enabled"] = False
    economy.government.cash_balance = 1e6
    treasury = economy.government.cash_balance
    assert _opened(economy).owners == [1]
    assert economy.government.cash_balance == treasury and not economy.bank.active_loans


# --- who runs it --------------------------------------------------------------

def _manager_pay(factory, *, manager=1, owners=(1,), made=0.0, cash=10_000.0, **more):
    boss, worker = _person(factory, manager, 0.0), _person(factory, 2, 0.0, employer_id=8, wage=40.0)
    shop = factory.firm(firm_id=8, is_baseline=False, employees=[2], actual_wages={2: 40.0}, owners=list(owners),
                        ceo_household_id=manager, last_profit=made, cash_balance=cash, **more)
    economy = Economy([boss, worker], [shop], factory.government(), bank=None)
    economy.payment_book = book = PaymentBook(economy, timing="income_first")
    book.settle_income({2: 40.0})
    return book.funded_ceo.get(8, 0.0)


def test_a_founder_takes_home_no_more_than_the_shop_made(factory, switch):
    assert _manager_pay(factory, made=-20.0) == 0.0
    assert _manager_pay(factory, made=70.0) == pytest.approx(70.0)
    assert _manager_pay(factory, made=900.0) == pytest.approx(120.0)  # three times the middle wage, as before
    assert _manager_pay(factory, made=0.0, owners=[5]) == pytest.approx(120.0)  # a hired manager is paid either way
    switch(False)
    assert _manager_pay(factory, made=0.0) == pytest.approx(120.0)


def test_a_founder_saving_for_space_lives_on_an_ordinary_wage(factory, switch):
    def pay(ambition, saving=True, made=900.0, **more):
        return _manager_pay(factory, made=made, saving_for_space=saving,
                            owner=OwnerCharacter(ambition, 0.5, 0.5, 0.5), **more)
    assert pay(1.0) == pytest.approx(40.0) and pay(0.0) == pytest.approx(80.0)  # the staff earn $40
    assert pay(1.0, saving=False) == pytest.approx(120.0)
    assert pay(1.0, made=15.0) == pytest.approx(15.0)  # still no more than the shop made
    assert pay(1.0, owners=[5]) == pytest.approx(120.0)  # a hired manager is not asked to


def test_a_founder_does_not_take_home_the_banks_money(factory, switch):
    def takes(loan, manager=1, spare_cash=True):
        CONFIG.firms.owners_take_spare_cash = spare_cash
        shop = factory.firm(firm_id=8, is_baseline=False, owners=[1], ceo_household_id=manager, cash_balance=20_000.0,
                            bank_loan_remaining=loan, net_profit=1_000.0, payout_ratio=0.4, last_tick_total_costs=500.0)
        economy = Economy([_person(factory)], [shop], factory.government(), bank=None)
        economy.payment_book = PaymentBook(economy, timing="income_first")
        week = SimpleNamespace(payment_arm=False, total_wage_taxes=0.0, total_profit_taxes=0.0,
                               total_price_ceiling_taxes=0.0, total_property_taxes=0.0)
        economy._phase_dividends(week)
        assert shop.cash_balance == pytest.approx(20_000.0 - week.total_dividends_paid)
        return week.total_dividends_paid
    assert takes(18_000.0) == 0.0 < takes(4_000.0) < takes(0.0)
    assert takes(18_000.0, spare_cash=False) == 0.0 < takes(0.0, spare_cash=False)  # not as a share of the profit either
    assert takes(18_000.0, manager=None) == takes(0.0)  # owners who do not run the shop follow the usual rule
    switch(False)
    assert takes(18_000.0) == takes(0.0)


# --- their own savings --------------------------------------------------------

def _crowded_shop(factory, *, own=0.0, wanted=500.0, till=4_800.0, cashflow=0.0, bank_cash=100_000.0, **more):
    """A full five-place Services shop with a line outside. Its founder has ``own`` dollars, and wants to keep ``wanted``."""
    founder = _person(factory, 1, 0.0, bank_deposit=own)
    shop = factory.firm(**{**dict(
        firm_id=90, category="Services", is_baseline=False, owners=[1], ceo_household_id=1, cash_balance=till,
        owner=OwnerCharacter(0.5, 0.5, 0.5, 0.5), production_capacity_units=5.0, inventory_units=0.0,
        employees=list(range(2, 7)), actual_wages={hid: 40.0 for hid in range(2, 7)}, wage_offer=40.0, price=20.0,
        units_per_worker=5.0, last_units_produced=25.0, last_units_sold=25.0, last_revenue=500.0, revenue_ema=500.0,
        service_full_utilization_streak=5, service_unmet_demand_window=[20.0] * 5, service_staffing_target=5), **more})
    economy = Economy([founder], [shop], factory.government(), bank=BankAgent(cash_reserves=bank_cash))
    economy.bank.total_deposits = own
    economy.current_tick, economy.in_warmup, economy.warmup_ticks = 60, False, 10
    economy.payment_book = PaymentBook(economy, timing="income_first")
    economy.payment_state["prior_settled_firm_operating_cashflow"] = {90: cashflow}
    economy._cushion_wanted = {1: wanted}
    grew = economy._maybe_offer_long_term_capital_loan(shop, SimpleNamespace(sell_through_rate=1.0), 0.5, 100)
    return grew, economy, shop, founder


def _everything(economy, shop, founder):
    return shop.cash_balance + founder.cash_balance + founder.bank_deposit


def test_a_founder_buys_space_with_savings_they_can_spare(factory, switch):
    grew, economy, shop, founder = _crowded_shop(factory)
    assert not grew and shop.saving_for_space and shop.cash_balance == 4_800.0  # nothing saved, and the bank says no
    grew, economy, shop, founder = _crowded_shop(factory, own=8_000.0)
    assert grew and not shop.saving_for_space and shop.production_capacity_units == 15.0
    assert not economy.bank.active_loans
    assert _everything(economy, shop, founder) == pytest.approx(4_800.0 + 8_000.0 - 5_000.0)
    assert founder.bank_deposit + founder.cash_balance >= 500.0 and shop.cash_balance > 0.0
    spent = 8_000.0 - founder.bank_deposit - founder.cash_balance
    assert spent > 0.0 and founder.last_business_money == pytest.approx(-spent)  # the island tells them where it went


def test_the_bank_lends_what_the_founder_cannot_add(factory, switch):
    none, few = (_crowded_shop(factory, own=own, cashflow=15.0) for own in (0.0, 4_500.0))
    assert not none[0] and few[0]  # $15 a week carries a small loan and not a big one
    _, economy, shop, founder = few
    loan, = economy.bank.active_loans
    assert 0.0 < loan["principal"] < 5_000.0
    assert _everything(economy, shop, founder) == pytest.approx(4_800.0 + 4_500.0 + loan["principal"] - 5_000.0)


def test_a_refused_founder_keeps_their_savings(factory, switch):
    grew, economy, shop, founder = _crowded_shop(factory, own=2_000.0)
    assert not grew and shop.saving_for_space
    assert (founder.cash_balance, founder.bank_deposit, shop.cash_balance) == (0.0, 2_000.0, 4_800.0)


@pytest.mark.parametrize("bank_cash", [3_000.0, 5_000.0, 6_000.0, 7_000.0])
def test_nobody_spends_money_the_bank_cannot_pay_out(factory, switch, bank_cash):
    """The bank holds enough for the loan, but perhaps not for the loan and the founder's withdrawal together."""
    grew, economy, shop, founder = _crowded_shop(factory, own=4_500.0, cashflow=100.0, bank_cash=bank_cash)
    lent = sum(loan["principal"] for loan in economy.bank.active_loans)
    assert founder.cash_balance >= 0.0 and founder.bank_deposit >= 0.0 and shop.cash_balance >= 0.0
    assert _everything(economy, shop, founder) == pytest.approx(4_800.0 + 4_500.0 + lent - (5_000.0 if grew else 0.0))
    held = economy.bank.cash_reserves + founder.cash_balance + shop.cash_balance
    assert held == pytest.approx(bank_cash + 4_800.0 - (5_000.0 if grew else 0.0))  # every dollar is somewhere
    if not grew:
        assert (founder.cash_balance, founder.bank_deposit) == (0.0, 4_500.0)


@pytest.mark.parametrize("change", [
    {"wanted": 8_000.0},  # it is what they live on
    {"ceo_household_id": 7},  # a hired manager runs it
    {"bank_cash": 100.0},  # the bank cannot pay their deposit out
])
def test_a_founder_does_not_risk_money_they_cannot_spare(factory, switch, change):
    grew, _, shop, founder = _crowded_shop(factory, own=8_000.0, **change)
    assert not grew and founder.bank_deposit == 8_000.0 and shop.cash_balance == 4_800.0


def test_without_the_rule_a_founder_adds_nothing(factory, switch):
    switch(False)
    grew, _, shop, founder = _crowded_shop(factory, own=8_000.0)
    assert not grew and founder.bank_deposit == 8_000.0


# --- closing by choice --------------------------------------------------------

def _tired_shop(factory, *, patience=0.0, lean=60, made=10.0, cash=2_000.0, age=80, **more):
    """A shop that leaves its owner $10 a week in a town where people earn $40."""
    owner = OwnerCharacter(0.5, 0.5, patience, 0.5)
    return factory.firm(firm_id=8, is_baseline=False, owners=[1], owner=owner, owner_lean_weeks=lean, last_profit=made,
                        cash_balance=cash, age_in_ticks=age, capital_stock=0.0, wage_offer=40.0, **more)


def _close(town, factory, shop, claims=0.0, loan=0.0):
    economy = town([_person(factory, 1, 0.0), _person(factory, 2, 0.0, employer_id=8, wage=40.0)], [shop])
    shop.employees = [2]
    if claims:
        economy.payment_state["wage_claims"][(8, 2)] = claims
    if loan:
        shop.age_in_ticks, age = 0, shop.age_in_ticks
        assert economy._fund_private_startup(shop, loan, 156)
        shop.cash_balance -= loan
        shop.age_in_ticks = age
    economy.bankruptcies = economy._handle_firm_exits()
    return economy


def test_an_owner_closes_a_shop_that_keeps_paying_too_little(factory, town):
    shop = _tired_shop(factory)
    economy = _close(town, factory, shop, claims=30.0, loan=500.0)
    assert not economy.firms and economy.bankruptcies == 0
    assert economy.payment_state["recovery_holds"] == {2: pytest.approx(30.0)}  # wages first, in full
    assert economy.bank.cash_reserves == pytest.approx(100_000.0) and not economy.payment_state.get("loan_default_history")
    assert economy.household_lookup[1].cash_balance == pytest.approx(2_000.0 - 30.0 - 500.0)  # the rest is theirs
    assert economy.household_lookup[2].employer_id is None
    event, = economy.last_regime_events
    assert (event["event_type"], event["reason_code"]) == ("firm_closed", "closed_by_owner")


@pytest.mark.parametrize("change", [
    {"made": 60.0},  # a decent living
    {"lean": 5},
    {"age": 40},  # still in its first year
    {"patience": 1.0, "lean": 30},  # a patient owner gives it a year
])
def test_an_owner_keeps_the_shop(factory, town, change):
    assert _close(town, factory, _tired_shop(factory, **change)).firms


@pytest.mark.parametrize("owed", [{"claims": 2_500.0}, {"loan": 2_500.0}])
def test_nobody_walks_away_from_wages_or_a_loan(factory, town, owed):
    assert _close(town, factory, _tired_shop(factory), **owed).firms


def test_no_closing_by_choice_without_the_switch_or_an_owner_or_with_tax_to_come(factory, town, switch):
    unowned, pending = _tired_shop(factory), _tired_shop(factory)
    unowned.owners = []
    assert _close(town, factory, unowned).firms
    economy = town([_person(factory, 1, 0.0)], [pending])
    economy.payment_state["services_pending_receipts"] = {8: 50.0}
    assert founders.owners_closing(economy) == set()
    switch(False)
    assert _close(town, factory, _tired_shop(factory)).firms


def test_lean_weeks_have_to_come_in_a_row(factory, town):
    shop = _tired_shop(factory, lean=3)
    economy = town([_person(factory)], [shop])
    founders.owners_closing(economy)
    assert shop.owner_lean_weeks == 4
    shop.last_profit = 500.0
    founders.owners_closing(economy)
    assert shop.owner_lean_weeks == 0


def test_a_week_with_costs_and_no_sales_is_a_bad_week(factory, switch):
    def after(costs):
        shop = _tired_shop(factory, made=-costs, last_revenue=0.0, last_tick_total_costs=costs, owner_margin=0.1)
        review_profit(shop, CONFIG.firms)
        return shop.owner_margin
    assert after(80.0) < 0.0 and after(0.0) == 0.1
    switch(False)
    assert after(80.0) == 0.1


# --- a whole town -------------------------------------------------------------

def _run(sequence="income_first", on=True, weeks=70, seed=5, each_week=lambda economy: None, **rules):
    """A town with room for more shops than it starts with, so that people do open some."""
    cfg = clone_config()
    cfg.firms.founders_have_reasons = on
    for name, value in rules.items():
        setattr(cfg.firms, name, value)
    setup = SimpleNamespace(num_households=150, num_firms=2, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        CONFIG.firms.target_firms_per_1000_households = 120
        first = {firm.firm_id for firm in (*economy.firms, *economy.queued_firms)}
        for _ in range(weeks):
            economy.step()
            each_week(economy)
    economy.opened = [firm for firm in economy.firms if firm.firm_id not in first and firm.good_category in founders.TRADES]
    return economy


def test_every_new_shop_belongs_to_a_different_person_who_runs_it():
    opened = _run().opened
    assert len(opened) > 2
    assert all(firm.owners == [firm.ceo_household_id] for firm in opened)
    assert len({firm.ceo_household_id for firm in opened}) == len(opened)


def test_no_money_appears_or_vanishes_as_shops_open_and_close():
    held, closed = [], []

    def note(economy):
        held.append(total_money_net_of_injections(economy))
        closed.extend(event for event in economy.last_regime_events if event["event_type"] == "firm_closed")

    economy = _run(weeks=45, each_week=note, owner_lean_weeks_range=(2, 4), owner_closes_after_weeks=5)
    assert economy.opened and closed
    assert max(held) - min(held) < 1e-4


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_untouched(sequence):
    towns = [_run(sequence, on, 40) for on in (True, False)]
    assert towns[0].opened or sequence == "legacy"
    cash = [[agent.cash_balance for agent in (*town.households, *town.firms)] for town in towns]
    assert cash[0] == cash[1]
