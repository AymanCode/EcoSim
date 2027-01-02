"""Each actor's own books: a week's change in cash equals the money it recorded.

Tests of the town's total money cannot see a payment that is written down in the
wrong place, or not written down at all. Here every actor is checked on its own,
every week: cash is read before and after the week, and compared with what the
simulation recorded for that actor.

``change in cash = recorded money in - recorded money out + financing``

What each actor records, and what it does not:

- Households: every flow is in ``last_tick_ledger``. Its ``net`` line is worked out
  from cash, so it is left out here.
- Treasury: weekly revenue, spending and financing (public debt and treasury loans).
- Bank: an owned bank books its profit, so its cash follows from deposits, the
  loan book and that profit. It keeps no separate total for its running cost.
- Firms: sales, rent, pay, operating costs, taxes, research, investments and
  loans are recorded for each firm. Three things are not:

  - A landlord's repairs. The test can only check that what is missing is no
    larger than the 1% to 5% of rent that ``_apply_housing_repairs`` may take.
  - Wages the public grocer owed from earlier weeks, once town hall covers them.
    The grant is recorded in full, but that part goes straight to the staff. What is
    missing can be no larger than what the grocer owed them.
  - What a firm paid its owners. Only the owner records it, with the names of the
    firms that paid. Firms that share an owner are therefore checked together.

  A firm's last week, when its cash is divided among its creditors, is not
  recorded at all, and a firm is checked from its first full week.
"""

import contextlib
import io
from collections import Counter, defaultdict
from types import SimpleNamespace

import pytest

from config import CONFIG, clone_config, use_config
from sim_setup import build_economy_from_setup

CENT = 0.01
WEEKS = 78
PROGRAMS = {
    "infrastructure_spending": "low", "technology_spending": "low", "surplus_distribution": "on",
    "public_works": "on", "bailout_policy": "all", "bailout_budget": 50_000, "benefit_level": "high",
}
# Each town: the weekly order of payments, the programs switched on, and payment settings.
TOWNS = {
    "income_first": ("income_first", {}, {}),
    "income_first_programs": ("income_first", {
        **PROGRAMS, "food_price_ceiling": 6.0,
        "public_grocer": {"weekly_units": 200, "unit_price": 4.0, "weekly_budget": 2_000.0},
    }, {"payment_assistance": "mixed", "payment_care_mode": "covered", "payment_services_project_enabled": True}),
    "income_late": ("income_late", {**PROGRAMS, "sector_subsidy_target": "food", "sector_subsidy_level": 25}, {
        "payment_assistance": "mixed", "payment_care_mode": "covered", "payment_services_project_enabled": True}),
    "legacy": ("legacy", {**PROGRAMS, "sector_subsidy_target": "healthcare", "sector_subsidy_level": 25}, {}),
}


def _bank_profit_books(economy):
    """What the owned bank's cash should be, given its deposits, loans and booked profit, up to a constant.

    Interest a borrower owes but has not paid is already in the loan book, and is profit only once paid.
    """
    bank = economy.bank
    unpaid_interest = sum(loan.get("accrued_interest", 0.0) for loan in bank.active_loans)
    return bank.total_deposits - (bank.loan_book - unpaid_interest) + bank.undistributed_profit


def _snapshot(economy):
    bank = economy.bank
    return SimpleNamespace(
        tick=economy.current_tick,
        treasury=economy.government.cash_balance,
        households={h.household_id: h.cash_balance for h in economy.households},
        firms={f.firm_id: f.cash_balance for f in [*economy.firms, *economy.queued_firms]},
        rents={f.firm_id: f.price for f in economy.firms if f.good_category == "Housing"},
        research={f.firm_id: f.accumulated_rd_investment for f in [*economy.firms, *economy.queued_firms]},
        bank=bank.cash_reserves, bank_books=_bank_profit_books(economy),
        loans=[(loan, loan["remaining"], loan.get("principal_remaining", 0.0)) for loan in bank.active_loans],
        loan_ids={id(loan) for loan in bank.active_loans},
        mortgages=[(f.firm_id, m, m.principal_remaining) for f in economy.firms for m in f.housing_active_loans],
        treasury_loans={f.firm_id: (f.government_loan_principal, f.government_loan_remaining, f.loan_payment_per_tick)
                        for f in economy.firms},
        defaults=economy.payment_state.get("loan_default_history_total", 0),
        wage_claims=dict(economy.payment_state.get("wage_claims", {})),
    )


