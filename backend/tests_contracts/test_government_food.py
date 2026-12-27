"""Check the legal Food tags, protected payroll and observed household checkout."""

from types import SimpleNamespace

import pytest

from config import clone_config, use_config
from food_observations import open_food_week
from payment_sectors import PaymentGoodsMarket
from payments import PaymentBook
from policy_schema import PROMPT_POLICY_LEVERS, render_policy_schema_for_prompt
from policy_vectors import PolicyVectorError, validate_policy_vector
from sim_setup import build_economy_from_setup
from starter_shops import (
    PublicGrocer, assign_protected_jobs, cover_pay, forecast_ordinary_public_payroll,
    fund_program_vacancies, plan_program_staff, quote_program_pay,
)


def make_town():
    setup = SimpleNamespace(num_households=50, num_firms=2, enable_llm_government=False,
                            initial_policy={}, disable_stabilizers=False, disabled_agents=[],
                            payment_sequence="income_first")
    economy, _ = build_economy_from_setup(setup, 42)
    food = next(firm for firm in economy.firms if firm.good_category == "Food")
    return economy, food


@pytest.fixture
def town():
    with use_config(clone_config()):
        yield make_town()


@pytest.mark.parametrize("value", [0, -1, True, "2", float("nan"), float("inf"), 1.001, 1_000_000_001])
def test_cap_requires_positive_bounded_cents(value):
    with pytest.raises(PolicyVectorError):
        validate_policy_vector({"food_price_ceiling": value})


@pytest.mark.parametrize("payload", [
    {"weekly_units": 1.0, "unit_price": 1.0, "weekly_budget": 1.0},
    {"weekly_units": True, "unit_price": 1.0, "weekly_budget": 1.0},
    {"weekly_units": 1_000_001, "unit_price": 1.0, "weekly_budget": 1.0},
    {"weekly_units": 1, "unit_price": True, "weekly_budget": 1.0},
    {"weekly_units": 1, "unit_price": 1.0, "weekly_budget": 0},
    {"weekly_units": 1, "unit_price": 1.0},
    {"weekly_units": 1, "unit_price": 1.0, "weekly_budget": 1.0, "extra": 0},
])
def test_program_requires_exact_positive_fields(payload):
    with pytest.raises(PolicyVectorError):
        validate_policy_vector({"public_grocer": payload})


def test_policy_round_trip_and_legacy_prompt(town):
    economy, _ = town
    government = economy.government
    payload = {"weekly_units": 10, "unit_price": 0.5, "weekly_budget": 100}
    government.set_lever("public_grocer", payload)
    snapshot = government.to_dict()
    assert snapshot["food_price_ceiling"] is None
    assert snapshot["public_grocer"] == payload
    payload["unit_price"] = 9
    snapshot["public_grocer"]["unit_price"] = 9
    assert government.public_grocer["unit_price"] == 0.5
    government.set_lever("public_grocer", None)
    assert government.to_dict()["public_grocer"] is None
    government.supports_food_credit = False
    with pytest.raises(ValueError, match="income_first"):
        government.set_lever("food_price_ceiling", 2)
    assert len(PROMPT_POLICY_LEVERS) == 21
    assert "food_price_ceiling" not in render_policy_schema_for_prompt()
    assert "public_grocer" not in render_policy_schema_for_prompt()


def test_cap_before_quotes_and_after_floors_with_no_repeal_snap(town):
    economy, food = town
    economy.observe_government = True
    food.price = food.min_price = 5
    economy.government.set_lever("food_price_ceiling", 2)
    assert economy._build_category_market_snapshot()["food"][0]["price"] == 2
    economy.step()
    assert food.price == 2
    assert economy.government_food_week["attempted_highest_price"] >= 5
    assert economy.government_food_week["highest_price"] == 2
    cheap = economy._build_new_firm(901, "Food", 3, None, cash_balance=1)
    cheap.price = 1
    economy._add_new_firm(cheap)
    expensive = economy._build_new_firm(902, "Food", 3, None, cash_balance=1)
    expensive.price = 11
    economy._add_new_firm(expensive)
    assert (cheap.price, expensive.price) == (1, 2)
    economy.government.set_lever("food_price_ceiling", None)
    assert economy._effective_market_price(food, 1) == 2


def test_public_target_limits_warmup_output_and_keeps_legal_checkout_price(town):
    economy, food = town
    economy.observe_government = True
    food.min_price = 5
    economy.government.set_lever("public_grocer", {"weekly_units": 2, "unit_price": 0.5, "weekly_budget": 100})
    economy.step()
    evidence = economy.government_food_week
    assert evidence["public_price"] == food.price == 0.5
    assert evidence["public_target"] == 2
    assert 0 < evidence["public_produced"] <= 2
    assert evidence["expansion_support"] <= 100
    assert evidence["ordinary_support"] == 0
    previous = evidence
    economy.step()
    assert economy.government_food_week is not previous
    assert economy.government_food_week["consumed_units"] == pytest.approx(
        sum(person.food_consumed_this_tick for person in economy.households)
    )


