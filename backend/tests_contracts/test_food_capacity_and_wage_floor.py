"""The two off-by-default experiment settings for Food capacity and the benefit wage floor."""

import pytest

from config import CONFIG
from tests_contracts.factories import make_firm, make_household


@pytest.fixture
def income_first(monkeypatch):
    monkeypatch.setattr(CONFIG, "payment_sequence", "income_first")


def _food_shop():
    return make_firm(good_category="Food", is_baseline=False, units_per_worker=20.0)


def test_both_settings_are_off_by_default():
    assert CONFIG.firms.food_staff_raise_capacity is False
    assert CONFIG.households.benefit_decides_job_offers is False


def test_better_staff_make_more_and_fewer_are_needed():
    shop = _food_shop()
    basic, needed = shop._capacity_for_workers(10), shop._workers_for_sales(200.0)
    shop.staff_output_multiplier = 1.5
    assert shop._capacity_for_workers(10) == pytest.approx(1.5 * basic)
    assert shop._workers_for_sales(200.0) < needed


def test_benefit_leaves_the_legal_floor_only_when_switched_on(monkeypatch, income_first):
    shop = _food_shop()
    shop.policy_minimum_wage = 25.0
    assert shop.get_wage_offer_floor(30.0) == 45.0
    monkeypatch.setattr(CONFIG.households, "benefit_decides_job_offers", True)
    assert shop.get_wage_offer_floor(30.0) == 25.0


def test_lowest_offer_leaves_a_job_seeker_ahead_of_the_benefit_after_tax():
    person = make_household(skills_level=0.4)
    person.reservation_markup_over_benefit = 1.1
    person.category_experience = {"Food": 104}
    offer = person.lowest_offer_over_benefit("Food", 30.0, 0.12)
    assert person.pay_on_offer(offer, "Food") * (1.0 - 0.12) == pytest.approx(33.0)
    assert offer < person.lowest_offer_over_benefit("Services", 30.0, 0.12)


def _refused(shop, asked=40.0):
    shop.last_tick_planned_hires, shop.last_tick_actual_hires = 2, 0
    shop.last_tick_failed_match_reason = "reservation_above_wage_offer"
    shop.last_tick_reservation_reject_count = 5
    shop.last_tick_median_rejected_reservation_wage = asked


def _offer(shop):
    shop.policy_minimum_wage = 25.0
    return shop.plan_wage(unemployment_rate=0.2, unemployment_benefit=30.0, unemployment_short_ma=0.2,
                          minimum_wage_floor=25.0)["wage_offer_next"]


@pytest.fixture
def remembers(monkeypatch, income_first):
    monkeypatch.setattr(CONFIG.households, "benefit_decides_job_offers", True)
    monkeypatch.setattr(CONFIG.firms, "shops_remember_refusals", True)


def test_shop_that_just_took_someone_on_holds_its_offer_for_a_week(remembers):
    shop = make_firm(good_category="Food", is_baseline=False, units_per_worker=20.0, wage_offer=34.0, price=20.0)
    shop.employees, shop.last_revenue = [1, 2], 5000.0
    shop.last_tick_planned_hires = shop.last_tick_actual_hires = 1
    assert _offer(shop) == 34.0
    shop.last_tick_planned_hires = shop.last_tick_actual_hires = 0
    assert _offer(shop) == pytest.approx(34.0 * 0.85)


def test_landlord_goes_halfway_to_what_people_asked(monkeypatch, remembers):
    landlord = make_firm(good_category="Housing", is_baseline=True, wage_offer=30.0)
    _refused(landlord)
    assert _offer(landlord) == 35.0
    monkeypatch.setattr(CONFIG.firms, "shops_remember_refusals", False)
    assert _offer(landlord) == 30.0
