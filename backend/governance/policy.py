"""Legal decisions and a one-week treasury forecast for hosted government."""

from copy import copy
from dataclasses import fields
from decimal import Decimal, InvalidOperation
import json
import math
import re
import unicodedata

from fiscal_guards import (
    annualized_debt_to_gdp,
    fiscal_reserve_floor,
    projected_public_works_startup_cost,
    trailing_gdp,
)
from food_credit import WEEKLY_GRANT, eligible_count
from policy_schema import (
    ORDERED_LEVERS,
    PROMPT_POLICY_LEVERS,
    SIMPLE_ENUM_LEVERS,
    SPENDING_LEVERS,
    TAX_LIMITS,
    is_ordered_increase,
    is_spending_increase,
    tax_max_step,
)
from policy_vectors import policy_group_errors
import starter_shops


_LEVERS = (*PROMPT_POLICY_LEVERS, "food_price_ceiling", "public_grocer")
_ATTRIBUTES = {"public_works": "public_works_toggle"}
_GROUPS = {"renters", "unemployed", "workers", "landlords", "private_grocers"}
_DISABLED = {
    "food_price_ceiling": {"food_price_ceiling": None},
    "public_grocer": {"public_grocer": None},
    "bailout": {"bailout_policy": "off", "bailout_target": "none", "bailout_budget": 0},
    "public_works": {"public_works": "off"},
    "food_credit": {"food_credit_policy": "off", "food_credit_weekly_budget": 0},
    "sector_subsidy": {"sector_subsidy_target": "none", "sector_subsidy_level": 0},
    "price_stabilization": {"price_stabilization_target": "none", "price_stabilization_level": "off"},
    "rent_stabilization": {"rent_stabilization_level": "off"},
    "surplus_distribution": {"surplus_distribution": "off"},
}
_BANS = {*_DISABLED, "higher_wage_tax"}
_PROFILE_FIELDS = {"objective", "beliefs", "priorities", "favor", "patience", "risk", "forbidden"}
_DECISION_FIELDS = {"changes", "reason", "evidence", "expected", "risk"}
_DOMAINS = {"town", "groups", "sectors", "food", "treasury"}
_PUBLIC_GROCER_FIELDS = {"weekly_units", "unit_price", "weekly_budget"}
_INCOME_FIRST_LEVERS = {
    "land_tax", "food_credit_policy", "food_credit_weekly_budget", "food_price_ceiling", "public_grocer"
}
_MONEY_LIMIT = 1_000_000_000
_DEFAULT_WAGE_TAX = 0.15
_EPSILON = 1e-8
_POLICY_COMMITMENTS = (
    "expansion_grant",
    "grocery_credit_grants",
    "public_works_startup",
    "public_works_reserve_floor",
    "remaining_bailout_authority",
    "infrastructure",
    "technology",
    "social",
    "unfunded_benefits",
)

_UNSAFE_TEXT = re.compile(
    r"(?:\w+://|www\.|<[!?/a-z][^<>]*>|&(?:lt|gt|#\d+|#x[\da-f]+);|"
    r"\b(?:sk-|gsk_|ghp_|github_pat_|xox[baprs]-|AIza)[\w-]{8,}|"
    r"\bbearer\s+[\w.-]{8,}|\b(?:api[_ -]?key|credential|secret|token|password)\s*[:=]\s*\S+)",
    re.IGNORECASE,
)
_EVIDENCE_PATH = re.compile(r"[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,4}")


class _DecisionError(ValueError):
    def __init__(self, code, proposed):
        super().__init__(code)
        self.proposed = proposed


def _public_text(value, limit, code, *, minimum=1):
    if type(value) is not str or len(value) > 32768:
        raise ValueError(code)
    value = value.strip()
    if (not minimum <= len(value) <= limit or _UNSAFE_TEXT.search(value)
            or any(unicodedata.category(c).startswith("C") and c not in "\n\t" for c in value)):
        raise ValueError(code)
    return value


def _selections(value, choices, limit, code):
    if type(value) is not list or len(value) > limit:
        raise ValueError(code)
    if any(type(item) is not str or item not in choices for item in value):
        raise ValueError(code)
    if len(set(value)) != len(value):
        raise ValueError(code)
    return list(value)