def test_public_vacancies_exclude_jobs_already_filled(town):
    economy, food = town
    economy.observe_government = True
    economy.government.set_lever("public_grocer", {"weekly_units": 200, "unit_price": 1, "weekly_budget": 1000})
    economy.step()
    assert food.last_tick_actual_hires > 0
    assert economy.government_food_week["public_vacancies"] == food.last_tick_unfilled_vacancies


def test_public_target_cannot_create_output_without_workers(town):
    economy, food = town
    economy.observe_government = True
    economy.government.set_lever("public_grocer", {"weekly_units": 200, "unit_price": 1, "weekly_budget": 100})
    for household in economy.households:
        household.health = 0.0
    economy.step()
    assert economy.government_food_week["public_staff"] == 0
    assert economy.government_food_week["public_produced"] == 0
    assert economy.government_food_week["public_shortfall_reason"] == "no_workers"
    assert food.inventory_units >= 0


def test_protected_100_expansion_20_and_recovery_after_repeal(town):
    economy, food = town
    protected, extra = economy.households[:2]
    ordinary_id, extra_id = protected.household_id, extra.household_id
    food.employees = [ordinary_id, extra_id]
    food.actual_wages = {ordinary_id: 100, extra_id: 100}
    food.public_grocer = PublicGrocer(covered=True, ordinary_entitlement=1, protected_workers={ordinary_id})
    food.cash_balance = 0
    economy.government.cash_balance = 1000
    economy.government.set_lever("public_grocer", {"weekly_units": 100, "unit_price": 1, "weekly_budget": 20})
    due = {ordinary_id: 100, extra_id: 100}
    assert forecast_ordinary_public_payroll(economy, economy.government.public_grocer) == 100

    def settle(wages):
        economy.payment_book = PaymentBook(economy)
        open_food_week(economy)
        cover_pay(economy, wages)
        economy.payment_book.settle_income(wages)
        return economy.payment_book.current_paid_by_firm_worker

    quoted = quote_program_pay(economy, food, due, economy.government.public_grocer)
    assert quoted.paid == {ordinary_id: 100, extra_id: 20}
    paid = settle(due)
    assert paid == {(food.firm_id, ordinary_id): 100, (food.firm_id, extra_id): 20}
    assert economy.government_food_week["ordinary_support"] == 100
    assert economy.government_food_week["expansion_support"] == 20
    assert economy.payment_state["wage_claims"] == {(food.firm_id, extra_id): 80}
    assert food.public_grocer.expansion_claims == {extra_id: 80}

    economy.government.set_lever("public_grocer", {"weekly_units": 100, "unit_price": 1, "weekly_budget": 30})
    food.employees = [ordinary_id]
    assign_protected_jobs(food, [])
    settle({ordinary_id: 100})
    assert food.public_grocer.expansion_claims == {extra_id: 80}
    food.employees = [ordinary_id, extra_id]
    assign_protected_jobs(food, [extra_id])
    settle({ordinary_id: 100})
    assert economy.government_food_week["expansion_support"] == 30
    assert food.public_grocer.expansion_claims == {extra_id: 50}

    economy.government.set_lever("public_grocer", None)
    settle({ordinary_id: 100})
    assert economy.government_food_week["expansion_support"] == 0
    assert food.public_grocer.expansion_claims == {extra_id: 50}
    food.cash_balance = 150
    settle({ordinary_id: 100})
    assert economy.government_food_week["recovered_wages"] == 50
    assert economy.payment_state["wage_claims"] == food.public_grocer.expansion_claims == {}


def test_stepback_and_turnover_do_not_promote_retained_program_staff(town):
    economy, food = town
    ids = [h.household_id for h in economy.households[:5]]
    a, b, c, d, new = ids
    food.employees = [a, b, c, d]
    food.public_grocer = PublicGrocer(covered=True, fallback=True, ordinary_entitlement=3,
                                     protected_workers={a, b, c})
    economy.in_warmup = False
    program = {"weekly_units": 10_000, "unit_price": 1, "weekly_budget": 50}
    plan = {"planned_layoffs_ids": [], "planned_hires_count": 0}
    plan_program_staff(economy, food, plan, program)
    assert food.public_grocer.ordinary_entitlement == 2
    assert food.public_grocer.protected_workers == {a, b}
    food.employees = [b, c, d, new]
    assign_protected_jobs(food, [new])
    assert food.public_grocer.protected_workers == {b, new}


def test_wage_offer_reduces_affordable_vacancies(town):
    economy, food = town
    economy.in_warmup = False
    food.public_grocer = PublicGrocer(ordinary_entitlement=0)
    food.cash_balance = 0
    economy.government.cash_balance = 1000
    plan = {"planned_layoffs_ids": [], "planned_hires_count": 3}
    program = {"weekly_units": 1000, "unit_price": 1, "weekly_budget": 50}
    fund_program_vacancies(economy, food, plan, program, 100)
    assert plan["planned_hires_count"] == 0


