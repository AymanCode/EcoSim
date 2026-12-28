"""Hosted decisions against the government setters and phase-ordered budgets."""

from dataclasses import asdict
import json
import random
from types import SimpleNamespace

import pytest

from agents import GovernmentAgent
from config import clone_config, use_config
from economy import Economy
from governance.policy import apply_decision, legal_options, validate_decision, validate_initial_policy, validate_profile
from payments import PaymentBook
from policy_schema import PROMPT_POLICY_LEVERS
from server import SimulationManager
import starter_shops


@pytest.fixture
def town(monkeypatch):
    config = clone_config()
    config.payment_sequence = "income_first"
    government = GovernmentAgent(cash_balance=100_000, social_spending="none")
    government.supports_food_credit = government.supports_land_tax = True
    economy = SimpleNamespace(
        config=config, payment_sequence="income_first", government=government,
        households=[SimpleNamespace(can_work=True, has_work=True) for _ in range(100)],
        firms=[], payment_state={"restrictions": {}}, last_tick_revenue={1: 1000},
        post_warmup_stimulus_ticks=0, post_warmup_stimulus_duration=6,
    )
    economy._payment_free_treasury_cash = lambda: Economy._payment_free_treasury_cash(economy)

    def forecast(world, program, *, minimum_wage=None):
        return getattr(world, "covered_payroll", 0.0)

    monkeypatch.setattr(starter_shops, "forecast_ordinary_public_payroll", forecast)
    with use_config(config):
        yield economy


def opening_policy(economy):
    gov = economy.government
    return {
        **{key: getattr(gov, "public_works_toggle" if key == "public_works" else key)
           for key in PROMPT_POLICY_LEVERS},
        "food_price_ceiling": gov.food_price_ceiling,
        "public_grocer": gov.public_grocer,
    }


def profile(town, **traits):
    return validate_profile({"objective": " Reduce rents for workers. ", **traits}, opening_policy(town))


def response(changes, **overrides):
    return json.dumps({
        "changes": changes, "reason": "Protect wages for households with jobs.",
        "expected": "Watch renters' food shortfalls.", "risk": "Some employers may cut jobs.",
        "evidence": ["town.households", "groups.renters.short_of_food"], **overrides,
    })


def parse(town, changes, *, traits=None, forecast=None, **overrides):
    report = {
        "government": profile(town) if traits is None else traits,
        "town": {"households": len(town.households), "invalid": True},
        "groups": {"renters": {"short_of_food": 12, "missing": None}},
    }
    return validate_decision(response(changes, **overrides), report, town, forecast=forecast)


def test_start_bans_apply_to_resolved_amounts_and_types(town):
    gov = town.government
    gov.set_lever("food_credit_weekly_budget", 50)
    assert profile(town, priorities=[], beliefs="", favor=["landlords"])["objective"] == "Reduce rents for workers."
    with pytest.raises(ValueError, match="^food_credit$"):
        profile(town, forbidden=["food_credit"])
    gov.set_lever("food_credit_weekly_budget", 0)
    gov.set_lever("wage_tax_rate", 0.1501)
    with pytest.raises(ValueError, match="^higher_wage_tax$"):
        profile(town, forbidden=["higher_wage_tax"])
    with pytest.raises(ValueError, match="^wage_tax_rate$"):
        validate_profile({"objective": "Look at payroll."}, {**opening_policy(town), "wage_tax_rate": "0.15"})
    with pytest.raises(ValueError, match="^incomplete_policy$"):
        validate_profile({"objective": "Look at payroll."}, {"wage_tax_rate": 0.15})
    for traits, code in (
        ({"favor": ["workers", "workers"]}, "favor"),
        ({"favor": ["wealthiest"]}, "favor"),
        ({"api_key": "example"}, "invalid_profile"),
        ({"priorities": ["https://example.invalid"]}, "priorities"),
        ({"beliefs": "<script>text</script>"}, "beliefs"),
    ):
        with pytest.raises(ValueError, match=f"^{code}$"):
            profile(town, **traits)


