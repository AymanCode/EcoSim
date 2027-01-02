"""Every dollar that enters or leaves the treasury is in the week's reported books.

The identity: change in treasury cash over a week equals reported revenue minus
reported spending plus net financing (public debt and treasury loans). Each flow
test runs a real week in which only the named flow could be missing.
"""

import random
from types import SimpleNamespace

import pytest

from agents import BankAgent
from config import CONFIG, clone_config, use_config
from payment_government import reserve_payment_services_project

TOL = 1e-6


def _step(economy):
    """Run one week and return the treasury's cash and public-debt changes."""
    gov = economy.government
    cash, debt = gov.cash_balance, gov.public_debt
    economy.step()
    return gov.cash_balance - cash, gov.public_debt - debt


def _assert_week_balances(economy):
    """One week without treasury lending: public debt is the only financing."""
    cash_change, borrowed = _step(economy)
    gov = economy.government
    assert gov.last_tick_revenue - gov.last_tick_spending + borrowed == pytest.approx(cash_change, abs=TOL)


def _track_skim(economy, monkeypatch):
    """Dollars the random pool tax pays into the treasury, read from cash itself."""
    taken = []
    collect = economy._collect_misc_revenue

    def tracked(amount):
        before = economy.government.cash_balance
        collect(amount)
        taken.append(economy.government.cash_balance - before)

    monkeypatch.setattr(economy, "_collect_misc_revenue", tracked)
    return taken


def _quiet(economy, monkeypatch, category, employee_wages, plans=None):
    """Fix jobs and shopping, and remove repairs, so no pool tax mixes with the flow under test."""
    economy.warmup_ticks = 100
    economy.configure_stabilizers(households=False, firms=False, government=False)
    firm_id = economy.firms[0].firm_id
    monkeypatch.setattr(economy, "_run_labor_matching", lambda *_: (
        {f.firm_id: {"hired_households_ids": [], "confirmed_layoffs_ids": [],
                     "actual_wages": employee_wages if f.firm_id == firm_id else {}} for f in economy.firms},
        {h.household_id: {"employer_id": h.employer_id, "wage": h.wage,
                          "employer_category": category if h.employer_id is not None else None}
         for h in economy.households},
    ))
    monkeypatch.setattr(economy, "_batch_plan_consumption", lambda *_, **__: {
        h.household_id: {"planned_purchases": {}, "budget": 0.0} for h in economy.households
    })
    monkeypatch.setattr(economy, "_maybe_create_new_firms", lambda: 0)
    monkeypatch.setattr(economy, "_apply_housing_repairs", lambda: None)


def _config(**overrides):
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    for name, value in overrides.items():
        setattr(cfg, name, value)
    return cfg


@pytest.mark.parametrize("sequence", ["income_first", "income_late", "legacy"])
def test_pool_tax_is_reported_as_revenue(tiny_economy_factory, monkeypatch, sequence):
    with use_config(_config(payment_sequence=sequence)):
        economy = tiny_economy_factory(num_households=12)
        skim = _track_skim(economy, monkeypatch)
        _assert_week_balances(economy)
    assert sum(skim) > 0.0


def test_rent_relief_is_reported_as_spending(factory, monkeypatch):
    with use_config(_config(payment_assistance="rent")):
        tenant = factory.household(household_id=1, cash_balance=0.0, renting_from_firm_id=2, monthly_rent=50.0)
        landlord = factory.firm(firm_id=2, category="Housing", price=50.0, current_tenants=[1], cash_balance=1000.0,
                                max_rental_units=1, ceo_household_id=None, owners=[])
        government = factory.government(cash_balance=500.0, unemployment_benefit_level=0.0)
        economy = factory.economy(households=[tenant], firms=[landlord], government=government)
        economy.current_tick = 5
        _quiet(economy, monkeypatch, "Housing", {})
        economy.payment_state["restrictions"]["rent"] = 40.0
        _assert_week_balances(economy)
    assert economy.payment_book.rent_detail[2]["relief"] == pytest.approx(40.0)


