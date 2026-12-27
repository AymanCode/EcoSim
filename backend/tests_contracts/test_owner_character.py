"""Every private shop has an owner with a character and a profit goal."""

import contextlib
import io
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pytest

from config import CONFIG, clone_config, use_config
from firm_hiring import pick_applicants
from owner_character import (
    TRAITS, OwnerCharacter, draw_character, give_character, markup_for_goal, price_for_goal, review_profit, yearly_raise,
)
from sim_setup import build_economy_from_setup

MIDDLE = OwnerCharacter(0.5, 0.5, 0.5, 0.5)
MIDDLE_GOAL = sum(CONFIG.firms.owner_profit_goal_range) / 2


def _shop(factory, category="Food", firm_id=8, **traits):
    """A shop run by an owner who is average except for ``traits``."""
    import owner_character
    shop = factory.firm(firm_id=firm_id, category=category, is_baseline=False, price=5.0)
    drawn, owner_character.draw_character = owner_character.draw_character, lambda *_: (replace(MIDDLE, **traits), 0.5)
    try:
        give_character(shop, CONFIG.firms, 1)
    finally:
        owner_character.draw_character = drawn
    return shop


def test_traits_and_luck_are_drawn_apart_and_change_with_the_town():
    draws = [draw_character(seed, firm) for seed in range(40) for firm in range(40)]
    table = np.array([[getattr(owner, trait) for trait in TRAITS] + [luck] for owner, luck in draws])
    assert abs(table.mean(0) - 0.5).max() < 0.03
    assert abs(np.corrcoef(table.T) - np.eye(5)).max() < 0.08
    assert draw_character(1, 5) == draw_character(1, 5) != draw_character(2, 5)


def test_average_owner_runs_a_shop_like_the_average_label_did(factory):
    cfg, shop = CONFIG.firms, _shop(factory)
    labels = ("aggressive", "moderate", "conservative")
    usual = lambda name: np.mean([np.mean(getattr(cfg, f"{label}_{name}_range")) for label in labels])
    assert shop.units_per_worker == pytest.approx(usual("units_per_worker"), rel=0.02)
    assert shop.risk_tolerance == pytest.approx(usual("risk_tolerance"), rel=0.03)
    assert shop.price_adjustment_rate == pytest.approx(usual("price_adjustment"), rel=0.08)
    assert shop.max_hires_per_tick == shop.max_fires_per_tick == 2
    assert shop._steady_staff_target(3, 5, hire_now=False, cut_now=False) == 5
    services = _shop(factory, "Services").service_target_markup_after_tax
    assert min(cfg.markup_range) < services < max(cfg.markup_range)


@pytest.mark.parametrize("trait", TRAITS)
def test_no_trait_makes_staff_more_productive(factory, trait):
    assert _shop(factory, **{trait: 0.0}).units_per_worker == _shop(factory, **{trait: 1.0}).units_per_worker


# --- ambition -----------------------------------------------------------------

def test_an_ambitious_owner_settles_for_less_profit_and_grows_faster(factory):
    keen, content = (_shop(factory, ambition=a) for a in (1.0, 0.0))
    assert keen.profit_goal < content.profit_goal and keen.max_hires_per_tick > content.max_hires_per_tick
    keen, content = (_shop(factory, "Services", ambition=a) for a in (1.0, 0.0))
    for shop in (keen, content):
        shop.employees = list(range(40))  # big enough that the goal, not the owner's own wage, sets the price
        price_for_goal(shop, CONFIG.firms)
    assert keen.service_target_markup_after_tax < content.service_target_markup_after_tax
    economy = factory.economy(households=[factory.household()], firms=[keen, content], government=factory.government())
    keen.production_capacity_units = content.production_capacity_units = 40
    assert economy._service_slot_upgrade_gain(keen) > economy._service_slot_upgrade_gain(content)