def test_checkout_reconciles_cash_credit_subsidy_and_final_stockouts(town):
    economy, food = town
    buyer = economy.households[0]
    hid = buyer.household_id
    buyer.cash_balance = 15
    buyer.min_food_per_tick = 1
    food.price, food.inventory_units = 20, 1
    economy.government.set_lever("food_price_ceiling", 8)
    economy.government.set_lever("sector_subsidy_target", "food")
    economy.government.set_lever("sector_subsidy_level", 25)
    economy.payment_state["restrictions"]["G"] = economy.sector_subsidy_remaining_this_tick = 5
    economy.payment_state["food_credit"] = {hid: 3}
    economy.payment_book = PaymentBook(economy)
    open_food_week(economy)

    checkout_cash = sum(person.cash_balance for person in economy.households)
    assert not economy.payment_book.commit_sale(buyer, food, 1, 9)
    assert buyer.cash_balance == 15
    market = PaymentGoodsMarket(economy, {hid: {"planned_purchases": {food.firm_id: 2}}}, [food])
    market.first_pass()
    market.second_pass()
    market.finish()
    week = economy.government_food_week
    assert week["receipts"] == 8
    assert week["receipts"] - 9 == -1
    assert (week["cash_paid"], week["credit_redeemed"], week["subsidy_paid"]) == (3, 3, 2)
    assert (week["checkout_cash"], week["checkout_credit"]) == (checkout_cash, 3)
    assert economy.government_food_households[hid]["checkout_cash"] == 15
    assert (week["requested_units"], week["affordable_orders_units"], week["filled_units"],
            week["unfilled_affordable_orders_units"], week["unsold_units"]) == (2, 2, 1, 1, 0)
    assert economy.government_food_households[hid]["unfilled_affordable_orders_units"] == 1



def test_observation_and_nonbinding_cap_preserve_economic_trajectory():
    def run(observe, cap):
        with use_config(clone_config()):
            economy, _ = make_town()
            economy.observe_government = observe
            economy.government.set_lever("food_price_ceiling", cap)
            weeks = []
            for _ in range(20):
                economy.step()
                weeks.append((
                    economy.government.cash_balance,
                    [(h.cash_balance, h.employer_id, h.food_consumed_this_tick) for h in economy.households],
                    [(f.firm_id, f.price, f.inventory_units, f.cash_balance) for f in economy.firms],
                ))
            return weeks

    assert run(False, None) == run(True, 1_000_000_000)


def test_post_warmup_program_funds_only_its_extra_positions(town):
    economy, food = town
    economy.observe_government = True
    while economy.current_tick < economy.warmup_ticks:
        economy.step()
    economy.government.set_lever("public_grocer", {"weekly_units": 10_000, "unit_price": 1, "weekly_budget": 500})
    economy.step()
    evidence = economy.government_food_week
    assert not food.public_grocer.covered
    assert evidence["ordinary_support"] == 0
    assert 0 < evidence["public_produced"] <= min(10_000, food.production_capacity_units)
    assert evidence["expansion_support"] <= 500
    economy.government.set_lever("public_grocer", None)
    price = food.price
    assert economy._effective_market_price(food, 1) == price
    economy.step()
    assert food.public_grocer.ordinary_entitlement is None
    assert economy.government_food_week["expansion_support"] == 0



def test_funding_excludes_reserved_treasury_and_preserves_both_claim_classes(town):
    economy, food = town
    a, b = [h.household_id for h in economy.households[:2]]
    food.employees = [a, b]
    food.cash_balance = 10
    food.public_grocer = PublicGrocer(covered=True, ordinary_entitlement=1, protected_workers={a})
    economy.government.cash_balance = 310
    economy.payment_state["restrictions"]["B"] = 300
    economy.government.set_lever("public_grocer", {"weekly_units": 100, "unit_price": 1, "weekly_budget": 50})
    economy.payment_book = PaymentBook(economy)
    cover_pay(economy, {a: 100, b: 100})
    economy.payment_book.settle_income({a: 100, b: 100})
    assert economy.payment_book.current_paid_by_firm_worker == {(food.firm_id, a): 20, (food.firm_id, b): 0}
    assert economy.payment_state["wage_claims"] == {(food.firm_id, a): 80, (food.firm_id, b): 100}
    assert food.public_grocer.expansion_claims == {b: 100}
    assert economy.payment_state["restrictions"]["B"] == 300
    assert economy.government.cash_balance >= 300


def test_second_pass_counts_the_same_food_order_only_once(town):
    economy, food = town
    buyer = economy.households[0]
    hid = buyer.household_id
    buyer.cash_balance = 10
    buyer.min_food_per_tick = 1
    another = economy._build_new_firm(901, "Food", 3, None, cash_balance=1)
    another.good_name = food.good_name
    food.price, another.price = 2, 3
    food.inventory_units, another.inventory_units = 0, 3
    economy.payment_book = PaymentBook(economy)
    open_food_week(economy)
    orders = {hid: {"planned_purchases": {food.good_name: 2}}}
    market = PaymentGoodsMarket(economy, orders, [food, another])
    market.first_pass()
    market.second_pass()
    market.finish()
    week = economy.government_food_week
    assert week["requested_units"] == week["affordable_orders_units"] == week["filled_units"] == 2
    assert week["unfilled_affordable_orders_units"] == 0
    assert week["cash_paid"] == 6
    assert week["unsold_units"] == 1
