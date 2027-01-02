"""Run every test that only used the old ``legacy`` payment order again on ``income_first``.

``income_first`` is the order the town runs on, but ``legacy`` is still the default in
the settings, so a test that names no order proves nothing about the town. After the
normal run, each test that only used ``legacy`` runs a second time with ``income_first`` as the
default. Its name then ends in ``@income_first``. That covers towns a test builds, towns
it shares through a fixture, and lone firms or households that look up the setting.

A rule that belongs to ``legacy`` alone goes in ``ONE_ORDER``, with the reason. A test
that should run on ``income_first`` but cannot yet goes in ``NOT_YET``. Any other test
that does not really run on ``income_first`` the second time fails.
"""

import contextlib
import functools
import sys
from collections import defaultdict
from pathlib import Path

import pytest

import config
import economy as economy_module
from payment_loans import prepare_household_dues
from payments import PaymentBook

SECOND = "income_first"

# Reason -> tests, as "file::test" without the parameters. Where income_first has the
# same rule in its own code, the reason names the tests that cover it there.
ONE_ORDER = {
    "On income_first nobody spends cash they do not have, so no firm closes owing cash. "
    "test_books_by_actor.py checks that no firm or household falls below zero.": [
        "test_conservation_leaks.py::test_legacy_private_exit_without_lender_bank_pays_deficit",
        "test_conservation_leaks.py::test_legacy_private_exit_deficit_is_split_across_lenders",
        "test_conservation_leaks.py::test_legacy_bank_pays_deficit_only_from_reserves_above_requirement",
        "test_conservation_leaks.py::test_legacy_private_provider_exits_once_with_treasury_fallback",
        "test_conservation_leaks.py::test_legacy_public_works_exit_deficit_falls_on_the_treasury",
        "test_conservation_leaks.py::test_legacy_exit_deficit_switch_off_leaves_the_balance_with_the_firm",
        "test_conservation_leaks.py::test_legacy_tick_with_overdrawn_firm_exit_conserves_money",
        "test_conservation_leaks.py::test_legacy_exit_deficit_treasury_share_counts_in_this_ticks_fiscal_flows",
    ],
    "Only legacy brings in money from outside the town. test_payment_core.py covers new firms and demand shocks.": [
        "test_conservation_leaks.py::test_control_legacy_economy_with_bank_conserves_money_net_of_injections",
        "test_conservation_leaks.py::test_legacy_demand_shock_is_recorded_as_an_external_injection",
    ],
    "Steps through the legacy code for loans, subsidies and savings. test_books_by_actor.py, "
    "test_ended_commitments.py, test_payment_loans.py, test_payment_sectors.py and test_owned_bank.py "
    "cover the same rules.": [
        "test_conservation_leaks.py::test_a1_subsidized_purchase_scale_down_conserves_money",
        "test_conservation_leaks.py::test_a2_long_term_capital_loan_conserves_money",
        "test_conservation_leaks.py::test_a3_medical_loan_fallback_with_bank_conserves_money",
        "test_conservation_leaks.py::test_a6_a7_legacy_mortgage_is_on_the_bank_ledger_and_serviced_once",
        "test_conservation_leaks.py::test_a6_exiting_firm_mortgage_is_written_off",
        "test_conservation_leaks.py::test_a9_deposit_withdrawals_are_recorded_in_household_ledger",
        "test_conservation_leaks.py::test_a9_healthcare_deposit_withdrawal_is_recorded_in_household_ledger",
        "test_conservation_leaks.py::test_legacy_consumption_loan_is_recorded_in_household_ledger",
        "test_loan_settlement.py::test_legacy_long_term_capital_loan_is_in_firm_loan_mirrors",
        "test_loan_settlement.py::test_legacy_completed_firm_loans_leave_the_installment_mirror",
        "test_government_books.py::test_treasury_loans_are_financing",
    ],
    "Only a legacy bank lends part of what a firm asks for. Elsewhere it lends all of it or nothing.": [
        "test_conservation_leaks.py::test_a8_partially_funded_investment_loan_spends_only_funded_amount",
    ],
    "On income_first a loan straight from the treasury keeps one year of interest whatever its term "
    "(CHANGELOG, rules doc v1.4, M05).": [
        "test_loan_settlement.py::test_legacy_direct_treasury_firm_loan_amortizes_over_its_term",
    ],
    "On income_first people open firms with their own savings. test_founders.py and "
    "test_bank_startup_loans.py cover it.": [
        "test_contracts_macro_modules.py::test_contract_food_demand_spawns_food_firm",
        "test_contracts_macro_modules.py::test_contract_services_demand_spawns_services_firm",
        "test_contracts_macro_modules.py::test_contract_zero_unmet_demand_still_spawns_under_served_competitor",
        "test_loan_settlement.py::test_legacy_no_bank_new_firm_treasury_seed_amortizes_over_its_term",
    ],
    "On income_first the treasury cuts what it cannot pay and does not borrow. test_payment_core.py covers it.": [
        "test_public_debt.py::test_no_bond_buy_while_debt_is_owed_after_each_step",
        "test_public_debt_llm_government.py::test_deep_deficit_states",
        "test_public_debt_llm_government.py::test_flag_off_rejects_spending_increase_as_main",
        "test_public_debt_llm_government.py::test_fiscal_mode_reads_net_position",
        "test_public_debt_llm_government.py::test_prompt_shows_debt_service_financing_and_trend",
        "test_public_debt_llm_government.py::test_system_prompt_states_the_debt_rule",
        "test_public_debt_llm_government.py::test_system_prompt_states_the_debt_brake_when_debt_is_on",
        "test_contracts_llm.py::test_contract_government_objective_uses_long_run_unemployment_band",
        "test_public_debt_llm_government.py::test_flag_on_prompt_shows_public_debt_lines",
        "test_public_debt_llm_government.py::test_flag_off_seeded_run_rejects_tax_cut_as_main_does",
        "test_public_debt_llm_government.py::test_deficit_ratio_metric_is_net_of_debt",
        "test_public_debt_llm_government.py::test_interest_moves_money_to_the_bank_without_destroying_it",
        "test_public_debt_llm_government.py::test_zero_target_approved_infrastructure_is_never_spent",
        "test_public_debt_control_report.py::test_control_report_debt_columns_follow_borrowing_flag",
        "test_money_helper_payment_holds.py::test_public_debt_borrow_interest_and_repayment_conserve_shared_money",
        "test_dashboard_fiscal_balance.py::test_default_levers_omit_financing_keys_for_30_ticks",
        "test_dashboard_fiscal_balance.py::test_town_lean_frames_show_net_position_without_classic_financing_fields",
    ],
    "Only legacy reviews private pay once a year.": [
        "test_inflation.py::test_complete_step_review_changes_next_payday_once",
        "test_inflation.py::test_switch_on_puts_private_food_under_annual_review",
        "test_inflation.py::test_review_respects_policy_minimum_wage",
        "test_inflation.py::test_empty_reviewed_entrant_sets_offer_weekly_until_first_hire",
        "test_inflation.py::test_policy_minimum_wage_raise_mid_year_lifts_offer_then_contracts",
    ],
    "On income_first a care visit is either covered or paid in full. test_payment_sectors.py covers subsidies.": [
        "test_expected_healthcare_share.py::test_three_visits_share_one_cap_like_the_charge",
        "test_expected_healthcare_share.py::test_households_past_the_slots_are_quoted_against_what_is_left",
        "test_expected_healthcare_share.py::test_bad_provider_price_is_rejected",
        "test_expected_healthcare_share.py::test_negative_provider_price_reads_as_free_like_the_charge",
        "test_expected_healthcare_share.py::test_out_of_pocket_all_is_one_walk_and_matches_the_single_getter",
        "test_expected_healthcare_share_live.py::test_budget_estimate_matches_every_live_subsidy_payment",
        "test_expected_healthcare_share_live.py::test_budget_time_estimate_matches_the_legacy_charge",
        "test_contracts_integration.py::test_contract_shared_subsidy_cap_tracks_paid_and_denied",
    ],
    "On income_first Services firms expand by other rules. test_services_expansion_funding.py and "
    "test_service_space_application.py cover them.": [
        "test_contracts_integration.py::test_contract_services_infrastructure_loan_adds_employee_slots_only",
        "test_contracts_integration.py::test_contract_services_infrastructure_gate_uses_the_loan_installment",
        "test_services_expansion_loans.py::test_sold_out_slot_bound_services_firm_gets_loan_at_low_unemployment",
        "test_services_expansion_loans.py::test_services_firm_with_idle_slots_gets_no_loan_even_at_high_unemployment",
        "test_services_expansion_loans.py::test_excess_demand_ratio_gate",
        "test_services_expansion_loans.py::test_cooldown_still_applies",
        "test_services_expansion_loans.py::test_housing_keeps_unemployment_trigger",
    ],
    "Tests the legacy shopping plan, made once after payday. test_received_income_budget.py, "
    "test_payment_behavior.py, test_household_weekly_shop.py and test_household_banking.py cover income_first.": [
        "test_food_first_budget.py::test_low_budget_services_lover_buys_minimum_food_first",
        "test_food_first_budget.py::test_budget_below_minimum_food_goes_entirely_to_food",
        "test_food_first_budget.py::test_comfortable_household_split_unchanged_beyond_minimum_food",
        "test_food_first_budget.py::test_payment_arm_planner_has_no_food_floor",
        "test_food_first_budget.py::test_cached_plan_rescale_buys_minimum_food_first",
        "test_household_income_timing.py::test_zero_cash_household_buys_food_in_week_funds_arrive",
        "test_household_income_timing.py::test_cached_basket_changes_budget_without_repeating_seller_choices",
        "test_household_income_timing.py::test_cached_zero_budget_recovers_after_extra_cash_arrives",
        "test_household_income_timing.py::test_income_settlement_and_receipts_do_not_pay_wages_twice",
        "test_household_income_timing.py::test_settled_budget_uses_paid_wage_instead_of_future_contract",
        "test_household_income_timing.py::test_cached_orders_respect_current_price_cash_food_cap_and_supply",
        "test_household_income_timing.py::test_b28_scaled_cached_housing_keeps_the_one_unit_cap",
        "test_household_income_timing.py::test_b28_spent_budget_ends_the_seller_scan_and_records_no_unmet_demand",
        "test_household_income_timing.py::test_b28_spent_budget_records_no_unmet_demand_at_a_later_sold_out_firm",
        "test_shopping_reserve.py::test_employed_renter_with_loan_ends_week_nonnegative",
        "test_shopping_reserve.py::test_unaffordable_rent_is_not_reserved_and_eviction_is_unchanged",
        "test_contracts_bank.py::test_contract_bank_deposit_withdrawal",
    ],
    "Expects a budget from cash alone. income_first also counts the coming payday; "
    "test_step_reserve_respects_the_claim_order in the same file covers it there.": [
        "test_households_healthcare_food_first.py::test_flag_off_holds_no_reserve_and_never_reads_the_food_cost",
        "test_households_healthcare_food_first.py::test_claim_order_food_then_visit_then_rest",
        "test_households_healthcare_food_first.py::test_low_cash_household_keeps_its_food_money",
        "test_households_healthcare_food_first.py::test_drawdown_is_computed_before_the_reserve",
        "test_households_healthcare_food_first.py::test_property_budget_is_flag_off_budget_capped_at_liquidity_less_reserve",
        "test_households_healthcare_food_first.py::test_unqueued_household_unaffected_and_subsidy_lowers_reserve",
        "test_households_healthcare_food_first.py::test_reserve_lapses_once_served",
        "test_households_healthcare_food_first.py::test_non_finite_clinic_price_reserves_nothing_on_legacy",
    ],
    "Watches or replaces a legacy step (wages paid during production, its rental market, its subsidy clawback). "
    "test_payment_acceptance.py covers pay, rent and tax.": [
        "test_wage_contract_consistency.py::test_step_uses_employer_floor_for_payroll_tax_and_receipt_then_keeps_late_cut",
        "test_firm_research.py::test_old_path_clawback_reduces_sales_once_and_is_not_a_debt_payment",
        "test_housing_rent_revenue.py::test_collected_rent_enters_the_tax_snapshot_as_revenue",
        "test_money_helper_payment_holds.py::test_legacy_has_no_holds",
        "test_track.py::test_frame_reports_arrears_and_the_lease_sentinel_only_for_renters",
    ],
    "A known bug on legacy only: income_first does let this firm lay people off.": [
        "test_contracts_integration.py::test_contract_low_cash_three_worker_private_firm_should_lay_off_on_step",
    ],
    "Pins the exact text of one legacy report.": [
        "test_public_debt_llm_government.py::test_flag_off_prompt_bundle_matches_selected_economic_baseline",
    ],
}
# A gap, not a rule: nothing tests these on income_first yet.
NOT_YET = {
    "The tool it tests runs on legacy only.": [
        "test_agent_scenarios.py::test_scenarios_repeat_after_unrelated_random_draws_and_restore_process_state",
        "test_agent_scenarios.py::test_full_week_uses_credit_and_payday_receipts_for_shopping",
        "test_agent_scenarios.py::test_report_keeps_observations_separate_from_check_results",
        "test_business_scenarios.py::test_all_default_runs_reconcile_receipts_supply_payroll_and_employment",
        "test_business_scenarios.py::test_demand_is_an_order_not_guaranteed_sales_or_a_future_planning_signal",
        "test_business_scenarios.py::test_opening_demand_changes_the_first_plan_without_creating_opening_cash",
        "test_business_scenarios.py::test_external_customer_has_a_real_finite_budget",
        "test_business_scenarios.py::test_cash_scarcity_and_worker_availability_remain_visible",
        "test_business_scenarios.py::test_hiring_pressure_waits_for_annual_review_and_payroll_stays_paired",
        "test_business_scenarios.py::test_weak_services_sales_do_not_cut_pay_with_adequate_cash",
        "test_business_scenarios.py::test_repeated_zero_sales_advances_services_weak_demand_counter",
        "test_business_scenarios.py::test_capacity_expansion_is_distinct_from_hiring_capital_and_sales",
        "test_business_scenarios.py::test_low_demand_produces_a_multi_week_adjustment_and_cash_can_run_out",
        "test_business_scenarios.py::test_scenarios_restore_rng_config_and_repeat_after_other_work",
        "test_business_scenarios.py::test_custom_cli_uses_inputs_and_repeats_last_demand",
        "test_business_scenarios.py::test_startup_with_no_workers_has_valid_json_and_real_hiring",
        "test_business_scenarios.py::test_failed_check_returns_nonzero_and_preserves_evidence",
        "test_inflation.py::test_inflation_public_scenarios_and_temporary_supply_shock",
        "test_evidence_panel.py::test_lever_at_a_fixed_week_fires_and_reverts_and_the_hold_pool_keeps_the_stock",
    ],
    "Its ten-person test town has no bank and only public firms. On income_first nobody there farms or opens "
    "a shop, so trade stops by week 15.": [
        "test_integration_validation.py::test_gdp_positive",
        "test_policy_sensitivity.py::test_lever_spread_minimum",
    ],
}
LISTED = {test for tests in (*ONE_ORDER.values(), *NOT_YET.values()) for test in tests}


