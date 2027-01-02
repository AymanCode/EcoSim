"""Funded sector settlement for the named PS3 payment scenarios.

This module owns physical delivery and tenancy/visit state.  PaymentBook owns
cash and seller payables, and is deliberately never asked to infer supply.
"""

from __future__ import annotations

import math
from collections import defaultdict

from config import CONFIG, get_config
from household_banking import everyday_banking, money_in_reach
from household_liquidity import accessible_liquidity
from food_credit import goods_quotes
from payments import MONEY_EPS, PaymentBook
from utils.category_utils import get_good_category

_ORIGINAL_COMMIT_SALE = PaymentBook.commit_sale

EPS = 1e-6
# Unpaid rent is a debt from one cent up. The 1e-9 absorbs float noise: 10.00 - 9.99
# comes out just under 0.01 but is a whole cent.
RENT_DEBT_MIN = 0.01 - 1e-9
# Gruen, Corsten and Bharadwaj (2002), Retail Out-of-Stocks: 31% buy
# elsewhere, 26% switch brands, and 19% substitute within a brand. EcoSim
# represents all three as switching seller and applies that proxy to Services.
SERVICE_STOCKOUT_SUBSTITUTION_SHARE = 0.76


def _category(firm):
    return (firm.good_category or "").lower()


def _spendable(household):
    return max(0.0, float(household.cash_balance))


def _goods_subsidy_available(economy):
    return max(0.0, min(
        float(getattr(economy, "sector_subsidy_remaining_this_tick", 0.0)),
        float(economy.payment_state["restrictions"].get("G", 0.0)),
    ))


def _private_quantity(price, planned, cash):
    """The zero-subsidy affordability bound, including the free-price case."""
    limit = max(0.0, float(planned))
    if limit <= EPS or price <= EPS:
        return limit
    return min(limit, max(0.0, float(cash)) / price)


def _sale_quantity(price, planned, available, cash, share, subsidy):
    """Largest continuous sale that both payers can actually cover."""
    limit = max(0.0, min(float(planned), float(available)))
    if limit <= EPS or price <= EPS:
        return limit
    share = max(0.0, min(1.0, float(share)))
    subsidy = max(0.0, float(subsidy))
    cash = max(0.0, float(cash))
    if share >= 1.0 - EPS:
        return min(limit, (cash + subsidy) / price)
    before_cap = (cash / (price * (1.0 - share)))
    if before_cap * share * price <= subsidy + EPS:
        return min(limit, before_cap)
    return min(limit, (cash + subsidy) / price)


