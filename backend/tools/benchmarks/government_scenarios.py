"""Offline, matched policy contrasts on the same economy used by the dashboard.

Each invocation runs one arm. See docs/government.md for the comparison protocol.
Synthetic replies exercise the hosted interface. They say nothing about how a
particular live model would govern. This command has no network transport.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import math
import statistics
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from config import use_config
from governance.provider import HostedProvider
from governance.session import GovernmentSession
from server import SimulationManager
from starter_shops import is_public_grocer
from tools.benchmarks.panel_money import total_money_net_of_injections
from tools.benchmarks.regression_snapshot import snapshot_economy

ARMS = ("fixed", "hold", "cap", "public", "combined", "replay", "nonbinding", "discount")
MODEL = "gpt-4o-mini"


def opening_contrast(economy, arm):
    """One reproducible intervention after 15 identical weeks, never recalibrated."""
    median = statistics.median(f.price for f in economy.firms if f.good_category == "Food")
    changes = {}
    if arm in {"cap", "combined", "replay"}:
        changes["food_price_ceiling"] = max(0.01, math.floor(75 * median) / 100)
    if arm == "nonbinding":
        changes["food_price_ceiling"] = 1_000_000
    if arm in {"public", "combined", "replay", "discount"}:
        # The median private offer may exceed the public shop's own price.
        # The additional discount contrast always lowers that opening quote.
        anchor = median
        if arm == "discount":
            anchor = min(anchor, next(f.price for f in economy.firms if is_public_grocer(economy, f)))
        changes["public_grocer"] = {
            "weekly_units": len(economy.households),
            "unit_price": max(0.01, math.floor(80 * anchor) / 100),
            "weekly_budget": min(1000, math.floor(economy._payment_free_treasury_cash() * 100) / 100),
        }
    return changes


def weekly_evidence(economy, initial_money, previous):
    """Check the actual postings, including held wages and grocery balances."""
    food = economy.government_food_week
    govt = economy.government
    book = economy.payment_book
    tender = food["credit_redeemed"] + food["cash_paid"] + food["subsidy_paid"]
    drift = total_money_net_of_injections(economy) - initial_money
    if not math.isfinite(drift) or abs(drift) > 0.01:
        raise AssertionError(f"week {economy.current_tick}: money changed by {drift}")
    if abs(food["receipts"] - tender) > 1e-6:
        raise AssertionError("Food receipts do not reconcile with the three sources of payment")
    if abs(food["receipts"] - food["public_receipts"] - food["private_receipts"]) > 1e-6:
        raise AssertionError("Public and private sales do not reconcile")
    if abs(food["filled_units"] - food["public_units_sold"] - food["private_units_sold"]) > 1e-6:
        raise AssertionError("Public and private deliveries do not reconcile")
    if previous:
        stock = previous["food"]["public_unsold"] + food["public_produced"] - food["public_units_sold"]
        if abs(stock - food["public_unsold"]) > 1e-6:
            raise AssertionError("Public shop stock does not reconcile")
    if abs(food["ordinary_support"] + food["expansion_support"] - economy.last_tick_gov_public_grocer_pay) > 1e-6:
        raise AssertionError("Public payroll support does not reconcile")
    program = govt.public_grocer
    if food["expansion_support"] > (program or {}).get("weekly_budget", 0) + 1e-6:
        raise AssertionError("Expansion spent more than its grant")
    if program and food["public_produced"] > program["weekly_units"] + 1e-6:
        raise AssertionError("The public grocer exceeded its production target")
    if govt.food_price_ceiling and food["highest_price"] > govt.food_price_ceiling + 1e-6:
        raise AssertionError("A seller exceeded the ceiling")
    if any(f.inventory_units < -1e-6 for f in economy.firms):
        raise AssertionError("Negative inventory")
    grocer = next(f for f in economy.firms if is_public_grocer(economy, f))
    if food["public_vacancies"] != grocer.last_tick_unfilled_vacancies:
        raise AssertionError("Public vacancies include filled positions")
    if program and abs(food["public_price"] - min(
        program["unit_price"], govt.food_price_ceiling or math.inf
    )) > 1e-6:
        raise AssertionError("The public offer differs from its legal price")
    employees = [hid for f in economy.firms for hid in f.employees]
    if len(employees) != len(set(employees)):
        raise AssertionError("One person is on two payrolls")
    labor = [h for h in economy.households if h.can_work]
    unemployed = sum(not h.has_work for h in labor)
    sellers = [f for f in economy.firms if f.good_category == "Food" and not f.is_baseline]
    due = math.fsum(w for firm in book.current_due.values() for w in firm.values())
    paid = math.fsum(book.current_paid_by_firm_worker.values())
    if paid > due + 1e-6 or any(x < -1e-6 for x in economy.payment_state["wage_claims"].values()):
        raise AssertionError("Paid more than earned")
    if any(not 0 <= amount <= book.current_due[fid][hid] + 1e-6
           for (fid, hid), amount in book.current_paid_by_firm_worker.items()):
        raise AssertionError("A worker's pay exceeds the individual contract")
    public_claims = math.fsum(amount for (fid, _), amount in economy.payment_state["wage_claims"].items()
                              if fid == grocer.firm_id)
    opening_claims = previous["public_claims"] if previous else 0
    # Gross deposits include current and old wages, last week's exit recoveries,
    # and the fallback grocer's direct back-pay transfer before clearing. Only
    # the first two pass through the firm's funded payroll. Manager pay is separate.
    gross = math.fsum(income["gross"] for income in book.paid_income.values())
    exit_recoveries = previous["closing_recovery_holds"] if previous else 0
    direct_recovery = gross - math.fsum(book.funded_wages_by_firm.values()) - exit_recoveries
    if direct_recovery < -1e-6 or direct_recovery > food["recovered_wages"] + 1e-6:
        raise AssertionError("Wage deposits differ from funded payroll and recoveries")
    funded = book.funded_wages_by_firm[grocer.firm_id] + direct_recovery
    if abs(opening_claims + food["public_payroll"] - funded - public_claims) > 1e-6:
        raise AssertionError(f"Week {economy.current_tick}: public wages and back pay do not reconcile")
    # Include the ordinary regression series and a census of employment and
    # household outcomes. Keep only its digest in the result.
    digest = hashlib.sha256(json.dumps([
        snapshot_economy(economy, 6),
        [(h.employer_id, h.has_work, h.cash_balance, h.happiness, h.health, h.food_consumed_this_tick)
         for h in economy.households],
        sorted(economy.payment_state["wage_claims"].items()),
    ], sort_keys=True, allow_nan=False, separators=(",", ":")).encode()).hexdigest()
    return {
        "week": economy.current_tick, "digest": digest, "money_drift": drift, "labor_force": len(labor),
        "unemployed": unemployed, "unemployment": unemployed / len(labor) if labor else None,
        "gdp": math.fsum(economy.last_tick_revenue.values()), "jobs": len(employees),
        "employers": sum(bool(f.employees) for f in economy.firms),
        "vacancies": sum(f.last_tick_unfilled_vacancies for f in economy.firms),
        "hires": sum(f.last_tick_actual_hires for f in economy.firms),
        "median_offer": statistics.median(f.wage_offer for f in economy.firms),
        "public_claims": public_claims, "public_hires": grocer.last_tick_actual_hires,
        "public_cash": grocer.cash_balance, "public_paid_including_arrears": funded,
        "closing_recovery_holds": math.fsum(economy.payment_state["recovery_holds"].values()),
        "service_jobs": sum(len(f.employees) for f in economy.firms if f.good_category == "Services"),
        "payroll": due, "payroll_paid": paid, "claims": math.fsum(economy.payment_state["wage_claims"].values()),
        "treasury": govt.cash_balance, "debt": govt.public_debt, "revenue": govt.last_tick_revenue,
        "spending": govt.last_tick_spending, "food": food,
        "happiness": statistics.fmean(h.happiness for h in economy.households),
        "health": statistics.fmean(h.health for h in economy.households),
        "private_food_firms": len(sellers), "private_food_jobs": sum(len(f.employees) for f in sellers),
        "private_food_profit_surviving": math.fsum(f.last_profit for f in sellers),
        "private_food_output_surviving": math.fsum(f.last_units_produced for f in sellers),
    }


async def run(arm, seed, households, weeks):
    manager = SimulationManager()
    manager.enable_warehouse = False
    manager.initialize({
        "payment_sequence": "income_first", "frame_profile": "lean", "enable_llm_government": False,
        "seed": seed, "num_households": households, "num_firms": 5, "horizon_ticks": weeks,
    })
    economy = manager.economy
    initial_money = total_money_net_of_injections(economy)
    periods, reviews, rows, observation_ms = [], [], [], []
    proposal = {}

    async def answer(request):
        payload = json.loads(request.content)
        user = payload["messages"][-1]["content"]
        report, _ = json.JSONDecoder().raw_decode(user)
        favor = report["government"]["favor"]
        change = proposal if report["week"] == 15 and "renters" in favor else {}
        plan = {
            "changes": change,
            "reason": "I want to change the cost of food now." if change else "I want to keep the existing rules.",
            "evidence": ["town.households"], "expected": "Sellers will adjust to these rules.",
            "risk": "Households may still fall short of food.",
        }
        return httpx.Response(200, json={
            "model": MODEL, "choices": [{"finish_reason": "stop", "index": 0,
                "message": {"role": "assistant", "content": json.dumps(plan)}}],
        })

    async def receive(event):
        if event["type"] == "GOVERNMENT_PERIOD":
            periods.append(event["period"])
        if event["type"] == "GOVERNMENT_REVIEW":
            review = event["review"]
            reviews.append({k: review[k] for k in ("week", "status", "attempts", "applied", "rejections")})
            if review["status"] not in {"held", "enacted"}:
                raise AssertionError(f"Unexpected review: {reviews[-1]}")

    settings = client = None
    if arm not in {"fixed", "replay"}:
        settings = {"provider": "openai", "model": MODEL, "wait_seconds": 60, "profile": {
            "objective": "Use food policy to advance the interests of the selected group.",
            "favor": ["private_grocers" if arm == "hold" else "renters"],
        }}
        client = HostedProvider("openai", MODEL, "offline-scenario-only", transport=httpx.MockTransport(answer))
    controller = GovernmentSession(
        economy, "offline", receive, manager._snapshot_government_levers, manager.record_government_change,
        provider=client, settings=settings,
    )
    controller.resume()
    try:
        with use_config(manager.config):
            for week in range(1, weeks + 1):
                with manager._random_scope():
                    economy.step()
                manager.tick = week
                started = time.perf_counter()
                controller.observe(week)
                observation_ms.append(1000 * (time.perf_counter() - started))
                rows.append(weekly_evidence(economy, initial_money, rows[-1] if rows else None))
                if week == 15:
                    proposal = opening_contrast(economy, "cap" if arm == "hold" else arm)
                await controller.boundary(week)
                if week == 15 and arm == "replay":
                    receipt = await manager.update_config(proposal)
                    if receipt["applied"] != proposal:
                        raise AssertionError("Manual replay rejected a law")
            await controller.finish(weeks)
    finally:
        await controller.close()
    if settings and (controller.calls != len(range(15, weeks + 1, 13)) or any(r["attempts"] != 1 for r in reviews)):
        raise AssertionError("Scheduled calls differ from completed one-attempt reviews")
    return {
        "arm": arm, "seed": seed, "households": households, "payment_sequence": economy.payment_sequence,
        "weeks": weeks, "settings": settings, "applied": manager._snapshot_government_levers(),
        "reviews": reviews, "periods": periods, "weekly": rows, "observation_ms": statistics.fmean(observation_ms),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arm", choices=ARMS, required=True)
    parser.add_argument("--seed", type=int, choices=[42, 43], required=True)
    parser.add_argument("--weeks", type=int, default=327)
    parser.add_argument("--households", type=int, default=1000)
    parser.add_argument("--payment-sequence", choices=["income_first"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if not 15 <= args.weeks <= 520 or not 3 <= args.households <= 1000:
        parser.error("Use 15 to 520 weeks and 3 to 1,000 households.")
    data = asyncio.run(run(args.arm, args.seed, args.households, args.weeks))
    args.out.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    print(f"{args.arm} seed {args.seed}, {args.weeks} weeks, {len(data['reviews'])} reviews, "
          f"observations {data['observation_ms']:.2f} ms/week")


if __name__ == "__main__":
    main()