def _next_price(shop, margin, *, sold, made, stock, sell_through, cash=1e6, staff=5, weeks_of_cash=20.0):
    shop.owner_margin, shop.cash_balance = margin, cash
    shop.last_units_sold = shop.expected_sales_units = sold
    shop.last_units_produced, shop.inventory_units = made, stock
    shop.pricing_operating_unit_cost = 0.5
    shop.employees, shop.wage_offer, shop.capital_stock = list(range(1, staff + 1)), 40.0, 10.0
    health = SimpleNamespace(inventory_weeks=stock / sold, cash_runway_ticks=weeks_of_cash, smoothed_profit_margin=0.1)
    return shop.plan_pricing(sell_through_rate=sell_through, unemployment_rate=0.1, health_snapshot=health)["price_next"]


def test_same_profit_same_customers_different_price(factory):
    steady = dict(sold=100.0, made=100.0, stock=100.0, sell_through=0.6)
    keen, content = (_shop(factory, ambition=a) for a in (1.0, 0.0))
    assert _next_price(keen, 0.09, **steady) < 5.0 < _next_price(content, 0.09, **steady)
    sold_out = dict(sold=100.0, made=100.0, stock=1.0, sell_through=1.0)
    assert _next_price(keen, 0.09, **sold_out) == 5.0 < _next_price(content, 0.09, **sold_out)


def test_a_sold_out_shop_charges_more_when_it_cannot_gain_by_hiring(factory):
    sold_out = dict(sold=100.0, made=100.0, stock=1.0, sell_through=1.0)
    price = lambda **situation: _next_price(_shop(factory, ambition=1.0), 0.09, **sold_out, **situation)
    assert price() == 5.0  # makes the goal, and one more person earns their pay: hire, do not charge more
    assert price(staff=60) > 5.0  # the kitchen is so crowded that one more person costs more than they bring in
    assert price(weeks_of_cash=3.0) > 5.0  # no money to take anyone on


def test_no_owner_cuts_prices_without_cash_to_spare_or_below_the_goal(factory):
    steady = dict(sold=100.0, made=100.0, stock=100.0, sell_through=0.6)
    keen = _shop(factory, ambition=1.0, patience=0.0)
    assert _next_price(keen, 0.40, cash=100.0, **steady) == 5.0
    margin = keen.profit_goal + 0.031
    price = _next_price(keen, margin, **steady)
    left = 1.0 - (1.0 - margin) * 5.0 / price
    assert price < 5.0 and left >= keen.profit_goal - 1e-9


# --- caution ------------------------------------------------------------------

def test_a_careful_owner_keeps_more_cash_and_waits_longer_to_hire_or_expand(factory):
    careful, bold = (_shop(factory, caution=c) for c in (1.0, 0.0))
    for shop in (careful, bold):
        shop.cash_balance, shop.usual_costs = 100_000.0, 1_000.0
    assert careful.spare_cash() < bold.spare_cash()
    wanted = [[shop._steady_staff_target(6, 5, hire_now=False, cut_now=False) for _ in range(3)] for shop in (careful, bold)]
    assert wanted == [[5, 5, 6], [6, 6, 6]]
    careful, bold = (_shop(factory, "Services", caution=c) for c in (1.0, 0.0))
    assert careful._expansion_runway_gate_ticks() > bold._expansion_runway_gate_ticks()