def _firm_records(economy, before, seen):
    """For each firm, the cash change its records explain, apart from repairs and payouts to owners."""
    state, tick = economy.payment_state, before.tick
    bailout_weeks = int(CONFIG.time.ticks_per_year * CONFIG.government.emergency_loan_term_years)
    explained = defaultdict(float)

    def note(firm_id, flow, amount):
        if amount:
            explained[firm_id] += amount
            seen[flow] += abs(amount)

    for firm in economy.firms:
        fid = firm.firm_id
        # Sales, rent and finished public jobs, less pay, running costs, the manager and the land tax.
        operating = state["prior_settled_firm_operating_cashflow"].get(fid, 0.0)
        note(fid, "operating", operating)
        note(fid, "profit tax", firm.last_profit + firm.last_tick_total_costs - firm.last_revenue)
        note(fid, "research", -(firm.accumulated_rd_investment - before.research.get(fid, 0.0)))
        shown = firm.decision_diagnostics
        note(fid, "expansion", -shown.get("service_expansion_project_cost", 0.0))
        note(fid, "owner savings", shown.get("service_expansion_own_savings", 0.0))
        principal, owed, installment = before.treasury_loans.get(fid, (0.0, 0.0, 0.0))
        borrowed = firm.government_loan_principal - principal
        # These towns have an owned bank, so the only loans straight from the treasury are bailouts.
        new_debt = (firm.loan_payment_per_tick - installment) * bailout_weeks if borrowed else 0.0
        note(fid, "treasury loan", borrowed)
        note(fid, "treasury loan repaid", firm.government_loan_remaining - owed - new_debt)
    for row in state["capital_routes"]:
        if row["route"] != "long_term_services":  # already in the expansion's project cost
            note(row["firm_id"], "capital", -row["amount"])
    for event in state.get("housing_project_events", ()):
        if event["type"] == "funded" and event["start_tick"] == tick:
            note(event["firm_id"], "housing project", -event["paid_amount"])
    written_off = defaultdict(float)
    new_defaults = state.get("loan_default_history_total", 0) - before.defaults
    for row in list(state.get("loan_default_history", ()))[-new_defaults:] if new_defaults else ():
        written_off[row["claim_id"]] += row["written_off"]
    weeks_a_year = CONFIG.time.ticks_per_year
    for loan, owed, principal in before.loans:
        if loan["borrower_type"] == "firm":
            interest = principal * loan["rate"] / weeks_a_year
            note(loan["borrower_id"], "bank loan repaid",
                 loan["remaining"] + written_off[loan["claim_id"]] - owed - interest)
    for loan in economy.bank.active_loans:
        if loan["borrower_type"] == "firm" and id(loan) not in before.loan_ids:
            note(loan["borrower_id"], "bank loan", loan["principal"])
    for fid, mortgage, principal in before.mortgages:
        if mortgage.principal_remaining < principal:
            interest = min(principal * mortgage.origination_tick_rate, mortgage.pmt_per_tick)
            note(fid, "mortgage repaid", mortgage.principal_remaining - principal - interest)
    for firm in economy.firms:
        for mortgage in firm.housing_active_loans:
            if mortgage.claim_id == f"mortgage-{firm.firm_id}-{tick}":
                note(firm.firm_id, "mortgage", mortgage.principal_remaining)
    landlords = [firm.firm_id for firm in economy.firms if firm.good_category == "Housing"]
    if not economy.government.supports_land_tax and len(landlords) == 1:
        # Only the week's total is recorded, and only landlords pay it.
        note(landlords[0], "property tax", -economy.last_tick_gov_property_taxes)
    grocer = next((f for f in economy.firms if f.public_grocer is not None), None)
    if grocer is not None:
        note(grocer.firm_id, "public grocer pay", economy.last_tick_gov_public_grocer_pay)
    return explained


