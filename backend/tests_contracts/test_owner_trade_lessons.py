"""Owners learn about their trade: near misses, price rises that backfire, and rivals (``firms.owners_learn_trade``)."""

import contextlib
import io
from dataclasses import replace
from types import SimpleNamespace

import pytest

import owner_character
import owner_trade_lessons as lessons
from config import CONFIG, clone_config, use_config
from owner_character import OwnerCharacter, give_character, markup_for_goal, short_staffed_weeks
from owner_trade_lessons import PriceTrial, TradeMemory, learn_from_last_week
from sim_setup import build_economy_from_setup

MIDDLE = OwnerCharacter(0.5, 0.5, 0.5, 0.5)


def _shop(factory, category="Food", firm_id=8, price=5.0, staff=4, **traits):
    """A shop run by an owner who is average except for ``traits``."""
    shop = factory.firm(firm_id=firm_id, category=category, is_baseline=False, price=price)
    drawn, owner_character.draw_character = owner_character.draw_character, lambda *_: (replace(MIDDLE, **traits), 0.5)
    try:
        give_character(shop, CONFIG.firms, 1)
    finally:
        owner_character.draw_character = drawn
    shop.min_price, shop.quality_level = 0.5, 5.0
    shop.employees = list(range(100 * firm_id, 100 * firm_id + staff))
    shop.actual_wages = {person: 20.0 for person in shop.employees}
    return shop


class _Town:
    """Shops whose weeks are written by hand: what each sold, at the price it asked that week."""

    def __init__(self, *shops):
        self.economy = SimpleNamespace(firms=list(shops), in_warmup=False, warmup_ticks=0, current_tick=10)

    def week(self, shop, sold, next_price=None, cost=2.0, left_over=50.0):
        """One week of sales, a new price from next week on if given, then the owner's look back."""
        shop.last_units_sold, shop.last_revenue = sold, sold * shop.price
        shop.last_units_produced, shop.inventory_units = sold + left_over, left_over
        shop.pricing_operating_unit_cost, shop.last_tick_total_costs = cost, 80.0
        shop.price = shop.price if next_price is None else next_price
        learn_from_last_week(self.economy, CONFIG.firms)


def _after_a_rise(factory, sold_after, *, new_price=6.0, others=(), others_after=None, patience=0.0, **week):
    """A steady shop raises its price and sells ``sold_after`` a week from then on."""
    shop = _shop(factory, patience=patience)
    town = _Town(shop, *others)
    for _ in range(5):
        town.week(shop, 100.0)
    town.week(shop, 100.0, next_price=new_price)
    for other, staff in zip(others, others_after or ()):
        other.employees = other.employees[:staff]
    town.week(shop, sold_after, **week)
    weeks = 1
    while shop.trade_memory.trial is not None and weeks < 20:
        town.week(shop, sold_after, **week)
        weeks += 1
    return shop, town, weeks


def _wanted_price(shop, cost=2.0):
    """What the shop asks next when its owner is short of the profit they want, so would like to ask more."""
    shop.owner_margin, shop.cash_balance, shop.capital_stock = -0.5, 1e6, 0.0
    shop.last_units_sold = shop.expected_sales_units = shop.last_units_produced = shop.inventory_units = 100.0
    shop.last_revenue = shop.revenue_ema = 100.0 * shop.price
    shop.pricing_operating_unit_cost = cost
    return shop.plan_pricing(sell_through_rate=0.6, unemployment_rate=0.1,
                             health_snapshot=SimpleNamespace(inventory_weeks=1.0))["price_next"]


def test_on_by_default():
    assert clone_config().firms.owners_learn_trade is True


# --- a near miss ----------------------------------------------------------------

def test_a_near_miss_makes_an_owner_careful_for_a_while(factory):
    shaken, lucky = (_shop(factory, caution=0.2) for _ in range(2))
    for shop in (shaken, lucky):
        shop.cash_balance, shop.usual_costs = 50_000.0, 1_000.0
    town, cfg = _Town(shaken, lucky), CONFIG.firms
    usual = lucky.risk_tolerance
    shaken.zero_cash_streak = 1
    learn_from_last_week(town.economy, cfg)
    assert shaken.owner_setback == 1.0 and lucky.owner_setback == 0.0 and lucky.risk_tolerance == usual
    assert shaken.spare_cash() < lucky.spare_cash()  # a bigger cushion
    assert short_staffed_weeks(shaken, cfg) > short_staffed_weeks(lucky, cfg)
    assert shaken._expansion_runway_gate_ticks() > lucky._expansion_runway_gate_ticks()
    shaken.zero_cash_streak = 0
    after = []
    for _ in range(156):
        learn_from_last_week(town.economy, cfg)
        after.append(shaken.risk_tolerance)
    assert after == sorted(after) and after[0] < usual
    assert after[-1] == pytest.approx(usual, abs=0.03) and shaken.owner.caution == 0.2


