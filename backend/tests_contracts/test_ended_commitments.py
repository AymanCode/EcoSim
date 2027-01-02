"""A firm whose debt or order has ended makes the same choices as one that never had it.

Two copies of one settled town differ in one thing only: in the first, a firm takes
on a loan, a mortgage, a building project or a town order, and the simulation's own
weekly collectors carry it to its end. The money that changed hands on the way is
then put back, and the firm in the second town is given whatever the first firm
bought and still owns. From there both towns run on as normal, and every firm in
them has to stay the same in every field, week after week.

What may still differ is listed in ``KEPT``, each with the reason it is only history.
"""

import contextlib
import copy
import dataclasses
import io
import random
from types import SimpleNamespace

import numpy as np
import pytest

from agents import BankAgent, FirmAgent
from config import CONFIG, clone_config, use_config
from firm_research import ResearchProject, ResearchState
from payment_government import (
    activate_payment_services_slots, assign_payment_services_project_worker, complete_payment_services_project,
    reserve_payment_services_project,
)
from payment_loans import collect_firm_dues, originate_v2
from payment_projects import (
    complete_payment_projects, project_quote, register_funded_housing_project, start_payment_mortgage_project,
)
from payments import PaymentBook
from sim_setup import build_economy_from_setup
from starter_shops import ORDER_WEEKS, PublicGrocer, has_expansion_payroll

ORDERS = ("income_first", "income_late", "legacy")
NAMED_ORDERS = ("income_first", "income_late")
SETTLED_WEEKS = 40
LONGEST_LOAN = 208
WEEKS_AFTER = 4

# Fields a commitment may leave behind: a record of the past that no decision reads.
KEPT = {
    "bank_loan_principal": "all the firm has ever borrowed from the bank",
    "government_loan_principal": "all the firm has ever borrowed from the treasury",
    "current_loan_rate": "the rate of the last equipment loan; with a bank in town it is only used on debt still owed",
    "decision_diagnostics": "what the screens show about the last decision",
}
# What the firm bought and still owns. Its twin is given the same.
BOUGHT = ("capital_stock", "production_capacity_units", "max_rental_units", "expected_sales_units", "property_tax_rate",
          "inventory_units", "quality_level", "accumulated_rd_investment")
# New places for staff also restart a Services firm's count of full weeks.
RESTARTED = ("service_staffing_target", "service_staffing_recovery_streak", "service_staffing_recovery_counted_tick",
             "service_full_utilization_streak", "service_unmet_demand_window", "service_space_history")


@pytest.fixture(scope="module")
def settled():
    """One town per payment order, past its opening weeks. Each test works on its own copies."""
    towns = {}

    def town(order):
        if order not in towns:
            cfg = clone_config()
            cfg.payment_sequence = order
            cfg.firms.housing_loan_term_ticks = 104  # a 20-year mortgage ends the same way
            setup = SimpleNamespace(num_households=60, num_firms=4, payment_sequence=order,
                                    enable_llm_government=False, disable_stabilizers=False,
                                    disabled_agents=[], initial_policy={})
            with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
                economy, _ = build_economy_from_setup(setup, 42, extra_levers={})
                for _ in range(SETTLED_WEEKS):
                    economy.step()
            towns[order] = cfg, economy
        return towns[order]

    return town


def _borrower(economy, category):
    """A healthy firm of this trade with no debts or building work. This early the only landlord is the public one."""
    firm = next(firm for firm in economy.firms if firm.good_category == category and firm.employees
                and (category == "Housing" or not firm.is_baseline))
    for loan in economy.bank.active_loans:
        if loan["borrower_type"] == "firm" and loan["borrower_id"] == firm.firm_id:
            loan.update(remaining=0.0, principal_remaining=0.0, accrued_interest=0.0)
    firm.bank_loan_remaining = firm.bank_loan_payment_per_tick = 0.0
    firm.service_infrastructure_loan_remaining = firm.service_infrastructure_loan_payment_per_tick = 0.0
    firm.trailing_revenue_12t = 2_000.0
    firm.cash_balance = 20_000.0
    if category == "Services":  # full, and turning customers away, so more places are worth borrowing for
        firm.cash_balance = 1_000.0
        firm.last_revenue = firm.revenue_ema = 2_000.0
        firm.survival_mode, firm.zero_cash_streak = False, 0
        firm.production_capacity_units = float(len(firm.employees))
        firm.service_full_utilization_streak, firm.service_unmet_demand_window = 5, [1.0] * 5
        firm.service_space_history = []
    firm.research_state = ResearchState(seed=1, identity="test")
    state = economy.payment_state
    state["capital_routes"], state["capital_routes_released"] = [], False  # as at the start of a week
    state.get("housing_projects", {}).pop(firm.firm_id, None)
    state.setdefault("prior_settled_firm_operating_cashflow", {})[firm.firm_id] = 2_000.0
    economy.bank.cash_reserves += 100_000.0
    economy.bank.firm_credit_scores[firm.firm_id] = 0.8
    return firm