def _groups(pairs):
    """Join everything that appears in the same pair, and everything that follows from it."""
    parent = {}

    def root(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            x = parent[x]
        return x

    for a, b in pairs:
        parent[root(a)] = root(b)
    groups = defaultdict(list)
    for x in parent:
        groups[root(x)].append(x)
    return groups.values()


def _firm_gaps(economy, before, seen):
    """Cash no record explains, for each group of firms that paid the same owners this week."""
    explained = _firm_records(economy, before, seen)
    left = {f.firm_id: f.cash_balance - before.firms[f.firm_id] - explained[f.firm_id]
            for f in economy.firms if f.firm_id in before.firms}
    repairs = {f.firm_id: 0.05 * before.rents[f.firm_id] * f.max_rental_units + CENT
               for f in economy.firms if f.firm_id in before.rents}
    back_pay = defaultdict(float)
    for (fid, _), owed in before.wage_claims.items():
        firm = economy.firm_lookup.get(fid)
        if firm is not None and firm.public_grocer is not None:
            back_pay[fid] += owed
    bank = economy.bank
    bank_share = bank.last_tick_owner_payout / max(1, len(bank.owner_household_ids))
    received = {}
    pairs = [(("firm", fid), ("firm", fid)) for fid in left]
    for household in economy.households:
        paid = household.last_tick_ledger.get("dividends", 0.0)
        if household.household_id in bank.owner_household_ids:
            paid -= bank_share
        if household.last_dividend_firm_ids:
            received[household.household_id] = paid
            pairs += [(("firm", fid), ("owner", household.household_id)) for fid in household.last_dividend_firm_ids]
    gaps = []
    for group in _groups(pairs):
        firms = [x for kind, x in group if kind == "firm"]
        if not all(fid in left for fid in firms):
            continue  # one of them opened or closed this week
        payouts = sum(received[x] for kind, x in group if kind == "owner")
        seen["payouts"] += payouts
        gap = sum(left[fid] for fid in firms) + payouts
        unrecorded = sum(repairs.get(fid, 0.0) + back_pay[fid] for fid in firms)
        if -unrecorded <= gap <= 0.0:
            seen["repairs and back pay"] -= gap
            gap = 0.0
        gaps.append((gap, sorted(firms)))
    return gaps


def _run(name, weeks=WEEKS, households=80, seed=42):
    """Run one town and keep every week in which an actor's books do not explain its cash."""
    sequence, levers, settings = TOWNS[name]
    cfg = clone_config()
    cfg.payment_sequence = sequence
    for key, value in settings.items():
        setattr(cfg, key, value)
    wrong = {actor: [] for actor in ("treasury", "household", "bank", "firm", "below zero")}
    seen = Counter()
    setup = SimpleNamespace(num_households=households, num_firms=4, payment_sequence=sequence,
                            enable_llm_government=False, disable_stabilizers=False, disabled_agents=[],
                            initial_policy={})
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed, extra_levers=levers)
        for _ in range(weeks):
            before = _snapshot(economy)
            for firm in economy.firms:
                # Shown until the next expansion, so clear it to see only this week's.
                firm.decision_diagnostics.pop("service_expansion_project_cost", None)
                firm.decision_diagnostics.pop("service_expansion_own_savings", None)
            economy.step()
            week = before.tick
            gov = economy.government
            recorded = gov.last_tick_revenue - gov.last_tick_spending + gov.last_tick_financing
            gap = gov.cash_balance - before.treasury - recorded
            seen["services project"] += len([event for event in economy.payment_state.get("services_project_events", ())
                                             if event["type"] == "completed" and event["work_tick"] == week])
            seen["surplus payout"] += economy.last_tick_gov_bond_purchases
            seen["subsidy"] += economy.last_tick_gov_subsidies
            if abs(gap) > CENT:
                wrong["treasury"].append((week, round(gap, 2)))
            for household in economy.households:
                flows = {k: v for k, v in household.last_tick_ledger.items() if k != "net"}
                gap = household.cash_balance - before.households[household.household_id] - sum(flows.values())
                for flow, amount in flows.items():
                    seen[f"household {flow}"] += abs(amount)
                if abs(gap) > CENT:
                    wrong["household"].append((week, household.household_id, round(gap, 2)))
            if economy.bank.owner_household_ids:
                seen["bank payout"] += economy.bank.last_tick_owner_payout
                gap = economy.bank.cash_reserves - before.bank - (_bank_profit_books(economy) - before.bank_books)
                if abs(gap) > CENT:
                    wrong["bank"].append((week, round(gap, 2)))
            if sequence != "legacy":
                wrong["below zero"] += [(week, type(agent).__name__, round(agent.cash_balance, 2))
                                        for agent in [*economy.households, *economy.firms, gov]
                                        if agent.cash_balance < -CENT]
                wrong["firm"] += [(week, firms, round(gap, 2))
                                  for gap, firms in _firm_gaps(economy, before, seen) if abs(gap) > CENT]
    return SimpleNamespace(wrong=wrong, seen=seen)