class _Run:
    """What the run has seen so far. A key is a test id, or a fixture that several tests may share."""

    now = None  # the test or fixture running now
    second = False
    towns = defaultdict(set)  # key -> payment orders of the towns it built
    reads = defaultdict(set)  # key -> payment orders the simulation's code read from the settings
    orders = {}  # test id -> both of these, for the test and the fixtures it used


def _name(item):
    return f"{item.path.name}::{item.originalname or item.name}"


def _seen(item, record):
    fixtures = item._request._fixture_defs.values()  # pytest has no public way to ask which fixtures a test used
    return record[item.nodeid].union(*(record[fixture] for fixture in fixtures))


_build_town = economy_module.Economy.__init__


@functools.wraps(_build_town)
def _build_and_note(economy, *args, **kwargs):
    _build_town(economy, *args, **kwargs)
    _Run.towns[_Run.now].add(economy.payment_sequence)
    if _Run.second and economy.payment_sequence == SECOND:
        # Tests that call one part of the week directly start it after payday, where shopping and care begin.
        economy.payment_book = PaymentBook(economy, SECOND)
        economy.payment_book.income_settled = economy.payment_book.benefits_settled = True
        prepare_household_dues(economy)


economy_module.Economy.__init__ = _build_and_note


@functools.cache
def _is_simulation(filename):
    path = Path(filename)
    return path.parent == Path(config.__file__).parent and path.name != "config.py"