def _full_shop(factory, monkeypatch, *, worth_it=True, can_pay=False, owner=True, **traits):
    """A town with one full Services shop; whether ten more places are worth it and affordable is given."""
    shop = _shop(factory, "Services", **traits)
    shop.owner = shop.owner if owner else None
    shop.production_capacity_units, shop.employees, shop.last_units_produced = 2, [1, 2], 10.0
    shop.service_full_utilization_streak, shop.service_unmet_demand_window = 5, [1.0] * 5
    shop.price, shop.lost_sales_streak, shop.last_revenue, shop.revenue_ema = 30.0, 5, 5_000.0, 5_000.0
    shop.needs_service_infrastructure_loan, shop.service_infrastructure_loan_amount = True, 7_000.0
    economy = factory.economy(households=[factory.household()], firms=[shop], government=factory.government())
    economy.payment_sequence, economy.in_warmup, economy.current_tick = "income_first", False, 40
    bought = []

    def fund(firm, cost, rate, term, subtype, slots):
        if subtype == "long_term_capital" and not can_pay:
            return None
        bought.append(subtype)
        return 0.0

    monkeypatch.setattr(economy, "_screen_service_space_application",
                        lambda firm, route, *_: (worth_it or route != "long_term_capital", {}))
    monkeypatch.setattr(economy, "_fund_service_expansion", fund)
    monkeypatch.setattr(economy, "_payment_record_capital_spend", lambda *_: None)
    economy._maybe_offer_long_term_capital_loan(shop, SimpleNamespace(sell_through_rate=1.0), 0.5, 100)
    economy._offer_service_infrastructure_loans()
    return shop, bought


def test_an_owner_saves_for_ten_places_instead_of_paying_more_for_one(factory, monkeypatch):
    assert _full_shop(factory, monkeypatch, owner=False)[1] == ["service_infrastructure"]
    shop, bought = _full_shop(factory, monkeypatch)
    assert bought == [] and shop.saving_for_space and not shop.needs_service_infrastructure_loan
    shop, bought = _full_shop(factory, monkeypatch, worth_it=False)
    assert bought == ["service_infrastructure"] and not shop.saving_for_space  # only a little more is worth it
    shop, bought = _full_shop(factory, monkeypatch, can_pay=True)
    assert bought[0] == "long_term_capital" and not shop.saving_for_space


def test_an_ambitious_owner_leaves_money_in_while_saving(factory):
    def taken_home(ambition, saving):
        shop = _shop(factory, "Services", ambition=ambition)
        shop.saving_for_space = saving
        shop.owners, shop.cash_balance, shop.last_tick_total_costs = [1], 50_000.0, 100.0
        shop.net_profit, shop.payout_ratio = 1_000.0, 0.4
        people = {1: factory.household(household_id=1)}
        return shop.distribute_profits(people), shop.pay_out_spare_cash(people, lambda _: False)

    for some, all_of_it in zip(taken_home(0.5, True), taken_home(0.0, True)):
        assert 0.0 < some < all_of_it
    assert taken_home(1.0, True) == (0.0, 0.0)
    assert taken_home(1.0, False) == taken_home(0.0, False) == taken_home(0.0, True)


# --- patience -----------------------------------------------------------------

def test_a_patient_owner_reacts_slowly_and_gives_beginners_a_chance(factory):
    patient, hasty = (_shop(factory, patience=p) for p in (1.0, 0.0))
    assert patient.sales_expectation_alpha < hasty.sales_expectation_alpha
    assert patient.price_adjustment_rate < hasty.price_adjustment_rate
    ids = np.arange(1, 201)
    years = np.where(ids <= 100, 0.0, 6.0)
    beginners = [np.count_nonzero(ids[pick_applicants(shop, {}, CONFIG.firms, 1, ids, np.full(200, 0.5), years, 80)] <= 100)
                 for shop in (patient, hasty)]
    assert beginners[0] > beginners[1]


# --- care ---------------------------------------------------------------------

def test_an_owner_who_cares_holds_on_to_staff_and_shares_good_years(factory):
    kind, cold = (_shop(factory, care=c) for c in (1.0, 0.0))
    kept = [next(week for week in range(1, 30) if shop._steady_staff_target(3, 5, hire_now=False, cut_now=False) < 5)
            for shop in (kind, cold)]
    assert kept[0] > kept[1]
    assert kind.max_fires_per_tick < cold.max_fires_per_tick
    good = [yearly_raise(shop, CONFIG.firms) for shop in (kind, cold)]
    kind.owner_margin = kind.profit_goal - 0.1
    assert good[0] > yearly_raise(kind, CONFIG.firms) > good[1]


# --- the owner's view of profit -------------------------------------------------