@pytest.fixture(scope="module")
def towns():
    """Run each town once and share it between the actors' tests."""
    done = {}

    def town(name):
        if name not in done:
            done[name] = _run(name)
        return done[name]

    return town


# Flows each town must really have, so that a check cannot pass because nothing happened.
ORDINARY_FLOWS = {
    "household wage", "household transfers", "household dividends", "household rent", "household goods",
    "household bank", "household stimulus", "household other", "bank payout", "payouts", "bank loan",
    "bank loan repaid", "housing project", "expansion", "capital", "research", "profit tax", "repairs and back pay",
}
PROGRAM_FLOWS = {"services project", "treasury loan", "surplus payout"}
EXPECTED_FLOWS = {
    "income_first": ORDINARY_FLOWS | {"public grocer pay", "household healthcare"},
    "income_first_programs": ORDINARY_FLOWS | PROGRAM_FLOWS | {"public grocer pay", "treasury loan repaid"},
    "income_late": ORDINARY_FLOWS | PROGRAM_FLOWS | {"treasury loan repaid", "property tax", "household education",
                                                     "subsidy"},
    "legacy": {"household wage", "household rent", "household bank", "household healthcare", "household education",
               "surplus payout", "subsidy"},
}


@pytest.mark.parametrize("name", TOWNS)
def test_each_town_has_the_flows_it_checks(towns, name):
    seen = towns(name).seen
    assert not {flow for flow in EXPECTED_FLOWS[name] if seen[flow] < 1.0}


def _assert_books_balance(town, actor):
    wrong = town.wrong[actor]
    assert not wrong, f"{len(wrong)} wrong weeks, first as (week, who, dollars): {wrong[:5]}"


@pytest.mark.parametrize("name", TOWNS)
def test_treasury_cash_follows_its_books(towns, name):
    _assert_books_balance(towns(name), "treasury")


@pytest.mark.parametrize("name", TOWNS)
def test_every_household_cash_follows_its_ledger(towns, name):
    _assert_books_balance(towns(name), "household")


OWNED_BANK_TOWNS = [name for name, (sequence, _, _) in TOWNS.items() if sequence != "legacy"]


@pytest.mark.parametrize("name", OWNED_BANK_TOWNS)
def test_bank_cash_follows_its_deposits_loans_and_profit(towns, name):
    _assert_books_balance(towns(name), "bank")


@pytest.mark.parametrize("name", OWNED_BANK_TOWNS)
def test_every_firm_cash_follows_its_records(towns, name):
    _assert_books_balance(towns(name), "firm")


@pytest.mark.parametrize("name", OWNED_BANK_TOWNS)
def test_nobody_spends_cash_they_do_not_have(towns, name):
    """On these payment orders households, firms and town hall pay what they can and owe the rest."""
    _assert_books_balance(towns(name), "below zero")