def _number(value, low, high, places, lever):
    if type(value) not in (int, float, Decimal):
        raise ValueError(lever)
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        raise ValueError(lever) from None
    if not amount.is_finite() or not Decimal(str(low)) <= amount <= Decimal(str(high)):
        raise ValueError(lever)
    if amount:
        _, digits, exponent = amount.as_tuple()
        significant_digits = "".join(map(str, digits)).rstrip("0")
        trailing_zeros = len(digits) - len(significant_digits)
        if exponent + trailing_zeros < -places:
            raise ValueError(lever)
    return float(amount) if places else int(amount)


def _lever_value(lever, value):
    if lever in TAX_LIMITS:
        return _number(value, *TAX_LIMITS[lever], 2 if lever == "land_tax" else 4, lever)
    if lever == "food_credit_weekly_budget":
        # This existing control has no application-specific upper bound.
        return _number(value, 0, Decimal("1.7976931348623157e308"), 2, lever)
    if lever == "food_price_ceiling":
        return None if value is None else _number(value, Decimal("0.01"), _MONEY_LIMIT, 2, lever)
    if lever == "public_grocer":
        if value is None:
            return None
        if type(value) is not dict or value.keys() != _PUBLIC_GROCER_FIELDS:
            raise ValueError(lever)
        if type(value["weekly_units"]) is not int:
            raise ValueError(lever)
        return {
            "weekly_units": _number(value["weekly_units"], 1, 1_000_000, 0, lever),
            "unit_price": _number(value["unit_price"], Decimal("0.01"), _MONEY_LIMIT, 2, lever),
            "weekly_budget": _number(value["weekly_budget"], Decimal("0.01"), _MONEY_LIMIT, 2, lever),
        }
    if lever in ORDERED_LEVERS:
        choices = ORDERED_LEVERS[lever]
        if type(value) is not type(choices[0]) or value not in choices:
            raise ValueError(lever)
        return value
    if lever in SIMPLE_ENUM_LEVERS and type(value) is str and value in SIMPLE_ENUM_LEVERS[lever]:
        return value
    raise ValueError(lever if lever in _LEVERS else "unknown_lever")


def _check_policy(policy, forbidden=(), *, wage_tax_limit=None):
    for ban in forbidden:
        if ban == "higher_wage_tax":
            if policy["wage_tax_rate"] > wage_tax_limit:
                raise ValueError(ban)
        elif any(policy[lever] != disabled for lever, disabled in _DISABLED[ban].items()):
            raise ValueError(ban)
    errors = policy_group_errors(policy)
    if errors:
        raise ValueError(next(iter(errors)))
    for target, level, inactive, code in (
        ("sector_subsidy_target", "sector_subsidy_level", 0, "sector_subsidy"),
        ("price_stabilization_target", "price_stabilization_level", "off", "price_stabilization"),
    ):
        if (policy[target] == "none") != (policy[level] == inactive):
            raise ValueError(code)
    if policy["food_credit_policy"] == "on" and policy["food_credit_weekly_budget"] <= 0:
        raise ValueError("food_credit_weekly_budget")


def validate_initial_policy(initial_policy, forbidden=()):
    """Validate and normalize a complete, resolved starting law."""
    if type(initial_policy) is not dict or initial_policy.keys() != set(_LEVERS):
        raise ValueError("incomplete_policy")
    if type(forbidden) is tuple:
        forbidden = list(forbidden)
    bans = _selections(forbidden, _BANS, len(_BANS), "forbidden")
    policy = {key: _lever_value(key, initial_policy[key]) for key in _LEVERS}
    _check_policy(policy, bans, wage_tax_limit=_DEFAULT_WAGE_TAX)
    return policy


def validate_profile(raw: dict, initial_policy: dict) -> dict:
    """Validate traits against the complete, resolved starting law."""
    if type(raw) is not dict or raw.keys() - _PROFILE_FIELDS:
        raise ValueError("invalid_profile")
    profile = {"objective": _public_text(raw.get("objective"), 1200, "objective")}
    if "beliefs" in raw:
        profile["beliefs"] = _public_text(raw["beliefs"], 800, "beliefs", minimum=0)
    if "priorities" in raw:
        priorities = raw["priorities"]
        if type(priorities) is not list or len(priorities) > 6:
            raise ValueError("priorities")
        profile["priorities"] = [_public_text(item, 80, "priorities") for item in priorities]
    for key, choices in (("patience", {"patient", "quick"}), ("risk", {"cautious", "balanced", "bold"})):
        if key in raw:
            value = raw[key]
            if type(value) is not str or value not in choices:
                raise ValueError(key)
            profile[key] = value
    for key, choices in (("favor", _GROUPS), ("forbidden", _BANS)):
        if key in raw:
            profile[key] = _selections(raw[key], choices, len(choices), key)
    validate_initial_policy(initial_policy, profile.get("forbidden", ()))
    return profile