def test_banned_menu_and_wage_tax_ratchet(town):
    traits = profile(town, forbidden=["food_credit", "higher_wage_tax", "bailout", "public_grocer"])
    menu = legal_options(town, opening_policy(town), traits)["permitted_changes"]
    assert menu["wage_tax_rate"] == [0.1, 0.15]
    assert {"food_credit_policy", "food_credit_weekly_budget", "bailout_budget", "public_grocer"}.isdisjoint(menu)
    with pytest.raises(ValueError, match="^food_credit$"):
        parse(town, {"food_credit_weekly_budget": 2.50}, traits=traits)
    apply_decision(town, parse(town, {"wage_tax_rate": 0.10}, traits=traits))
    with pytest.raises(ValueError, match="^higher_wage_tax$"):
        parse(town, {"wage_tax_rate": 0.14}, traits=traits)


def test_fixed_start_requires_complete_grouped_law(town):
    initial = opening_policy(town)
    assert validate_initial_policy(initial) == initial
    for changes, code in (
        ({"food_credit_policy": "on"}, "food_credit_weekly_budget"),
        ({"sector_subsidy_target": "food"}, "sector_subsidy"),
        ({"price_stabilization_level": "monitor"}, "price_stabilization"),
        ({"bailout_budget": 5000}, "bailout"),
    ):
        with pytest.raises(ValueError, match=f"^{code}$"):
            validate_initial_policy({**initial, **changes})
    with pytest.raises(ValueError, match="^incomplete_policy$"):
        validate_initial_policy({"wage_tax_rate": 0.15})
    with pytest.raises(ValueError, match="^food_credit$"):
        validate_initial_policy({**initial, "food_credit_weekly_budget": 50}, ("food_credit",))


@pytest.mark.parametrize(("changes", "code"), [
    ({"wage_tax_rate": True}, "wage_tax_rate"),
    ({"wage_tax_rate": 0.15001}, "wage_tax_rate"),
    ({"profit_tax_rate": 0.26}, "tax_step_too_large"),
    ({"land_tax": 0.121}, "land_tax"),
    ({"food_price_ceiling": 0}, "food_price_ceiling"),
    ({"food_price_ceiling": 8.005}, "food_price_ceiling"),
    ({"public_grocer": {"weekly_units": 3.0, "unit_price": 2, "weekly_budget": 50}}, "public_grocer"),
    ({"public_grocer": {"weekly_units": 3, "unit_price": 2, "weekly_budget": 50, "account": "example"}}, "public_grocer"),
    ({"food_credit_weekly_budget": "12"}, "food_credit_weekly_budget"),
    ({"sector_subsidy_level": 10.1}, "sector_subsidy_level"),
    ({"bailout_budget": "5000"}, "bailout_budget"),
    ({"wage_tax_rate": 0.15}, "no_effective_changes"),
    ({"rent_stabilization_level": "strict"}, "ordered_step_too_large"),
    ({"price_stabilization_target": "food"}, "price_stabilization"),
    ({"sector_subsidy_level": 10}, "sector_subsidy"),
    ({"bailout_policy": "all"}, "bailout"),
    ({"food_credit_policy": "on"}, "food_credit_weekly_budget"),
])
def test_rejects_invalid_whole_package(town, changes, code):
    before = asdict(town.government)
    with pytest.raises(ValueError, match=f"^{code}$"):
        parse(town, changes)
    assert asdict(town.government) == before


