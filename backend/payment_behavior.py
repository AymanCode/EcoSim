"""Household information and planning inputs for named payment scenarios.

These helpers never transfer cash.  Beliefs affect desired orders only; actual
payroll and tax records are authoritative for settlement and underwriting.
"""

from __future__ import annotations

import math
from typing import Any

from household_liquidity import DEPOSIT_ACCESS_SHARE, accessible_liquidity

_isfinite = math.isfinite


def _finite(value: Any, label: str) -> float:
    if type(value) is float:
        if _isfinite(value):
            return value
        raise ValueError(f"{label} must be finite")
    number = float(value)
    if not _isfinite(number):
        raise ValueError(f"{label} must be finite")
    return number


def _state(economy: Any) -> dict:
    state = getattr(economy, "payment_state", None)
    if state is None:
        state = {}
        economy.payment_state = state
    return state


def initialize_tax_beliefs(economy: Any) -> dict[int, float]:
    """Give each current household a bounded headline-rate prior once."""
    state = _state(economy)
    beliefs = state.setdefault("expected_wage_tax_share", {})
    headline = min(1.0, max(0.0, _finite(economy.government.wage_tax_rate, "headline wage tax")))
    for household in economy.households:
        hid = household.household_id
        beliefs.setdefault(hid, headline)
        share = _finite(beliefs[hid], f"household {hid} tax belief")
        if not 0.0 <= share <= 1.0:
            raise ValueError(f"household {hid} tax belief outside [0,1]")
    return beliefs


def observe_settled_tax(economy: Any) -> None:
    """Update from this tick's *ordinary* funded gross and withholding once.

    Call after 5a settlement.  Phase-2 planning has already happened, making
    the observation available only to the next normal planning pass.
    """
    state = _state(economy)
    tick = int(economy.current_tick)
    if state.get("tax_belief_observed_tick") == tick:
        return
    book = getattr(economy, "payment_book", None)
    if book is None:
        raise ValueError("Paid ordinary-income book is required")
    beliefs = initialize_tax_beliefs(economy)
    paid_income = book.paid_income
    updates = {}
    for household in economy.households:
        hid = household.household_id
        record = paid_income.get(hid, {})
        gross = _finite(record.get("gross", 0.0), "ordinary gross")
        tax = _finite(record.get("tax", 0.0), "ordinary withholding")
        if gross < 0 or tax < 0 or tax > gross + 1e-6:
            raise ValueError("Invalid settled ordinary gross/withholding")
        if gross > 1e-6:
            updates[hid] = min(1.0, max(0.0, tax / gross))
    beliefs.update(updates)
    state["tax_belief_observed_tick"] = tick