def test_survival_mode_counts_but_trouble_before_the_town_opens_does_not(factory):
    shop = _shop(factory)
    shop.survival_mode = True
    town = _Town(shop)
    town.economy.in_warmup = True
    learn_from_last_week(town.economy, CONFIG.firms)
    assert shop.owner_setback == 0.0
    town.economy.in_warmup = False
    learn_from_last_week(town.economy, CONFIG.firms)
    assert shop.owner_setback == 1.0


# --- a higher price ---------------------------------------------------------------

def test_a_rise_that_loses_money_is_taken_back_for_a_quarter(factory):
    shop, town, _ = _after_a_rise(factory, 60.0)  # 100 at $5 left $300, 60 at $6 leaves $240
    assert _wanted_price(shop) == 5.0
    town.week(shop, 100.0, next_price=5.0)
    held = 1
    while _wanted_price(shop) <= 5.0 and held < 40:
        town.week(shop, 100.0)
        held += 1
    assert held == CONFIG.firms.owner_no_raise_weeks


def test_a_rise_that_pays_is_kept(factory):
    shop, _, _ = _after_a_rise(factory, 90.0)  # 90 at $6 leaves $360
    assert shop.trade_memory.settled_price == 6.0 and _wanted_price(shop) > 6.0


def test_an_owner_with_no_lessons_keeps_the_price_that_lost_money(factory):
    shop = _shop(factory, price=6.0)
    assert shop.trade_memory is None and _wanted_price(shop) > 6.0


def test_the_first_week_judged_is_the_first_one_sold_at_the_new_price(factory):
    shop = _shop(factory)
    town = _Town(shop)
    for _ in range(5):
        town.week(shop, 100.0)
    town.week(shop, 100.0, next_price=6.0)
    assert shop.trade_memory.trial.weeks == [] and shop.trade_memory.trial.takings == pytest.approx(300.0)
    town.week(shop, 60.0)
    assert [week[0] for week in shop.trade_memory.trial.weeks] == [pytest.approx(240.0)]


def test_a_patient_owner_gives_a_price_longer(factory):
    assert [_after_a_rise(factory, 60.0, patience=p)[2] for p in (0.0, 1.0)] == [4, 8]


def test_small_rises_add_up_to_one_trial(factory):
    shop = _shop(factory)
    town = _Town(shop)
    for _ in range(5):
        town.week(shop, 100.0)
    town.week(shop, 100.0, next_price=5.06)
    assert shop.trade_memory.trial is None
    town.week(shop, 100.0, next_price=5.12)
    assert shop.trade_memory.trial.old_price == 5.0


def test_the_price_is_not_blamed_for_a_slow_town_an_empty_shelf_or_dearer_supplies(factory):
    def others():
        return [_shop(factory, firm_id=20 + i, staff=10) for i in range(3)]

    shop, _, _ = _after_a_rise(factory, 60.0, others=others(), others_after=(10, 10, 10))
    assert shop.trade_memory.no_raise_weeks > 0  # the others are as busy as ever
    for shop, town, _ in (
        _after_a_rise(factory, 60.0, others=others(), others_after=(5, 5, 5)),
        _after_a_rise(factory, 60.0, left_over=0.0),
        _after_a_rise(factory, 60.0, cost=5.5),
    ):
        assert shop.trade_memory.no_raise_weeks == 0 and shop.trade_memory.settled_price == 6.0
        town.week(shop, 60.0)
        assert shop.trade_memory.trial is None  # and the same rise is not tried again


def test_a_cut_becomes_the_settled_price(factory):
    shop = _shop(factory)
    town = _Town(shop)
    for _ in range(5):
        town.week(shop, 100.0)
    town.week(shop, 100.0, next_price=4.0)
    assert shop.trade_memory.settled_price == 4.0 and shop.trade_memory.trial is None


def test_costs_come_before_the_old_price(factory):
    shop, _, _ = _after_a_rise(factory, 60.0)
    assert _wanted_price(shop, cost=2.0) == 5.0
    assert _wanted_price(shop, cost=5.5) > 5.5


