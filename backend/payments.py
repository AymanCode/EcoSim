"""Funded payment records for the income-first and income-late scenarios.

The book owns cash in clearing and paid income.  Housing owns direct rent cash,
and market adapters own physical supply; neither is a second cash release.
"""

from collections import defaultdict
from math import fsum, isfinite
from statistics import median as _median

MONEY_EPS = 1e-6


def _amount(value):
    if type(value) is float:
        if isfinite(value) and value >= 0.0:
            return value
        raise ValueError("payment amount must be finite and nonnegative")
    number = float(value)
    if not isfinite(number) or number < 0:
        raise ValueError("payment amount must be finite and nonnegative")
    return number


def proportional(due, available):
    """Stable bounded allocation of one funded pool across named claims."""
    ordered = sorted((key, _amount(value)) for key, value in due.items() if value > MONEY_EPS)
    if not ordered:
        return {}
    total = sum(value for _, value in ordered)
    avail = _amount(available)
    if avail > total:
        avail = total
    if total <= MONEY_EPS or avail <= MONEY_EPS:
        return {key: 0.0 for key, _ in ordered}
    allocated = {}
    left = avail
    last_idx = len(ordered) - 1
    for index, (key, value) in enumerate(ordered):
        if index != last_idx:
            raw = avail * value / total
            paid = value if value < left else left
            if raw < paid:
                paid = raw if raw > 0.0 else 0.0
            elif paid < 0.0:
                paid = 0.0
        else:
            paid = value if value < left else (left if left > 0.0 else 0.0)
        allocated[key] = paid
        left = left - paid
        if left < 0.0:
            left = 0.0
    return allocated


