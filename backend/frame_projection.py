"""Curated newcomer-facing metrics and the full firm list for the tick frame.

Everything here is computed fresh from the economy each tick, O(households + firms),
except Gini, the wealth percentiles and the top-tenth and bottom-half wealth shares,
which come from get_economic_metrics() and carry the tick they were computed on.
"""

from __future__ import annotations

import statistics
from typing import Any, Dict, List, Optional

from fiscal_guards import treasury_net_position

SECTORS = ("Food", "Housing", "Services", "Healthcare")
SECTOR_KEYS = {"Food": "priceFood", "Housing": "priceHousing", "Services": "priceServices", "Healthcare": "priceHealthcare"}


def firm_state(firm: Any) -> str:
    cash = float(getattr(firm, "cash_balance", 0.0) or 0.0)
    if (cash <= 0.0 or getattr(firm, "burn_mode", False) or getattr(firm, "survival_mode", False)
            or int(getattr(firm, "zero_cash_streak", 0) or 0) > 2):
        return "struggling"
    if int(getattr(firm, "planned_hires_count", 0) or 0) > 0:
        return "growing"
    return "steady"


def build_firm_list(economy: Any) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    for firm in getattr(economy, "firms", []) or []:
        rows.append({
            "id": int(firm.firm_id),
            "name": str(firm.good_name),
            "sector": str(getattr(firm, "good_category", "") or ""),
            "cash": float(firm.cash_balance),
            "staff": len(getattr(firm, "employees", []) or []),
            "price": float(getattr(firm, "price", 0.0) or 0.0),
            "lastRevenue": float(getattr(firm, "last_revenue", 0.0) or 0.0),
            "lastProfit": float(getattr(firm, "net_profit", 0.0) or 0.0),
            "state": firm_state(firm),
            "isBaseline": bool(getattr(firm, "is_baseline", False)),
        })
    rows.sort(key=lambda row: row["cash"], reverse=True)
    return rows


def sector_mean_prices(economy: Any) -> Dict[str, Optional[float]]:
    totals: Dict[str, List[float]] = {sector: [] for sector in SECTORS}
    for firm in getattr(economy, "firms", []) or []:
        sector = str(getattr(firm, "good_category", "") or "")
        if sector in totals:
            totals[sector].append(float(getattr(firm, "price", 0.0) or 0.0))
    return {sector: (sum(values) / len(values) if values else None) for sector, values in totals.items()}


def _num(value: Any) -> Optional[float]:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _percent(value: Any) -> Optional[float]:
    share = _num(value)
    return 100.0 * share if share is not None else None


def town_crew(economy: Any, firms: List[Any]) -> Optional[Dict[str, Any]]:
    """What the town's own crew did this week, or None in a week without one.

    ``moved`` is what the town hall put in to start a crew, ``paid`` the wages that reached its workers, ``left``
    what it still holds and ``staff`` its headcount. ``paid`` is None on a run without a payment book.
    """
    crews = [f for f in firms if str(getattr(f, "good_category", "")).lower() == "publicworks"]
    moved = _num(getattr(economy, "last_tick_gov_public_works_capitalization", None)) or 0.0
    if not crews and not moved:
        return None
    wages = getattr(getattr(economy, "payment_book", None), "funded_wages_by_firm", None)
    return {
        "moved": moved,
        "paid": float(sum(wages.get(f.firm_id, 0.0) for f in crews)) if wages is not None else None,
        "left": float(sum(f.cash_balance for f in crews)),
        "staff": sum(len(getattr(f, "employees", []) or []) for f in crews),
    }