class PaymentGoodsMarket:
    """One immutable plan and price/supply book shared by both goods passes."""

    def __init__(self, economy, plans, firms):
        self.economy = economy
        self.food_credit = economy.payment_state.get("food_credit", {})
        self.firms = [f for f in firms if _category(f) not in {"housing", "healthcare"}]
        self.by_id = {f.firm_id: f for f in self.firms}
        self.by_good = defaultdict(list)
        self.categories = {f.firm_id: _category(f) for f in self.firms}
        self.good_names = {f.firm_id: f.good_name for f in self.firms}
        self.is_food = {fid: (cat == "food") for fid, cat in self.categories.items()}
        self.is_services = {fid: (cat == "services") for fid, cat in self.categories.items()}
        self.service_firms = [f for f in self.firms if self.is_services[f.firm_id]]
        eff_q_fn = getattr(economy, "_effective_firm_quality", None)
        self.effective_qualities = (
            {f.firm_id: eff_q_fn(f) for f in self.service_firms} if eff_q_fn is not None else None
        )
        self.food_good_names = {f.good_name for f in self.firms if self.is_food[f.firm_id]}
        self._in_stock_services = None
        subsidy_target = str(economy.government.sector_subsidy_target or "").lower()
        subsidy_rate = float(economy.government._sector_subsidy_rate or 0.0)
        self.subsidy_shares = {f.firm_id: subsidy_rate if subsidy_target == self.categories[f.firm_id] else 0.0
                               for f in self.firms}
        self.has_any_subsidy = subsidy_rate > 0.0 and any(s > 0.0 for s in self.subsidy_shares.values())
        self.target_cache = {f.firm_id: (f,) for f in self.firms}
        self.remaining = {}
        self.prices = {}
        self.desired = {hid: dict(plan.get("planned_purchases", {})) for hid, plan in plans.items()}
        self.accepted = defaultdict(lambda: defaultdict(float))
        # Largest cumulative fundable quote needing feedback, across both
        # passes. Fully served quotes need no additional per-order record.
        self.considered = defaultdict(lambda: defaultdict(float))
        self.substituted_source_units = {}
        self.paid_inbound_units = defaultdict(float)
        self.services_outbound_matches = defaultdict(float)
        self.purchases = economy.payment_book.purchases
        self.sales = economy.payment_book.receipts
        self.combined_services_units = defaultdict(float)
        self._first_done = False
        self._second_done = False
        self._finished = False
        for firm in self.firms:
            available = max(0.0, float(economy._estimated_firm_market_supply(firm, current_tick_capacity=True)))
            effective = max(0.0, float(economy._effective_market_price(firm, available)))
            if self.is_services[firm.firm_id] and effective > firm.price:
                firm.price = effective
            self.remaining[firm.firm_id] = available
            self.prices[firm.firm_id] = effective
            self.by_good[firm.good_name].append(firm)
        for gname, entries in self.by_good.items():
            entries.sort(key=lambda f: (self.prices[f.firm_id], f.firm_id))
            self.target_cache[gname] = entries
        firms_list = self.firms
        self._fids_list = [f.firm_id for f in firms_list]
        self._fid_to_slot = {fid: i for i, fid in enumerate(self._fids_list)}
        self._is_food_list = [self.is_food[fid] for fid in self._fids_list]
        self._is_svc_list = [self.is_services[fid] for fid in self._fids_list]
        self._gname_list = [f.good_name for f in firms_list]
        self._unique_good_names = len(self.by_good) == len(firms_list)
        self.food_week = getattr(economy, "government_food_week", None)
        if self.food_week:
            self.observe_food_checkout()

    def observe_food_checkout(self):
        food = [f for f in self.firms if self.categories[f.firm_id] == "food"]
        self.food_week["lowest_ask"] = min((self.prices[f.firm_id] for f in food), default=None)
        for f in food:
            if f.is_baseline and self.economy.government.is_baseline_firm(f.firm_id):
                self.food_week["public_price"] = self.prices[f.firm_id]
        for hh in self.economy.households:
            hid = hh.household_id
            requested = 0.0
            for target, units in self.desired.get(hid, {}).items():
                firms = self._targets(target)
                if firms and self.categories[firms[0].firm_id] == "food":
                    requested += max(0.0, float(units))
            cash, credit = _spendable(hh), self.food_credit.get(hid, 0.0)
            row = self.economy.government_food_households[hid]
            row.update(checkout_cash=cash, checkout_credit=credit, requested_units=requested)
            self.food_week["checkout_cash"] += cash
            self.food_week["checkout_credit"] += credit
            self.food_week["requested_units"] += requested

    def _targets(self, target):
        cached = self.target_cache.get(target)
        if cached is not None:
            return cached
        if isinstance(target, int) or getattr(type(target), "__module__", "").startswith("numpy"):
            firm = self.by_id.get(int(target))
            result = (firm,) if firm is not None else ()
        else:
            result = self.by_good.get(target, ())
        self.target_cache[target] = result
        return result

    def _buy(self, household, target, wanted):
        bought = 0.0
        hid = household.household_id
        targets = self._targets(target)
        for firm in targets:
            if bought >= wanted - EPS:
                break
            fid = firm.firm_id
            price = self.prices[fid]
            stock = self.remaining[fid]
            share = self.subsidy_shares[fid]
            funds = _spendable(household)
            if self.categories[fid] == "food":
                funds += self.food_credit.get(hid, 0.0)
            # Affordability bounds the attempted order BEFORE the stock test,
            # so an empty seller sees only quantities this buyer could fund.
            if share == 0.0:
                fundable = _private_quantity(price, wanted - bought, funds)
                free_subsidy = 0.0
            else:
                free_subsidy = _goods_subsidy_available(self.economy)
                fundable = _sale_quantity(price, wanted - bought, wanted - bought,
                                          funds, share, free_subsidy)
            if fundable <= EPS:
                continue
            qty = min(stock, fundable)
            if qty <= EPS or qty < fundable:
                self.considered[hid][target] = max(
                    self.considered[hid][target], self.accepted[hid][target] + bought + fundable,
                )
            if qty <= EPS:
                continue
            if not self._commit_goods_sale(household, firm, qty, free_subsidy):
                self.considered[hid][target] = max(
                    self.considered[hid][target], self.accepted[hid][target] + bought + fundable,
                )
                continue
            bought += qty
        self.accepted[hid][target] += bought
        if (
            len(targets) == 1 and target == targets[0].firm_id
            and self.categories[target] == "services" and self.prices[target] > EPS
            and self.remaining[target] <= EPS
            and getattr(self.economy, "payment_sequence", None) == "income_first"
            and not getattr(self.economy, "in_warmup", True)
        ):
            order = (hid, target)
            shortage = self.considered.get(hid, {}).get(target, 0.0) - self.accepted[hid][target]
            if shortage > EPS and order not in self.substituted_source_units:
                matched, delivered = self._reroute_service_stockout(household, targets[0], shortage)
                self.substituted_source_units[order] = matched
                self.accepted[hid][target] += matched
                bought += delivered
        return bought

    def _commit_goods_sale(self, household, firm, qty, subsidy):
        fid = firm.firm_id
        price = self.prices[fid]
        share = self.subsidy_shares[fid]
        public = min(max(0.0, share) * price * qty, subsidy) if share else 0.0
        if not self.economy.payment_book.commit_sale(household, firm, qty, price, public_amount=public):
            return False
        new_rem = self.remaining[fid] - qty
        self.remaining[fid] = new_rem
        if self.is_services[fid]:
            household.services_consumed_this_tick += qty
            self.combined_services_units[fid] += qty
            if self._in_stock_services is not None and new_rem <= EPS:
                self._in_stock_services.discard(fid)
        else:
            inv = firm.inventory_units - qty
            firm.inventory_units = inv if inv > 0.0 else 0.0
            gname = firm.good_name
            household.goods_inventory[gname] = household.goods_inventory.get(gname, 0.0) + qty
        return True

    def _get_in_stock_services(self):
        in_stock = self._in_stock_services
        if in_stock is None:
            rem = self.remaining
            in_stock = {f.firm_id for f in self.service_firms if rem[f.firm_id] > EPS}
            self._in_stock_services = in_stock
        return in_stock

    def _reroute_service_stockout(self, household, origin, shortage):
        """Fill the original order elsewhere, measuring its match in source-price units."""
        in_stock = self._get_in_stock_services()
        if not in_stock:
            return 0.0, 0.0
        origin_id = origin.firm_id
        if len(in_stock) == 1 and origin_id in in_stock:
            return 0.0, 0.0
        raw_pool = household.awareness_pool.get("services")
        by_id = self.by_id
        prices = self.prices
        remaining = self.remaining
        if raw_pool:
            # Fast path: only check known pool firms against live in-stock set.
            if len(raw_pool) <= len(in_stock):
                seen = set()
                alternatives = []
                for fid in raw_pool:
                    if fid != origin_id and fid in in_stock and fid not in seen:
                        seen.add(fid)
                        alternatives.append(by_id[fid])
            else:
                pool_set = set(raw_pool)
                alternatives = [by_id[fid] for fid in in_stock if fid != origin_id and fid in pool_set]
            if not alternatives:
                return 0.0, 0.0
            origin_price = prices[origin_id]
            if len(alternatives) > 1:
                ps = household.price_sensitivity / origin_price
                ql = household.quality_lavishness
                eff_q = self.effective_qualities
                if eff_q is None:
                    eff_q = {f.firm_id: self.economy._effective_firm_quality(f) for f in self.service_firms}
                    self.effective_qualities = eff_q
                alternatives.sort(key=lambda firm: (
                    ps * prices[firm.firm_id] - ql * eff_q[firm.firm_id],
                    firm.firm_id,
                ))
        else:
            alternatives = [by_id[fid] for fid in in_stock if fid != origin_id]
            if not alternatives:
                return 0.0, 0.0
            origin_price = prices[origin_id]
            if len(alternatives) > 1:
                alternatives.sort(key=lambda firm: (prices[firm.firm_id], firm.firm_id))

        remaining_budget = SERVICE_STOCKOUT_SUBSTITUTION_SHARE * shortage * origin_price
        subsidy_shares = self.subsidy_shares
        has_subsidy = self.has_any_subsidy
        matched = delivered = 0.0
        for firm in alternatives:
            still_needed = shortage - matched
            if still_needed <= EPS:
                break
            fid = firm.firm_id
            price = prices[fid]
            need_cost = still_needed * origin_price
            quote = remaining_budget if remaining_budget < need_cost else need_cost
            wanted = quote / price if price > 0.0 else still_needed
            share = subsidy_shares[fid] if has_subsidy else 0.0
            subsidy = _goods_subsidy_available(self.economy) if share else 0.0
            hh_cash = household.cash_balance
            cash_pos = hh_cash if hh_cash > 0.0 else 0.0
            stock = remaining[fid]
            if share == 0.0:
                limit = wanted if wanted < stock else stock
                if limit <= EPS or price <= EPS:
                    qty = limit if limit > 0.0 else 0.0
                else:
                    q_c = cash_pos / price
                    qty = limit if limit < q_c else q_c
            else:
                qty = _sale_quantity(price, wanted, stock, cash_pos, share, subsidy)
            if qty <= EPS or not self._commit_goods_sale(household, firm, qty, subsidy):
                continue
            delivered += qty
            if price > 0.0:
                spent = qty * price
                rem_b = remaining_budget - spent
                remaining_budget = rem_b if rem_b > 0.0 else 0.0
                matched += spent / origin_price
                self.paid_inbound_units[fid] += qty
            else:
                matched += qty
        return matched, delivered

    def _can_use_fast_pass(self):
        book = self.economy.payment_book
        return (
            not self.has_any_subsidy
            and not self.food_credit
            and not book.food_price_rules
            and not self.food_week
            and type(book).commit_sale is _ORIGINAL_COMMIT_SALE
            and hasattr(self.economy, "current_tick_unmet_demand_by_firm")
        )

    def _fast_first_pass(self):
        economy = self.economy
        hh_lookup = economy.household_lookup
        book = economy.payment_book
        firms = self.firms
        n_firms = len(firms)
        fids_list = self._fids_list
        fid_to_slot = self._fid_to_slot
        is_food_list = self._is_food_list
        gname_list = self._gname_list
        unique_goods = self._unique_good_names
        prices_map = self.prices
        remaining_map = self.remaining
        prices_list = [prices_map[fid] for fid in fids_list]
        rem_list = [remaining_map[fid] for fid in fids_list]
        receipts = book.receipts
        payables = book.clearing_payables
        units_list = [receipts[fid]["units_sold"] if fid in receipts else 0.0 for fid in fids_list]
        rev_list = [receipts[fid]["revenue"] if fid in receipts else 0.0 for fid in fids_list]
        pay_list = [payables[fid] if fid in payables else 0.0 for fid in fids_list]
        clearing_cash = book.clearing_cash
        accepted = self.accepted
        considered = self.considered
        purchases = self.purchases
        hh_cost_all = book.household_purchase_cost
        food_good_names = self.food_good_names
        eps = EPS
        money_eps = MONEY_EPS
        min_food_price = min((prices_list[s] for s in range(n_firms) if is_food_list[s]), default=0.0)
        food_zero_cash_cutoff = eps * min_food_price if min_food_price > eps else -1.0

        for hid, targets in self.desired.items():
            if not targets or hid not in hh_lookup:
                continue
            household = hh_lookup[hid]
            cash = household.cash_balance
            if cash <= food_zero_cash_cutoff:
                continue
            hh_inv = household.goods_inventory
            if hh_inv:
                pantry = 0.0
                for good, qty in hh_inv.items():
                    if good in food_good_names or get_good_category(good) == "food":
                        pantry += qty
                need = household.min_food_per_tick - pantry
            else:
                need = household.min_food_per_tick
            if need <= eps:
                continue

            hh_ledger = household.last_tick_ledger
            hh_goods_ledger = hh_ledger["goods"] if "goods" in hh_ledger else 0.0
            hh_goods_dirty = False
            hh_acc = None
            hh_c_dict = None
            hh_purchases = None
            hh_costs = None
            fresh_hh = unique_goods and (hid not in purchases) and (hid not in hh_cost_all)

            for target, wanted in targets.items():
                if need <= eps or cash <= food_zero_cash_cutoff:
                    break
                if type(target) is int:
                    if target not in fid_to_slot:
                        continue
                    slot = fid_to_slot[target]
                    if not is_food_list[slot]:
                        continue
                    order_qty = wanted if wanted < need else need
                    if order_qty <= eps:
                        continue
                    price = prices_list[slot]
                    stock = rem_list[slot]
                    if price <= eps:
                        fundable = order_qty
                    else:
                        cash_pos = cash if cash > 0.0 else 0.0
                        q_c = cash_pos / price
                        fundable = order_qty if order_qty <= q_c else q_c
                    if fundable <= eps:
                        continue
                    qty = stock if stock < fundable else fundable
                    if qty <= eps or qty < fundable:
                        if hh_c_dict is None:
                            hh_c_dict = considered[hid]
                        prev_acc = hh_acc[target] if (hh_acc is not None and target in hh_acc) else 0.0
                        cand = prev_acc + fundable
                        if cand > hh_c_dict[target]:
                            hh_c_dict[target] = cand
                    if qty <= eps:
                        continue
                    total = qty * price
                    cash_pos = cash if cash > 0.0 else 0.0
                    if total > cash_pos + money_eps:
                        if hh_c_dict is None:
                            hh_c_dict = considered[hid]
                        prev_acc = hh_acc[target] if (hh_acc is not None and target in hh_acc) else 0.0
                        cand = prev_acc + fundable
                        if cand > hh_c_dict[target]:
                            hh_c_dict[target] = cand
                        continue
                    gname = gname_list[slot]
                    if total > 0.0:
                        cash -= total
                        if total > 1e-12:
                            hh_goods_ledger -= total
                            hh_goods_dirty = True
                        if hh_costs is None:
                            hh_costs = hh_cost_all[hid]
                        if fresh_hh:
                            hh_costs[gname] = total
                        elif gname in hh_costs:
                            hh_costs[gname] += total
                        else:
                            hh_costs[gname] = total
                    clearing_cash += total
                    units_list[slot] += qty
                    rev_list[slot] += total
                    pay_list[slot] += total
                    rem_list[slot] = stock - qty
                    firm = firms[slot]
                    inv = firm.inventory_units - qty
                    firm.inventory_units = inv if inv > 0.0 else 0.0
                    if gname in hh_inv:
                        hh_inv[gname] += qty
                    else:
                        hh_inv[gname] = qty
                    if hh_purchases is None:
                        hh_purchases = purchases[hid]
                    if fresh_hh:
                        hh_purchases[gname] = (qty, total / qty)
                    elif gname in hh_purchases:
                        pq, pp = hh_purchases[gname]
                        mq = pq + qty
                        if mq:
                            hh_purchases[gname] = (mq, (pq * pp + total) / mq)
                    else:
                        hh_purchases[gname] = (qty, total / qty)
                    if hh_acc is None:
                        hh_acc = accepted[hid]
                    if fresh_hh:
                        hh_acc[target] = qty
                    else:
                        hh_acc[target] += qty
                    need -= qty
                else:
                    # Fallback for string good-name or np.integer targets
                    fresh_hh = False
                    household.cash_balance = cash
                    if hh_goods_dirty:
                        hh_ledger["goods"] = hh_goods_ledger
                        hh_goods_dirty = False
                    book.clearing_cash = clearing_cash
                    for s in range(n_firms):
                        fid_s = fids_list[s]
                        remaining_map[fid_s] = rem_list[s]
                        u_s, r_s, p_s = units_list[s], rev_list[s], pay_list[s]
                        if u_s or r_s or p_s:
                            rec = receipts[fid_s]
                            rec["units_sold"] = u_s
                            rec["revenue"] = r_s
                            payables[fid_s] = p_s
                    candidates = self._targets(target)
                    if not candidates or not self.is_food[candidates[0].firm_id]:
                        continue
                    order_qty = wanted if wanted > 0.0 else 0.0
                    if need < order_qty:
                        order_qty = need
                    bought = self._buy(household, target, order_qty)
                    cash = household.cash_balance
                    hh_goods_ledger = hh_ledger["goods"] if "goods" in hh_ledger else 0.0
                    clearing_cash = book.clearing_cash
                    for s in range(n_firms):
                        fid_s = fids_list[s]
                        rem_list[s] = remaining_map[fid_s]
                        if fid_s in receipts:
                            rec = receipts[fid_s]
                            units_list[s] = rec["units_sold"]
                            rev_list[s] = rec["revenue"]
                        if fid_s in payables:
                            pay_list[s] = payables[fid_s]
                    need -= bought

            household.cash_balance = cash
            if hh_goods_dirty:
                hh_ledger["goods"] = hh_goods_ledger

        book.clearing_cash = clearing_cash
        for s in range(n_firms):
            fid_s = fids_list[s]
            remaining_map[fid_s] = rem_list[s]
            u_s, r_s, p_s = units_list[s], rev_list[s], pay_list[s]
            if u_s or r_s or p_s:
                rec = receipts[fid_s]
                rec["units_sold"] = u_s
                rec["revenue"] = r_s
                payables[fid_s] = p_s

    def _fast_second_pass(self):
        economy = self.economy
        hh_lookup = economy.household_lookup
        book = economy.payment_book
        firms = self.firms
        n_firms = len(firms)
        fids_list = self._fids_list
        fid_to_slot = self._fid_to_slot
        is_svc_list = self._is_svc_list
        gname_list = self._gname_list
        unique_goods = self._unique_good_names
        prices_map = self.prices
        remaining_map = self.remaining
        prices_list = [prices_map[fid] for fid in fids_list]
        rem_list = [remaining_map[fid] for fid in fids_list]
        receipts = book.receipts
        payables = book.clearing_payables
        combined_svc = self.combined_services_units
        units_list = [receipts[fid]["units_sold"] if fid in receipts else 0.0 for fid in fids_list]
        rev_list = [receipts[fid]["revenue"] if fid in receipts else 0.0 for fid in fids_list]
        pay_list = [payables[fid] if fid in payables else 0.0 for fid in fids_list]
        svc_list = [combined_svc[fid] if fid in combined_svc else 0.0 for fid in fids_list]
        clearing_cash = book.clearing_cash
        accepted = self.accepted
        considered = self.considered
        purchases = self.purchases
        hh_cost_all = book.household_purchase_cost
        substituted = self.substituted_source_units
        paid_inbound = self.paid_inbound_units
        eps = EPS
        money_eps = MONEY_EPS
        in_stock_flag = [is_svc_list[s] and rem_list[s] > eps for s in range(n_firms)]
        in_stock_count = sum(in_stock_flag)
        all_svc_slots = [s for s in range(n_firms) if is_svc_list[s]]
        can_reroute = (
            getattr(economy, "payment_sequence", None) == "income_first"
            and not getattr(economy, "in_warmup", True)
        )
        eff_q = self.effective_qualities
        if can_reroute and eff_q is None:
            eff_q = {f.firm_id: economy._effective_firm_quality(f) for f in self.service_firms}
            self.effective_qualities = eff_q
        eff_q_list = [eff_q.get(fid, 0.0) if eff_q else 0.0 for fid in fids_list]
        sub_share = SERVICE_STOCKOUT_SUBSTITUTION_SHARE
        min_price = min(prices_list) if prices_list else 0.0
        zero_cash_cutoff = eps * min_price if min_price > eps else -1.0
        has_pre_considered_svc = False
        if can_reroute and considered:
            for c_dict in considered.values():
                for c_target in c_dict:
                    if type(c_target) is int and c_target in fid_to_slot and is_svc_list[fid_to_slot[c_target]]:
                        has_pre_considered_svc = True
                        break
                if has_pre_considered_svc:
                    break
        can_early_break_cash = zero_cash_cutoff >= 0.0 and not has_pre_considered_svc

        for hid, targets in self.desired.items():
            if not targets or hid not in hh_lookup:
                continue
            household = hh_lookup[hid]
            cash = household.cash_balance
            if can_early_break_cash and cash <= zero_cash_cutoff:
                continue
            hh_ledger = household.last_tick_ledger
            hh_goods_ledger = hh_ledger["goods"] if "goods" in hh_ledger else 0.0
            hh_goods_dirty = False
            hh_svc_consumed = household.services_consumed_this_tick
            hh_svc_dirty = False
            hh_acc = accepted[hid] if hid in accepted else None
            hh_c_dict = considered[hid] if hid in considered else None
            hh_purchases = purchases[hid] if hid in purchases else None
            hh_costs = hh_cost_all[hid] if hid in hh_cost_all else None
            hh_inv = household.goods_inventory
            # Lazily resolved per-household in-stock service awareness slots for stockout rerouting.
            hh_in_stock_pool = None
            pool_svc_loaded = False
            hh_has_pool = False
            hh_rerouted = False

            for target, wanted in targets.items():
                if can_early_break_cash and cash <= zero_cash_cutoff:
                    break
                prev_acc = hh_acc[target] if (hh_acc is not None and target in hh_acc) else 0.0
                remainder = wanted - prev_acc
                if remainder <= eps:
                    continue
                if type(target) is int:
                    if target not in fid_to_slot:
                        continue
                    slot = fid_to_slot[target]
                    price = prices_list[slot]
                    stock = rem_list[slot]
                    if price <= eps:
                        fundable = remainder
                    else:
                        cash_pos = cash if cash > 0.0 else 0.0
                        q_c = cash_pos / price
                        fundable = remainder if remainder <= q_c else q_c
                    bought = 0.0
                    is_svc = is_svc_list[slot]
                    if fundable > eps:
                        qty = stock if stock < fundable else fundable
                        if qty <= eps or qty < fundable:
                            if hh_c_dict is None:
                                hh_c_dict = considered[hid]
                            cand = prev_acc + fundable
                            if cand > hh_c_dict[target]:
                                hh_c_dict[target] = cand
                        if qty > eps:
                            total = qty * price
                            cash_pos = cash if cash > 0.0 else 0.0
                            if total <= cash_pos + money_eps:
                                gname = gname_list[slot]
                                direct_write = unique_goods and (prev_acc == 0.0) and (not hh_rerouted)
                                if total > 0.0:
                                    cash -= total
                                    if total > 1e-12:
                                        hh_goods_ledger -= total
                                        hh_goods_dirty = True
                                    if hh_costs is None:
                                        hh_costs = hh_cost_all[hid]
                                    if direct_write or gname not in hh_costs:
                                        hh_costs[gname] = total
                                    else:
                                        hh_costs[gname] += total
                                clearing_cash += total
                                units_list[slot] += qty
                                rev_list[slot] += total
                                pay_list[slot] += total
                                new_stock = stock - qty
                                rem_list[slot] = new_stock
                                if is_svc:
                                    hh_svc_consumed += qty
                                    hh_svc_dirty = True
                                    svc_list[slot] += qty
                                    if new_stock <= eps and in_stock_flag[slot]:
                                        in_stock_flag[slot] = False
                                        in_stock_count -= 1
                                else:
                                    firm = firms[slot]
                                    inv = firm.inventory_units - qty
                                    firm.inventory_units = inv if inv > 0.0 else 0.0
                                    if gname in hh_inv:
                                        hh_inv[gname] += qty
                                    else:
                                        hh_inv[gname] = qty
                                if hh_purchases is None:
                                    hh_purchases = purchases[hid]
                                if direct_write or gname not in hh_purchases:
                                    hh_purchases[gname] = (qty, total / qty)
                                else:
                                    pq, pp = hh_purchases[gname]
                                    mq = pq + qty
                                    if mq:
                                        hh_purchases[gname] = (mq, (pq * pp + total) / mq)
                                bought = qty
                            else:
                                if hh_c_dict is None:
                                    hh_c_dict = considered[hid]
                                cand = prev_acc + fundable
                                if cand > hh_c_dict[target]:
                                    hh_c_dict[target] = cand
                    new_acc = prev_acc + bought
                    if bought > 0.0:
                        if hh_acc is None:
                            hh_acc = accepted[hid]
                        hh_acc[target] = new_acc
                    if (
                        can_reroute
                        and is_svc
                        and price > eps
                        and rem_list[slot] <= eps
                        and in_stock_count > 0
                        and hh_c_dict is not None
                    ):
                        shortage = (hh_c_dict[target] if target in hh_c_dict else 0.0) - new_acc
                        if shortage > eps:
                            order = (hid, target)
                            if order not in substituted:
                                if not pool_svc_loaded:
                                    pool_svc_loaded = True
                                    raw_pool = household.awareness_pool.get("services")
                                    if raw_pool:
                                        hh_has_pool = True
                                        seen_s = set()
                                        p_slots = []
                                        for afid in raw_pool:
                                            if afid in fid_to_slot:
                                                aslot = fid_to_slot[afid]
                                                if is_svc_list[aslot] and in_stock_flag[aslot] and aslot not in seen_s:
                                                    seen_s.add(aslot)
                                                    p_slots.append(aslot)
                                        hh_in_stock_pool = p_slots
                                if hh_has_pool:
                                    if not hh_in_stock_pool:
                                        substituted[order] = 0.0
                                        continue
                                    ps = household.price_sensitivity / price
                                    ql = household.quality_lavishness
                                    cand_alts = []
                                    alive_pool = []
                                    for s in hh_in_stock_pool:
                                        if in_stock_flag[s]:
                                            alive_pool.append(s)
                                            if s != slot:
                                                cand_alts.append((ps * prices_list[s] - ql * eff_q_list[s], fids_list[s], s))
                                    hh_in_stock_pool = alive_pool
                                else:
                                    cand_alts = [
                                        (prices_list[s], fids_list[s], s)
                                        for s in all_svc_slots
                                        if s != slot and in_stock_flag[s]
                                    ]

                                n_alts = len(cand_alts)
                                if n_alts == 0:
                                    substituted[order] = 0.0
                                else:
                                    if n_alts > 1:
                                        cand_alts.sort()
                                    remaining_budget = sub_share * shortage * price
                                    matched = 0.0
                                    for _, a_fid, a_slot in cand_alts:
                                        still_needed = shortage - matched
                                        if still_needed <= eps:
                                            break
                                        a_price = prices_list[a_slot]
                                        need_cost = still_needed * price
                                        quote = remaining_budget if remaining_budget < need_cost else need_cost
                                        wanted_a = quote / a_price if a_price > 0.0 else still_needed
                                        a_stock = rem_list[a_slot]
                                        limit_a = wanted_a if wanted_a < a_stock else a_stock
                                        if limit_a <= eps:
                                            continue
                                        if a_price <= eps:
                                            qty_a = limit_a
                                        else:
                                            cash_pos = cash if cash > 0.0 else 0.0
                                            q_ca = cash_pos / a_price
                                            qty_a = limit_a if limit_a < q_ca else q_ca
                                        if qty_a <= eps:
                                            continue
                                        total_a = qty_a * a_price
                                        cash_pos = cash if cash > 0.0 else 0.0
                                        if total_a > cash_pos + money_eps:
                                            continue
                                        a_gname = gname_list[a_slot]
                                        if total_a > 0.0:
                                            cash -= total_a
                                            if total_a > 1e-12:
                                                hh_goods_ledger -= total_a
                                                hh_goods_dirty = True
                                            if hh_costs is None:
                                                hh_costs = hh_cost_all[hid]
                                            if a_gname in hh_costs:
                                                hh_costs[a_gname] += total_a
                                            else:
                                                hh_costs[a_gname] = total_a
                                        clearing_cash += total_a
                                        units_list[a_slot] += qty_a
                                        rev_list[a_slot] += total_a
                                        pay_list[a_slot] += total_a
                                        new_a_stock = a_stock - qty_a
                                        rem_list[a_slot] = new_a_stock
                                        hh_svc_consumed += qty_a
                                        hh_svc_dirty = True
                                        svc_list[a_slot] += qty_a
                                        if new_a_stock <= eps and in_stock_flag[a_slot]:
                                            in_stock_flag[a_slot] = False
                                            in_stock_count -= 1
                                        if hh_purchases is None:
                                            hh_purchases = purchases[hid]
                                        if a_gname in hh_purchases:
                                            pq, pp = hh_purchases[a_gname]
                                            mq = pq + qty_a
                                            if mq:
                                                hh_purchases[a_gname] = (mq, (pq * pp + total_a) / mq)
                                        else:
                                            hh_purchases[a_gname] = (qty_a, total_a / qty_a)
                                        hh_rerouted = True
                                        if a_price > 0.0:
                                            rem_b = remaining_budget - total_a
                                            remaining_budget = rem_b if rem_b > 0.0 else 0.0
                                            matched += total_a / price
                                            paid_inbound[a_fid] += qty_a
                                        else:
                                            matched += qty_a
                                    substituted[order] = matched
                                    if matched > 0.0:
                                        if hh_acc is None:
                                            hh_acc = accepted[hid]
                                        hh_acc[target] = new_acc + matched
                else:
                    hh_rerouted = True
                    household.cash_balance = cash
                    if hh_goods_dirty:
                        hh_ledger["goods"] = hh_goods_ledger
                        hh_goods_dirty = False
                    if hh_svc_dirty:
                        household.services_consumed_this_tick = hh_svc_consumed
                        hh_svc_dirty = False
                    book.clearing_cash = clearing_cash
                    for s in range(n_firms):
                        fid_s = fids_list[s]
                        remaining_map[fid_s] = rem_list[s]
                        u_s, r_s, p_s = units_list[s], rev_list[s], pay_list[s]
                        if u_s or r_s or p_s:
                            rec = receipts[fid_s]
                            rec["units_sold"] = u_s
                            rec["revenue"] = r_s
                            payables[fid_s] = p_s
                        su_s = svc_list[s]
                        if su_s:
                            combined_svc[fid_s] = su_s
                    self._in_stock_services = {fids_list[s] for s in all_svc_slots if in_stock_flag[s]}
                    self._buy(household, target, remainder)
                    cash = household.cash_balance
                    hh_goods_ledger = hh_ledger["goods"] if "goods" in hh_ledger else 0.0
                    hh_svc_consumed = household.services_consumed_this_tick
                    clearing_cash = book.clearing_cash
                    in_stock_count = 0
                    for s in range(n_firms):
                        fid_s = fids_list[s]
                        rem_s = remaining_map[fid_s]
                        rem_list[s] = rem_s
                        flag_s = is_svc_list[s] and rem_s > eps
                        in_stock_flag[s] = flag_s
                        if flag_s:
                            in_stock_count += 1
                        if fid_s in receipts:
                            rec = receipts[fid_s]
                            units_list[s] = rec["units_sold"]
                            rev_list[s] = rec["revenue"]
                        if fid_s in payables:
                            pay_list[s] = payables[fid_s]
                        if fid_s in combined_svc:
                            svc_list[s] = combined_svc[fid_s]
                    hh_acc = accepted[hid] if hid in accepted else None
                    hh_c_dict = considered[hid] if hid in considered else None
                    hh_purchases = purchases[hid] if hid in purchases else None
                    hh_costs = hh_cost_all[hid] if hid in hh_cost_all else None

            household.cash_balance = cash
            if hh_goods_dirty:
                hh_ledger["goods"] = hh_goods_ledger
            if hh_svc_dirty:
                household.services_consumed_this_tick = hh_svc_consumed

        book.clearing_cash = clearing_cash
        self._in_stock_services = {fids_list[s] for s in all_svc_slots if in_stock_flag[s]}
        for s in range(n_firms):
            fid_s = fids_list[s]
            remaining_map[fid_s] = rem_list[s]
            u_s, r_s, p_s = units_list[s], rev_list[s], pay_list[s]
            if u_s or r_s or p_s:
                rec = receipts[fid_s]
                rec["units_sold"] = u_s
                rec["revenue"] = r_s
                payables[fid_s] = p_s
            su_s = svc_list[s]
            if su_s:
                combined_svc[fid_s] = su_s

    def first_pass(self):
        if self._first_done:
            raise RuntimeError("Food pass already settled")
        self._first_done = True
        if self._can_use_fast_pass():
            self._fast_first_pass()
            return
        food_good_names = self.food_good_names
        is_food = self.is_food
        for hid, targets in self.desired.items():
            household = self.economy.household_lookup.get(hid)
            if household is None:
                continue
            hh_inv = household.goods_inventory
            if hh_inv:
                pantry = sum(
                    qty for good, qty in hh_inv.items()
                    if good in food_good_names or get_good_category(good) == "food"
                )
                need = max(0.0, float(household.min_food_per_tick) - pantry)
            else:
                need = max(0.0, float(household.min_food_per_tick))
            for target, wanted in targets.items():
                if need <= EPS:
                    break
                candidates = self._targets(target)
                if not candidates or not is_food[candidates[0].firm_id]:
                    continue
                bought = self._buy(household, target, min(max(0.0, wanted), need))
                need -= bought

    def second_pass(self):
        if not self._first_done or self._second_done:
            raise RuntimeError("Goods passes out of order")
        self._second_done = True
        # Refresh live in-stock service set here in case callers adjusted remaining after __init__.
        self._in_stock_services = {f.firm_id for f in self.service_firms if self.remaining[f.firm_id] > EPS}
        if self._can_use_fast_pass():
            self._fast_second_pass()
            return
        for hid, targets in self.desired.items():
            household = self.economy.household_lookup.get(hid)
            if household is None:
                continue
            hh_acc = self.accepted.get(hid)
            for target, wanted in targets.items():
                prev = hh_acc.get(target, 0.0) if hh_acc is not None else 0.0
                remainder = max(0.0, float(wanted) - prev)
                if remainder > EPS:
                    self._buy(household, target, remainder)

    def finish(self):
        if not self._second_done:
            raise RuntimeError("Goods settlement incomplete")
        if self._finished:
            raise RuntimeError("Goods settlement already finalized")
        self._finished = True
        # All real purchases and prior obligations win over failed attempts.
        # Allocate the remaining resources once, observationally, across the
        # existing order sequence. No cash/subsidy is reserved or spent here.
        economy = self.economy
        if self.considered or self.substituted_source_units:
            subsidy = _goods_subsidy_available(economy) if self.has_any_subsidy else 0.0
            hh_lookup = economy.household_lookup
            considered_map = self.considered
            accepted_map = self.accepted
            sub_map = self.substituted_source_units
            has_sub = bool(sub_map)
            food_credit = self.food_credit
            has_credit = bool(food_credit)
            has_subsidy = self.has_any_subsidy
            fids_list = self._fids_list
            fid_to_slot = self._fid_to_slot
            is_food_list = self._is_food_list
            is_svc_list = self._is_svc_list
            n_firms = len(fids_list)
            remaining = self.remaining
            prices = self.prices
            rem_list = [remaining[fid] for fid in fids_list]
            prices_list = [prices[fid] for fid in fids_list]
            sub_shares_list = [self.subsidy_shares[fid] for fid in fids_list] if has_subsidy else None
            subsidy_shares = self.subsidy_shares
            is_food = self.is_food
            is_services = self.is_services
            food_week = self.food_week
            svc_outbound = self.services_outbound_matches
            svc_unmet_by_firm = economy.services_unmet_demand_by_firm
            unmet_by_firm = getattr(economy, "current_tick_unmet_demand_by_firm", None)
            record_unmet = economy._record_firm_unmet_demand
            # Pre-initialize per-slot accumulators from existing dicts to preserve exact float addition order.
            svc_unmet_slot = [svc_unmet_by_firm[fid] if fid in svc_unmet_by_firm else 0.0 for fid in fids_list]
            svc_unmet_dirty = [False] * n_firms
            if unmet_by_firm is not None:
                unmet_slot = [unmet_by_firm[fid] if fid in unmet_by_firm else 0.0 for fid in fids_list]
                unmet_dirty = [False] * n_firms
            else:
                unmet_slot = None
                unmet_dirty = None
            eps = EPS
            all_positive_prices = all(p > eps for p in prices_list)
            add_food_unmet = 0.0
            add_svc_unmet = 0.0

            for hid, targets in self.desired.items():
                if hid not in considered_map:
                    continue
                considered = considered_map[hid]
                if not considered or hid not in hh_lookup:
                    continue
                household = hh_lookup[hid]
                hh_cash = household.cash_balance
                cash = hh_cash if hh_cash > 0.0 else 0.0
                credit_left = food_credit[hid] if (has_credit and hid in food_credit) else 0.0
                if (
                    cash <= eps
                    and credit_left <= eps
                    and not has_subsidy
                    and not has_sub
                    and all_positive_prices
                ):
                    continue
                hh_acc = accepted_map[hid] if hid in accepted_map else None

                if len(considered) == 1:
                    only_target, only_c = next(iter(considered.items()))
                    if only_target not in targets:
                        continue
                    iter_targets = ((only_target, targets[only_target]),)
                else:
                    iter_targets = targets.items()

                for target, wanted in iter_targets:
                    if target not in considered:
                        continue
                    c_val = considered[target]
                    prev_acc = hh_acc[target] if (hh_acc is not None and target in hh_acc) else 0.0
                    cap_w = wanted if wanted < c_val else c_val
                    residual = cap_w - prev_acc
                    if residual < 0.0:
                        residual = 0.0
                    if has_sub:
                        sub_key = (hid, target)
                        substituted = sub_map[sub_key] if sub_key in sub_map else 0.0
                    else:
                        substituted = 0.0
                    if residual <= eps and substituted <= eps:
                        continue
                    if type(target) is int:
                        if target not in fid_to_slot:
                            continue
                        slot = fid_to_slot[target]
                        unmet = 0.0
                        if residual > eps and rem_list[slot] <= eps:
                            price = prices_list[slot]
                            share = sub_shares_list[slot] if has_subsidy else 0.0
                            eligible = credit_left if (has_credit and is_food_list[slot]) else 0.0
                            funds = cash + eligible
                            if share == 0.0:
                                if price <= eps:
                                    qty = residual
                                elif funds <= eps:
                                    qty = 0.0
                                else:
                                    q_c = funds / price
                                    qty = residual if residual <= q_c else q_c
                                public = 0.0
                            else:
                                qty = _sale_quantity(price, residual, residual, funds, share, subsidy)
                                p_raw = share * price * qty
                                public = p_raw if p_raw < subsidy else subsidy
                            if qty > 0.0:
                                cost_after_pub = price * qty - public
                                if cost_after_pub < 0.0:
                                    cost_after_pub = 0.0
                                if eligible > 0.0:
                                    tender = eligible if eligible < cost_after_pub else cost_after_pub
                                    credit_left -= tender
                                    cash_debit = cost_after_pub - tender
                                else:
                                    cash_debit = cost_after_pub
                                if cash_debit > 0.0:
                                    cash -= cash_debit
                                    if cash < 0.0:
                                        cash = 0.0
                                if public > 0.0:
                                    subsidy -= public
                                    if subsidy < 0.0:
                                        subsidy = 0.0
                                unmet = qty
                        lost_sales = unmet + substituted
                        if lost_sales <= eps:
                            continue
                        if is_food_list[slot]:
                            add_food_unmet += unmet
                            if food_week:
                                food_week["unfilled_affordable_orders_units"] += unmet
                                economy.government_food_households[hid]["unfilled_affordable_orders_units"] += unmet
                        elif is_svc_list[slot]:
                            add_svc_unmet += unmet
                            if substituted:
                                svc_outbound[target] += substituted
                            svc_unmet_slot[slot] += lost_sales
                            svc_unmet_dirty[slot] = True
                        if unmet_slot is not None:
                            unmet_slot[slot] += lost_sales
                            unmet_dirty[slot] = True
                        else:
                            record_unmet(target, lost_sales)
                    else:
                        candidates = self._targets(target)
                        if not candidates:
                            continue
                        unmet = 0.0
                        for firm in candidates:
                            if unmet >= residual - eps:
                                break
                            fid = firm.firm_id
                            if remaining[fid] > eps:
                                continue
                            price = prices[fid]
                            share = subsidy_shares[fid]
                            eligible = credit_left if is_food[fid] else 0.0
                            if share == 0.0:
                                qty = _private_quantity(price, residual - unmet, cash + eligible)
                                public = 0.0
                            else:
                                qty = _sale_quantity(price, residual - unmet, residual - unmet, cash + eligible, share, subsidy)
                                public = min(max(0.0, share) * price * qty, subsidy)
                            tender = min(eligible, max(0.0, price * qty - public))
                            credit_left -= tender
                            cash = max(0.0, cash - max(0.0, price * qty - public - tender))
                            subsidy = max(0.0, subsidy - public)
                            unmet += qty
                        lost_sales = unmet + substituted
                        if lost_sales <= eps:
                            continue
                        first_fid = candidates[0].firm_id
                        if is_food[first_fid]:
                            add_food_unmet += unmet
                            if food_week:
                                food_week["unfilled_affordable_orders_units"] += unmet
                                economy.government_food_households[hid]["unfilled_affordable_orders_units"] += unmet
                        elif is_services[first_fid]:
                            add_svc_unmet += unmet
                            if len(candidates) == 1:
                                if substituted:
                                    svc_outbound[first_fid] += substituted
                                s_idx = fid_to_slot[first_fid]
                                svc_unmet_slot[s_idx] += lost_sales
                                svc_unmet_dirty[s_idx] = True
                        if len(candidates) == 1:
                            if unmet_slot is not None:
                                s_idx = fid_to_slot[first_fid]
                                unmet_slot[s_idx] += lost_sales
                                unmet_dirty[s_idx] = True
                            else:
                                record_unmet(first_fid, lost_sales)

            for s in range(n_firms):
                if svc_unmet_dirty[s]:
                    svc_unmet_by_firm[fids_list[s]] = svc_unmet_slot[s]
            if unmet_slot is not None:
                for s in range(n_firms):
                    if unmet_dirty[s]:
                        unmet_by_firm[fids_list[s]] = unmet_slot[s]
            if add_food_unmet:
                economy.food_unmet_demand += add_food_unmet
            if add_svc_unmet:
                economy.services_unmet_demand += add_svc_unmet
        if self.food_week:
            self.food_week["affordable_orders_units"] = (
                self.food_week["filled_units"] + self.food_week["unfilled_affordable_orders_units"]
            )
            self.food_week["unsold_units"] = sum(
                units for fid, units in self.remaining.items() if self.is_food[fid]
            )
        return self.purchases, self.sales