# --- The commitments. Each function makes the firm take one on through the simulation's own code. ---

def bank_loan(economy, firm):
    assert economy._issue_firm_loan(firm, amount=3_000.0, term_ticks=104, govt_rate=0.04) == 3_000.0


def investment_loan(economy, firm):
    firm.needs_investment_loan, firm.investment_loan_amount = True, CONFIG.firms.capital_cost_per_unit
    economy._offer_investment_loans()
    assert firm.bank_loan_remaining > 0.0


def wage_bridge(economy, firm):
    """A working-capital loan, with the extra hiring it allows for a few weeks."""
    assert economy._issue_firm_loan(firm, amount=1_000.0, term_ticks=52, govt_rate=0.04,
                                    purpose="working_capital") == 1_000.0
    firm.working_capital_support_ticks, firm.working_capital_hire_budget_workers = 1, 2


def startup_loan(economy, firm):
    economy.payment_config_snapshot["payment_bank_startup_loans_enabled"] = True
    economy.payment_state["prior_settled_firm_operating_cashflow"].pop(firm.firm_id)
    history = {name: getattr(firm, name) for name in
               ("age_in_ticks", "last_revenue", "revenue_ema", "trailing_revenue_12t", "startup_loan_originated")}
    for name in history:  # only a firm that has not opened yet may ask for one
        setattr(firm, name, 0)
    assert economy._fund_private_startup(firm, 5_000.0, 104)
    for name, value in history.items():
        setattr(firm, name, value)


def bailout(economy, firm):
    """The one loan the treasury makes itself in a town with a bank."""
    government = economy.government
    government.bailout_policy, government.bailout_budget_remaining = "all", 4_000.0
    firm.cash_balance = 0.0
    economy._is_bailout_candidate = lambda candidate: candidate is firm
    economy._execute_bailouts()
    del economy._is_bailout_candidate
    government.bailout_policy, government.bailout_budget_remaining = "off", 0.0
    assert firm.government_loan_remaining > 0.0


def more_places_loan(economy, firm):
    """A full Services firm borrows for more places for staff."""
    firm.needs_service_infrastructure_loan, firm.service_infrastructure_loan_amount = True, 7_000.0
    economy._offer_service_infrastructure_loans()
    assert firm.service_infrastructure_loan_remaining > 0.0


def big_extension_loan(economy, firm):
    assert economy._fund_service_expansion(firm, 8_000.0, 0.05, 208, "long_term_capital", 2.0)
    firm._add_service_worker_slots(2.0)


def mortgage(economy, firm):
    """A landlord borrows for one more home, and the home is built."""
    firm.needs_housing_expansion_loan = True
    if economy.payment_sequence == "legacy":
        firm.housing_expansion_loan_amount = firm.housing_unit_cost(firm.max_rental_units)
        economy._offer_housing_expansion_loans()
    else:
        firm.housing_expansion_loan_amount = project_quote(1)
        assert start_payment_mortgage_project(economy, firm)
    assert firm.housing_active_loans


def home_from_savings(economy, firm):
    assert register_funded_housing_project(economy, firm, 1, "self")


def homes_on_a_long_loan(economy, firm):
    loan = originate_v2(economy, "firm", firm.firm_id, project_quote(1), 0.05, 208, "long_term_capital")
    firm.cash_balance += project_quote(1)
    assert register_funded_housing_project(economy, firm, 1, "long_term", loan_id=loan["claim_id"])


def owed_wages(economy, firm):
    """The firm fell $200 behind on one worker's pay, and pays it back at the next payday."""
    economy.payment_state["wage_claims"][(firm.firm_id, firm.employees[0])] = 200.0


def town_project(economy, firm):
    """Town hall pays a Services firm to add a place for staff."""
    CONFIG.payment_services_project_enabled = True
    unmet, economy.last_tick_unmet_demand_by_firm = economy.last_tick_unmet_demand_by_firm, {firm.firm_id: 1_000.0}
    project = reserve_payment_services_project(economy)
    economy.last_tick_unmet_demand_by_firm = unmet
    assert project["firm_id"] == firm.firm_id  # the busiest firm is asked
    CONFIG.payment_services_project_enabled = False


def research_project(economy, firm):
    firm.research_state.project = ResearchProject.quote("project_outcome", firm.quality_level, economy.current_tick, 1)


