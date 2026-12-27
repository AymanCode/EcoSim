"""Ephemeral Food evidence from the simulation's clearing and settlement phases."""

from starter_shops import is_public_grocer


def open_food_week(economy):
    economy.government_food_week = dict.fromkeys((
        "minimum_units", "consumed_units", "short_of_food", "checkout_cash", "checkout_credit",
        "requested_units", "affordable_orders_units", "filled_units", "unfilled_affordable_orders_units",
        "unsold_units", "receipts", "cash_paid", "credit_redeemed", "subsidy_paid", "private_exits",
        "private_units_sold", "private_receipts", "private_payroll", "private_payroll_paid",
        "recovered_wages", "ordinary_support", "expansion_support",
    ), 0.0)
    economy.government_food_week.update(dict.fromkeys((
        "lowest_ask", "public_target", "public_price", "public_planned_staff", "public_staff",
        "public_vacancies", "public_produced", "public_units_sold", "public_unsold", "public_receipts",
        "public_payroll", "public_payroll_paid", "public_shortfall_reason", "attempted_highest_price",
        "highest_price",
    )))
    economy.government_food_households = {
        h.household_id: dict.fromkeys((
            "minimum_units", "consumed_units", "checkout_cash", "checkout_credit", "requested_units",
            "filled_units", "unfilled_affordable_orders_units",
        ), 0.0) for h in economy.households
    }


def note_price(week, intended, posted):
    for key, price in (("attempted_highest_price", intended), ("highest_price", posted)):
        previous = week[key]
        week[key] = price if previous is None else max(previous, price)


def finish_food_week(economy, tick):
    week = economy.government_food_week
    book = economy.payment_book
    for household in economy.households:
        row = economy.government_food_households[household.household_id]
        minimum = household.min_food_per_tick
        consumed = household.food_consumed_this_tick
        row.update(minimum_units=minimum, consumed_units=consumed)
        week["minimum_units"] += minimum
        week["consumed_units"] += consumed
        week["short_of_food"] += int(consumed < minimum)

    for firm in economy.firms:
        if firm.good_category.lower() != "food":
            continue
        fid = firm.firm_id
        sale = book.receipts.get(fid, {})
        sold, receipts = sale.get("units_sold", 0.0), sale.get("revenue", 0.0)
        due = book.current_due.get(fid, {})
        payroll = sum(due.values())
        paid = sum(book.current_paid_by_firm_worker.get((fid, hid), 0.0) for hid in due)
        if is_public_grocer(economy, firm):
            week.update(public_staff=len(firm.employees), public_produced=firm.last_units_produced,
                        public_units_sold=sold, public_unsold=firm.inventory_units,
                        public_receipts=receipts, public_payroll=payroll, public_payroll_paid=paid)
            plan = tick.firm_production_plans[fid]
            staff = len(firm.employees)
            hires = plan["planned_hires_count"]
            matched = len(tick.firm_labor_outcomes[fid].get("hired_households_ids", ()))
            week["public_vacancies"] = hires
            week["public_planned_staff"] = plan["public_desired_staff"]
            target = week["public_target"]
            if target is not None and firm.last_units_produced < target - 1e-6:
                if not staff:
                    reason = "funding" if plan.get("public_hiring_limited") else "no_workers"
                elif paid < payroll - 1e-6 or plan.get("public_hiring_limited"):
                    reason = "funding"
                elif firm.production_capacity_units < target:
                    reason = "installed_capacity"
                elif hires > matched:
                    reason = "unfilled_vacancies"
                else:
                    reason = "labor_capacity"
                week["public_shortfall_reason"] = reason
        elif not firm.is_baseline:
            week["private_units_sold"] += sold
            week["private_receipts"] += receipts
            week["private_payroll"] += payroll
            week["private_payroll_paid"] += paid