def payment_deposit_quotes(economy, plans, due_by_household):
    """Gross 5b requests; caller performs the only actual bank withdrawal."""
    prices = goods_quotes(economy)
    balances = economy.payment_state.get("food_credit", {})
    has_balances = bool(balances)
    care_capacity = {firm.firm_id: _qualified_capacity(economy, firm)
                     for firm in economy.firms if _category(firm) == "healthcare"}
    cheapest_vacancy = min((max(0.0, float(f.price)) for f in economy.firms
                            if _category(f) == "housing" and len(f.current_tenants) < f.max_rental_units), default=0.0)
    price_only = {k: v[0] for k, v in prices.items()}
    is_food_quote = {k: (v[1] == "food") for k, v in prices.items()} if has_balances else None
    firm_lookup = economy.firm_lookup
    patient_pay = getattr(economy, "payment_care_mode", "patient_pay") == "patient_pay"
    has_dues = bool(due_by_household)
    quotes = {}
    for household in economy.households:
        hid = household.household_id
        goods = 0.0
        if hid in plans:
            planned = plans[hid].get("planned_purchases")
            if planned:
                if has_balances:
                    food = 0.0
                    for target, qty in planned.items():
                        if qty > 0.0 and target in price_only:
                            cost = qty * price_only[target]
                            goods += cost
                            if is_food_quote[target]:
                                food += cost
                    bal = balances[hid] if hid in balances else 0.0
                    if bal > 0.0:
                        goods -= food if food < bal else bal
                else:
                    for target, qty in planned.items():
                        if qty > 0.0 and target in price_only:
                            goods += qty * price_only[target]
        if household.renting_from_firm_id is not None:
            mr = household.monthly_rent
            ra = household.rent_arrears
            rent = (mr if mr > 0.0 else 0.0) + (ra if ra > 0.0 else 0.0)
        else:
            rent = cheapest_vacancy
        care = 0.0
        q_fid = household.queued_healthcare_firm_id
        if q_fid is not None and patient_pay and q_fid in firm_lookup:
            firm = firm_lookup[q_fid]
            qualified = care_capacity[firm.firm_id] if firm.firm_id in care_capacity else 0.0
            if qualified > EPS:
                carry = firm.healthcare_capacity_carryover
                if carry < 0.0:
                    carry = 0.0
                elif carry > 1.0 - EPS:
                    carry = 1.0 - EPS
                if qualified + carry >= 1.0 - EPS:
                    fp = firm.price
                    care = fp if fp > 0.0 else 0.0
        if has_dues and hid in due_by_household:
            due = due_by_household[hid]
            if due < 0.0:
                due = 0.0
        else:
            due = 0.0
        net = goods + rent + care + due - household.cash_balance
        quotes[hid] = net if net > 0.0 else 0.0
    return quotes