def build_curated_metrics(*, economy: Any, econ_metrics: Dict[str, Any], tick: int, wealth_as_of_tick: int) -> Dict[str, Any]:
    households = getattr(economy, "households", None) or ()
    firms = getattr(economy, "firms", None) or ()
    hh_total = len(households)
    can_work_count = 0
    unemployed_count = 0
    wages: List[float] = []
    food_spend_sum = 0.0
    happiness_sum = 0.0
    happiness_count = 0
    for h in households:
        if getattr(h, "can_work", True):
            can_work_count += 1
            if getattr(h, "employer_id", None) is None and getattr(h, "runs_firm_id", None) is None:
                unemployed_count += 1
        if getattr(h, "employer_id", None) is not None:
            wages.append(float(h.wage))
        fs = getattr(h, "last_food_spend", 0.0)
        if fs:
            food_spend_sum += float(fs)
        hap = getattr(h, "happiness", None)
        if hap is not None:
            happiness_sum += float(hap)
            happiness_count += 1
    struggling_count = 0
    growing_count = 0
    steady_count = 0
    public_works_jobs = 0
    sector_price_sum: Dict[str, float] = {sector: 0.0 for sector in SECTORS}
    sector_price_cnt: Dict[str, int] = {sector: 0 for sector in SECTORS}
    for f in firms:
        st = firm_state(f)
        if st == "struggling":
            struggling_count += 1
        elif st == "growing":
            growing_count += 1
        else:
            steady_count += 1
        cat = str(getattr(f, "good_category", "") or "")
        if cat in sector_price_sum:
            sector_price_sum[cat] += float(getattr(f, "price", 0.0) or 0.0)
            sector_price_cnt[cat] += 1
        elif cat.lower() == "publicworks":
            public_works_jobs += len(getattr(f, "employees", None) or ())
    bank = getattr(economy, "bank", None)
    payment = econ_metrics.get("payment") if isinstance(econ_metrics.get("payment"), dict) else None
    defaults_total = payment["loans"].get("defaults_total") if payment and isinstance(payment.get("loans"), dict) else None
    health = getattr(economy, "last_health_diagnostics", None) or {}
    # Every firm's goods, services and care-visit sales this tick: the dollars behind metrics.gdp.
    # Rent paid to housing firms never enters this dict, so the sum leaves it out.
    firm_sales = getattr(economy, "last_tick_revenue", None)
    # Direct payments to households: benefits and top-ups, plus the decaying stimulus after warm-up.
    transfers = _num(getattr(economy, "last_tick_gov_transfers", None))
    stimulus = _num(getattr(economy, "last_tick_gov_post_warmup_stimulus", None)) or 0.0

    curated: Dict[str, Any] = {
        "householdsTotal": hh_total,
        "peopleOutOfWorkPer100": (100.0 * unemployed_count / can_work_count) if can_work_count else 0.0,
        "typicalWeeklyPay": float(statistics.median(wages)) if wages else 0.0,
        "foodSpendPerHousehold": (food_spend_sum / hh_total) if hh_total else 0.0,
        "gini": _num(econ_metrics.get("gini_coefficient")),
        "wealthP10": _num(econ_metrics.get("wealth_p10")),
        "wealthP50": _num(econ_metrics.get("wealth_p50")),
        "wealthP90": _num(econ_metrics.get("wealth_p90")),
        "wealthAsOfTick": int(wealth_as_of_tick),
        "townHallCash": treasury_net_position(economy.government),
        "homelessHouseholds": _num((getattr(economy, "last_housing_diagnostics", {}) or {}).get("homeless_household_count", 0.0)),
        "careDenials": _num(health["healthcare_denied_count"]) if "healthcare_denied_count" in health else None,
        "firmsOpen": len(firms),
        "firmsStruggling": struggling_count,
        "firmsGrowing": growing_count,
        "firmsSteady": steady_count,
        "bankActiveLoans": len(getattr(bank, "active_loans", []) or []) if bank is not None else None,
        "bankDefaultAmountThisTick": _num(getattr(bank, "last_tick_defaults", None)) if bank is not None else None,
        "bankDefaultsTotal": int(defaults_total) if defaults_total is not None else None,
        "publicWorksJobs": public_works_jobs,
        "happiness": (100.0 * happiness_sum / happiness_count) if happiness_count else None,
        "salesExceptRentThisWeek": float(sum(firm_sales.values())) if isinstance(firm_sales, dict) else None,
        "townHallIncome": _num(getattr(economy.government, "last_tick_revenue", None)),
        "familySupportPaid": (transfers + stimulus) if transfers is not None else None,
        "topTenthShare": _percent(econ_metrics.get("top_10_percent_share")),
        "bottomHalfShare": _percent(econ_metrics.get("bottom_50_percent_share")),
    }
    crew = town_crew(economy, list(firms))
    if crew is not None:
        curated["publicWorks"] = crew
    for sector in SECTORS:
        cnt = sector_price_cnt[sector]
        curated[SECTOR_KEYS[sector]] = (sector_price_sum[sector] / cnt) if cnt else None
    return curated
