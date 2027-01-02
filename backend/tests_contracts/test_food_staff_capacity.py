"""Food staff quality and infrastructure raise what a shop can make (``firms.food_staff_raise_capacity``)."""

import pytest

from config import CONFIG
from tests_contracts.factories import make_economy, make_firm, make_government, make_household

MORE_THAN_THEY_CAN_MAKE = 1e5


def _week(planned=MORE_THAN_THEY_CAN_MAKE, *, sequence="income_first", years=5, infrastructure=1.0, shock=1.0,
          category="Food"):
    """One week's output of six staff with ``years`` in the trade, and the shop that made it."""
    people = [make_household(household_id=i, employer_id=9, skills_level=0.5, health=0.8, happiness=0.7, morale=0.7,
                             category_experience={category: 52 * years}) for i in range(1, 7)]
    shop = make_firm(firm_id=9, good_category=category, is_baseline=False, units_per_worker=20.0,
                     employees=[p.household_id for p in people], production_capacity_units=1e6)
    shop.owner_picks_staff, shop.supply_shock_multiplier = True, shock
    government = make_government()
    government.infrastructure_productivity_multiplier = infrastructure
    economy = make_economy(households=people, firms=[shop], government=government)
    economy.payment_sequence = sequence
    return shop, economy._calculate_experience_adjusted_production(shop, planned)


def test_better_staff_and_infrastructure_raise_what_a_food_shop_can_make():
    _, made = _week()
    assert _week(years=0)[1] < made
    assert _week(infrastructure=1.1)[1] == pytest.approx(1.1 * made)


def test_usual_staff_make_what_basic_workers_could(monkeypatch):
    shop, _ = _week()
    usual = shop.staff_output_multiplier * CONFIG.firms.food_staff_usual_output
    monkeypatch.setattr(CONFIG.firms, "food_staff_usual_output", usual)
    made = _week()[1]
    monkeypatch.setattr(CONFIG.firms, "food_staff_raise_capacity", False)
    assert made == pytest.approx(_week()[1])


def test_better_staff_make_only_what_the_shop_planned():
    assert _week(planned=10.0, infrastructure=1.1)[1] == 10.0


def test_a_shop_plans_with_its_own_staff_but_not_with_a_supply_shock():
    shop, made = _week(infrastructure=1.1)
    shocked, made_in_shock = _week(infrastructure=1.1, shock=0.8)
    assert made_in_shock == pytest.approx(0.8 * made)
    assert shocked.staff_output_multiplier == shop.staff_output_multiplier
    assert shop._capacity_for_workers(6) == pytest.approx(made)
    needed = shop._workers_for_sales(500.0)
    shop.staff_output_multiplier *= 1.5
    assert shop._workers_for_sales(500.0) < needed


def test_experience_keeps_its_worth_where_headcount_is_the_limit(monkeypatch):
    assert _week()[0].experience_worth == pytest.approx(1.0)
    monkeypatch.setattr(CONFIG.firms, "food_staff_raise_capacity", False)
    assert _week()[0].experience_worth < 1.0


@pytest.mark.parametrize("other", [{"sequence": "income_late"}, {"sequence": "legacy"}, {"category": "Healthcare"}])
def test_other_sequences_and_trades_keep_the_old_cap(monkeypatch, other):
    shop, made = _week(infrastructure=1.1, **other)
    assert shop.staff_output_multiplier == 1.0
    monkeypatch.setattr(CONFIG.firms, "food_staff_raise_capacity", False)
    assert _week(infrastructure=1.1, **other)[1] == made