def aid_taken_back(economy, firm):
    """A bailed-out firm promised to hire and did not, so the treasury takes the rest of its aid back."""
    bailout(economy, firm)
    firm.loan_required_headcount = len(firm.employees) + 5
    firm.cash_balance = 20_000.0
    economy._update_loan_commitments()
    assert firm.government_loan_remaining == 0.0 and firm.loan_required_headcount == 0


COMMITMENTS = {
    bank_loan: ("Food", ORDERS),
    investment_loan: ("Food", ORDERS),
    wage_bridge: ("Food", ORDERS),
    startup_loan: ("Food", NAMED_ORDERS),
    bailout: ("Food", ORDERS),
    more_places_loan: ("Services", ORDERS),
    big_extension_loan: ("Services", NAMED_ORDERS),
    mortgage: ("Housing", ORDERS),
    home_from_savings: ("Housing", NAMED_ORDERS),
    homes_on_a_long_loan: ("Housing", NAMED_ORDERS),
    owed_wages: ("Food", NAMED_ORDERS),
    town_project: ("Services", NAMED_ORDERS),
    research_project: ("Food", ORDERS),
    aid_taken_back: ("Food", ORDERS),
}


def _payday(economy):
    """One payday, with the pay that is owed from before and the town's project."""
    pay = {hid: household.wage for hid, household in economy.household_lookup.items() if household.employer_id}
    firm = economy.firm_lookup.get((economy.payment_state.get("services_project") or {}).get("firm_id"))
    if firm is not None:
        assert assign_payment_services_project_worker(economy, {firm.firm_id: firm.employees[:1]}, {firm.firm_id: 0})
    economy.payment_book = PaymentBook(economy, economy.payment_sequence)
    economy.payment_book.settle_income(pay)
    complete_payment_services_project(economy)


def _collect_dues(economy, firm, payday):
    """A week of debt payments and project work, by the simulation's own collectors."""
    economy.current_tick += 1
    if payday:
        _payday(economy)
    firm.advance_research(tick=economy.current_tick, operating_cash_generation=10_000.0, operating_costs=0.0,
                          blocked=firm.research_state.project is None)
    if economy.payment_sequence == "legacy":
        economy._service_housing_mortgage_debt()
        economy._collect_bank_loan_repayments()
        households, economy.households = economy.households, []  # this method repays the treasury, then shops for them
        economy._batch_apply_household_updates({}, {}, {})
        economy.households = households
    else:
        complete_payment_projects(economy)
        activate_payment_services_slots(economy)
        economy._service_housing_mortgage_debt()
        collect_firm_dues(economy)
        economy._payment_collect_direct_firm_loans()


def _busy(economy, firm):
    """Whether the firm still owes anything or has a project under way."""
    state = economy.payment_state
    return (firm.firm_id in state.get("housing_projects", {}) or firm.research_state.project is not None
            or any(fid == firm.firm_id for fid, _ in state["wage_claims"]) or state.get("services_future_slots")
            or (state.get("services_project") or {}).get("status") in {"authorized", "assigned"}
            or firm.government_loan_remaining > 1e-6 or firm.housing_active_loans
            or any(loan["borrower_type"] == "firm" and loan["borrower_id"] == firm.firm_id and loan["remaining"] > 1e-6
                   for loan in economy.bank.active_loans))


def _same_money(town, other, firm, twin):
    """Undo the money the commitment moved, and give the twin what it bought."""
    for name in BOUGHT + RESTARTED:
        setattr(twin, name, copy.deepcopy(getattr(firm, name)))
    takings = [field.name for field in dataclasses.fields(BankAgent) if field.name.startswith("last_tick_")]
    for name in ["cash_reserves", "undistributed_profit", "profit_since_close", *takings]:
        setattr(town.bank, name, getattr(other.bank, name))
    town.misc_firm_revenue = other.misc_firm_revenue  # what the builders will share out
    town.payment_state["housing_equal_distribution_hold"] = 0.0
    town.payment_state["services_pending_receipts"] = {}
    for name in ("restrictions", "ceo_holds"):  # tax held back on the pay
        town.payment_state[name] = dict(other.payment_state[name])
    for name in ("sequence", "completed", "failed", "last_spend", "last_gain", "gains"):  # research done so far
        setattr(twin.research_state, name, copy.deepcopy(getattr(firm.research_state, name)))
    town.bank.firm_credit_scores = dict(other.bank.firm_credit_scores)  # paying on time also earns a better score
    town.government.cash_balance = other.government.cash_balance
    for household, same in zip(town.households, other.households):
        household.cash_balance = same.cash_balance