def settle_payment_rent(economy):
    """Collect current rent before old claims; give two later cure opportunities."""
    apply_payment_housing_renewals(economy)
    firms = {f.firm_id: f for f in economy.firms if _category(f) == "housing"}
    firms_get = firms.get
    initially_housed = [h for h in economy.households if h.renting_from_firm_id is not None]
    # Preserve exact household_id order without sorting when already ascending.
    if len(initially_housed) > 1:
        is_sorted = True
        prev_id = initially_housed[0].household_id
        for h in initially_housed[1:]:
            cid = h.household_id
            if cid < prev_id:
                is_sorted = False
                break
            prev_id = cid
        if not is_sorted:
            initially_housed.sort(key=lambda h: h.household_id)

    evictions = 0
    current_paid = arrears_paid = relief_paid = 0.0
    excluded = set()
    book = economy.payment_book
    rent_receipts = book.rent_receipts
    rent_detail = book.rent_detail
    eps = EPS

    def collect(household, firm, amount, *, old=False):
        nonlocal current_paid, arrears_paid
        if amount <= eps:
            return 0.0
        hh_cash = household.cash_balance
        if hh_cash <= eps:
            return 0.0
        paid = amount if amount <= hh_cash else hh_cash
        household.cash_balance = hh_cash - paid
        ledger = getattr(household, "last_tick_ledger", None)
        if ledger is not None:
            if paid > 1e-12:
                ledger["rent"] = ledger.get("rent", 0.0) - paid
        else:
            household.add_ledger_flow("rent", -paid)
        firm.cash_balance += paid
        fid = firm.firm_id
        rent_receipts[fid] += paid
        detail = rent_detail[fid]
        if old:
            detail["arrears"] += paid
            arrears_paid += paid
        else:
            detail["current"] += paid
            current_paid += paid
        return paid

    for household in initially_housed:
        firm = firms_get(household.renting_from_firm_id)
        if firm is None:
            excluded.add(household.household_id)
            household.renting_from_firm_id = None
            household.monthly_rent = 0.0
            household.owns_housing = False
            household.rent_arrears = 0.0
            household.rent_notice_remaining = 0
            evictions += 1
            continue
        raw_old = getattr(household, "rent_arrears", 0.0)
        old = raw_old if raw_old > 0.0 else 0.0
        raw_cur = household.monthly_rent
        current = raw_cur if raw_cur > 0.0 else 0.0
        # Fast-path common case: tenant pays current rent in full with no arrears.
        hh_cash = household.cash_balance
        if old == 0.0 and current > eps and hh_cash >= current:
            household.cash_balance = hh_cash - current
            ledger = getattr(household, "last_tick_ledger", None)
            if ledger is not None:
                if current > 1e-12:
                    ledger["rent"] = ledger.get("rent", 0.0) - current
            else:
                household.add_ledger_flow("rent", -current)
            firm.cash_balance += current
            fid = firm.firm_id
            rent_receipts[fid] += current
            rent_detail[fid]["current"] += current
            current_paid += current
            household.rent_arrears = 0.0
            receivables = getattr(firm, "rent_arrears_receivable_by_tenant", None)
            if receivables is None:
                firm.rent_arrears_receivable_by_tenant = {}
            elif household.household_id in receivables:
                del receivables[household.household_id]
            household.rent_notice_remaining = 0
            household.owns_housing = True
            continue

        tenant_current = collect(household, firm, current)
        current_short = current - tenant_current
        if current_short < 0.0:
            current_short = 0.0
        relief_current = relief_old = 0.0
        # Eligibility is frozen before 5b withdrawal by the integration owner.
        pre_policy_liquidity = getattr(household, "payment_pre_policy_liquidity", math.inf)
        if current_short > eps and pre_policy_liquidity < current:
            envelope = max(0.0, float(getattr(economy, "payment_rent_relief_remaining", 0.0)))
            relief_current = min(current_short, current, envelope)
            relief_old = min(old, max(0.0, current - relief_current), max(0.0, envelope - relief_current))
            relief = relief_current + relief_old
            if relief > eps and economy._payment_spend_restriction("rent", relief):
                economy.payment_rent_relief_remaining = max(0.0, envelope - relief)
                firm.cash_balance += relief
                book.record_rent(firm, relief, current=relief_current, arrears=relief_old, relief=relief)
                current_paid += relief_current
                arrears_paid += relief_old
                relief_paid += relief
            else:
                relief_current = relief_old = 0.0
        prior_collected = collect(household, firm, old - relief_old, old=True)
        total_arrears = old - relief_old - prior_collected + current_short - relief_current
        if total_arrears < RENT_DEBT_MIN:
            total_arrears = 0.0  # Under a cent counts as paid; the landlord's claim goes too.
        household.rent_arrears = total_arrears
        receivables = getattr(firm, "rent_arrears_receivable_by_tenant", None)
        if receivables is None:
            receivables = {}
            firm.rent_arrears_receivable_by_tenant = receivables
        if total_arrears > 0.0:
            receivables[household.household_id] = total_arrears
            notice = int(getattr(household, "rent_notice_remaining", 0))
            if notice == 0:
                household.rent_notice_remaining = 2
            else:
                household.rent_notice_remaining = notice - 1
                if household.rent_notice_remaining <= 0:
                    receivables.pop(household.household_id, None)
                    household.rent_arrears = 0.0
                    household.renting_from_firm_id = None
                    household.monthly_rent = 0.0
                    household.owns_housing = False
                    if household.household_id in firm.current_tenants:
                        firm.current_tenants.remove(household.household_id)
                    excluded.add(household.household_id)
                    evictions += 1
        else:
            receivables.pop(household.household_id, None)
            household.rent_notice_remaining = 0
            household.owns_housing = True

    # Preserve the existing income ordering/gate, but only actual positive cash
    # can pay the first rent. Deposits were already drawn in the common 5b pass;
    # with everyday_banking, a dearer home draws the rest here.
    homeless = [h for h in economy.households if h.renting_from_firm_id is None and h.household_id not in excluded]
    benefit = economy.government.get_unemployment_benefit_level()
    if len(homeless) > 1:
        homeless.sort(key=lambda h: h.weekly_earnings(benefit), reverse=True)
    failures = unaffordable = no_supply = 0
    if homeless:
        rent_share = CONFIG.labor_market.rent_affordability_share
        lease_term = CONFIG.payment_lease_term_ticks
        is_everyday = everyday_banking()
        firm_values = list(firms.values())
        for household in homeless:
            income = household.weekly_earnings(benefit)
            money = money_in_reach(household)
            if money < 0.0:
                money = 0.0
            ceiling = income * rent_share + money * 0.25
            vacant = [f for f in firm_values if len(f.current_tenants) < f.max_rental_units]
            eligible = [f for f in vacant if f.price <= ceiling + eps and f.price <= money + eps]
            if not eligible:
                failures += 1
                if vacant:
                    unaffordable += 1
                else:
                    no_supply += 1
                continue
            firm = min(eligible, key=lambda f: (f.price, f.firm_id))
            rent = firm.price if firm.price > 0.0 else 0.0
            if is_everyday and not economy._ensure_cash_for_payment(household, rent):
                failures += 1  # the bank ran short; what it paid out stays with the household
                continue
            if rent > eps and collect(household, firm, rent) + eps < rent:
                failures += 1
                continue
            household.renting_from_firm_id = firm.firm_id
            household.monthly_rent = rent
            household.lease_renewal_tick = economy.current_tick + lease_term
            household.owns_housing = True
            household.rent_arrears = 0.0
            household.rent_notice_remaining = 0
            firm.current_tenants.append(household.household_id)

    total_units = sum(f.max_rental_units for f in firms.values())
    economy.last_housing_diagnostics = {
        "eviction_count": float(evictions),
        "housing_failure_count": float(failures),
        "housing_unaffordable_count": float(unaffordable),
        "housing_no_supply_count": float(no_supply),
        "homeless_household_count": float(sum(h.renting_from_firm_id is None for h in economy.households)),
        "housing_shortage_flag": float(total_units < len(economy.households)),
        "current_rent_paid": current_paid,
        "old_arrears_collected": arrears_paid,
        "relief_payer_share": relief_paid,
        "occupied_units": float(sum(h.renting_from_firm_id is not None for h in economy.households)),
    }
    return economy.last_housing_diagnostics