def _dear_services_shop(factory, no_raise_weeks, settled=8.0):
    shop = _shop(factory, "Services", price=10.0)
    shop.production_capacity_units, shop.last_units_produced, shop.markup = 4, 20.0, 1.5  # $80 of pay for 20 seats
    shop.trade_memory = TradeMemory(settled_price=settled, no_raise_weeks=no_raise_weeks)
    return shop


def test_a_services_shop_also_sells_at_the_price_it_went_back_to(factory):
    economy = factory.economy(households=[factory.household()], firms=[], government=factory.government())

    def asked(shop):
        plan = shop.plan_pricing(sell_through_rate=1.0, unemployment_rate=0.1, health_snapshot=SimpleNamespace())
        shop.price, shop.markup = plan["price_next"], plan["markup_next"]
        return economy._effective_market_price(shop, 20.0)

    assert asked(_dear_services_shop(factory, 0)) > 8.0
    assert asked(_dear_services_shop(factory, 5)) == pytest.approx(8.0)
    assert asked(_dear_services_shop(factory, 5, settled=3.0)) == pytest.approx(4.0)  # never below what a seat costs


# --- the other shops ----------------------------------------------------------------

def _goal_change(factory, sold, *, category="Food", rival_price=4.0, rival_quality=5.0, rival_staff=(5, 9), looks=1,
                 start_below=0.0, **traits):
    """How the owner's profit goal moves when own sales go from 100 a week to ``sold`` between looks."""
    shop, rival = _shop(factory, category, patience=0.0, **traits), _shop(factory, category, 9, rival_price, 20)
    first = shop.profit_goal
    shop.profit_goal -= start_below
    rival.quality_level, everyone = rival_quality, rival.employees
    rival.employees = everyone[:rival_staff[0]]
    town = _Town(shop, rival)
    for _ in range(4):
        town.week(shop, 100.0)
    for look in range(looks):
        rival.employees = everyone[:rival_staff[1] + look]
        for _ in range(13):
            town.week(shop, sold * 0.8 ** look)
    return shop, shop.profit_goal - (first - start_below)


def test_an_owner_losing_to_a_cheaper_shop_settles_for_less(factory):
    shop, change = _goal_change(factory, 80.0)
    assert change == pytest.approx(-0.01)
    shop, change = _goal_change(factory, 80.0, category="Services", staff=40)  # big enough for the goal to set the price
    assert change == pytest.approx(-0.01)
    assert shop.service_target_markup_after_tax == pytest.approx(markup_for_goal(shop.profit_goal, CONFIG.firms.rd_max_rate))


@pytest.mark.parametrize("case", [
    dict(sold=97.0), dict(sold=80.0, rival_price=6.0), dict(sold=80.0, rival_quality=8.0),
    dict(sold=80.0, rival_staff=(9, 9)),
])
def test_the_goal_stays_when_nobody_cheaper_is_taking_the_customers(factory, case):
    assert _goal_change(factory, **case)[1] == 0.0


def test_the_goal_has_a_floor_and_comes_back_only_to_where_it_began(factory):
    assert _goal_change(factory, 80.0, looks=8)[1] == pytest.approx(-0.05)
    assert _goal_change(factory, 80.0, looks=8, ambition=1.0)[0].profit_goal == pytest.approx(0.03)
    assert _goal_change(factory, 130.0, start_below=0.02)[1] == pytest.approx(0.01)
    assert _goal_change(factory, 130.0)[1] == 0.0


# --- a whole town -------------------------------------------------------------------

def _town(on, sequence="income_first", weeks=70, seed=5):
    cfg = clone_config()
    cfg.firms.owners_learn_trade = on
    setup = SimpleNamespace(num_households=150, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        for _ in range(weeks):
            economy.step()
    return economy


def test_only_private_shops_with_an_owner_learn(monkeypatch):
    started = []
    monkeypatch.setattr(lessons, "PriceTrial", lambda *args: started.append(args) or PriceTrial(*args))
    economy = _town(True)
    assert started
    for firm in economy.firms:
        assert firm.owner is not None or (firm.trade_memory is None and firm.owner_setback == 0.0)
    assert any(firm.trade_memory is not None for firm in economy.firms)


def test_nothing_is_learned_with_the_switch_off():
    assert all(firm.trade_memory is None and firm.owner_setback == 0.0 for firm in _town(False, weeks=40).firms)


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_untouched(sequence):
    cash = [[h.cash_balance for h in town.households] + [f.cash_balance for f in town.firms]
            for town in (_town(on, sequence, 40) for on in (True, False))]
    assert cash[0] == cash[1]