class _OrderSetting:
    """The ``payment_sequence`` setting, noting when the simulation's code reads it.

    A firm or household tested without a town follows this setting too.
    """

    def __get__(self, settings, owner=None):
        if settings is None:
            return "legacy"
        value = vars(settings)["payment_sequence"]
        caller = sys._getframe(1)
        if caller.f_code is _READ_ACTIVE:
            caller = caller.f_back
        if _is_simulation(caller.f_code.co_filename):
            _Run.reads[_Run.now].add(value)
        return value

    def __set__(self, settings, value):
        vars(settings)["payment_sequence"] = value


_READ_ACTIVE = type(config.CONFIG).__getattribute__.__code__
config.SimulationConfig.payment_sequence = _OrderSetting()


@contextlib.contextmanager
def _income_first_by_default():
    """Use income_first wherever a test, or a session it opens, names no order."""
    import server

    cfg = config.clone_config()
    cfg.payment_sequence = SECOND
    build_config = config.SimulationConfig.__init__
    setup_field = server.SetupConfig.model_fields["payment_sequence"]
    setup_default = setup_field.default

    @functools.wraps(build_config)
    def build_config_on_second(self, *args, **kwargs):
        build_config(self, *args, **{"payment_sequence": SECOND, **kwargs})

    config.SimulationConfig.__init__ = build_config_on_second
    setup_field.default = SECOND
    server.SetupConfig.model_rebuild(force=True)
    _Run.second = True
    try:
        with config.use_config(cfg):
            yield
    finally:
        _Run.second = False
        config.SimulationConfig.__init__ = build_config
        setup_field.default = setup_default
        server.SetupConfig.model_rebuild(force=True)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item):
    _Run.now = item.nodeid
    return (yield)