def _snapshot(government):
    return {
        lever: copy(getattr(government, _ATTRIBUTES.get(lever, lever), None))
        for lever in _LEVERS
    }


def _stage(government, changes):
    staged = copy(government)
    for name in ("public_grocer", "bailout_cycle_sector_spend", "bailout_cycle_assisted_firms"):
        if hasattr(staged, name):
            setattr(staged, name, copy(getattr(staged, name)))
    for lever, value in changes.items():
        try:
            staged.set_lever(lever, copy(value))
        except Exception:
            raise ValueError(lever) from None
    return staged


def _work_counts(economy):
    config = economy.config.government
    population_basis = config.count_cannot_work_as_unemployed
    residents = economy.households
    labor_force = sum(h.can_work for h in residents)
    if population_basis:
        return labor_force, sum(not h.has_work for h in residents), len(residents)
    return labor_force, sum(h.can_work and not h.has_work for h in residents), labor_force


def _budget(economy, staged, gdp):
    state = economy.payment_state
    holds = state.get("restrictions", {})
    free = economy._payment_free_treasury_cash()
    people = len(economy.households)
    stimulus_ticks = getattr(economy, "post_warmup_stimulus_ticks", 0)
    duration = max(1, getattr(economy, "post_warmup_stimulus_duration", 0))
    # The reset phase starts the six payments only on the first trading
    # week. At the preceding boundary the countdown is still zero.
    opening = getattr(economy, "in_warmup", False) and economy.current_tick >= economy.warmup_ticks
    stimulus = min(free, 40.0 * people * (1.0 if opening else stimulus_ticks / duration))
    remaining = free - stimulus
    subsidy = max(0.0, min(0.05 * max(gdp, 1.0), 0.02 * remaining, remaining) - holds.get("G", 0.0))

    benefits = sum(not h.has_work for h in economy.households) * staged.get_unemployment_benefit_level()
    food_authorized = staged.food_credit_weekly_budget if staged.food_credit_policy == "on" else 0.0
    grocer = getattr(staged, "public_grocer", None)
    bailout = (max(0.0, staged.bailout_budget - staged.bailout_cycle_disbursed)
               if staged.bailout_policy != "off" else 0.0)
    project = state.get("services_project") or {}
    project_cost = project["quote"] if project.get("status") in {"authorized", "assigned"} else 0.0
    works_on = staged.public_works_toggle == "on"
    startup = projected_public_works_startup_cost(economy.firms) if works_on else 0.0
    reserve = fiscal_reserve_floor(gdp) if works_on and (startup or economy.government.public_works_toggle == "off") else 0.0
    components = {
        "stimulus": stimulus,
        "subsidy_reservation": subsidy,
        "ordinary_grocer_payroll_and_claims": starter_shops.forecast_ordinary_public_payroll(
            economy, grocer, minimum_wage=staged.get_minimum_wage(),
        ),
        "expansion_grant": grocer["weekly_budget"] if grocer else 0.0,
        "grocery_credit_grants": min(food_authorized, eligible_count(people) * WEEKLY_GRANT),
        "unfunded_services_project": max(0.0, project_cost - holds.get("project", 0.0)),
        "public_works_startup": startup,
        "public_works_reserve_floor": reserve,
        "remaining_bailout_authority": bailout,
        "infrastructure": staged.infrastructure_investment_budget,
        "technology": staged.technology_investment_budget,
        "social": staged.social_investment_budget,
        "unfunded_benefits": max(0.0, benefits - holds.get("B", 0.0)),
    }
    tested = math.fsum(components.values())
    return {
        "available_now": free,
        "already_restricted": math.fsum(holds.values()),
        "components": components,
        "amount_tested": tested,
        "additional_weekly_room_estimate": max(0.0, free - tested),
        "shortfall_estimate": max(0.0, tested - free),
        "authorizations": {
            "food_credit_weekly_budget": staged.food_credit_weekly_budget,
            "public_grocer_weekly_budget": components["expansion_grant"],
            "bailout_budget": staged.bailout_budget,
            "public_works_project_cost": startup,
            "potential_benefits": benefits,
            "active_services_project_cost": project_cost,
            "surplus_distribution": (
                "conditional_on_future_surplus" if staged.surplus_distribution == "on" else "off"
            ),
        },
        "read_as": {
            "period": "Next week only, US dollars in the simulation. Opening cash excludes existing holds.",
            "components": "Stimulus first, then subsidy envelope. Payroll uses covered incumbents and eligible "
                          "claims net of shop cash. Credit is capped at the eligible fifth's weekly grants. "
                          "Project and benefit components exclude cash already held. Other entries are translated "
                          "weekly budgets, remaining bailout authority, or startup and required reserve.",
            "authority": "Authorizations and estimated cash needs are separate from payments. No future "
                         "revenue or borrowing is assumed. Settlement can ration outlays.",
        },
    }


