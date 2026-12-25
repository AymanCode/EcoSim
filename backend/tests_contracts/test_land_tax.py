"""Every business but the clinic pays the government's land tax (``government.land_tax_all_businesses``)."""

import asyncio
import contextlib
import io
import json
from types import SimpleNamespace

import pytest

from config import clone_config, use_config
from policy_schema import LAND_TAX_DEFAULT, render_policy_schema_for_prompt, tax_max_step
from policy_vectors import PolicyVectorError, validate_policy_vector
from server import SetupConfig
from service_space_investment import evaluate_recurring_overflow
from sim_setup import build_economy_from_setup
from tools.benchmarks.panel_money import total_money_net_of_injections
from tools.llm.llm_government import (
    LLMGovernmentAdvisor, _build_system_prompt, build_allowed_government_actions, sanitize_llm_government_changes,
)
from tools.llm.llm_provider import LLMProvider
from tools.llm.run_government_control_compare import SCRIPTED_LAND_TAX_CAP, _apply_conservative_policy


@contextlib.contextmanager
def _town(sequence="income_first", *, on=True, policy=None, households=60, seed=5):
    config = clone_config()
    config.government.land_tax_all_businesses = on
    setup = SimpleNamespace(
        num_households=households, num_firms=5, enable_llm_government=False, initial_policy=policy or {},
        disable_stabilizers=False, disabled_agents=[], payment_sequence=sequence)
    with use_config(config):
        with contextlib.redirect_stdout(io.StringIO()):
            economy, _ = build_economy_from_setup(setup, seed)
        yield economy


def _run(economy, weeks):
    with contextlib.redirect_stdout(io.StringIO()):
        for _ in range(weeks):
            economy.step()


@pytest.mark.parametrize("category, fields, spaces", [
    ("Housing", {"max_rental_units": 40}, 40),
    ("Services", {"production_capacity_units": 12.6}, 12),
    ("Food", {"production_capacity_units": 60_000.0}, 20),
    ("Healthcare", {"production_capacity_units": 100_000.0}, 0),
])
def test_land_is_space_and_never_workers(factory, category, fields, spaces):
    firm = factory.firm(firm_id=9, good_category=category, **fields)
    firm.land_tax_rate = 2.0
    assert firm.land_spaces() == spaces
    assert firm.land_tax_due() == pytest.approx(2.0 * spaces)
    firm.employees = [1, 2, 3]
    assert firm.land_spaces() == spaces


def test_every_business_but_the_clinic_pays_and_town_hall_receives_it():
    with _town(policy={"land_tax": 1.0}) as economy:
        _run(economy, 3)
        paid = {}
        settle = type(economy)._phase_firm_settlement

        def watch(tick):
            before = {f.firm_id: f.last_tick_total_costs for f in economy.firms}
            settle(economy, tick)
            paid.update(tick.tax_plan["property_taxes"])
            for firm in economy.firms:
                assert firm.last_tick_total_costs == pytest.approx(before[firm.firm_id] + paid.get(firm.firm_id, 0.0))
        economy._phase_firm_settlement = watch
        _run(economy, 1)
        for firm in economy.firms:
            if firm.good_category == "Healthcare":
                assert paid.get(firm.firm_id, 0.0) == 0.0
            else:
                assert 0.0 <= paid[firm.firm_id] <= firm.land_spaces() * 1.0 + 1e-9
        assert sum(paid.values()) > 0.0
        assert economy.last_tick_gov_property_taxes == pytest.approx(sum(paid.values()))


def test_a_shop_that_cannot_pay_in_full_pays_what_it_has(factory):
    with _town(policy={"land_tax": 5.0}) as economy:
        _run(economy, 2)
        assert all(f.cash_balance >= -1e-6 for f in economy.firms)


def test_the_starting_rate_raises_about_what_the_property_tax_raised():
    with _town(on=False, households=1000) as before:
        _run(before, 6)
        old = before.last_tick_gov_property_taxes
    with _town(households=1000) as after:
        _run(after, 6)
        assert after.government.land_tax == LAND_TAX_DEFAULT
        assert after.last_tick_gov_property_taxes == pytest.approx(old, rel=0.25)


def test_land_tax_reaches_rent_services_quotes_and_the_food_price_floor(factory):
    landlord = factory.firm(firm_id=1, good_category="Housing", max_rental_units=10, min_price=0.5, price=5.0)
    landlord.employees, landlord.actual_wages = [1], {1: 40.0}
    shop = factory.firm(firm_id=2, good_category="Services", production_capacity_units=8.0)
    before = shop._service_pricing_costs()[2]
    rent = landlord.plan_pricing(0.9, 0.1)
    target = landlord.decision_diagnostics["housing_target_rent"]
    landlord.land_tax_rate = shop.land_tax_rate = 3.0
    assert shop._service_pricing_costs()[2] == pytest.approx(before + 24.0)
    landlord.plan_pricing(0.9, 0.1)
    assert rent["pricing_reason"] == "housing_obligation_coverage"
    assert landlord.decision_diagnostics["housing_target_rent"] == pytest.approx(target + 3.0 * 1.10)

    food = factory.firm(firm_id=3, good_category="Food", good_name="Bread", is_baseline=False, price=0.5, min_price=0.1,
                        last_units_produced=100.0, last_units_sold=100.0, expected_sales_units=100.0)
    food.plan_pricing(0.99, 0.1)
    floor = food.decision_diagnostics["pricing_full_cost_floor"]
    food.land_tax_rate = 5.0
    food.plan_pricing(0.99, 0.1)
    assert food.decision_diagnostics["pricing_full_cost_floor"] == pytest.approx(floor + 5.0 * 20 / 100.0 * 1.05)


