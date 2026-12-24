"""Owners take home cash their business does not need (``firms.owners_take_spare_cash``)."""

import contextlib
import io
from types import SimpleNamespace

import pytest

from config import clone_config, use_config
from sim_setup import build_economy_from_setup


def _shop(factory, *, cash, risk=0.5, category="Housing", costs=1_000.0, owners=(1,), **fields):
    shop = factory.firm(firm_id=9, good_category=category, cash_balance=cash, **fields)
    shop.risk_tolerance = risk
    shop.last_tick_total_costs = shop.usual_costs = costs
    shop.owners = list(owners)
    return shop


def _people(factory, *ids):
    return {i: factory.household(household_id=i, cash_balance=0.0) for i in ids}


def _pay(shop, people, short=(), **kwargs):
    return shop.pay_out_spare_cash(people, lambda person: person.household_id in short, **kwargs)


def test_on_by_default():
    assert clone_config().firms.owners_take_spare_cash is True


def test_cautious_owner_keeps_a_bigger_cushion(factory):
    bold = _shop(factory, cash=100_000.0, risk=1.0)
    cautious = _shop(factory, cash=100_000.0, risk=0.0)
    assert bold.spare_cash() == pytest.approx(90_000.0)  # 8 weeks is $8,000, and nobody keeps under $10,000
    assert cautious.spare_cash() == pytest.approx(72_000.0)  # 28 weeks


def test_loan_payments_count_toward_the_cushion(factory):
    shop = _shop(factory, cash=100_000.0, risk=0.0)
    shop.bank_loan_payment_per_tick = 500.0
    assert shop.spare_cash() == pytest.approx(58_000.0)


@pytest.mark.parametrize("risk", [0.0, 1.0])
def test_nobody_takes_money_out_of_a_shop_below_its_cushion(factory, risk):
    people = _people(factory, 1)
    shop = _shop(factory, cash=7_000.0, risk=risk)
    assert _pay(shop, people, short={1}) == 0.0
    assert shop.cash_balance == 7_000.0


def test_shop_with_no_costs_this_week_keeps_its_opening_money(factory):
    shop = _shop(factory, cash=9_000.0, costs=0.0)
    assert _pay(shop, _people(factory, 1)) == 0.0


def test_each_owner_draws_on_their_own_share_and_faster_when_short_of_savings(factory):
    people = _people(factory, 1, 2)
    shop = _shop(factory, cash=108_000.0, risk=0.5, costs=1_000.0, owners=(1, 2))  # $90,000 spare
    paid = _pay(shop, people, short={2})
    assert people[1].cash_balance == pytest.approx(45_000.0 * 0.05)
    assert people[2].cash_balance == pytest.approx(45_000.0 * 0.10)
    assert people[2].last_dividend_income == pytest.approx(4_500.0)
    assert paid == pytest.approx(6_750.0)
    assert shop.cash_balance == pytest.approx(108_000.0 - paid)


@pytest.mark.parametrize("change", [
    {"category": "Healthcare"}, {"owners": ()}, {"owners": (77,)}, {"survival": True},
])
def test_clinics_ownerless_and_struggling_businesses_pay_nothing(factory, change):
    change = dict(change)
    survival = change.pop("survival", False)
    shop = _shop(factory, cash=100_000.0, **change)
    shop.survival_mode = survival
    assert _pay(shop, _people(factory, 1)) == 0.0
    assert shop.cash_balance == 100_000.0


def test_manager_pay_counts_toward_the_cushion(factory):
    people = _people(factory, 1)
    shop = _shop(factory, cash=33_000.0, risk=0.0)  # 28 weeks of $1,000 costs and $200 manager pay is $33,600
    assert _pay(shop, people, manager_pay=200.0) == 0.0


def test_a_quiet_week_does_not_empty_the_till(factory):
    people = _people(factory, 1)
    shop = _shop(factory, cash=28_000.0, risk=0.0)
    assert _pay(shop, people) == 0.0
    shop.last_tick_total_costs = 0.0  # nobody worked this week
    assert _pay(shop, people) == pytest.approx(28_000.0 * 0.05 * 0.05)  # the cushion shrinks 5% a week, not at once
    shop.last_tick_total_costs = 1_000.0
    assert _pay(shop, people) == 0.0


def test_a_full_research_budget_is_never_taken_home(factory):
    def finish(*, owners):
        shop = _shop(factory, cash=100_600.0, category="Food", costs=100.0, owners=owners, is_baseline=False)
        people = _people(factory, 1)
        cfg = clone_config()
        cfg.firms.quality_research_model = "project_cash"
        with use_config(cfg):
            for week in range(40):
                shop.advance_research(tick=week, operating_cash_generation=0.0)
                _pay(shop, people)
        return shop.research_state.completed, shop.research_state.paused_ticks

    assert finish(owners=(1,)) == finish(owners=()) == (1, 0)


def test_a_draw_never_exceeds_the_spare_cash(factory):
    cfg = clone_config()
    cfg.firms.owner_draw_rate = 1.5
    shop = _shop(factory, cash=100_000.0, risk=0.0)
    with use_config(cfg):
        _pay(shop, _people(factory, 1))
    assert shop.cash_balance == pytest.approx(28_000.0)


def test_savings_targets_stay_current_in_weeks_that_reuse_the_shopping(monkeypatch):
    cfg = clone_config()
    cfg.households.train_when_worth_it = cfg.households.hard_times_memory = False
    setup = SimpleNamespace(
        num_households=60, num_firms=2, enable_llm_government=False, initial_policy={},
        disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first",
    )
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 7)
        economy.performance_mode = True
        weeks = []
        real = economy._cushion_budgets
        monkeypatch.setattr(economy, "_cushion_budgets", lambda *a: weeks.append(economy.current_tick) or real(*a))
        for _ in range(8):
            economy.step()
    assert weeks == list(range(weeks[0], weeks[0] + 8))


def _landlord_after(sequence, *, on):
    """A small town whose landlord starts rich: its cash and its owners' savings three weeks later."""
    cfg = clone_config()
    cfg.firms.owners_take_spare_cash = on
    setup = SimpleNamespace(
        num_households=60, num_firms=2, enable_llm_government=False, initial_policy={},
        disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence,
    )
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, 7)
        landlord = next(f for f in economy.firms if f.good_category == "Housing")
        landlord.cash_balance += 1_000_000.0
        for _ in range(3):
            economy.step()
    owners = [economy.household_lookup[i] for i in landlord.owners]
    return landlord.cash_balance, sum(o.cash_balance + o.bank_deposit for o in owners)


def test_a_rich_landlord_pays_its_owners_on_income_first():
    kept, saved = _landlord_after("income_first", on=False)
    kept_on, saved_on = _landlord_after("income_first", on=True)
    assert kept - kept_on > 100_000.0
    assert saved_on - saved > 100_000.0


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_payment_sequences_are_unchanged(sequence):
    assert _landlord_after(sequence, on=True) == _landlord_after(sequence, on=False)