def _expansion_increases(current, proposed):
    return proposed is not None and (current is None or proposed["weekly_budget"] > current["weekly_budget"])


def _effective_subsidy_level(economy, policy):
    if economy.payment_sequence == "income_first" and policy["sector_subsidy_target"] not in {"food", "services"}:
        return 0
    return policy["sector_subsidy_level"]


def _stress(economy, gdp):
    government = economy.government
    return government.cash_balance < 0 or annualized_debt_to_gdp(government, gdp) >= 1.0


def _individual_guard(economy, lever, old, new, unemployment, stress):
    if old == new:
        return
    if economy.payment_sequence != "income_first" and lever in _INCOME_FIRST_LEVERS:
        raise ValueError("requires_income_first")
    if lever in TAX_LIMITS:
        if abs(new - old) > tax_max_step(lever) + _EPSILON:
            raise ValueError("tax_step_too_large")
        if stress and new < old:
            raise ValueError("tax_cut_during_fiscal_stress")
    if lever in ORDERED_LEVERS:
        order = ORDERED_LEVERS[lever]
        if abs(order.index(new) - order.index(old)) > 1:
            raise ValueError("ordered_step_too_large")
    if stress and (
        (lever in SPENDING_LEVERS and is_spending_increase(lever, old, new))
        or (lever == "public_grocer" and _expansion_increases(old, new))
    ):
        raise ValueError("spending_increase_during_fiscal_stress")
    if lever == "minimum_wage_policy" and (unemployment is None or unemployment >= 0.30):
        if is_ordered_increase(lever, old, new):
            raise ValueError("minimum_wage_increase_during_extreme_unemployment")
    if lever == "public_works" and new == "on" and (unemployment is None or unemployment < 0.25):
        raise ValueError("public_works_requires_severe_unemployment")