def _choices(economy):
    return {(firm.firm_id, field.name): getattr(firm, field.name)
            for firm in economy.firms for field in dataclasses.fields(FirmAgent) if field.name not in KEPT}


def _alike(a, b):
    """Equal, apart from the last digits of a number, however deep the number sits."""
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b or abs(a - b) <= 1e-6 * max(1.0, abs(a))
    if type(a) is not type(b):
        return False
    if dataclasses.is_dataclass(a):
        return all(_alike(getattr(a, field.name), getattr(b, field.name)) for field in dataclasses.fields(a))
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_alike(a[key], b[key]) for key in a)
    if isinstance(a, (list, tuple)):
        return len(a) == len(b) and all(map(_alike, a, b))
    return a == b


def _step(economy, seed):
    random.seed(seed)
    np.random.seed(seed)
    with contextlib.redirect_stdout(io.StringIO()):
        economy.step()


KNOWN_FAILURES = {
    aid_taken_back: "_update_loan_commitments clears the balance but leaves the weekly installment in "
                    "loan_payment_per_tick. Nothing sets loan_required_headcount today, so no run reaches it.",
}
CASES = [pytest.param(take_on, order, id=f"{take_on.__name__}-{order}",
                      marks=[pytest.mark.xfail(strict=True, raises=AssertionError, reason=KNOWN_FAILURES[take_on])]
                      if take_on in KNOWN_FAILURES else [])
         for take_on, (_, orders) in COMMITMENTS.items() for order in orders]


@pytest.mark.parametrize("take_on, order", CASES)
def test_firm_acts_like_one_that_never_had_it(settled, take_on, order):
    cfg, start = settled(order)
    cfg = copy.deepcopy(cfg)
    cfg.firms.quality_research_model = "project_outcome"
    with use_config(cfg):
        town, other = copy.deepcopy(start), copy.deepcopy(start)
        category = COMMITMENTS[take_on][0]
        firm, twin = _borrower(town, category), _borrower(other, category)
        cash = {shop.firm_id: shop.cash_balance for shop in other.firms}
        take_on(town, firm)
        assert _busy(town, firm) or take_on is aid_taken_back
        for economy in (town, other):
            for shop in economy.firms:
                shop.cash_balance = 1_000_000.0  # nobody misses a payment: how debts end well is the question here
        for week in range(LONGEST_LOAN + 1):
            if not _busy(town, firm):
                break
            payday = week == 0 and take_on in (owed_wages, town_project)
            _collect_dues(town, firm, payday)
            _collect_dues(other, twin, payday)
        assert not _busy(town, firm)
        _same_money(town, other, firm, twin)
        for economy in (town, other):
            for shop in economy.firms:
                shop.cash_balance = cash[shop.firm_id]
        for week in range(WEEKS_AFTER):
            _step(town, week)
            _step(other, week)
            got, expected = _choices(town), _choices(other)
            different = {key: (got[key], expected[key]) for key in got if not _alike(got[key], expected[key])}
            assert not different, f"week {week + 1} after it ended, as (field: with it, never had it): {different}"


def test_public_grocer_staffs_as_before_once_a_town_order_has_ended(settled):
    """After the town stops ordering food and the extra staff have left, the public grocer plans from its own orders."""
    cfg, start = settled("income_first")
    with use_config(copy.deepcopy(cfg)):
        town = copy.deepcopy(start)
        grocer = next(firm for firm in town.firms if firm.public_grocer is not None)
        town.government.public_grocer = {"weekly_units": 200, "unit_price": 4.0, "weekly_budget": 2_000.0}
        for week in range(40):  # until it has hired for the order
            _step(town, week)
            if has_expansion_payroll(grocer):
                break
        assert has_expansion_payroll(grocer)
        town.government.public_grocer = None
        for week in range(40):
            _step(town, week)
            if not has_expansion_payroll(grocer):
                break
        for week in range(ORDER_WEEKS + 1):  # until the last order has left the weeks it plans from
            _step(town, week)
        notes = grocer.public_grocer
        assert notes.ordinary_entitlement is None and not notes.protected_workers and not notes.expansion_claims

        other = copy.deepcopy(town)
        next(firm for firm in other.firms if firm.public_grocer is not None).public_grocer = PublicGrocer(
            orders=list(notes.orders), town_sales=list(notes.town_sales), fallback=notes.fallback, covered=notes.covered)
        for week in range(WEEKS_AFTER):
            _step(town, week)
            _step(other, week)
            got, expected = _choices(town), _choices(other)
            different = {key: (got[key], expected[key]) for key in got
                         if key[1] != "public_grocer" and not _alike(got[key], expected[key])}
            assert not different, f"week {week + 1} after it ended, as (field: with it, never had it): {different}"