def apply_payment_housing_renewals(economy):
    """Renew the weekly contract against the prior phase-9 posted ask."""
    firms = {f.firm_id: f for f in economy.firms if _category(f) == "housing"}
    level = str(getattr(economy.government, "rent_stabilization_level", "off") or "off").lower()
    cap = {"soft": 1.0 + CONFIG.payment_renewal_soft_cap,
           "strict": 1.0 + CONFIG.payment_renewal_strict_cap}.get(level, math.inf)
    for household in economy.households:
        if household.renting_from_firm_id not in firms:
            continue
        renewal = int(getattr(household, "lease_renewal_tick", -1))
        if renewal < 0:
            # Existing tenancy at intervention starts a full assumed term.
            household.lease_renewal_tick = economy.current_tick + CONFIG.payment_lease_term_ticks
            continue
        if economy.current_tick < renewal:
            continue
        old = max(0.0, float(household.monthly_rent))
        ask = max(0.0, float(firms[household.renting_from_firm_id].price))
        if level == "monitor" and hasattr(economy, "payment_rent_monitor_counterfactual"):
            economy.payment_rent_monitor_counterfactual += max(0.0, ask - old * (1.0 + CONFIG.payment_renewal_soft_cap))
        household.monthly_rent = min(ask, old * cap)
        household.lease_renewal_tick = economy.current_tick + CONFIG.payment_lease_term_ticks