def test_covered_care_is_reported_as_spending(factory, monkeypatch):
    with use_config(_config(payment_assistance="care", payment_care_mode="covered")):
        patient = factory.household(household_id=1, cash_balance=0.0, health=0.2, pending_healthcare_visits=1,
                                    payment_care_due_tick=0, payment_care_episode_id=1, next_healthcare_request_tick=0)
        patient.healthcare_critical_threshold = 0.3
        doctor = factory.household(household_id=2, employer_id=8, wage=40.0, medical_training_status="doctor",
                                   cash_balance=0.0)
        clinic = factory.firm(firm_id=8, category="Healthcare", is_baseline=True, employees=[2],
                              actual_wages={2: 40.0}, wage_offer=40.0, price=25.0, cash_balance=1000.0)
        government = factory.government(cash_balance=500.0, unemployment_benefit_level=0.0, wage_tax_rate=0.0)
        government.register_baseline_firm("Healthcare", 8)
        economy = factory.economy(households=[patient, doctor], firms=[clinic], government=government)
        economy.current_tick = 1
        _quiet(economy, monkeypatch, "Healthcare", {2: 40.0})
        economy.payment_state["restrictions"]["care"] = 100.0
        _assert_week_balances(economy)
    assert patient.healthcare_consumed_this_tick > 0.0
    assert economy.payment_book.receipts[8]["revenue"] == pytest.approx(25.0)


def test_services_project_is_reported_as_spending(factory, monkeypatch):
    with use_config(_config(payment_services_project_enabled=True, payment_services_project_cost=1000.0)):
        current = factory.household(household_id=1, employer_id=3, wage=50.0, cash_balance=100.0)
        newcomer = factory.household(household_id=2, employer_id=None, wage=0.0, cash_balance=100.0)
        firm = factory.firm(firm_id=3, category="Services", is_baseline=True, employees=[1], actual_wages={1: 50.0},
                            wage_offer=50.0, cash_balance=5000.0, production_capacity_units=1.0, price=10.0)
        government = factory.government(cash_balance=5000.0, wage_tax_rate=0.0, profit_tax_rate=0.0,
                                        unemployment_benefit_level=0.0)
        government.register_baseline_firm("Services", 3)
        economy = factory.economy(households=[current, newcomer], firms=[firm], government=government)
        reserve_payment_services_project(economy)
        economy.current_tick = 1
        _quiet(economy, monkeypatch, "Services", {})
        monkeypatch.setattr(economy, "_run_labor_matching", lambda *_: (
            {3: {"hired_households_ids": [2], "confirmed_layoffs_ids": [], "actual_wages": {2: 50.0}}},
            {1: {"employer_id": 3, "wage": 50.0, "employer_category": "Services"},
             2: {"employer_id": 3, "wage": 50.0, "employer_category": "Services"}},
        ))
        _assert_week_balances(economy)
    assert any(event["type"] == "completed" for event in economy.payment_state["services_project_events"])


def _shock_tick(positive):
    """First week after 10 whose seeded demand shock has the wanted sign."""
    for tick in range(10, 5_000):
        rng = random.Random(CONFIG.random_seed + tick * 7_299_133)
        if rng.random() < 0.05 and (rng.uniform(-50, 100) > 5.0) is positive:
            return tick
    raise AssertionError("no such shock")


@pytest.mark.parametrize("positive", [True, False])
def test_demand_shock_is_reported(tiny_economy_factory, monkeypatch, positive):
    with use_config(_config()):
        economy = tiny_economy_factory(num_households=12, include_housing=False, disable_shocks=False)
        _quiet(economy, monkeypatch, "Food", {})
        economy.warmup_ticks = 0
        economy.in_warmup = False
        economy.current_tick = _shock_tick(positive)
        _assert_week_balances(economy)
    moved = "last_positive_shock_funded" if positive else "last_negative_shock_collected"
    assert economy.payment_state[moved] > 0.0