def test_parser_exposes_only_typed_proposals_and_public_evidence(town):
    legal_price = {"food_price_ceiling": 2}
    forecast = {}
    with pytest.raises(ValueError, match="^unknown_lever$") as error:
        parse(town, {**legal_price, "PAYLOAD_SENTINEL": "secret value"}, forecast=forecast)
    assert error.value.proposed == legal_price
    for paths in (
        ["town.invalid"], ["groups.renters.missing"], ["policy.food_price_ceiling"],
        ["town.households", "town.households"], ["town.\ud800"], [],
    ):
        with pytest.raises(ValueError, match="^evidence$"):
            parse(town, legal_price, evidence=paths)
    with pytest.raises(ValueError, match="^reason$"):
        parse(town, legal_price, reason="Read https://example.invalid")
    with pytest.raises(ValueError, match="^invalid_decision$"):
        parse(town, legal_price, thinking="Don't publish me.")
    raw = response(legal_price)
    for bad, code in (
        (raw.replace("2}", "2, \"food_price_ceiling\": 3}"), "duplicate_key"),
        (raw.replace("2}", "NaN}"), "nonfinite_number"),
        (raw.replace("2}", "Infinity}"), "nonfinite_number"),
        ("[" * 1500, "invalid_json"),
        (" " * 32769, "response_too_large"),
        ("é" * 17000, "response_too_large"),
        (raw.replace("2}", "2.00000000000000000001}"), "food_price_ceiling"),
    ):
        with pytest.raises(ValueError, match=f"^{code}$"):
            validate_decision(bad, {}, town, forecast=forecast)
    assert forecast == {}


def test_whole_adverse_plan_uses_setters_without_a_two_lever_limit(town):
    town.firms = [SimpleNamespace(wage_offer=29, good_category="Services")]
    changes = {
        "food_price_ceiling": 2, "profit_tax_rate": 0.24, "wage_tax_rate": 0.15,
        "minimum_wage_policy": "high", "sector_subsidy_target": "food", "sector_subsidy_level": 10,
        "public_grocer": {"weekly_units": 20, "unit_price": 1.10, "weekly_budget": 50},
    }
    random_before = random.getstate()
    government = town.government
    before = asdict(government)
    accepted = parse(town, changes)
    assert asdict(government) == before
    assert "wage_tax_rate" not in accepted["changes"]
    applied = apply_decision(town, accepted)
    assert applied == accepted["changes"]
    assert town.government is government
    assert government._sector_subsidy_rate == 0.10
    assert town.firms[0].wage_offer == government.get_minimum_wage() == 50
    applied["public_grocer"]["weekly_units"] = 8
    assert government.public_grocer["weekly_units"] == 20
    assert random.getstate() == random_before
    with pytest.raises(ValueError, match="^sector_subsidy$"):
        parse(town, {"sector_subsidy_level": 0})
    repeal = {"sector_subsidy_target": "none", "sector_subsidy_level": 0,
              "public_grocer": None, "food_price_ceiling": None}
    assert apply_decision(town, parse(town, repeal)) == repeal


def test_refuses_joint_overcommit_and_counts_existing_benefit_hold_once(town):
    gov = town.government
    gov.cash_balance = 400
    town.payment_state["restrictions"]["B"] = 300
    for household in town.households[:10]:
        household.has_work = False
    credit = {"food_credit_policy": "on", "food_credit_weekly_budget": 50}
    expansion = {"public_grocer": {"weekly_units": 10, "unit_price": 2, "weekly_budget": 50}}
    assert parse(town, credit)["changes"] == credit
    assert parse(town, expansion)["changes"] == expansion
    with pytest.raises(ValueError, match="^insufficient_cash$"):
        parse(town, {**credit, **expansion})
    apply_decision(town, parse(town, credit))
    budget = legal_options(town, opening_policy(town), profile(town))["budget"]
    assert budget["available_now"] == 100
    assert budget["already_restricted"] == 300
    assert budget["authorizations"]["potential_benefits"] == 300
    assert budget["components"]["unfunded_benefits"] == 0
    assert budget["components"]["grocery_credit_grants"] == 50
    assert budget["components"]["subsidy_reservation"] == 2
    assert budget["amount_tested"] == 52