def update_payment_housing_asks(economy):
    """Sole named-arm Housing ask writer, after phase-9 firm commits."""
    firms = [f for f in economy.firms if _category(f) == "housing"]
    lm = CONFIG.labor_market
    wage_p25 = economy.cached_wage_percentiles[0]
    floor = max(lm.rent_floor_absolute_min, wage_p25 * lm.rent_affordability_share) if wage_p25 is not None else lm.rent_floor_absolute_min
    shortage = sum(f.max_rental_units for f in firms) < len(economy.households)
    for firm in firms:
        occupancy = len(firm.current_tenants) / max(firm.max_rental_units, 1)
        if occupancy >= lm.occupancy_high_threshold:
            firm.price *= lm.rent_increase_high_occupancy
        elif occupancy >= lm.occupancy_good_threshold:
            firm.price *= lm.rent_increase_good_occupancy
        elif occupancy < lm.occupancy_low_threshold:
            firm.price *= lm.rent_decrease_high_vacancy
        elif occupancy < lm.occupancy_moderate_threshold:
            firm.price *= lm.rent_decrease_moderate_vacancy
        firm.price = max(floor, firm.price)
        if shortage and occupancy >= lm.occupancy_high_threshold and economy.current_tick % lm.rent_shortage_interval_ticks == 0:
            firm.price *= lm.rent_shortage_multiplier