@pytest.mark.parametrize("flow", ["project_tax", "ownerless_cash"])
def test_taxes_taken_when_a_firm_exits_are_reported(factory, monkeypatch, flow):
    """Exits run after the week's first pressure update, so their taxes are added to it."""
    with use_config(_config()):
        resident = factory.household(household_id=1, cash_balance=100.0)
        firm = factory.firm(firm_id=3, category="Services", cash_balance=1000.0, ceo_household_id=None, owners=[])
        government = factory.government(cash_balance=500.0, unemployment_benefit_level=0.0, profit_tax_rate=0.2)
        economy = factory.economy(households=[resident], firms=[firm], government=government)
        economy.current_tick = 1
        _quiet(economy, monkeypatch, "Services", {})
        handle_exits = economy._handle_firm_exits
        taken = []

        def exits():
            before = government.cash_balance
            if flow == "project_tax":
                economy._payment_collect_pending_services_exit_tax(firm, 400.0)
            else:
                economy._payment_settle_exit_creditors(firm, [])
            taken.append(government.cash_balance - before)
            return handle_exits()

        monkeypatch.setattr(economy, "_handle_firm_exits", exits)
        pressure = government.fiscal_pressure
        _assert_week_balances(economy)
    assert taken[0] > 0.0
    net = government.last_tick_spending - government.last_tick_revenue
    expected = 0.95 * pressure + 0.05 * net / economy.last_fiscal_pressure_denominator_gdp
    assert government.fiscal_pressure == pytest.approx(max(expected, -0.15))


@pytest.mark.parametrize("channel", ["direct", "through_bank"])
def test_treasury_loans_are_financing(factory, monkeypatch, channel):
    """Principal out and installments back change cash without being spending or revenue."""
    with use_config(_config(payment_sequence="legacy")):
        resident = factory.household(household_id=1, cash_balance=100.0)
        firm = factory.firm(firm_id=3, category="Services", cash_balance=5000.0, ceo_household_id=None, owners=[])
        government = factory.government(cash_balance=5000.0, unemployment_benefit_level=0.0)
        economy = factory.economy(households=[resident], firms=[firm], government=government)
        _quiet(economy, monkeypatch, "Services", {})
        if channel == "through_bank":
            economy.bank = BankAgent(cash_reserves=0.0)

        def lend():
            if economy.current_tick:
                return
            if channel == "direct":
                assert economy._issue_firm_loan(firm, 1000.0, 52, 0.03) == 1000.0
            else:
                assert economy.bank.issue_government_backed_loan("firm", 3, 1000.0, 0.03, 52, government) is not None
                firm.cash_balance += 1000.0

        economy._apply_random_shocks = lend
        weeks = []
        for _ in range(3):
            cash_change, borrowed = _step(economy)
            metrics = economy.get_economic_metrics()
            assert metrics["gov_net_flow_this_tick"] + metrics["gov_financing_this_tick"] == pytest.approx(
                cash_change, abs=TOL)
            weeks.append(SimpleNamespace(issued=metrics["gov_loans_issued_this_tick"], borrowed=borrowed,
                                         repaid=metrics["gov_loan_repayments_this_tick"]))
    assert [week.issued for week in weeks] == [1000.0, 0.0, 0.0]
    assert weeks[-1].repaid > 0.0


@pytest.mark.parametrize("sequence, assistance", [
    ("income_first", "reserve"), ("income_first", "mixed"),
    ("income_late", "reserve"), ("income_late", "mixed"), ("legacy", "reserve"),
])
def test_books_balance_every_week_through_warmup_and_after(sequence, assistance):
    from sim_setup import build_economy_from_setup

    with use_config(_config(payment_sequence=sequence, payment_assistance=assistance)):
        if assistance == "mixed":
            CONFIG.payment_care_mode = "covered"
        setup = SimpleNamespace(num_households=60, num_firms=3, payment_sequence=sequence, enable_llm_government=False,
                                disable_stabilizers=False, disabled_agents=[], initial_policy={})
        economy, _ = build_economy_from_setup(setup, 42, config_overrides={}, extra_levers={
            "infrastructure_spending": "low", "technology_spending": "low", "surplus_distribution": "on",
        })
        economy.warmup_ticks = 8
        assisted = 0.0
        for _ in range(40):
            if sequence != "legacy":
                _assert_week_balances(economy)
                assisted += economy.last_tick_gov_rent_relief + economy.last_tick_gov_covered_care
                continue
            # The legacy treasury also lends, so financing is read from the books.
            cash_change, _ = _step(economy)
            metrics = economy.get_economic_metrics()
            assert metrics["gov_net_flow_this_tick"] + metrics["gov_financing_this_tick"] == pytest.approx(
                cash_change, abs=TOL), f"week {economy.current_tick}"
    assert (assisted > 0.0) is (assistance == "mixed")