@pytest.mark.parametrize("cash", [100, 500])
def test_increased_expansion_requires_funding_even_with_net_savings(town, cash):
    gov = town.government
    gov.cash_balance = cash
    gov.set_lever("social_spending", "medium")
    gov.set_lever("public_grocer", {"weekly_units": 10, "unit_price": 2, "weekly_budget": 50})
    changes = {"social_spending": "low", "public_grocer": {**gov.public_grocer, "weekly_budget": 200}}
    original = asdict(gov)
    opening = legal_options(town, opening_policy(town), profile(town))["budget"]
    forecast = {}
    if cash == 100:
        with pytest.raises(ValueError, match="^insufficient_cash$") as error:
            parse(town, changes, forecast=forecast)
        assert error.value.proposed == changes
    else:
        decision = parse(town, changes, forecast=forecast)
        assert set(decision) == {"changes", "reason", "evidence", "expected", "risk"}
        assert decision["changes"] == changes

    assert asdict(gov) == original
    assert opening["components"]["expansion_grant"] == 50
    assert opening["components"]["social"] == 750
    assert forecast["available_now"] == cash
    assert forecast["components"]["expansion_grant"] == 200
    assert forecast["components"]["social"] == 250
    assert forecast["amount_tested"] == 450 + cash * .02 < opening["amount_tested"]
    assert forecast["shortfall_estimate"] == max(0, forecast["amount_tested"] - cash)


def test_subsidy_level_increase_requires_funding_with_an_unchanged_envelope(town):
    gov = town.government
    gov.cash_balance = 100
    gov.set_lever("social_spending", "medium")
    gov.set_lever("sector_subsidy_target", "food")
    gov.set_lever("sector_subsidy_level", 10)
    forecast = {}
    with pytest.raises(ValueError, match="^insufficient_cash$"):
        parse(town, {"sector_subsidy_level": 25, "social_spending": "low"}, forecast=forecast)
    assert forecast["components"]["subsidy_reservation"] == 2
    assert forecast["shortfall_estimate"] == 152


def test_retargeting_subsidy_only_requires_cash_when_effective_level_rises(town):
    gov = town.government
    gov.cash_balance = 100
    gov.set_lever("social_spending", "medium")
    gov.set_lever("sector_subsidy_target", "housing")
    gov.set_lever("sector_subsidy_level", 10)
    forecast = {}
    with pytest.raises(ValueError, match="^insufficient_cash$"):
        parse(town, {"sector_subsidy_target": "food"}, forecast=forecast)
    assert forecast["components"]["subsidy_reservation"] == 2
    assert forecast["amount_tested"] == 752
    assert forecast["shortfall_estimate"] == 652
    assert gov.sector_subsidy_target == "housing"
    assert gov.sector_subsidy_level == 10
    assert parse(town, {"sector_subsidy_level": 25})["changes"] == {"sector_subsidy_level": 25}

    gov.set_lever("sector_subsidy_target", "food")
    assert parse(town, {"sector_subsidy_target": "services"})["changes"] == {"sector_subsidy_target": "services"}
    reduction = {"sector_subsidy_target": "healthcare"}
    assert parse(town, reduction)["changes"] == reduction
    repeal = {"sector_subsidy_target": "none", "sector_subsidy_level": 0}
    assert parse(town, repeal)["changes"] == repeal


def test_fiscal_stress_blocks_a_new_effective_subsidy_even_with_enough_cash(town):
    gov = town.government
    gov.cash_balance = 1000
    gov.public_debt = 52_000
    gov.set_lever("social_spending", "medium")
    gov.set_lever("sector_subsidy_target", "housing")
    gov.set_lever("sector_subsidy_level", 10)
    changes = {"sector_subsidy_target": "food"}
    with pytest.raises(ValueError, match="^spending_increase_during_fiscal_stress$"):
        parse(town, changes)
    assert gov.sector_subsidy_target == "housing"

    gov.public_debt = 0
    forecast = {}
    assert parse(town, changes, forecast=forecast)["changes"] == changes
    assert forecast["amount_tested"] == 770
    assert forecast["shortfall_estimate"] == 0


