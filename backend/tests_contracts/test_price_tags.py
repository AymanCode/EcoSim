"""A Food owner keeps a price for months and changes it when sales or costs clearly shift (``firms.owners_have_character``)."""

from types import SimpleNamespace

import pytest

from config import CONFIG
from owner_trade_lessons import TradeMemory
from tests_contracts.test_owner_character import _shop

SOLD_OUT = dict(sold=100.0, made=100.0, stock=1.0, sell_through=1.0)
LEFT_OVER = dict(sold=90.0, made=100.0, stock=100.0, sell_through=0.6)
PILE = dict(sold=100.0, made=100.0, stock=5_000.0, sell_through=0.1)


def _open_shop(factory, *, age=60, patience=0.5, **fields):
    """A shop that would rather charge more than hire when it sells out: it makes less than its owner wants."""
    shop = _shop(factory, patience=patience)
    shop.age_in_ticks, shop.owner_margin, shop.cash_balance = age, 0.0, 1e6
    shop.pricing_operating_unit_cost, shop.capital_stock, shop.wage_offer = 0.5, 10.0, 40.0
    shop.employees = [1, 2, 3, 4, 5]
    for name, value in fields.items():
        setattr(shop, name, value)
    return shop


def _week(shop, *, sold, made, stock, sell_through, allowed=float("inf")):
    """One week of these sales. ``allowed`` is the most a price rule lets the shop charge."""
    shop.last_units_sold = shop.expected_sales_units = sold
    shop.last_units_produced, shop.inventory_units = made, stock
    health = SimpleNamespace(inventory_weeks=stock / sold, cash_runway_ticks=20.0, smoothed_profit_margin=0.1)
    plan = shop.plan_pricing(sell_through_rate=sell_through, unemployment_rate=0.1, health_snapshot=health)
    if plan["price_next"] > allowed:
        plan["price_next"], plan["price_meant"] = allowed, plan["price_next"]
    shop.apply_price_and_wage_updates(plan, {"wage_offer_next": shop.wage_offer})
    return shop.price


def _tags(shop, weeks):
    return [_week(shop, **week) for week in weeks]


def _changes(prices, first=5.0):
    return [week for week, (old, new) in enumerate(zip([first, *prices], prices), 1) if old != new]


def test_a_shop_that_keeps_selling_out_changes_its_price_every_few_months(factory):
    prices = _tags(_open_shop(factory), [SOLD_OUT] * 40)
    assert _changes(prices) == [14, 28]  # 13 weeks on the shelf, then a new tag
    steps = [prices[13] / 5.0, prices[27] / prices[13]]
    assert all(1.08 <= step <= 1.15 + 1e-9 for step in steps)


def test_mixed_weeks_do_not_change_the_price(factory):
    shop = _open_shop(factory)
    rise = shop.price_adjustment_rate * 0.5
    shop.owner_margin = shop.profit_goal  # content, so an ordinary week pulls nowhere
    weeks = [LEFT_OVER, SOLD_OUT, SOLD_OUT] * 7  # one cut undoes about two rises
    shop.employees = list(range(1, 61))  # too crowded to gain by hiring
    assert rise > 0.0 and _changes(_tags(shop, weeks)) == []


def test_a_small_wish_is_not_worth_new_tags(factory):
    patient = _open_shop(factory, patience=1.0)  # moves half a percent a week
    prices = _tags(patient, [SOLD_OUT] * 30)
    assert _changes(prices) == [16] and prices[-1] >= 5.0 * 1.08


def test_an_owner_who_hires_instead_stops_thinking_of_charging_more(factory):
    shop = _open_shop(factory)
    _tags(shop, [SOLD_OUT] * 5)
    assert shop.price_in_mind > 5.0
    shop.owner_margin = shop.profit_goal  # makes the goal now, and one more person earns their pay
    _week(shop, **SOLD_OUT)
    assert shop.price_in_mind == shop.price == 5.0


def test_a_pile_of_unsold_food_is_cleared_after_a_month(factory):
    prices = _tags(_open_shop(factory), [PILE] * 12)
    assert _changes(prices)[0] == 5 and prices[4] == pytest.approx(5.0 * 0.85)


def test_a_sale_never_waits_when_it_loses_money(factory):
    shop = _open_shop(factory)
    _tags(shop, [SOLD_OUT] * 3)
    shop.pricing_operating_unit_cost = 5.5
    assert _week(shop, **SOLD_OUT) > 5.5


def test_small_cost_rises_wait_like_everything_else(factory):
    shop = _open_shop(factory)
    shop.pricing_operating_unit_cost = 4.9  # still under the price, though the usual cushion is not
    assert _changes(_tags(shop, [SOLD_OUT] * 10)) == []


def test_a_rise_that_drove_customers_away_is_taken_back_at_once(factory):
    shop = _open_shop(factory, price=5.6)
    shop.trade_memory = TradeMemory(settled_price=5.0, no_raise_weeks=10)
    assert _week(shop, **SOLD_OUT) == pytest.approx(5.0)
    assert shop.price_in_mind is None and shop.price_held_weeks == 0


@pytest.mark.parametrize("fields", [{"age": 10}, {"survival_mode": True}, {"zero_cash_streak": 1}])
def test_a_new_shop_and_one_out_of_money_try_prices_every_week(factory, fields):
    assert _changes(_tags(_open_shop(factory, **fields), [SOLD_OUT] * 6)) == [1, 2, 3, 4, 5, 6]


def test_a_price_rule_that_lets_part_of_a_rise_through_does_not_start_a_new_wait(factory):
    shop = _open_shop(factory)
    _tags(shop, [SOLD_OUT] * 13)
    wanted = 5.0 * (1.0 + CONFIG.firms.owner_price_worth_changing)
    for week in range(1, 8):
        assert _week(shop, **SOLD_OUT, allowed=shop.price * 1.01) == pytest.approx(5.0 * 1.01 ** week)
    assert shop.price_in_mind > wanted


def test_services_and_shops_without_an_owner_are_left_alone(factory):
    from price_tags import holds_price
    services = _shop(factory, "Services")
    nobody = _open_shop(factory, owner=None)
    services.age_in_ticks = 60
    assert not holds_price(services, CONFIG.firms) and not holds_price(nobody, CONFIG.firms)
    assert _changes(_tags(nobody, [SOLD_OUT] * 3)) == [1, 2, 3]