def _qualified_capacity(economy, firm):
    capacity = 0.0
    for hid in firm.employees:
        worker = economy.household_lookup.get(hid)
        if worker is not None and worker.employer_id == firm.firm_id:
            capacity += max(0.0, float(worker.medical_visit_capacity()))
    return capacity


def _care_willingness(household):
    """Weekly chance of going to a due visit that this household's attitude leaves, 0 to 1."""
    cfg = CONFIG.households
    low, high = sorted(cfg.healthcare_preference_range)
    position = 0.5 if high <= low else max(0.0, min(1.0, (household.healthcare_preference - low) / (high - low)))
    return cfg.care_slowest_share + (1.0 - cfg.care_slowest_share) * position


def enqueue_payment_care_requests(economy):
    """Keep one illness episode while price changes the decision to request."""
    from payment_loans import prepare_household_dues

    firms = economy._healthcare_firms()
    due_by_household = prepare_household_dues(economy)
    economy.payment_care_deferrals_this_tick = 0
    economy.payment_care_funding_denials_this_tick = 0
    economy.payment_care_physical_waits_this_tick = 0
    due_ages = {}
    economy.payment_care_due_ages = due_ages
    economy.payment_care_due_age_255_plus = 0
    cfg = get_config()
    hc = cfg.households
    slope = float(cfg.payment_care_request_slope)
    tick = int(economy.current_tick)
    seed_base = int(cfg.random_seed) ^ ((tick + 1) * 2_246_822_519)
    plan_interval = max(1, int(hc.healthcare_plan_interval_ticks))
    chance_denom = 100.0 * plan_interval
    max_visits = max(1, int(hc.healthcare_episode_max_visits))
    covered = payment_care_covered(economy)
    attitude = getattr(economy, "payment_sequence", None) == "income_first" and hc.care_attitude
    if attitude:
        pref_low, pref_high = sorted(hc.healthcare_preference_range)
        pref_span = pref_high - pref_low
        care_slow = hc.care_slowest_share
        care_fast = 1.0 - care_slow
    has_dues = bool(due_by_household)
    salt17 = 18 * 3_266_489_917
    for household in economy.households:
        hid = household.household_id
        if household.payment_care_due_tick >= 0:
            age = tick - household.payment_care_due_tick
            if age < 0:
                age = 0
            due_ages[hid] = 255 if age > 255 else age
            if age >= 255:
                economy.payment_care_due_age_255_plus += 1
        if household.queued_healthcare_firm_id is not None:
            continue
        if tick < household.next_healthcare_request_tick:
            continue
        if household.pending_healthcare_visits <= 0 and household.payment_care_due_tick < 0:
            missing_pct = (1.0 - household.health) * 100.0
            if missing_pct < 0.0:
                missing_pct = 0.0
            elif missing_pct > 100.0:
                missing_pct = 100.0
            base_pct = float(household.healthcare_request_base_chance_pct)
            if base_pct < 0.0:
                base_pct = 0.0
            elif base_pct > 50.0:
                base_pct = 50.0
            chance = (base_pct + missing_pct) / chance_denom
            s = (seed_base ^ ((hid + 1) * 2_654_435_761) ^ salt17) & 0xFFFFFFFF
            s = (1_664_525 * s + 1_013_904_223) & 0xFFFFFFFF
            if s / 4_294_967_296.0 >= chance:
                continue
            v = 1 + int(round(missing_pct / 100.0 * (max_visits - 1)))
            household.pending_healthcare_visits = 1 if v < 1 else (max_visits if v > max_visits else v)
            household.payment_care_episode_id += 1
            household.payment_care_due_tick = tick
            rem_h = 1.0 - household.health
            household.pending_visit_heal_delta = (rem_h if rem_h > 0.0 else 0.0) / household.pending_healthcare_visits
        elif household.payment_care_due_tick < 0 and household.pending_healthcare_visits > 0:
            household.payment_care_due_tick = tick
        if household.payment_care_due_tick < 0:
            continue
        if hid not in due_ages:
            due_ages[hid] = 0
        provider = economy._choose_healthcare_provider(household, firms)
        if provider is None:
            continue
        mr = household.monthly_rent
        ra = household.rent_arrears
        rent_due = (mr if mr > 0.0 else 0.0) + (ra if ra > 0.0 else 0.0)
        debt_due = due_by_household[hid] if (has_dues and hid in due_by_household) else 0.0
        if debt_due < 0.0:
            debt_due = 0.0
        liq = accessible_liquidity(float(household.cash_balance), float(household.bank_deposit)) - rent_due - debt_due
        liquidity = liq if liq > 0.0 else 0.0
        household.payment_care_planning_liquidity = liquidity
        price = float(provider.price)
        if not math.isfinite(price) or price < 0:
            raise ValueError("Care posted price must be finite and nonnegative")
        charge = 0.0 if covered else price
        if charge <= EPS:
            ratio = 0.0
        else:
            r = charge / (liquidity if liquidity >= 1.0 else 1.0)
            ratio = 1.0 if r > 1.0 else r
        prob = 1.0 - slope * ratio
        probability = 0.0 if prob < 0.0 else (1.0 if prob > 1.0 else prob)
        if attitude:
            if pref_span <= 0.0:
                position = 0.5
            else:
                pos = (household.healthcare_preference - pref_low) / pref_span
                position = 0.0 if pos < 0.0 else (1.0 if pos > 1.0 else pos)
            probability *= care_slow + care_fast * position
        critical = household.health <= float(household.healthcare_critical_threshold)
        s2 = (
            seed_base
            ^ ((hid + 1) * 2_654_435_761)
            ^ ((48 + household.payment_care_episode_id) * 3_266_489_917)
        ) & 0xFFFFFFFF
        s2 = (1_664_525 * s2 + 1_013_904_223) & 0xFFFFFFFF
        draw = s2 / 4_294_967_296.0
        retry = bool(household.payment_care_due_retry)
        unchanged_accepted_quote = retry and math.isfinite(household.payment_care_accepted_quote) and price <= household.payment_care_accepted_quote + EPS
        if not unchanged_accepted_quote and not critical and draw >= probability:
            economy.payment_care_deferrals_this_tick += 1
            continue
        if hid not in provider.healthcare_queue:
            provider.healthcare_queue.append(hid)
        household.queued_healthcare_firm_id = provider.firm_id
        household.healthcare_queue_enter_tick = tick
        household.payment_care_accepted_quote = price
        household.payment_care_due_retry = False
        if not retry:
            provider.healthcare_requests_last_tick += 1.0
            economy.healthcare_requests_this_tick += 1.0
    alpha = max(0.0, min(1.0, cfg.firms.healthcare_arrivals_ema_alpha))
    for firm in firms:
        arrivals = max(0.0, firm.healthcare_requests_last_tick)
        firm.healthcare_arrivals_ema = alpha * arrivals + (1.0 - alpha) * max(0.0, firm.healthcare_arrivals_ema)