def legal_options(economy, policy: dict, profile: dict) -> dict:
    """Advertise locally legal moves. Linked changes and funding are checked as a plan."""
    gdp = trailing_gdp(economy)
    _, unemployed, basis = _work_counts(economy)
    unemployment = unemployed / basis if basis else None
    stress = _stress(economy, gdp)
    forbidden = profile.get("forbidden", ())
    banned_levers = {lever for ban in forbidden if ban in _DISABLED for lever in _DISABLED[ban]}
    budget = _budget(economy, economy.government, gdp)
    menu = {}
    for lever in _LEVERS:
        if lever in banned_levers:
            continue
        if economy.payment_sequence != "income_first" and lever in _INCOME_FIRST_LEVERS:
            continue
        old = policy[lever]
        if lever in TAX_LIMITS:
            low, high = TAX_LIMITS[lever]
            step = tax_max_step(lever)
            low = old if stress else max(low, old - step)
            high = old if lever == "wage_tax_rate" and "higher_wage_tax" in forbidden else min(high, old + step)
            if high > low:
                menu[lever] = [round(low, 4), round(high, 4)]
            continue
        if lever == "food_price_ceiling":
            menu[lever] = "null to lift, or a positive price in whole cents, at most $1 billion"
            continue
        if lever == "public_grocer":
            if not stress or old is not None:
                menu[lever] = (
                    "null for ordinary service, or {weekly_units, unit_price, weekly_budget}. Positive integer "
                    "units up to 1 million, dollars in cents up to $1 billion."
                    + (" Keep or reduce the current weekly budget under fiscal stress." if stress else "")
                )
            continue
        if lever == "food_credit_weekly_budget":
            if not stress or old:
                menu[lever] = (
                    "nonnegative weekly dollars in whole cents"
                    + (" up to the current authorization under fiscal stress" if stress else "")
                )
            continue
        values = ORDERED_LEVERS.get(lever) or sorted(SIMPLE_ENUM_LEVERS[lever])
        allowed = []
        for value in values:
            try:
                _individual_guard(economy, lever, old, value, unemployment, stress)
            except ValueError:
                continue
            if lever == "public_works" and value == "on" and old == "off":
                fees = projected_public_works_startup_cost(economy.firms) + fiscal_reserve_floor(gdp)
                if fees > budget["available_now"] - budget["components"]["stimulus"] - budget["components"]["subsidy_reservation"]:
                    continue
            allowed.append(value)
        if any(value != old for value in allowed):
            menu[lever] = allowed
    return {
        "permitted_changes": menu,
        "conditions": [
            "Tax pairs are inclusive ranges. Tax rates move by at most 0.05 with a maximum of 0.50 "
            "(0.30 for investment tax), to four decimals. Land tax is dollars per space per week, "
            "up to $5.00 with a $0.50 step, in cents. Ordered choices can move one step.",
            "A wage-tax ban caps the starting rate at 0.15 and forbids any later increase. A food-credit "
            "ban requires off and a zero budget. Other typed bans disable their complete programs.",
            "Active food credit needs a positive budget. Sector subsidy and price stabilization both need "
            "a target and an active level. Clear both fields to disable either. Bailouts need a matching "
            "scope and positive budget. Off requires no target or budget. Only Food and Services draw "
            "on the sector subsidy reserve in income_first towns.",
            "New public works requires latest-week unemployment of at least 25%, startup money and the "
            "fiscal reserve. A wage-floor increase requires latest-week unemployment below 30%.",
            "Negative cash or public debt at least annualized GDP blocks tax cuts and spending increases. "
            "Opening or increasing a cash commitment requires the full one-week budget to fit available cash. "
            "Current laws and reductions can continue under rationing.",
            "Tax and spending forecasts exclude future revenue. Surplus distribution is conditional. "
            "A food ceiling caps all posted food prices. Shops bear their costs. A public target depends "
            "on staffing, capacity and funding. Households choose where to shop.",
        ],
        "budget": budget,
    }


def _unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate_key")
        obj[key] = value
    return obj


def _reject_constant(_):
    raise ValueError("nonfinite_number")


def _read_json(raw):
    if type(raw) is not str:
        raise ValueError("invalid_response")
    if len(raw) > 32768:
        raise ValueError("response_too_large")
    try:
        if len(raw.encode("utf-8")) > 32768:
            raise ValueError("response_too_large")
        return json.loads(raw, object_pairs_hook=_unique_object, parse_float=Decimal, parse_constant=_reject_constant)
    except (json.JSONDecodeError, UnicodeError, RecursionError, InvalidOperation):
        raise ValueError("invalid_json") from None
    except ValueError as exc:
        safe = str(exc) if str(exc) in {"duplicate_key", "nonfinite_number", "response_too_large"} else "invalid_json"
        raise ValueError(safe) from None


def _check_evidence(paths, report):
    if type(paths) is not list or not 1 <= len(paths) <= 8:
        raise ValueError("evidence")
    seen = set()
    for path in paths:
        if type(path) is not str or len(path) > 128 or not _EVIDENCE_PATH.fullmatch(path) or path in seen:
            raise ValueError("evidence")
        parts = path.split(".")
        node = report if parts[0] in _DOMAINS else None
        for part in parts:
            node = node.get(part) if isinstance(node, dict) else None
        if type(node) not in (int, float) or not math.isfinite(node):
            raise ValueError("evidence")
        seen.add(path)
    return list(paths)


