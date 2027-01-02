"""Experiment: Food staff quality in capacity (A) and the benefit in the wage floor (B).

Two rules may hide what a policy does to Food shops. A: skill, experience,
wellbeing and infrastructure speed up planned output, which is then capped at
what the same number of basic workers could make. B: no private Food shop may
offer less than 1.5 times the benefit. Each has an off-by-default alternative
(``firms.food_staff_raise_capacity``, ``households.benefit_decides_job_offers``).

    python backend/tools/benchmarks/run_food_capacity_wage_floor.py run --seeds 42,43,44 --jobs 4
    python backend/tools/benchmarks/run_food_capacity_wage_floor.py identity --main-root ../main
    python backend/tools/benchmarks/run_food_capacity_wage_floor.py status
    python backend/tools/benchmarks/run_food_capacity_wage_floor.py report

``run`` can be stopped and started again: finished runs are kept and reused as
long as the engine code and settings have not changed. ``status`` lists what is
left. The second round adds A2, which measures staff against the usual staff on main
(``divisor`` works that figure out from main's own runs), B2, which lets shops
and public employers remember a refused offer (``firms.shops_remember_refusals``),
and ``-nogain`` arms: infrastructure is paid for but never makes anyone faster.

Every run is its own process with one numeric thread, at low priority. The engine is only read
after each week, apart from a wrapper that looks at each Food shop's output as
it is made and passes it on unchanged.
"""

from __future__ import annotations

import argparse
import contextlib
import csv
import importlib.util
import io
import itertools
import json
import math
import os
import statistics
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any

HERE = Path(__file__).resolve()
REPO = HERE.parents[3]
RESULTS = REPO / "benchmarks" / "food-capacity-wage-floor"
RAW = REPO / "benchmarks" / "results" / "food-capacity-wage-floor-2"

CAPACITY = "firms.food_staff_raise_capacity"
BENEFIT = "households.benefit_decides_job_offers"
USUAL = "firms.food_staff_usual_output"
REMEMBER = "firms.shops_remember_refusals"
RULES = {"main": {}, "A": {CAPACITY: True}, "B": {BENEFIT: True}, "AB": {CAPACITY: True, BENEFIT: True},
         "A2": {CAPACITY: True}, "B2": {BENEFIT: True, REMEMBER: True},
         "A2B2": {CAPACITY: True, BENEFIT: True, REMEMBER: True}}
NO_GAIN = "-nogain"
ROUND_2 = ["main", "A2", "B2", "A2B2"]
INFRASTRUCTURE = ("none", "high")
MINIMUM_WAGE = ("low", "neutral")
WINDOWS = {"weeks 11-52": (11, 52), "weeks 53-104": (53, 104), "weeks 105-208": (105, 208),
           "weeks 157-208": (157, 208)}
JUDGED = "weeks 105-208"


