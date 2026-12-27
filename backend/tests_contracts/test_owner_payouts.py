"""What a business pays its owner counts as pay: part is put away, the rest goes to the shops the next week."""

import contextlib
import io
from types import SimpleNamespace

import pytest

from config import CONFIG, clone_config, use_config
from economy import Economy
from payments import PaymentBook
from sim_setup import build_economy_from_setup
from tests_contracts.test_founders import _close, _person, _tired_shop, settings, town  # noqa: F401 (fixtures)
from tests_contracts.test_received_income_budget import _budget, _settle, _world
from tools.benchmarks.panel_money import total_money_net_of_injections


def _week(factory, *, payout=0.0, savings=5_000.0, patience=0.5, caution=0.5, usual=None, saved=None, **world):
    """One household at the shops. Its savings already hold the payout. ``saved`` changes how much of it is put away."""
    cfg, economy, person, _ = _world(factory, opening_cash=savings, **{"funded": 100.0, **world})
    if saved is not None:
        cfg.households.payout_saved_range = saved
    low, high = cfg.households.frugality_range
    person.frugality, person.saving_tendency = low + (high - low) * patience, caution
    person.usual_spending, person.last_week_payout = usual, payout
    with use_config(cfg):
        _settle(economy)
        budget = float(_budget(economy))
    return SimpleNamespace(cfg=cfg, economy=economy, person=person, budget=budget,
                           from_payout=float(economy._payout_budgets[0]))


def _remember(week):
    with use_config(week.cfg):
        week.economy._remember_shop(
            {1: {"budget": week.budget, "payout_budget": week.from_payout}}, 0.0)
    return week.person.usual_spending


# --- how much of it is pay ----------------------------------------------------

@pytest.mark.parametrize("patience, put_away", [(0.0, 0.10), (0.5, 0.30), (1.0, 0.50)])
def test_an_owner_shops_with_the_payout_except_what_they_put_away(factory, patience, put_away):
    """Two people with the same money and a full cushion. One was paid $1,000 of it by their business last week."""
    paid = _week(factory, payout=1_000.0, patience=patience)
    part = 1_000.0 * (1.0 - put_away)
    # The rest of their money is spent as if the part that counts as pay were not there.
    without = _week(factory, savings=5_000.0 - part, patience=patience)
    assert paid.from_payout == pytest.approx(part)
    assert paid.budget == pytest.approx(without.budget + part)
    assert paid.budget > _week(factory, patience=patience).budget + 0.9 * part


@pytest.mark.parametrize("caution, held_back", [(0.0, 0.18), (1.0, 0.45)])
def test_with_an_empty_cushion_the_payout_is_held_back_like_pay(factory, caution, held_back):
    # The payout is all they have next to $100 of pay. The $1 put away hardly starts a cushion.
    paid = _week(factory, payout=10.0, savings=10.0, patience=0.0, caution=caution)
    without = _week(factory, savings=1.0, patience=0.0, caution=caution)
    as_savings = _week(factory, savings=10.0, patience=0.0, caution=caution)
    assert without.budget / 100.0 == pytest.approx(1.0 - held_back, rel=0.05)
    # The same share as of their pay, unless the money would do more as savings.
    assert paid.budget == pytest.approx(max(without.budget * 1.09, as_savings.budget))


def test_who_is_short_of_savings_is_judged_on_all_their_money(factory):
    paid, unpaid = (_week(factory, payout=payout, savings=100.0, caution=1.0) for payout in (90.0, 0.0))
    assert paid.economy._cushion_gaps.tolist() == unpaid.economy._cushion_gaps.tolist()
    assert paid.economy._short_of_cushion.tolist() == unpaid.economy._short_of_cushion.tolist()
    assert paid.economy._cushion_wanted == unpaid.economy._cushion_wanted


# --- never more than there is, never less than food -----------------------------