def planning_inputs(
    economy: Any, *, settled_income: bool = False,
) -> tuple[list[float], list[float], dict[int, dict[str, float]]]:
    """Return net wage beliefs and estimated shopping capacity after obligations.

    The returned liquidity is a desired-order estimate, not escrow, a loan or
    proof that deposits can be released. In income_first only, include expected
    take-home income arriving before shopping, so zero opening cash does not
    force an empty seller basket before funded payroll arrives. Income_late
    cannot add that future cash. PaymentGoodsMarket rechecks actual cash and
    funded subsidy at the quote; this estimate never settles a payment.

    With settled_income, the standard shopping decision instead uses this
    tick's actual net wages and funded benefits. They are already in cash,
    so liquidity gets no forecast addition and savings excludes those receipts.
    """
    book = getattr(economy, "payment_book", None)
    if settled_income and (
        economy.payment_sequence != "income_first" or book is None
        or book.tick != int(economy.current_tick)
        or not book.income_settled or not book.benefits_settled
    ):
        raise ValueError("Received-income budgeting requires completed early wages and benefits")
    beliefs = None if settled_income else initialize_tax_beliefs(economy)
    loan_state = getattr(book, "loan_state", {}) if book is not None else {}
    due_by_hid = loan_state.get("household_due_totals", {})
    if loan_state.get("household_due_tick") != int(economy.current_tick):
        raise ValueError("Household due index must be prepared before planning")
    net_wages = []
    available = []
    pressure = {}
    early_income = economy.payment_sequence == "income_first"
    benefit = (max(0.0, _finite(economy.government.get_unemployment_benefit_level(), "announced benefit"))
               if early_income and not settled_income else 0.0)
    paid_income_get = book.paid_income.get if (settled_income and book is not None) else None
    due_get = due_by_hid.get
    dep_share = DEPOSIT_ACCESS_SHARE
    for household in economy.households:
        hid = household.household_id
        if settled_income:
            record = paid_income_get(hid)
            if record is not None:
                raw_net = record.get("net", 0.0)
                net_wage = raw_net if (type(raw_net) is float and _isfinite(raw_net) and raw_net >= 0.0) else max(0.0, _finite(raw_net, "funded take-home wages"))
                raw_ben = record.get("benefit", 0.0)
                ben_paid = raw_ben if (type(raw_ben) is float and _isfinite(raw_ben) and raw_ben >= 0.0) else max(0.0, _finite(raw_ben, "funded benefits"))
            else:
                net_wage = 0.0
                ben_paid = 0.0
            expected_income = 0.0
            received_income = net_wage + ben_paid
        else:
            if household.is_employed:
                raw_w = household.wage
                wage = raw_w if (type(raw_w) is float and _isfinite(raw_w) and raw_w >= 0.0) else max(0.0, _finite(raw_w, "contract wage"))
            else:
                wage = 0.0
            net_wage = wage * (1.0 - beliefs[hid])
            expected_income = (net_wage if household.has_work else benefit) if early_income else 0.0
            received_income = 0.0
        net_wages.append(net_wage)

        raw_cash = household.cash_balance
        cash = raw_cash if (type(raw_cash) is float and _isfinite(raw_cash)) else _finite(raw_cash, "opening cash")
        raw_dep = household.bank_deposit
        if type(raw_dep) is float and _isfinite(raw_dep):
            deposit = raw_dep if raw_dep > 0.0 else 0.0
        else:
            deposit = max(0.0, _finite(raw_dep, "deposit"))
        # A negative signed cash balance must first be repaired by any deposit
        # release before the remainder can finance an order.
        withdrawable = dep_share * deposit
        opening_access = cash + withdrawable
        nominal_access = opening_access if opening_access > 0.0 else 0.0
        # Settled cash already contains received income. Reconstruct the other
        # liquid stock only for savings drawdown, never for a second credit.
        savings_access = (cash - received_income + withdrawable) if settled_income else opening_access
        if household.renting_from_firm_id is not None:
            raw_rent = household.monthly_rent
            rent = raw_rent if (type(raw_rent) is float and _isfinite(raw_rent) and raw_rent >= 0.0) else max(0.0, _finite(raw_rent, "weekly contract rent"))
        else:
            rent = 0.0
        raw_debt = due_get(hid, 0.0)
        debt = raw_debt if (type(raw_debt) is float and _isfinite(raw_debt) and raw_debt >= 0.0) else max(0.0, _finite(raw_debt, "indexed debt due"))
        obligations = rent + debt
        disc = opening_access + expected_income - obligations
        if disc < 0.0:
            disc = 0.0
        available.append(disc)
        sav_liq = savings_access - obligations
        if sav_liq < 0.0:
            sav_liq = 0.0
        pressure[hid] = {
            "rent_due": rent, "loan_due": debt,
            "nominal_access": nominal_access,
            "expected_pre_shopping_income": expected_income,
            "received_pre_shopping_income": received_income,
            "estimated_savings_liquidity": sav_liq,
            "obligation_pressure": obligations / (nominal_access if nominal_access >= 1.0 else 1.0),
            "estimated_discretionary_liquidity": disc,
        }
    if book is not None:
        book.obligation_pressure = pressure
    return net_wages, available, pressure


def diagnose_observed_offer(economy: Any, household_id: int, gross_offer: float, offer_id: Any) -> dict:
    """Record net-gain arithmetic only for an actually accepted matched offer.

    The labor match still uses its existing gross reservation and all its gates.
    The caller must invoke this at a real offer event, never enumerate firms to
    synthesize offers that a household did not see.
    """
    book = getattr(economy, "payment_book", None)
    if book is None:
        raise ValueError("Payment book required for offer diagnostic")
    lookup = getattr(economy, "household_lookup", None)
    if lookup is None:
        lookup = {h.household_id: h for h in economy.households}
    household = lookup[household_id]
    offer = _finite(gross_offer, "observed gross offer")
    if offer < 0:
        raise ValueError("Observed offer cannot be negative")
    beliefs = _state(economy).setdefault("expected_wage_tax_share", {})
    share = beliefs.get(household_id)
    if share is None:
        share = min(1.0, max(0.0, _finite(economy.government.wage_tax_rate, "headline wage tax")))
        beliefs[household_id] = share
    share = _finite(share, "offer tax belief")
    if not 0.0 <= share <= 1.0:
        raise ValueError("Offer tax belief outside [0,1]")
    current = (
        max(0.0, _finite(household.wage, "current gross wage")) * (1.0 - share)
        if household.has_work
        else max(0.0, _finite(economy.government.get_unemployment_benefit_level(), "announced benefit"))
    )
    row = {
        "tick": int(economy.current_tick),
        "household_id": household_id,
        "offer_id": offer_id,
        "coverage": "observed_accepted_offers_only",
        "gross_offer": offer,
        "estimated_net_offer": offer * (1.0 - share),
        "estimated_net_current": current,
        "estimated_net_gain": offer * (1.0 - share) - current,
    }
    rows = getattr(book, "net_offer_diagnostics", None)
    if rows is None:
        rows = []
        book.net_offer_diagnostics = rows
    rows.append(row)
    return row