def test_cash_poor_repeal_is_legal_when_ordinary_payroll_rises(town, monkeypatch):
    gov = town.government
    gov.cash_balance = 0
    gov.set_lever("social_spending", "medium")
    gov.set_lever("public_grocer", {"weekly_units": 10, "unit_price": 2, "weekly_budget": 50})
    monkeypatch.setattr(starter_shops, "forecast_ordinary_public_payroll",
                        lambda economy, program, *, minimum_wage: 100 if program is None else 0)
    hold = {}
    assert parse(town, {}, forecast=hold)["changes"] == {}
    assert hold == legal_options(town, opening_policy(town), profile(town))["budget"]
    forecast = {}
    changes = {"public_grocer": None}
    assert apply_decision(town, parse(town, changes, forecast=forecast)) == changes
    assert forecast["components"]["expansion_grant"] == 0
    assert forecast["components"]["ordinary_grocer_payroll_and_claims"] == 100
    assert forecast["shortfall_estimate"] == 850 > hold["shortfall_estimate"]


@pytest.fixture
def server_grocer():
    manager = SimulationManager()
    manager.initialize({
        "num_households": 30, "num_firms": 1, "seed": 42, "payment_sequence": "income_first",
        "initial_policy": {"minimum_wage_policy": "neutral", "social_spending": "none"},
    })
    economy = manager.economy
    with use_config(manager.config):
        food = next(firm for firm in economy.firms if starter_shops.is_public_grocer(economy, firm))
        economy.current_tick = economy.warmup_ticks + 1
        economy.in_warmup = False
        economy.post_warmup_stimulus_ticks = 0
        economy.last_tick_revenue = {food.firm_id: 1000}
        # Hold employment fixed at the boundary so wages are the only ordinary obligation.
        for household in economy.households:
            if household.employer_id is None:
                household.employer_id = food.firm_id
        workers = {household.household_id for household in economy.households[:2]}
        for firm in economy.firms:
            firm.employees = [worker for worker in firm.employees if worker not in workers]
        food.employees = sorted(workers)
        for worker in workers:
            economy.household_lookup[worker].employer_id = food.firm_id
        food.wage_offer = 36
        food.cash_balance = 0
        food.public_grocer = starter_shops.PublicGrocer(
            covered=True, ordinary_entitlement=2, protected_workers=workers,
        )
        yield economy, food


@pytest.mark.parametrize(("net_cash", "wages", "old_grant", "new_grant", "payroll", "accepted"), [
    pytest.param(82, (36, 36), None, 10, 100, False, id="reject-package"),
    pytest.param(110, (36, 36), None, 10, 100, True, id="accept-package-and-pay"),
    pytest.param(82, (36, 36), None, None, 100, False, id="reject-wage-only"),
    pytest.param(82, (55, 65), None, None, 120, True, id="unchanged-payroll"),
    pytest.param(105, (36, 36), 40, 5, 100, True, id="grant-savings-cover-wages"),
    pytest.param(115, (36, 65), None, None, 115, True, id="preserve-higher-contract"),
])
def test_server_grocer_funds_staged_wages_as_part_of_the_package(
    server_grocer, net_cash, wages, old_grant, new_grant, payroll, accepted,
):
    economy, food = server_grocer
    gov = economy.government
    gov.cash_balance = net_cash / 0.98
    due = dict(zip(food.employees, wages))
    food.actual_wages = due.copy()
    program = {"weekly_units": 10, "unit_price": 2}
    if old_grant is not None:
        gov.set_lever("public_grocer", {**program, "weekly_budget": old_grant})
    before = asdict(gov)
    opening = legal_options(economy, opening_policy(economy), profile(economy))["budget"]
    assert opening["components"]["ordinary_grocer_payroll_and_claims"] == sum(wages)
    changes = {"minimum_wage_policy": "high"}
    if new_grant is not None:
        changes["public_grocer"] = {**program, "weekly_budget": new_grant}
    forecast = {}
    if accepted:
        decision = parse(economy, changes, forecast=forecast)
        assert decision["changes"] == changes
    else:
        with pytest.raises(ValueError, match="^insufficient_cash$") as error:
            parse(economy, changes, forecast=forecast)
        assert error.value.proposed == changes
    assert asdict(gov) == before
    assert food.actual_wages == due
    assert food.wage_offer == 36
    reserve = forecast["components"]["subsidy_reservation"]
    assert forecast["available_now"] - reserve == pytest.approx(net_cash)
    assert forecast["components"]["ordinary_grocer_payroll_and_claims"] == payroll
    assert forecast["components"]["expansion_grant"] == (new_grant or 0)
    assert forecast["amount_tested"] - reserve == pytest.approx(payroll + (new_grant or 0))
    assert forecast["shortfall_estimate"] == pytest.approx(max(0, payroll + (new_grant or 0) - net_cash))

    if accepted:
        assert apply_decision(economy, decision) == changes
        assert food.wage_offer == 50
        assert food.actual_wages == due
        food.apply_labor_outcome({})
        expected_pay = {worker: max(wage, 50) for worker, wage in due.items()}
        assert food.actual_wages == expected_pay
        if net_cash >= payroll:
            economy.payment_state["restrictions"]["G"] = reserve
            economy.payment_book = PaymentBook(economy)
            starter_shops.cover_pay(economy, food.actual_wages)
            economy.payment_book.settle_income(food.actual_wages)
            assert economy.last_tick_gov_public_grocer_pay == pytest.approx(payroll)
            for worker, wage in expected_pay.items():
                assert economy.payment_book.current_paid_by_firm_worker[(food.firm_id, worker)] == pytest.approx(wage)