@pytest.mark.parametrize("payout", [50.0, 1_000.0, 50_000.0])
@pytest.mark.parametrize("savings", [0.0, 30.0, 800.0])
@pytest.mark.parametrize("patience", [0.0, 1.0])
def test_a_budget_never_exceeds_the_money_within_reach(factory, payout, savings, patience):
    # Rent and loans can leave less than last week's payout.
    week = _week(factory, payout=payout, savings=savings, patience=patience, caution=0.0)
    assert 0.0 < week.budget <= 100.0 + savings
    assert week.from_payout <= min(payout, savings)


def test_someone_with_only_a_payout_still_buys_their_minimum_food(factory):
    alone = {"employed": False, "savings": 16.0, "patience": 0.0, "caution": 1.0}
    food = 10.0 * _week(factory, **alone).person.min_food_per_tick  # food costs $10
    assert food < 16.0  # there is money for it
    assert _week(factory, **alone).budget == pytest.approx(food)
    assert _week(factory, payout=16.0, **alone).budget == pytest.approx(food)


@pytest.mark.parametrize("savings", [15.0, 60.0, 400.0, 5_000.0])
@pytest.mark.parametrize("patience", [0.0, 1.0])
def test_a_payout_never_makes_a_budget_smaller(factory, savings, patience):
    """Moving part of the money from savings to pay leaves a thinner cushion, which must not cost them."""
    money = {"savings": savings, "patience": patience, "caution": 1.0}
    assert _week(factory, payout=savings, **money).budget >= _week(factory, **money).budget


# --- not a habit --------------------------------------------------------------

def test_food_bought_from_a_payout_is_not_a_habit_either(factory):
    alone = {"employed": False, "patience": 0.0, "caution": 1.0}
    paid, without = _week(factory, payout=16.0, savings=16.0, **alone), _week(factory, savings=16.0 - 14.4, **alone)
    assert paid.budget > without.budget
    assert _remember(paid) == pytest.approx(_remember(without))


@pytest.mark.parametrize("weeks_paid", [1, 30])
def test_when_payouts_stop_the_extra_spending_stops_with_them(factory, weeks_paid):
    """Against someone who never had the money: the same budget and the same habit from the next week on."""
    usual = without_usual = 100.0
    for _ in range(weeks_paid):
        paid = _week(factory, payout=1_000.0, usual=usual)
        without = _week(factory, savings=5_000.0 - 700.0, usual=without_usual)
        assert paid.budget == pytest.approx(without.budget + 700.0)
        usual, without_usual = _remember(paid), _remember(without)
        assert usual == pytest.approx(without_usual)
    # Both reach the next shop with the same money, because the whole $700 went to the shops.
    after, never = _week(factory, savings=4_300.0, usual=usual), _week(factory, savings=4_300.0, usual=without_usual)
    assert after.from_payout == 0.0
    assert after.budget == pytest.approx(never.budget) and after.budget < 200.0


@pytest.mark.parametrize("usual, helped", [(124.0, False), (126.0, True)])
def test_a_payout_does_not_move_the_line_where_savings_help_out(factory, usual, helped):
    """Savings help once pay is 20% below usual spending. $100 of pay sits between $124 and $126."""
    plenty = {"savings": 1_100.0, "caution": 1.0, "patience": 0.0}
    paid = _week(factory, payout=1_000.0, usual=usual, **plenty)
    without = _week(factory, usual=usual, **{**plenty, "savings": 200.0})
    assert paid.budget == pytest.approx(without.budget + paid.from_payout)
    no_habit = _week(factory, **{**plenty, "savings": 200.0})
    assert (without.budget > no_habit.budget + 1.0) == helped


# --- what counts --------------------------------------------------------------

def test_last_weeks_payout_is_remembered_for_one_week(factory):
    person = _person(factory)
    person.last_dividend_income = 250.0
    person.reset_tick_ledger()
    assert (person.last_week_payout, person.last_dividend_income) == (250.0, 0.0)
    person.reset_tick_ledger()
    assert person.last_week_payout == 0.0


def test_a_business_payout_counts(factory):
    owner = _person(factory, money=0.0)
    shop = factory.firm(firm_id=8, owners=[1], cash_balance=1_000.0)
    shop._credit_dividend_income([1], {1: owner}, 300.0)
    owner.reset_tick_ledger()
    assert owner.last_week_payout == pytest.approx(300.0)