def test_profit_counts_quality_interest_and_wear_but_not_paying_back_a_loan(factory):
    cfg = clone_config().firms
    cfg.owner_profit_memory = 1.0
    shop = _shop(factory)
    shop.last_revenue, shop.last_profit = 1000.0, 300.0
    shop.accumulated_rd_investment += 100.0
    shop.capital_stock = 10.0
    shop.bank_loan_remaining, shop.current_loan_rate, shop.bank_loan_payment_per_tick = 5200.0, 0.10, 130.0
    review_profit(shop, cfg)
    wear = 10.0 * cfg.capital_depreciation_rate * cfg.capital_cost_per_unit
    assert shop.owner_margin == pytest.approx((300.0 - 100.0 - 10.0 - wear) / 1000.0)
    review_profit(shop, cfg)  # the same $100 is not counted again
    assert shop.owner_margin == pytest.approx((300.0 - 10.0 - wear) / 1000.0)
    before = shop.owner_margin
    shop.last_revenue = 0.0
    review_profit(shop, cfg)
    assert shop.owner_margin == before


# --- short of cash ------------------------------------------------------------

def _busy_but_short_of_cash(factory, owner=True, **fields):
    """Ten staff who earn their pay, customers turned away, and three weeks of pay in the till."""
    shop = _shop(factory) if owner else factory.firm(firm_id=8, category="Food", is_baseline=False, price=5.0)
    shop.owner_picks_staff = True
    staff = list(range(1, 11))
    values = dict(employees=staff, actual_wages={i: 40.0 for i in staff}, wage_offer=40.0, cash_balance=1_200.0,
                  units_per_worker=20.0, capital_stock=10.0, inventory_units=0.0, expected_sales_units=200.0,
                  smoothed_profit_margin=0.1, revenue_ema=200.0, last_revenue=200.0, last_units_sold=200.0,
                  last_units_produced=200.0)
    for name, value in {**values, **fields}.items():
        setattr(shop, name, value)
    return shop


def _let_go(shop, turned_away=80.0):
    plan = shop.plan_production_and_labor(200.0, total_households=1_000, last_tick_unmet_units=turned_away)
    assert not shop.survival_mode
    return len(plan["planned_layoffs_ids"])


def test_a_crowded_shop_keeps_staff_who_earn_their_pay_when_cash_is_short(factory):
    assert _let_go(_busy_but_short_of_cash(factory, owner=False)) > 0  # what a shop with no character does
    shop = _busy_but_short_of_cash(factory)
    assert _let_go(shop) == 0 and not shop.sees_job_changers  # keeps everyone, takes on nobody
    assert _let_go(_busy_but_short_of_cash(factory), turned_away=0.0) > 0  # nobody waiting: cut as before
    assert _let_go(_busy_but_short_of_cash(factory, price=0.6)) > 0  # staff who cost more than they bring in


def test_an_owner_short_of_cash_stops_paying_for_quality(factory):
    def spent(owner, weeks_of_cash):
        shop = _shop(factory) if owner else factory.firm(firm_id=8, category="Food", is_baseline=False, price=5.0)
        shop.net_profit, shop.cash_runway_ticks, shop.quality_level = 300.0, weeks_of_cash, 5.0
        shop.quality_decay_rate = 0.02
        before, paid = shop.quality_level, shop.apply_rd_and_quality_update(1_000.0)
        return paid, shop.quality_level - before

    assert spent(False, 3.0)[0] > 0.0 and spent(True, 6.0)[0] > 0.0
    paid, change = spent(True, 3.0)
    assert paid == 0.0 and change < 0.0  # quality still slips while nothing is spent on it


# --- losing money -------------------------------------------------------------