def test_forecast_respects_phase_reservations_and_credit_ceiling(town):
    gov = town.government
    gov.cash_balance = 3000
    town.post_warmup_stimulus_ticks = 3
    town.covered_payroll = 80
    town.payment_state.update(
        restrictions={"project": 200, "G": 3, "care": 20, "rent": 30},
        services_project={"status": "authorized", "quote": 200},
    )
    gov.set_lever("food_credit_weekly_budget", 150)
    gov.set_lever("food_credit_policy", "on")
    gov.set_lever("public_grocer", {"weekly_units": 10, "unit_price": 1, "weekly_budget": 500})
    budget = legal_options(town, opening_policy(town), profile(town))["budget"]
    assert budget["available_now"] == 2747
    assert budget["components"] == {
        "stimulus": 2000,
        "subsidy_reservation": pytest.approx(747 * .02 - 3),
        "ordinary_grocer_payroll_and_claims": 80,
        "expansion_grant": 500,
        "grocery_credit_grants": 50,
        "unfunded_services_project": 0,
        "public_works_startup": 0,
        "public_works_reserve_floor": 0,
        "remaining_bailout_authority": 0,
        "infrastructure": 0,
        "technology": 0,
        "social": 0,
        "unfunded_benefits": 0,
    }
    assert budget["additional_weekly_room_estimate"] == pytest.approx(105.06)


def test_works_uses_latest_eligibility_and_cash_after_reservations(town):
    town.government.cash_balance = 250_001
    for h in town.households[:24]:
        h.has_work = False
    with pytest.raises(ValueError, match="^public_works_requires_severe_unemployment$"):
        parse(town, {"public_works": "on"})
    town.households[24].has_work = False
    forecast = {}
    with pytest.raises(ValueError, match="^insufficient_cash$"):
        parse(town, {"public_works": "on"}, forecast=forecast)
    assert forecast["components"]["public_works_startup"] == 200_000
    assert forecast["components"]["public_works_reserve_floor"] == 50_000
    town.government.cash_balance = 255_000
    apply_decision(town, parse(town, {"public_works": "on"}))
    budget = legal_options(town, opening_policy(town), profile(town))["budget"]
    assert budget["components"]["public_works_startup"] == 200_000
    assert budget["components"]["public_works_reserve_floor"] == 50_000
    for h in town.households[:30]:
        h.has_work = False
    with pytest.raises(ValueError, match="^minimum_wage_increase_during_extreme_unemployment$"):
        parse(town, {"minimum_wage_policy": "high"})