class PaymentBook:
    def __init__(self, economy, timing="income_first"):
        self.economy = economy
        self.timing = timing
        self.tick = int(getattr(economy, "current_tick", 0))
        self.receipts = defaultdict(lambda: {"units_sold": 0.0, "revenue": 0.0})
        self.purchases = defaultdict(dict)
        self.household_purchase_cost = defaultdict(lambda: defaultdict(float))
        self.clearing_payables = defaultdict(float)
        self.clearing_cash = 0.0
        self.rent_receipts = defaultdict(float)
        self.rent_detail = defaultdict(lambda: {"current": 0.0, "arrears": 0.0, "relief": 0.0})
        self.paid_income = defaultdict(lambda: {"gross": 0.0, "net": 0.0, "tax": 0.0, "benefit": 0.0, "ceo": 0.0, "ceo_tax": 0.0})
        self.late_income = defaultdict(float)
        self.wage_taxes = {}
        self.benefits = {}
        self.denied_benefits = 0.0
        self.food_credit_recipients = []
        self.food_credit_issued = self.food_credit_redeemed = 0.0
        self.food_credit_spent_by_household = defaultdict(float)
        self.current_due = {}
        self.current_paid_by_firm_worker = {}
        self.funded_ceo = defaultdict(float)
        self.funded_wages_by_firm = defaultdict(float)
        self.unpaid_employed = {}
        self.medical_funding_pending = defaultdict(float)
        self.household_due_index = {}
        self.income_settled = False
        self.benefits_settled = False
        self.funded_payroll_firms = set()
        self.public_program_pay = {}
        self.public_production_pay = {}
        # The book opens after the policy boundary and lasts for one week.
        # Avoid checking both controls and classifying every transaction in
        # an ordinary town without a food program.
        government = getattr(economy, "government", None)
        self.food_price_rules = (
            getattr(government, "food_price_ceiling", None) is not None
            or getattr(government, "public_grocer", None) is not None
        )

    def __getitem__(self, key):
        return getattr(self, key)

    def __setitem__(self, key, value):
        setattr(self, key, value)

    def settle_income(self, frozen_wages):
        """Reserve employer-funded gross in two passes, then post one population tax."""
        from founders import manager_pay_limit
        from owner_character import MANAGER_WAGES
        from shopkeepers import running_a_shop_is_work
        economy = self.economy
        state = economy.payment_state
        due_by_firm = defaultdict(dict)
        current_due_by_worker = defaultdict(float)
        for firm in economy.firms:
            for worker_id in firm.employees:
                amount = _amount(frozen_wages.get(worker_id, 0.0))
                if amount > MONEY_EPS:
                    due_by_firm[firm.firm_id][worker_id] = amount
                    current_due_by_worker[worker_id] += amount
        self.current_due = {fid: dict(due) for fid, due in due_by_firm.items()}
        payments = defaultdict(float)
        old_claims = state["wage_claims"]
        old_by_firm = defaultdict(dict)
        for (fid, hid), amount in old_claims.items():
            old_by_firm[fid][hid] = _amount(amount)
        current_payments = defaultdict(float)
        current_paid_records = {}
        firm_payment_totals = {}
        claim_updates = {}
        expansion_claim_updates = {}
        food_week = getattr(economy, "government_food_week", None)
        recovered_food_wages = 0.0
        funded_ceo = {}
        arrears_by_worker = defaultdict(float)
        for firm in economy.firms:
            fid = firm.firm_id
            available = max(0.0, firm.cash_balance)
            due = due_by_firm.get(fid, {})
            gap = fsum([*due.values(), -available]) if fid in self.funded_payroll_firms else None
            if gap is not None and gap > MONEY_EPS:
                raise ValueError("Pre-funded private payroll became unfunded before settlement")
            # Fully funded contracts require no proportional allocation, whose
            # multiply/divide roundoff can underpay otherwise affordable wages.
            fully_funded = gap is not None and gap <= 0.0
            program = self.public_program_pay.get(fid)
            if program is None:
                current = dict(due) if fully_funded else proportional(due, available)
            else:
                current = program.current.paid
                expansion_claim_updates[fid] = dict(program.expansion_remaining)
            current_total = fsum(current.values()) if fully_funded else sum(current.values())
            available = max(0.0, available - current_total)
            for hid, due in due_by_firm.get(fid, {}).items():
                paid = current.get(hid, 0.0)
                payments[hid] += paid
                current_payments[hid] += paid
                current_paid_records[(fid, hid)] = paid
                unpaid = due - paid
                if fid in self.funded_payroll_firms and unpaid > MONEY_EPS:
                    raise ValueError("Pre-funded private payroll became unfunded before settlement")
                if unpaid > MONEY_EPS:
                    claim_updates[(fid, hid)] = old_by_firm[fid].get(hid, 0.0) + unpaid
                    arrears_by_worker[hid] += unpaid
                    if program is not None and hid in program.current.expansion_workers:
                        tracked = expansion_claim_updates[fid]
                        tracked[hid] = tracked.get(hid, 0.0) + unpaid
            old = old_by_firm.get(fid, {})
            arrears_paid = proportional(old, available) if program is None else program.arrears
            old_total = sum(arrears_paid.values())
            if food_week and firm.good_category.lower() == "food":
                recovered_food_wages += old_total
            available = max(0.0, available - old_total)
            for hid, paid in arrears_paid.items():
                payments[hid] += paid
                remaining = old[hid] - paid + max(0.0, due_by_firm.get(fid, {}).get(hid, 0.0) - current.get(hid, 0.0))
                claim_updates[(fid, hid)] = remaining
                arrears_by_worker[hid] += old[hid] - paid
            firm_payment_totals[fid] = current_total + old_total
            self.funded_wages_by_firm[fid] = current_total + old_total
            firm.hired_manager_pay = 0.0
            if firm.ceo_household_id is not None and firm.employees and available > MONEY_EPS:
                actual_wages = firm.actual_wages
                default_offer = firm.wage_offer
                median = float(_median(actual_wages.get(hid, default_offer) for hid in firm.employees))
                funded = min(available, MANAGER_WAGES * median, manager_pay_limit(economy, firm, median))
                if funded > MONEY_EPS:
                    firm_payment_totals[fid] += funded
                    funded_ceo[fid] = (firm.ceo_household_id, funded)
                    if firm.has_hired_manager:
                        firm.hired_manager_pay = funded
        # A firm's exit transferred gross to a protected hold in the previous tick.
        for hid, gross in state["recovery_holds"].items():
            payments[hid] += gross
        # What a shop pays the person who runs it is taxed together with their wage.
        manager_gross = defaultdict(float)
        if running_a_shop_is_work(economy):
            for hid, funded in funded_ceo.values():
                manager_gross[hid] += funded
        snapshots = [{"household_id": hh.household_id,
                      "wage_income": payments[hh.household_id] + manager_gross.get(hh.household_id, 0.0)}
                     for hh in economy.households]
        tax_plan = economy.government.plan_taxes(snapshots, [])
        taxes = tax_plan["wage_taxes"]
        for hh in economy.households:
            gross, tax = payments[hh.household_id], _amount(taxes.get(hh.household_id, 0.0))
            if tax > gross + manager_gross.get(hh.household_id, 0.0) + MONEY_EPS:
                raise ValueError("wage withholding exceeds actual funded gross")
        # No payer or claim mutates until every household's withholding is valid.
        for firm in economy.firms:
            firm.cash_balance -= firm_payment_totals.get(firm.firm_id, 0.0)
        self.current_paid_by_firm_worker = dict(current_paid_records)
        for key, remaining in claim_updates.items():
            if remaining <= MONEY_EPS:
                old_claims.pop(key, None)
            else:
                old_claims[key] = remaining
        arrears_by_firm = defaultdict(float)
        for (fid, _), remaining in old_claims.items():
            arrears_by_firm[fid] += remaining
        for firm in economy.firms:
            firm.payment_wage_arrears = arrears_by_firm[firm.firm_id]
        for fid, claims in expansion_claim_updates.items():
            economy.firm_lookup[fid].public_grocer.expansion_claims = {
                hid: remaining for hid, remaining in claims.items()
                if remaining > MONEY_EPS and (fid, hid) in old_claims
            }
        if food_week:
            food_week["recovered_wages"] += recovered_food_wages + state.pop("food_recovery_holds", 0.0)
        else:
            state.pop("food_recovery_holds", None)
        state["recovery_holds"].clear()
        for fid, (hid, funded) in funded_ceo.items():
            self.funded_ceo[fid] = funded
            state["ceo_holds"][hid] = state["ceo_holds"].get(hid, 0.0) + funded
        is_income_first = self.timing == "income_first"
        unpaid_streaks = state["unpaid_streaks"]
        ceo_holds = state["ceo_holds"]
        paid_income = self.paid_income
        wage_taxes = self.wage_taxes
        late_income = self.late_income
        unpaid_employed = self.unpaid_employed
        has_mgr = bool(manager_gross)
        for hh in economy.households:
            hid = hh.household_id
            gross = payments[hid]
            tax = _amount(taxes.get(hid, 0.0))
            wage_taxes[hid] = tax
            if has_mgr and hid in manager_gross:
                on_wage = tax * gross / (gross + manager_gross[hid])
                ceo_tax = tax - on_wage
                ceo_holds[hid] -= ceo_tax
                tax = on_wage
            else:
                ceo_tax = 0.0
            net = gross - tax
            if net < 0.0:
                net = 0.0
            row = paid_income.get(hid)
            if row is None:
                paid_income[hid] = {"gross": gross, "net": net, "tax": tax, "benefit": 0.0, "ceo": 0.0, "ceo_tax": ceo_tax}
            else:
                row["gross"] = gross
                row["net"] = net
                row["tax"] = tax
                if ceo_tax:
                    row["ceo_tax"] = ceo_tax
            if is_income_first:
                hh.cash_balance += net
            else:
                late_income[hid] += net
            ledger = getattr(hh, "last_tick_ledger", None)
            if ledger is not None:
                if gross > 1e-12 or gross < -1e-12:
                    ledger["wage"] = ledger.get("wage", 0.0) + gross
                if tax > 1e-12 or tax < -1e-12:
                    ledger["taxes"] = ledger.get("taxes", 0.0) - tax
            else:
                hh.add_ledger_flow("wage", gross)
                hh.add_ledger_flow("taxes", -tax)
            hh.last_wage_income = gross
            hh.last_other_income = -tax
            shortfall = current_due_by_worker[hid] - current_payments[hid]
            if hh.employer_id is not None and shortfall > MONEY_EPS:
                streak = unpaid_streaks.get(hid, 0) + 1
                unpaid_streaks[hid] = streak
                unpaid_employed[hid] = {"shortfall": shortfall, "claim": arrears_by_worker[hid], "duration": streak}
            elif hid in unpaid_streaks:
                del unpaid_streaks[hid]
        withholding = sum(self.wage_taxes.values())
        economy.government.cash_balance += withholding
        state["restrictions"]["withholding"] += withholding
        self.income_settled = True

    def settle_benefits(self):
        if self.benefits_settled:
            return
        economy = self.economy
        ben_level = economy.government.get_unemployment_benefit_level()
        eligible = {
            h.household_id: ben_level
            for h in economy.households
            if h.employer_id is None and h.runs_firm_id is None
        }
        restrictions = economy.payment_state["restrictions"]
        allocation = proportional(eligible, restrictions["B"])
        gov = economy.government
        benefits = self.benefits
        paid_income = self.paid_income
        hh_lookup = economy.household_lookup
        is_income_first = self.timing == "income_first"
        late_income = self.late_income
        total_paid = 0.0
        for hid, paid in allocation.items():
            if paid <= 0.0:
                continue
            restrictions["B"] -= paid
            gov.cash_balance -= paid
            total_paid += paid
            benefits[hid] = paid
            paid_income[hid]["benefit"] += paid
            hh = hh_lookup[hid]
            hh.last_transfer_income = paid
            ledger = getattr(hh, "last_tick_ledger", None)
            if ledger is not None:
                if paid > 1e-12:
                    ledger["transfers"] = ledger.get("transfers", 0.0) + paid
            else:
                hh.add_ledger_flow("transfers", paid)
            if is_income_first:
                hh.cash_balance += paid
            else:
                late_income[hid] += paid
        denied = sum(eligible.values()) - total_paid
        self.denied_benefits = denied if denied > 0.0 else 0.0
        if self.food_credit_recipients:
            from food_credit import issue
            issue(self)
        self.benefits_settled = True

    def release_late_income(self):
        for hid, amount in self.late_income.items():
            self.economy.household_lookup[hid].cash_balance += amount
        self.late_income.clear()
        for hid, amount in list(self.economy.payment_state["ceo_holds"].items()):
            hh = self.economy.household_lookup.get(hid)
            if hh is not None:
                hh.cash_balance += amount
                tax = self.paid_income[hid]["ceo_tax"]
                hh.last_wage_income += amount + tax
                hh.add_ledger_flow("wage", amount + tax)
                if tax:
                    hh.last_other_income -= tax
                    hh.add_ledger_flow("taxes", -tax)
                self.paid_income[hid]["ceo"] += amount + tax
            del self.economy.payment_state["ceo_holds"][hid]

    def commit_sale(self, household, firm, qty, price, *, public_amount=0.0, bank_amount=0.0, kind="goods"):
        qty = _amount(qty)
        price = _amount(price)
        public_amount = _amount(public_amount) if public_amount != 0.0 else 0.0
        bank_amount = _amount(bank_amount) if bank_amount != 0.0 else 0.0
        economy = self.economy
        balances = economy.payment_state.get("food_credit")
        food_week = getattr(economy, "government_food_week", None)
        is_goods = kind == "goods"
        food_sale = (
            is_goods
            and (self.food_price_rules or food_week or balances)
            and firm.good_category.lower() == "food"
        )
        if self.food_price_rules and food_sale and price != economy._legal_food_price(firm, price):
            return False
        total = qty * price
        private = total - public_amount - bank_amount
        hid = household.household_id
        credit = 0.0
        if balances and food_sale:
            bal = balances.get(hid, 0.0)
            if bal > 0.0 and private > 0.0:
                credit = bal if bal < private else private
                private -= credit
        hh_cash = household.cash_balance
        cash_pos = hh_cash if hh_cash > 0.0 else 0.0
        if private < -MONEY_EPS or private > cash_pos + MONEY_EPS:
            return False
        if public_amount > 0.0:
            restriction = "care" if kind == "care" else "G"
            if public_amount > economy.payment_state["restrictions"].get(restriction, 0.0) + MONEY_EPS:
                return False
        if bank_amount > 0.0:
            if bank_amount > self.medical_funding_pending[hid] + MONEY_EPS:
                return False
            rem_med = self.medical_funding_pending[hid] - bank_amount
            self.medical_funding_pending[hid] = rem_med if rem_med > 0.0 else 0.0
        if private > 0.0:
            household.cash_balance = hh_cash - private
        if credit > 0.0:
            new_bal = balances[hid] - credit
            if new_bal == 0:
                del balances[hid]
            else:
                balances[hid] = new_bal
            self.food_credit_redeemed += credit
            self.food_credit_spent_by_household[hid] += credit
        not_care = kind != "care"
        if not_care and private > 0.0:
            if private > 1e-12:
                ledger = getattr(household, "last_tick_ledger", None)
                if ledger is not None:
                    ledger["goods"] = ledger.get("goods", 0.0) - private
                else:
                    household.add_ledger_flow("goods", -private)
            self.household_purchase_cost[hid][firm.good_name] += private
        if public_amount > 0.0:
            economy._payment_spend_restriction("care" if kind == "care" else "G", public_amount)
        fid = firm.firm_id
        self.clearing_cash += total
        self.clearing_payables[fid] += total
        rec = self.receipts[fid]
        rec["units_sold"] += qty
        rec["revenue"] += total
        if food_week and food_sale:
            food_week["receipts"] += total
            food_week["cash_paid"] += private if private > 0.0 else 0.0
            food_week["credit_redeemed"] += credit
            food_week["subsidy_paid"] += public_amount
            food_week["filled_units"] += qty
            economy.government_food_households[hid]["filled_units"] += qty
        if not_care:
            gname = firm.good_name
            hh_p = self.purchases[hid]
            prev = hh_p.get(gname)
            if prev is None:
                if qty:
                    hh_p[gname] = (qty, total / qty)
            else:
                before_qty, before_price = prev
                merged = before_qty + qty
                if merged:
                    hh_p[gname] = (merged, (before_qty * before_price + total) / merged)
        return True

    def release_firm_receipts(self, firm):
        amount = self.clearing_payables.pop(firm.firm_id, 0.0)
        if amount > self.clearing_cash + MONEY_EPS:
            raise ValueError("seller payable exceeds clearing cash")
        firm.cash_balance += amount
        self.clearing_cash -= amount
        return amount

    def record_rent(self, firm, amount, current=0.0, arrears=0.0, relief=0.0):
        amount = _amount(amount)
        if amount <= 0:
            return
        fid = firm.firm_id
        self.rent_receipts[fid] += amount
        self.rent_detail[fid]["current"] += _amount(current)
        self.rent_detail[fid]["arrears"] += _amount(arrears)
        self.rent_detail[fid]["relief"] += _amount(relief)