def payment_care_covered(economy):
    """True when care visits on the payment sequences are publicly covered.

    The one definition of coverage: ``payment_care_mode == "covered"``
    (config allows only ``"covered"`` and the default ``"patient_pay"``).
    A covered visit is paid in full from the care budget and costs the
    household nothing; otherwise the household pays the full price (part may
    be a medical loan). There is no fractional split. The enqueue quote,
    ``settle_payment_care`` and ``Economy.expected_healthcare_household_shares``
    all read this, so the estimate and the charge share one rule.
    """
    return getattr(economy, "payment_care_mode", "patient_pay") == "covered"


def settle_payment_care(economy, per_firm_sales):
    """Offer only qualified slots; a denied quote leaves the due episode alive."""
    from payment_loans import fund_medical_loan, quote_medical_loan, rollback_medical_loan

    economy.payment_care_physical_waits_this_tick = getattr(economy, "payment_care_physical_waits_this_tick", 0)
    economy.payment_care_funding_denials_this_tick = getattr(economy, "payment_care_funding_denials_this_tick", 0)
    covered = payment_care_covered(economy)
    for firm in economy._healthcare_firms():
        firm.inventory_units = 0.0
        economy._prioritize_healthcare_queue(firm)
        capacity = _qualified_capacity(economy, firm)
        available = capacity + min(1.0 - EPS, max(0.0, float(firm.healthcare_capacity_carryover)))
        slots = int(math.floor(available + 1e-9)) if capacity > EPS else 0
        firm.healthcare_capacity_carryover = max(0.0, available - slots)
        economy.healthcare_attempted_slots_this_tick += capacity
        if slots <= 0 or not firm.healthcare_queue:
            economy.payment_care_physical_waits_this_tick += len(firm.healthcare_queue)
            continue
        queue = list(firm.healthcare_queue)
        if len(queue) > 1:
            lead = economy.household_lookup.get(queue[0])
            priority = lead is not None and lead.medical_training_status == "doctor" and lead.health < CONFIG.households.healthcare_worker_priority_health_threshold
            if not priority:
                offset = (economy.current_tick + firm.firm_id) % len(queue)
                queue = queue[offset:] + queue[:offset]
        remaining = []
        completed = 0
        for hid in queue:
            household = economy.household_lookup.get(hid)
            if household is None or household.queued_healthcare_firm_id != firm.firm_id:
                continue
            if completed >= slots:
                remaining.append(hid)
                economy.payment_care_physical_waits_this_tick += 1
                continue
            price = float(firm.price)
            if not math.isfinite(price) or price < 0:
                raise ValueError("Care quote must be finite and nonnegative")
            consent_quote = float(getattr(household, "payment_care_accepted_quote", math.inf))
            if not math.isfinite(consent_quote) or consent_quote < 0:
                raise ValueError("Due care episode lacks a finite accepted quote")
            if not covered and price > consent_quote + EPS:
                household.queued_healthcare_firm_id = None
                household.healthcare_queue_enter_tick = -1
                household.payment_care_due_retry = True
                household.payment_care_accepted_quote = math.inf  # new decision next eligible tick
                economy.healthcare_affordability_rejects_this_tick += 1
                continue
            public = price if covered else 0.0
            household_payment = 0.0 if covered else min(price, _spendable(household))
            shortfall = max(0.0, price - public - household_payment)
            if covered:
                funding_ok = max(0.0, float(getattr(economy, "payment_care_remaining", 0.0))) + EPS >= price
            else:
                funding_ok = shortfall <= EPS or quote_medical_loan(economy, household, shortfall)
            if not funding_ok:
                household.queued_healthcare_firm_id = None
                household.healthcare_queue_enter_tick = -1
                household.payment_care_due_retry = True
                economy.healthcare_affordability_rejects_this_tick += 1
                economy.payment_care_funding_denials_this_tick += 1
                continue
            bank_amount = fund_medical_loan(economy, household, shortfall) if shortfall > EPS else 0.0
            if shortfall > EPS and bank_amount + EPS < shortfall:
                raise RuntimeError("Medical quote funded less than its accepted visit")
            if not economy.payment_book.commit_sale(household, firm, 1.0, price,
                    kind="care", public_amount=public, bank_amount=bank_amount):
                if bank_amount > EPS:
                    rollback_medical_loan(economy, household)
                household.queued_healthcare_firm_id = None
                household.healthcare_queue_enter_tick = -1
                household.payment_care_due_retry = True
                continue
            if household_payment > EPS:
                household.add_ledger_flow("healthcare", -household_payment)
            if covered:
                economy.payment_care_remaining = max(0.0, economy.payment_care_remaining - public)
            health_before = float(household.health)
            heal = household.pending_visit_heal_delta
            if heal <= 0:
                heal = CONFIG.households.healthcare_visit_base_heal * (1.0 - household.health)
            household.pending_visit_heal_delta = 0.0
            household.health = min(1.0, household.health + max(0.0, heal))
            household.healthcare_consumed_this_tick += 1.0
            household.last_healthcare_units += 1.0
            household.last_healthcare_spend += household_payment
            household.last_healthcare_provider_id = firm.firm_id
            household.last_checkup_tick = economy.current_tick
            household.pending_healthcare_visits = max(0, household.pending_healthcare_visits - 1)
            household.payment_care_due_tick = -1
            if household.pending_healthcare_visits > 0:
                gap_max = max(1, int(CONFIG.households.healthcare_followup_gap_max_ticks))
                gap = 1 + int(household.health * max(0, gap_max - 1))
                household.next_healthcare_request_tick = economy.current_tick + gap
            else:
                household.next_healthcare_request_tick = economy.current_tick + 1
            household.queued_healthcare_firm_id = None
            household.healthcare_queue_enter_tick = -1
            household.payment_care_due_retry = False
            firm.healthcare_completed_visits_last_tick += 1.0
            economy.healthcare_completed_visits_this_tick += 1.0
            if per_firm_sales is not economy.payment_book.receipts:
                row = per_firm_sales.setdefault(firm.firm_id, {"units_sold": 0.0, "revenue": 0.0})
                row["units_sold"] += 1.0
                row["revenue"] += price
            economy.last_healthcare_events.append({
                "tick": int(economy.current_tick + 1), "household_id": int(hid),
                "firm_id": int(firm.firm_id), "event_type": "visit_completed",
                "visit_price": price, "household_cost": household_payment,
                "government_cost": public, "health_before": health_before,
                "health_after": float(household.health),
            })
            completed += 1
        firm.healthcare_queue = remaining
        if completed:
            firm.healthcare_idle_streak = 0


def requeue_payment_care_due(economy):
    """Retry an unchanged accepted quote; a changed quote needs fresh consent."""
    firms = economy._healthcare_firms()
    for household in economy.households:
        if not getattr(household, "payment_care_due_retry", False):
            continue
        if household.queued_healthcare_firm_id is not None:
            continue
        firm = economy._choose_healthcare_provider(household, firms) if firms else None
        if firm is None:
            continue
        price = float(firm.price)
        if not math.isfinite(price) or price < 0:
            raise ValueError("Care posted price must be finite and nonnegative")
        quote = float(household.payment_care_accepted_quote)
        if not math.isfinite(quote) or quote < 0 or price > quote + EPS:
            continue
        if household.household_id not in firm.healthcare_queue:
            firm.healthcare_queue.append(household.household_id)
        household.queued_healthcare_firm_id = firm.firm_id
        household.healthcare_queue_enter_tick = economy.current_tick
        household.payment_care_due_retry = False