def test_an_owner_pays_only_for_quality_there_is_left_to_gain(factory):
    def spent(quality, wears_off=0.0, owner=True):
        shop = _shop(factory) if owner else factory.firm(firm_id=8, category="Food", is_baseline=False, price=5.0)
        shop.net_profit, shop.cash_runway_ticks, shop.quality_level = 300.0, 20.0, quality
        shop.quality_decay_rate, shop.quality_improvement_per_rd_dollar = wears_off, 0.001
        return shop.apply_rd_and_quality_update(1_000.0), shop.quality_level

    assert spent(10.0, owner=False)[0] == spent(5.0)[0] > 0.0  # a shop with no character pays either way
    assert spent(10.0) == (0.0, 10.0)
    assert spent(9.99) == (pytest.approx(10.0), pytest.approx(10.0))
    assert spent(10.0, wears_off=0.02) == (pytest.approx(20.0), pytest.approx(10.0))  # what keeps it there


def test_the_owner_of_a_small_services_shop_prices_in_a_wage_for_themselves(factory):
    def left(staff, quality=10.0):
        """What a week leaves the owner, in wages, when every seat sells at the price they aim for."""
        shop = _shop(factory, "Services")
        shop.employees, shop.quality_level = list(range(staff)), quality
        price_for_goal(shop, CONFIG.firms)
        return staff * shop.service_target_markup_after_tax

    assert left(5) == pytest.approx(1.0) and left(8) == pytest.approx(1.0)
    assert left(40) == pytest.approx(40 * markup_for_goal(MIDDLE_GOAL, 0.0)) and left(40) > 1.0  # a big shop: the owner's own goal
    assert left(1) < 0.5  # no such luck with one or two people


def test_a_services_owner_with_top_quality_does_not_charge_for_more(factory):
    shop = _shop(factory, "Services")
    before = shop.service_target_markup_after_tax
    for quality, change in ((9.0, 0), (10.0, -1), (9.0, 0)):
        shop.quality_level = quality
        review_profit(shop, CONFIG.firms)
        assert np.sign(shop.service_target_markup_after_tax - before) == change


def test_a_services_owner_losing_money_lets_idle_staff_go_one_a_week(factory):
    def let_go(owner=True, margin=-0.05, profit=-50.0, sold=80.0):
        shop = _shop(factory, "Services") if owner else factory.firm(firm_id=8, category="Services", is_baseline=False)
        shop.employees, shop.production_capacity_units, shop.wage_offer = list(range(1, 11)), 10, 50.0
        shop.actual_wages, shop.cash_balance = {i: 50.0 for i in shop.employees}, 1e6
        shop.owner_margin, shop.last_profit, shop.last_units_sold, shop.last_units_produced = margin, profit, sold, 100.0
        plan = shop.plan_production_and_labor(sold, total_households=1_000, minimum_wage_floor=36.0)
        return len(plan["planned_layoffs_ids"])

    assert let_go() == 1
    assert let_go(owner=False) == let_go(margin=0.02) == let_go(profit=10.0) == let_go(sold=95.0) == 0


# --- a whole town -------------------------------------------------------------

def _town(sequence="income_first", weeks=70, seed=5):
    setup = SimpleNamespace(num_households=150, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(clone_config()), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        for _ in range(weeks):
            economy.step()
    return economy


def test_only_private_food_and_services_shops_get_an_owner_and_keep_them():
    economy = _town()
    shops = [firm for firm in economy.firms if not firm.is_baseline and firm.good_category in ("Food", "Services")]
    assert len(shops) > 3
    for firm in economy.firms:
        old_enough = firm.age_in_ticks > 0
        assert (firm.owner is not None) == (firm in shops and old_enough)
        if firm.owner is not None:
            assert firm.owner == draw_character(5, firm.firm_id)[0]


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_payment_orders_have_no_owners_who_learn(sequence):
    economy = _town(sequence, 40)
    assert any(not firm.is_baseline and firm.good_category in ("Food", "Services") for firm in economy.firms)
    for firm in economy.firms:
        assert firm.owner is None and firm.trade_memory is None and firm.public_grocer is None
        assert (firm.owner_setback, firm.people_hired, firm.experience_worth, firm.owner_lean_weeks) == (0.0, 0, 1.0, 0)
        assert firm.price_in_mind is None and not firm.saving_for_space