def test_what_a_closing_shop_returns_is_savings(factory, town):  # noqa: F811
    owner = _close(town, factory, _tired_shop(factory)).household_lookup[1]
    assert owner.cash_balance == pytest.approx(2_000.0)
    owner.reset_tick_ledger()
    assert owner.last_week_payout == 0.0


def test_managers_pay_is_not_a_payout(factory, settings):  # noqa: F811
    boss, worker = _person(factory, 1, 0.0), _person(factory, 2, 0.0, employer_id=8, wage=40.0)
    shop = factory.firm(firm_id=8, is_baseline=False, employees=[2], actual_wages={2: 40.0}, owners=[1],
                        ceo_household_id=1, last_profit=70.0, cash_balance=10_000.0)
    economy = Economy([boss, worker], [shop], factory.government(), bank=None)
    economy.payment_book = PaymentBook(economy, timing="income_first")
    economy.payment_book.settle_income({2: 40.0})
    assert economy.payment_book.funded_ceo[8] == pytest.approx(70.0)
    boss.reset_tick_ledger()
    assert boss.last_week_payout == 0.0


# --- a household without a payout ---------------------------------------------

@pytest.mark.parametrize("savings", [0.0, 60.0, 333.33, 5_000.0])
@pytest.mark.parametrize("usual", [None, 90.0, 300.0])
def test_without_a_payout_nothing_changes(factory, monkeypatch, savings, usual):
    """The budget is exactly what the cushion rule gives, and so is the habit it leaves."""
    import economy as economy_module
    rule, given = economy_module.cushion_budgets, []
    monkeypatch.setattr(economy_module, "cushion_budgets", lambda **inputs: given.append((inputs, rule(**inputs))) or given[-1][1])
    week = _week(factory, savings=savings, usual=usual)
    inputs, everyday = given[-1]
    assert inputs["savings"].tolist() == [savings]
    assert week.budget == float(everyday[0]) and week.from_payout == 0.0
    weight = CONFIG.households.usual_spending_weight
    assert _remember(week) == (week.budget if usual is None else (1.0 - weight) * usual + weight * week.budget)


# --- a whole town -------------------------------------------------------------

def _run(weeks, each_week, households=300, **rules):
    cfg = clone_config()
    for name, value in rules.items():
        setattr(cfg.households, name, value)
    setup = SimpleNamespace(num_households=households, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 7)
        for _ in range(weeks):
            economy.step()
            each_week(economy)
    return economy


def test_a_town_spends_its_payouts_and_no_money_appears_or_vanishes():
    held, paid, extra, learned = [], [], [], []
    usual_before = {}

    def note(economy):
        held.append(total_money_net_of_injections(economy))
        paid.append(sum(person.last_week_payout for person in economy.households))
        extra.append(float(economy._payout_budgets.sum()))
        for person, from_payout in zip(economy.households, economy._payout_budgets.tolist()):
            assert from_payout <= person.last_week_payout + 1e-9
            before = usual_before.get(person.household_id)
            if from_payout > 100.0 and before is not None:
                learned.append((person.usual_spending - before) / from_payout)
            usual_before[person.household_id] = person.usual_spending

    _run(150, note)
    assert max(held) - min(held) < 1e-4
    assert sum(extra) > 0.4 * sum(paid) > 0.0  # most of what is paid out goes on to the shops
    assert learned and sorted(learned)[len(learned) // 2] < 0.01  # the live plan keeps it out of the habit


def test_a_town_without_payouts_does_not_read_the_new_setting(monkeypatch):
    monkeypatch.setattr("agents.FirmAgent._credit_dividend_income", lambda *_: 0.0)
    monkeypatch.setattr("economy.close_bank_week", lambda *_: None)

    def end_state(saved):
        seen = []
        economy = _run(60, lambda e: seen.append(sum(p.last_dividend_income for p in e.households)),
                       households=150, payout_saved_range=saved)
        assert not any(seen)
        return [(p.cash_balance, p.bank_deposit, p.usual_spending) for p in economy.households]

    assert end_state((0.10, 0.50)) == end_state((1.0, 1.0))