@pytest.hookimpl(wrapper=True)
def pytest_fixture_setup(fixturedef):
    before, _Run.now = _Run.now, fixturedef
    _Run.towns[fixturedef], _Run.reads[fixturedef] = set(), set()
    try:
        return (yield)
    finally:
        _Run.now = before


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item):
    try:
        result = yield
    finally:
        towns = _seen(item, _Run.towns)
        _Run.orders[item.nodeid] = towns | _seen(item, _Run.reads)
    if _Run.second and ("legacy" in towns or SECOND not in _Run.orders[item.nodeid]):
        pytest.fail(f"This test still runs on {sorted(_Run.orders[item.nodeid])}. Cover {SECOND} too, or add it to "
                    "ONE_ORDER or NOT_YET in both_orders.py with the reason.", pytrace=False)
    return result


@pytest.hookimpl(wrapper=True)
def pytest_runtestloop(session):
    result = yield
    orders = defaultdict(set)  # per test function, so a test with its own income_first case is left alone
    for item in session.items:
        orders[_name(item)] |= _Run.orders.get(item.nodeid, set())
    again = [item for item in session.items
             if "legacy" in _Run.orders.get(item.nodeid, ()) and orders[_name(item)] == {"legacy"}
             and _name(item) not in LISTED
             and "legacy" not in (item.callspec.params.values() if hasattr(item, "callspec") else ())]
    if not again or session.shouldstop or session.shouldfail:
        return result
    with _income_first_by_default():
        for item, nextitem in zip(again, [*again[1:], None]):
            item._nodeid += f"@{SECOND}"  # pytest has no public way to rename a test
            item.config.hook.pytest_runtest_protocol(item=item, nextitem=nextitem)
            if session.shouldstop or session.shouldfail:
                break
    return result