def _validate_package(economy, report, proposed, forecast):
    government = economy.government
    current = _snapshot(government)
    changes = {lever: value for lever, value in proposed.items() if value != current[lever]}
    if proposed and not changes:
        raise ValueError("no_effective_changes")
    if not changes:
        if forecast is not None:
            forecast.update(_budget(economy, government, trailing_gdp(economy)))
        return changes
    forbidden = report["government"].get("forbidden", ())
    candidate = {**current, **changes}
    _check_policy(candidate, forbidden, wage_tax_limit=current["wage_tax_rate"])
    gdp = trailing_gdp(economy)
    _, unemployed, basis = _work_counts(economy)
    unemployment = unemployed / basis if basis else None
    stress = _stress(economy, gdp)
    for lever, value in changes.items():
        _individual_guard(economy, lever, current[lever], value, unemployment, stress)
    subsidy_increases = _effective_subsidy_level(economy, candidate) > _effective_subsidy_level(economy, current)
    if stress and subsidy_increases:
        raise ValueError("spending_increase_during_fiscal_stress")
    staged = _stage(government, changes)
    after = _budget(economy, staged, gdp)
    if forecast is not None:
        forecast.update(after)
    if after["shortfall_estimate"] > _EPSILON:
        before = _budget(economy, government, gdp)
        # Reprice the candidate grocer at the old floor to isolate wage-driven
        # costs. Repeal alone can bring back ordinary payroll.
        previous_floor = government.get_minimum_wage()
        wage_commitment_increases = False
        if staged.get_minimum_wage() > previous_floor:
            payroll_at_previous_floor = starter_shops.forecast_ordinary_public_payroll(
                economy, staged.public_grocer, minimum_wage=previous_floor,
            )
            payroll_increase = after["components"]["ordinary_grocer_payroll_and_claims"] - payroll_at_previous_floor
            wage_commitment_increases = payroll_increase > _EPSILON
        opens_or_increases = (
            any(current[k] == "off" and candidate[k] == "on" for k in ("public_works", "food_credit_policy"))
            or (current["bailout_policy"] == "off" and candidate["bailout_policy"] != "off")
            or subsidy_increases
            or wage_commitment_increases
            or any(after["components"][k] > before["components"][k] + _EPSILON for k in _POLICY_COMMITMENTS)
        )
        if opens_or_increases:
            raise ValueError("insufficient_cash")
    return changes


def validate_decision(raw: str, report: dict, economy, *, forecast=None) -> dict:
    """Validate the public decision and optionally fill a fresh forecast mapping."""
    payload = _read_json(raw)
    if type(payload) is not dict:
        raise ValueError("invalid_decision")
    values = payload.get("changes")
    proposed = {}
    error = None
    if type(values) is dict:
        for lever, value in values.items():
            try:
                proposed[lever] = _lever_value(lever, value)
            except ValueError as exc:
                error = error or str(exc)
    try:
        if payload.keys() != _DECISION_FIELDS or type(values) is not dict:
            raise ValueError("invalid_decision")
        if error:
            raise ValueError(error)
        public = {
            field: _public_text(payload[field], limit, field)
            for field, limit in (("reason", 600), ("expected", 400), ("risk", 400))
        }
        evidence = _check_evidence(payload["evidence"], report)
        changes = _validate_package(economy, report, proposed, forecast)
    except ValueError as exc:
        raise _DecisionError(str(exc), proposed) from None
    return {"changes": changes, **public, "evidence": evidence}


def apply_decision(economy, decision: dict) -> dict:
    """Commit a validated plan via the normal setters and manual wage-floor rule."""
    if not decision["changes"]:
        return {}
    government = economy.government
    current = _snapshot(government)
    changes = {
        lever: value for lever, raw in decision["changes"].items()
        if (value := _lever_value(lever, raw)) != current[lever]
    }
    if not changes:
        return {}
    _check_policy({**current, **changes})
    staged = _stage(government, changes)
    field_writes = []
    for field in fields(government):
        original = getattr(government, field.name)
        updated = getattr(staged, field.name)
        if original is not updated and original != updated:
            field_writes.append((government, field.name, original, updated))
    if "minimum_wage_policy" in changes:
        floor = staged.get_minimum_wage()
        field_writes.extend(
            (firm, "wage_offer", firm.wage_offer, floor)
            for firm in economy.firms if firm.wage_offer < floor
        )
    applied = []
    try:
        for obj, name, original, updated in field_writes:
            applied.append((obj, name, original))
            setattr(obj, name, updated)
    except Exception:
        for obj, name, original in reversed(applied):
            object.__setattr__(obj, name, original)
        raise ValueError("policy_commit_failed") from None
    return {lever: copy(getattr(government, _ATTRIBUTES.get(lever, lever))) for lever in changes}