def _evaluator() -> Any:
    """The evidence panel's state digest and money measure, always from this checkout."""
    spec = importlib.util.spec_from_file_location("_panel_worker", HERE.with_name("evidence_panel_worker.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _staff_multiplier(economy: Any, firm: Any) -> float:
    """How much faster this shop's staff are than basic workers, with infrastructure."""
    total = 0.0
    for household_id in firm.employees:
        person = economy.household_lookup[household_id]
        years = person.category_experience.get(firm.good_category, 0) / 52.0
        total += (1.0 + person.skills_level * 0.25 + min(years * 0.05, 0.5)) * person.get_performance_multiplier()
    return total / len(firm.employees) * economy.government.infrastructure_productivity_multiplier


def _watch_output(economy: Any, seen: list[dict[str, float]]) -> None:
    """Note what each private Food shop planned, could make and made."""
    original = economy._calculate_experience_adjusted_production
    raises_capacity = economy.config.firms.food_staff_raise_capacity

    def watched(firm: Any, planned: float, **kwargs: Any) -> float:
        made = original(firm, planned, **kwargs)
        if firm.good_category == "Food" and not firm.is_baseline and firm.employees:
            staff_cap = firm._capacity_for_workers(len(firm.employees)) * (
                firm.supply_shock_multiplier if firm.staff_output_multiplier != 1.0 else 1.0)
            multiplier = _staff_multiplier(economy, firm)
            limits = firm.decision_diagnostics
            seen.append({
                "staff_cap": float(made >= 0.999 * staff_cap),
                "equipment_cap": float(made >= 0.999 * firm.production_capacity_units),
                "wants_more": float(limits.get("production_governor_inventory_deficit", 0.0)
                                    >= limits.get("production_governor_max_possible_production", math.inf)),
                "multiplier": multiplier,
                "staff": float(len(firm.employees)),
                "made": made,
                "planned": planned,
                # With A on, the plan already counts on these staff, so nothing is lost this way.
                "lost": 0.0 if raises_capacity
                else max(0.0, planned * multiplier - made),
            })
        return made

    economy._calculate_experience_adjusted_production = watched


def _mean(values: Any) -> float | None:
    values = [value for value in values if value is not None]
    return float(sum(values) / len(values)) if values else None


def _median(values: Any) -> float | None:
    values = list(values)
    return float(statistics.median(values)) if values else None


def _week(economy: Any, seen: list[dict[str, float]], before: set[int], people: Any) -> dict[str, Any]:
    """One week's measures. Food means every Food shop unless the name says private."""
    firms, government = economy.firms, economy.government
    households = economy.households
    food = [firm for firm in firms if firm.good_category == "Food"]
    private = [firm for firm in food if not firm.is_baseline]
    offers = economy.get_posted_wage_offers()
    benefit = government.get_unemployment_benefit_level()
    minimum = government.get_minimum_wage()
    posted = [(offers[firm.firm_id], firm.get_wage_offer_floor(benefit), firm.last_tick_planned_hires > 0)
              for firm in private if firm.firm_id in offers]
    at_floor = [float(offer <= floor + 1e-6) for offer, floor, _ in posted]
    private_ids = {firm.firm_id for firm in private} | before
    hired = {event["household_id"]: event["firm_id"] for event in economy.last_labor_events
             if event["event_type"] == "hire"}
    quits = layoffs = 0
    for event in economy.last_labor_events:
        if event["event_type"] != "layoff" or event["firm_id"] not in private_ids:
            continue
        own_choice = event.get("reason_code") in {"unpaid", "runs_own_shop"}
        if own_choice or hired.get(event["household_id"], event["firm_id"]) != event["firm_id"]:
            quits += 1
        else:
            layoffs += 1
    units = sum(firm.last_units_sold for firm in food)
    revenue = sum(firm.last_revenue for firm in food)
    planned = sum(firm.last_tick_planned_hires for firm in private)
    hires = sum(firm.last_tick_actual_hires for firm in private)
    wages = [firm.actual_wages.get(worker, firm.wage_offer) for firm in private for worker in firm.employees]
    liquid = [person.cash_balance + max(0.0, person.bank_deposit) for person in households]
    jobless = [person for person in households if person.can_work and not person.has_work]
    able = sum(1 for person in households if person.can_work)
    open_now = {firm.firm_id for firm in firms if not firm.is_baseline}
    made = sum(row["made"] for row in seen)
    public = [firm for firm in firms if firm.is_baseline and firm.good_category != "Healthcare"]
    landlords = [firm for firm in firms if firm.good_category == "Housing"]
    services = [firm for firm in firms if firm.good_category == "Services" and not firm.is_baseline]
    return {
        "food_output": float(sum(firm.last_units_produced for firm in food)),
        "private_food_output": made,
        "food_sales": float(units),
        "food_price": revenue / units if units > 0 else None,
        "food_price_posted": _median(firm.price for firm in private),
        "food_staff": float(sum(len(firm.employees) for firm in food)),
        "private_food_staff": float(sum(len(firm.employees) for firm in private)),
        "private_food_shops": float(len(private)),
        "at_staff_cap": _mean(row["staff_cap"] for row in seen),
        "at_equipment_cap": _mean(row["equipment_cap"] for row in seen),
        "wants_more": _mean(row["wants_more"] for row in seen),
        "staff_multiplier": _mean(row["multiplier"] for row in seen),
        "staff_multiplier_by_staff": sum(row["multiplier"] * row["staff"] for row in seen)
        / sum(row["staff"] for row in seen) if seen else None,
        "lost_to_cap_share": sum(row["lost"] for row in seen) / made if made > 0 else None,
        "food_offer": _median(offer for offer, _, _ in posted),
        "at_legal_floor": _mean(at_floor),
        "at_legal_floor_hiring": _mean(float(offer <= floor + 1e-6) for offer, floor, hiring in posted if hiring),
        "at_minimum_wage": _mean(float(offer <= minimum + 1e-6) for offer, _, _ in posted),
        "below_benefit": _mean(float(offer < benefit) for offer, _, _ in posted),
        "services_offer": _median(offers[firm.firm_id] for firm in firms
                                  if firm.good_category == "Services" and firm.firm_id in offers),
        "food_pay": _median(wages),
        "food_openings": float(planned),
        "food_unfilled": float(max(0, planned - hires)),
        "food_hires": float(hires),
        "food_quits": float(quits),
        "food_layoffs": float(layoffs),
        "refused_for_pay": float(sum(firm.last_tick_reservation_reject_count for firm in private
                                     if firm.last_tick_planned_hires > firm.last_tick_actual_hires)),
        "public_openings": float(sum(firm.last_tick_planned_hires for firm in public)),
        "public_unfilled": float(sum(max(0, firm.last_tick_planned_hires - firm.last_tick_actual_hires)
                                     for firm in public)),
        "landlord_staff": float(sum(len(firm.employees) for firm in landlords)),
        "landlord_offer": _mean(firm.wage_offer for firm in landlords),
        "rent": _mean(firm.price for firm in landlords),
        "services_staff": float(sum(len(firm.employees) for firm in services)),
        "services_sales_value": float(sum(firm.last_revenue for firm in services)),
        "unemployment": len(jobless) / able if able else None,
        "food_spending_per_household": revenue / len(households),
        "short_of_food": sum(1 for person in households
                             if person.food_consumed_this_tick < person.min_food_per_tick) / len(households),
        "median_money": _median(liquid),
        "happiness": float(people.mean([person.happiness for person in households])),
        "health": float(people.mean([person.health for person in households])),
        "all_sales_value": float(sum(firm.last_revenue for firm in firms)),
        "food_closures": float(len(before - open_now)),
        "treasury": float(government.cash_balance),
        "infrastructure_multiplier": float(government.infrastructure_productivity_multiplier),
        "infrastructure_spent": float(getattr(economy, "last_tick_gov_infrastructure_spending", 0.0) or 0.0),
    }


SHOP_FIELDS = ("week", "shop", "offer", "floor", "openings", "unfilled", "asked", "staff", "price", "raise_reason",
               "unemployment_average", "most_it_can_pay")


def _shops(economy: Any, week: int) -> list[list[Any]]:
    """Each private Food shop's offer and what came of it, in ``SHOP_FIELDS`` order."""
    offers, benefit = economy.get_posted_wage_offers(), economy.government.get_unemployment_benefit_level()
    rows = []
    for firm in economy.firms:
        if firm.good_category != "Food" or firm.is_baseline or firm.firm_id not in offers:
            continue
        notes = firm.decision_diagnostics
        rows.append([
            week, firm.firm_id, round(offers[firm.firm_id], 4), round(firm.get_wage_offer_floor(benefit), 4),
            firm.last_tick_planned_hires, max(0, firm.last_tick_planned_hires - firm.last_tick_actual_hires),
            round(float(firm.last_tick_median_rejected_reservation_wage or 0.0), 3), len(firm.employees),
            round(firm.price, 4), notes.get("wage_raise_reason", ""), round(float(economy.unemployment_short_ma), 4),
            round(float(notes.get("max_affordable_base_wage", 0.0) or 0.0), 3),
        ])
    return rows


def _hold_gain_at_zero() -> None:
    """Spend the infrastructure budget as usual, but let it make nobody faster."""
    from agents import GovernmentAgent

    invest = GovernmentAgent.invest_in_infrastructure

    def spend_only(government: Any) -> float:
        spent = invest(government)
        government.infrastructure_productivity_multiplier = 1.0
        return spent

    GovernmentAgent.invest_in_infrastructure = spend_only


def simulate(spec: dict[str, Any]) -> dict[str, Any]:
    """One town. ``root`` is the checkout whose engine runs."""
    sys.path[0] = str(Path(spec["root"]).resolve() / "backend")
    evaluator = _evaluator()
    import random

    import numpy as np

    from config import CONFIG, clone_config, use_config
    from sim_setup import build_economy_from_setup

    seed, started = int(spec["seed"]), time.perf_counter()
    rows, digests, shops = [], [], []
    if spec.get("no_gain"):
        _hold_gain_at_zero()
    with use_config(clone_config()), contextlib.redirect_stdout(io.StringIO()):
        random.seed(seed)
        np.random.seed(seed)
        CONFIG.random_seed = seed
        setup = SimpleNamespace(
            num_households=int(spec["households"]), num_firms=5, payment_sequence=spec["sequence"],
            enable_llm_government=False, disable_stabilizers=False, disabled_agents=[], initial_policy={},
        )
        economy, _ = build_economy_from_setup(
            setup, seed, config_overrides=dict(spec["overrides"]), extra_levers=dict(spec["levers"]))
        measured = bool(spec.get("measure", True))
        seen: list[dict[str, float]] = []
        if measured:
            _watch_output(economy, seen)
        money_start = evaluator.total_money_net_of_injections(economy)
        drift = 0.0
        for week in range(1, int(spec["weeks"]) + 1):
            seen.clear()
            before = {firm.firm_id for firm in economy.firms if firm.good_category == "Food" and not firm.is_baseline}
            economy.step()
            if measured:
                rows.append({"week": week, **_week(economy, seen, before, np)})
                shops += _shops(economy, week)
            drift = max(drift, abs(evaluator.total_money_net_of_injections(economy) - money_start))
            if week % 8 == 0 or week == int(spec["weeks"]):
                digests.append(evaluator.state_components(economy)["combined"])
        money_end = evaluator.total_money_net_of_injections(economy)
    return {"spec": spec, "rows": rows, "shops": shops, "digests": digests, "money_drift": money_end - money_start,
            "money_drift_max": drift, "money_start": money_start, "seconds": time.perf_counter() - started}


def _finished(spec: dict[str, Any], out: Path) -> dict[str, Any] | None:
    """The saved run, if it used this spec and this engine."""
    if not out.exists():
        return None
    done = json.loads(out.read_text(encoding="utf-8"))
    return done if done["spec"] == spec else None


def _execute(spec: dict[str, Any], out: Path) -> dict[str, Any]:
    """Run a spec in its own process, or reuse a finished run with the same spec."""
    done = _finished(spec, out)
    if done is not None:
        return done
    out.parent.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PYTHONHASHSEED": "0", "PYTHONDONTWRITEBYTECODE": "1"}
    env.update({name: "1" for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS")})
    finished = subprocess.run([sys.executable, str(HERE), "one", json.dumps(spec), str(out)],
                              env=env, capture_output=True, text=True, check=False,
                              creationflags=getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0))
    if finished.returncode:
        raise RuntimeError(f"{out.name} failed:\n{finished.stderr[-4000:]}")
    done = json.loads(out.read_text(encoding="utf-8"))
    print(f"finished {out.stem} in {done['seconds']:.0f} s", flush=True)
    return done


def _source() -> str:
    """Commit and uncommitted engine changes, so a finished run is never reused for other code."""
    import hashlib

    engine = hashlib.sha256()
    for path in sorted((REPO / "backend").glob("*.py")):
        engine.update(path.read_bytes().replace(b"\r\n", b"\n"))
    return engine.hexdigest()[:16]


def usual_output(args: argparse.Namespace) -> float:
    """What private Food staff on main make against basic workers, without infrastructure.

    Average of weeks 11 to 208, each shop counted by its staff, over every seed
    and both minimum wages of main's own runs.
    """
    runs = [json.loads(path.read_text(encoding="utf-8")) for path in sorted(args.raw.glob("main-infra_none-*.json"))]
    if len(runs) < len(args.main_seeds) * len(MINIMUM_WAGE) or any(run["spec"]["source"] != _source() for run in runs):
        raise SystemExit("Run --rules main first: A2 is measured against main's own staff.")
    return round(_mean(_mean(row["staff_multiplier_by_staff"] for row in run["rows"] if row["week"] >= 11)
                       for run in runs), 3)


def divisor(args: argparse.Namespace) -> None:
    print(usual_output(args))


def _spec(rule: str, infrastructure: str, wage: str, seed: int, args: argparse.Namespace) -> dict[str, Any]:
    base = rule.removesuffix(NO_GAIN)
    overrides = {**RULES[base], **({USUAL: usual_output(args)} if base.startswith("A2") else {})}
    return {"root": str(REPO), "source": _source(), "rule": rule, "overrides": overrides, "seed": seed,
            "no_gain": rule.endswith(NO_GAIN),
            "levers": {"infrastructure_spending": infrastructure, "minimum_wage_policy": wage},
            "sequence": "income_first", "households": args.households, "weeks": args.weeks}


def _parallel(jobs: int, tasks: list[tuple[dict[str, Any], Path]]) -> list[dict[str, Any]]:
    with ThreadPoolExecutor(max_workers=min(4, jobs)) as pool:
        return list(pool.map(lambda task: _execute(*task), tasks))


def _tasks(args: argparse.Namespace) -> list[tuple[dict[str, Any], Path]]:
    """Every run of the grid, one seed at a time, so an early stop leaves whole seeds."""
    tasks = []
    for seed in args.seeds:
        for infrastructure, wage, rule in itertools.product(args.infrastructure, MINIMUM_WAGE, args.rules):
            name = f"{rule}-infra_{infrastructure}-wage_{wage}-s{seed}.json"
            tasks.append((_spec(rule, infrastructure, wage, seed, args), args.raw / name))
    return tasks


def status(args: argparse.Namespace) -> None:
    tasks = _tasks(args)
    left = [out.stem for spec, out in tasks if _finished(spec, out) is None]
    print(f"{len(tasks) - len(left)} of {len(tasks)} runs finished")
    print("\n".join(left))


def run(args: argparse.Namespace) -> None:
    started = time.perf_counter()
    done = _parallel(args.jobs, _tasks(args))
    print(f"{len(done)} runs, {_mean(item['seconds'] for item in done):.0f} s each, "
          f"{(time.perf_counter() - started) / 60:.1f} min in all")


def identity(args: argparse.Namespace) -> None:
    """Both switches off against the engine on ``main``: every checked state digest must match."""
    cases = [("income_first", {"infrastructure_spending": "high", "minimum_wage_policy": "low"}, seed, args.weeks)
             for seed in args.seeds]
    if args.all_sequences:
        cases += [(sequence, {}, args.seeds[0], min(104, args.weeks)) for sequence in ("income_late", "legacy")]
    tasks = []
    for sequence, levers, seed, weeks in cases:
        for label, root in (("main", args.main_root), ("off", REPO)):
            spec = {"root": str(Path(root).resolve()), "source": _source(), "overrides": {}, "seed": seed,
                    "levers": levers, "sequence": sequence, "households": args.households, "weeks": weeks,
                    "measure": False}
            tasks.append((spec, args.raw / f"identity-{sequence}-s{seed}-{label}.json"))
    done = _parallel(args.jobs, tasks)
    lines = ["sequence,seed,weeks,infrastructure,minimum_wage,digests_compared,identical"]
    for (sequence, levers, seed, weeks), main_run, off_run in zip(cases, done[::2], done[1::2]):
        same = main_run["digests"] == off_run["digests"]
        lines.append(f"{sequence},{seed},{weeks},{levers.get('infrastructure_spending', 'default')},"
                     f"{levers.get('minimum_wage_policy', 'default')},{len(off_run['digests'])},{same}")
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / f"{args.out}identity.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


def _offer_response(runs: list[dict[str, Any]], first_week: int = 53) -> list[dict[str, Any]]:
    """How a private Food shop's offer moves the week after its jobs filled, or did not."""
    groups: dict[tuple[Any, ...], list[tuple[float, bool, float, float]]] = {}
    for done in runs:
        spec = done["spec"]
        shops = [dict(zip(SHOP_FIELDS, row)) for row in done["shops"]]
        weeks = {(shop["shop"], shop["week"]): shop for shop in shops}
        for shop in shops:
            following = weeks.get((shop["shop"], shop["week"] + 1))
            if shop["week"] < first_week or following is None:
                continue
            if not shop["openings"]:
                outcome = "no openings"
            elif not shop["unfilled"]:
                outcome = "all filled"
            else:
                outcome = "unfilled, pay refused" if shop["asked"] > shop["offer"] else "unfilled, nobody to hire"
            key = (spec["rule"], spec["levers"]["minimum_wage_policy"], spec["seed"], outcome)
            groups.setdefault(key, []).append(
                (following["offer"] - shop["offer"], shop["offer"] <= shop["floor"] + 1e-6, shop["offer"], shop["asked"]))
    rows = []
    for (rule, wage, seed, outcome), moves in sorted(groups.items()):
        rows.append({
            "rule": rule, "minimum_wage": wage, "seed": seed, "outcome": outcome, "shop_weeks": len(moves),
            "raised_next_week": _mean(float(move[0] > 1e-6) for move in moves),
            "cut_next_week": _mean(float(move[0] < -1e-6) for move in moves),
            "mean_change": _mean(move[0] for move in moves), "at_legal_floor": _mean(float(move[1]) for move in moves),
            "mean_offer": _mean(move[2] for move in moves), "mean_ask_of_refusers": _mean(move[3] for move in moves),
        })
    return rows


def _write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({key: f"{value:.6g}" if isinstance(value, float) else value for key, value in row.items()})
    print(f"{len(rows)} rows in {path}")


def report(args: argparse.Namespace) -> None:
    """One CSV row per run and window, and how offers respond to unfilled jobs."""
    rows, runs = [], []
    for path in sorted(args.raw.glob("*-infra_*.json")):
        done = json.loads(path.read_text(encoding="utf-8"))
        runs.append(done)
        spec = done["spec"]
        for window, (first, last) in WINDOWS.items():
            weeks = [row for row in done["rows"] if first <= row["week"] <= last]
            if not weeks:
                continue
            row = {"rule": spec["rule"], "infrastructure": spec["levers"]["infrastructure_spending"],
                   "minimum_wage": spec["levers"]["minimum_wage_policy"], "seed": spec["seed"], "window": window}
            for name in weeks[0]:
                if name != "week":
                    row[name] = _mean(week[name] for week in weeks)
            row["food_closures"] = sum(week["food_closures"] for week in weeks)
            row["money_drift_max"] = done["money_drift_max"]
            rows.append(row)
    _write_csv(RESULTS / f"{args.out}runs.csv", rows)
    _write_csv(RESULTS / f"{args.out}offer_response.csv", _offer_response(runs))


def main(argv: list[str]) -> int:
    if argv and argv[0] == "one":
        out = Path(argv[2])
        partial = out.with_suffix(".partial")
        partial.write_text(json.dumps(simulate(json.loads(argv[1]))), encoding="utf-8")
        partial.replace(out)  # a stopped run never leaves half a result behind
        return 0
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("run", "status", "divisor", "identity", "report"))
    parser.add_argument("--seeds", type=lambda text: [int(part) for part in text.split(",")], default=[42, 43, 44])
    parser.add_argument("--rules", type=lambda text: text.split(","), default=ROUND_2)
    parser.add_argument("--infrastructure", type=lambda text: text.split(","), default=list(INFRASTRUCTURE))
    parser.add_argument("--main-seeds", type=lambda text: [int(part) for part in text.split(",")], default=[42, 43, 44])
    parser.add_argument("--weeks", type=int, default=208)
    parser.add_argument("--households", type=int, default=1000)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--raw", type=Path, default=RAW)
    parser.add_argument("--main-root", type=Path, help="a checkout of main, for identity")
    parser.add_argument("--all-sequences", action="store_true", help="identity on income_late and legacy too")
    parser.add_argument("--out", default="round2-", help="start of the result file names")
    args = parser.parse_args(argv)
    {"run": run, "status": status, "divisor": divisor, "identity": identity, "report": report}[args.command](args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