def test_a_services_shop_counts_the_land_tax_on_new_places():
    row = {"S": 90.0, "Q": 100.0, "R": 0.0, "O": 0.0, "L": 60.0, "g": 10.0, "p": 10.0, "c": 0.0}
    rows = [dict(row, S=90.0) for _ in range(5)]
    quote = dict(n=5, k=2, y=20.0, w=50.0, project_cost=1_000.0, annual_rate=0.05, term_ticks=52, depreciation_rate=0.001)
    _, free = evaluate_recurring_overflow(rows, **quote)
    _, taxed = evaluate_recurring_overflow(rows, **quote, land_cost=10.0)
    assert taxed["median_contribution"] == pytest.approx(free["median_contribution"] - 10.0)


def test_switch_off_and_other_payment_paths_keep_the_landlords_property_tax():
    for sequence, on in (("income_first", False), ("income_late", True), ("legacy", True)):
        with _town(sequence, on=on) as economy:
            _run(economy, 4)
            assert economy.government.supports_land_tax is False
            assert all(firm.land_tax_rate == 0.0 for firm in economy.firms)
            assert "gov_land_tax" not in economy.get_economic_metrics()
            with pytest.raises(ValueError, match="income_first"):
                economy.government.set_lever("land_tax", 1.0)


def test_policy_limits_and_setup():
    assert validate_policy_vector({"land_tax": 5}) == {"land_tax": 5.0}
    for bad in (-0.01, 5.01, "lots"):
        with pytest.raises(PolicyVectorError):
            validate_policy_vector({"land_tax": bad})
    SetupConfig(num_households=50, payment_sequence="income_first", initial_policy={"land_tax": 1.0})
    with pytest.raises(ValueError, match="land tax requires income_first"):
        SetupConfig(num_households=50, payment_sequence="legacy", initial_policy={"land_tax": 1.0})


def test_ai_government_moves_it_in_dollars_and_knows_what_it_raises():
    with _town() as economy:
        _run(economy, 2)
        gov, metrics = economy.government, economy.get_economic_metrics()
        policy = gov.to_dict()
        clean, _ = sanitize_llm_government_changes({"land_tax": 0.54}, policy, gov, 1e5, 0.2, economy=economy)
        assert clean == {"land_tax": 0.54}
        _, rejected = sanitize_llm_government_changes({"land_tax": 0.60}, policy, gov, 1e5, 0.2, economy=economy)
        assert rejected[0]["reason"] == "tax_step_too_large"
        mask = build_allowed_government_actions(policy, gov, 1e5, 0.2, economy)
        assert mask["allowed"]["simple"]["land_tax"] == [0.0, 0.54]
        prompt = _build_system_prompt("balanced", 60, 5, metrics)
        spaces = sum(firm.land_spaces() for firm in economy.firms)
        assert metrics["land_spaces"] == spaces
        assert f"The town has {spaces:,} spaces" in prompt
        assert "max change 0.50 per decision" in prompt
    assert tax_max_step("wage_tax_rate") == 0.05
    without = _build_system_prompt("balanced", 60, 5, {})
    assert "land_tax" not in without
    assert "land_tax" not in render_policy_schema_for_prompt(include_land_tax=False)


class _Provider(LLMProvider):
    name = "mock/land-tax"

    async def health_check(self):
        return True

    async def complete(self, system, user, **kwargs):
        assert "land_tax: 0.04" in user
        return json.dumps({"changes": {"land_tax": 0.5}})


def test_ai_government_decision_changes_what_businesses_pay_next_week():
    with _town() as economy:
        _run(economy, 2)
        asyncio.run(LLMGovernmentAdvisor(_Provider(), clone_config()).decide(economy))
        assert economy.government.land_tax == 0.5
        before = economy.last_tick_gov_property_taxes
        _run(economy, 1)
        assert economy.last_tick_gov_property_taxes > before * 3


def test_scripted_government_raises_it_in_the_red_and_takes_it_back():
    with _town() as economy:
        _run(economy, 2)
        gov = economy.government
        for _ in range(6):
            _apply_conservative_policy(economy, {"government_cash": -5_000.0, "unemployment_rate": 0.1})
        assert gov.land_tax == pytest.approx(SCRIPTED_LAND_TAX_CAP)
        for _ in range(6):
            _apply_conservative_policy(economy, {"government_cash": 90_000.0, "unemployment_rate": 0.1})
        assert gov.land_tax == pytest.approx(LAND_TAX_DEFAULT)


def test_no_money_is_made_or_lost():
    with _town(policy={"land_tax": 5.0}, households=100) as economy:
        _run(economy, 1)
        start = total_money_net_of_injections(economy)
        _run(economy, 25)
        assert economy.last_tick_gov_property_taxes > 0.0
        assert total_money_net_of_injections(economy) == pytest.approx(start, abs=0.01)