def test_underfunded_hold_and_reduction_are_legal_and_preserve_bailout_cycle(town):
    gov = town.government
    gov.set_lever("bailout_policy", "all")
    gov.set_lever("bailout_budget", 5000)
    gov.bailout_cycle_ticks = 8
    gov.bailout_cycle_disbursed = 4500
    gov.sync_bailout_cycle_budget()
    gov.set_lever("social_spending", "low")
    gov.cash_balance = -1
    gov.public_debt = 52_000
    before = asdict(gov)
    assert apply_decision(town, parse(town, {})) == {}
    assert asdict(gov) == before
    assert apply_decision(town, parse(town, {"social_spending": "none"})) == {"social_spending": "none"}
    assert gov.bailout_budget_remaining == 500
    gov.cash_balance = 100_000
    for changes, code in (
        ({"wage_tax_rate": 0.14}, "tax_cut_during_fiscal_stress"),
        ({"social_spending": "low"}, "spending_increase_during_fiscal_stress"),
        ({"public_grocer": {"weekly_units": 1, "unit_price": 1, "weekly_budget": 50}},
         "spending_increase_during_fiscal_stress"),
    ):
        with pytest.raises(ValueError, match=f"^{code}$"):
            parse(town, changes)


def test_surplus_distribution_is_conditional_even_when_other_programs_are_underfunded(town):
    town.government.cash_balance = 0
    town.government.set_lever("social_spending", "medium")
    assert apply_decision(town, parse(town, {"surplus_distribution": "on"})) == {"surplus_distribution": "on"}
    budget = legal_options(town, opening_policy(town), profile(town))["budget"]
    assert budget["authorizations"]["surplus_distribution"] == "conditional_on_future_surplus"
    assert budget["amount_tested"] == 750


def test_commit_failure_restores_wages_and_all_bailout_fields(town, monkeypatch):
    class Firm:
        wage_offer = 20

    gov = town.government
    town.firms = [Firm(), Firm()]
    gov.bailout_cycle_disbursed = 500
    plan = parse(town, {"minimum_wage_policy": "high", "bailout_policy": "sector",
                        "bailout_target": "services", "bailout_budget": 5000})
    before = asdict(gov)
    original = Firm.__setattr__

    def fail_after_write(firm, name, value):
        original(firm, name, value)
        if firm is town.firms[1] and name == "wage_offer":
            assert town.firms[0].wage_offer == 50
            assert gov.bailout_budget_remaining == 4500
            raise RuntimeError("PRIVATE_ERROR")

    with monkeypatch.context() as patch:
        patch.setattr(Firm, "__setattr__", fail_after_write)
        with pytest.raises(ValueError, match="^policy_commit_failed$"):
            apply_decision(town, plan)
    assert town.government is gov
    assert asdict(gov) == before
    assert [f.wage_offer for f in town.firms] == [20, 20]
    assert apply_decision(town, plan) == plan["changes"]
    assert gov.bailout_budget_remaining == 4500


def test_staged_setter_failure_cannot_leak_mutated_supported_fields(town, monkeypatch):
    government = town.government
    before = asdict(government)
    normal_setter = GovernmentAgent.set_lever

    def fail_staged_budget(staged, key, value):
        normal_setter(staged, key, value)
        if key == "bailout_budget":
            staged.bailout_cycle_sector_spend["Food"] = 1
            raise RuntimeError("PRIVATE_ERROR")

    monkeypatch.setattr(GovernmentAgent, "set_lever", fail_staged_budget)
    with pytest.raises(ValueError, match="^bailout_budget$"):
        parse(town, {"minimum_wage_policy": "high", "bailout_policy": "sector",
                     "bailout_target": "food", "bailout_budget": 5000})
    assert asdict(government) == before

def test_forecast_on_the_last_custom_warmup_week_includes_the_pending_opening_transfer(town):
    town.in_warmup = True
    town.warmup_ticks = town.current_tick = 15
    assert town.post_warmup_stimulus_ticks == 0
    budget = legal_options(town, opening_policy(town), profile(town))["budget"]
    assert budget["components"]["stimulus"] == 40 * len(town.households)
