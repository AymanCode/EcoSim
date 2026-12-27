"""Public government observations aggregate actual facts and omit individual records."""

from copy import deepcopy
import json
from types import SimpleNamespace

import httpx
import pytest

from agents import GovernmentAgent
from config import clone_config, use_config
from economy import Economy
from governance.policy import validate_decision, validate_profile
from governance.provider import HostedProvider
from governance.report import SYSTEM_PROMPT, build_report, observe_week, summarize_period
from governance.request_budget import GROQ_GPT_OSS_INPUT_TOKENS, estimate_tokens
from governance.session import GovernmentSession
from policy_schema import PROMPT_POLICY_LEVERS
import starter_shops
from tests_contracts.factories import make_economy


def household(hid, *, working, can_work, rent, food, arrears=0):
    return SimpleNamespace(
        household_id=hid, has_work=working, is_employed=working, can_work=can_work,
        renting_from_firm_id=111111 if rent else None, monthly_rent=rent,
        food_consumed_this_tick=food, min_food_per_tick=2, rent_arrears=arrears,
        wage=40 if working else 0, happiness=.7, health=.8,
    )


@pytest.fixture
def town(monkeypatch):
    config = clone_config()
    config.payment_sequence = "income_first"
    gov = GovernmentAgent(cash_balance=1000)
    gov.last_tick_revenue = 100
    gov.last_tick_spending = 120
    gov.last_tick_debt_borrowed = 18
    renters = [household(928312, working=True, can_work=True, rent=22, food=1, arrears=10),
               household(837291, working=False, can_work=True, rent=28, food=3)]
    other = [household(723183, working=False, can_work=False, rent=0, food=2)]
    housing = SimpleNamespace(
        firm_id=111111, good_category="Housing", employees=[928312], owners=[723183],
        is_baseline=False, max_rental_units=3, current_tenants=[928312, 837291], last_profit=6,
    )
    grocery = SimpleNamespace(
        firm_id=222222, good_category="Food", employees=[928312], is_baseline=False, last_profit=-1,
    )
    economy = SimpleNamespace(
        config=config, payment_sequence="income_first", households=renters + other,
        firms=[housing, grocery], government=gov, last_tick_revenue={111111: 100, 222222: 8},
        last_tick_sales_units={111111: 2, 222222: 1}, payment_state={"restrictions": {"B": 60}},
        government_food_week={
            "minimum_units": 6, "consumed_units": 6, "short_of_food": 1,
            "requested_units": 5, "affordable_orders_units": 2, "filled_units": 1,
            "unfilled_affordable_orders_units": 1, "unsold_units": 50, "cash_paid": 3,
            "credit_redeemed": 3, "subsidy_paid": 2, "receipts": 8, "private_exits": 1,
            "attempted_highest_price": 12, "highest_price": 8, "public_shortfall_reason": "funding",
            "foreign": "PRIVATE_FIELD",
        },
        government_food_households={
            928312: {"checkout_cash": 3, "checkout_credit": 3, "minimum_units": 2, "consumed_units": 1},
            837291: {"checkout_cash": 10, "checkout_credit": 0, "minimum_units": 2, "consumed_units": 3},
        },
    )
    economy._payment_free_treasury_cash = lambda: Economy._payment_free_treasury_cash(economy)
    monkeypatch.setattr(starter_shops, "forecast_ordinary_public_payroll", lambda *_: 0.0, raising=False)
    return economy


def opening(town):
    return {
        **{k: getattr(town.government, "public_works_toggle" if k == "public_works" else k)
           for k in PROMPT_POLICY_LEVERS},
        "food_price_ceiling": None,
        "public_grocer": None,
    }


def test_observation_uses_household_minima_and_settled_source_maps(town):
    observation = observe_week(town, 15)
    assert observation["town"]["households"] == 3
    assert observation["town"]["labor_force"] == 2
    assert observation["town"]["unemployed"] == 1
    assert observation["town"]["unemployment_rate"] == 0.5
    assert observation["town"]["short_of_food"] == 1
    assert observation["town"]["median_pay"] == 40
    assert observation["town"]["median_rent"] == 25
    assert observation["groups"]["renters"]["short_of_food"] == 1
    assert observation["groups"]["renters"]["rent_arrears"] == 10
    assert observation["groups"]["renters"]["checkout_credit"] == 3
    assert observation["groups"]["landlords"]["members"] == 1
    assert observation["groups"]["landlords"]["rental_profit"] == 6
    assert observation["groups"]["private_grocers"]["losing_money"] == 1
    assert observation["groups"]["private_grocers"]["closed"] == 1
    assert observation["food"]["consumed_units"] == observation["food"]["minimum_units"] == 6
    assert observation["food"]["unfilled_affordable_orders_units"] == 1
    assert observation["food"]["unsold_units"] == 50
    food = observation["food"]
    assert food["receipts"] == food["cash_paid"] + food["credit_redeemed"] + food["subsidy_paid"] == 8
    assert food["public_shortfall_reason"] == 1
    assert observation["sectors"]["housing"]["empty_homes"] == 1
    assert observation["treasury"]["available_now"] == 940
    assert observation["treasury"]["spending"] == 120
    assert observation["treasury"]["debt_borrowed"] == 18
    encoded = json.dumps(observation, allow_nan=False)
    for sentinel in ("111111", "222222", "928312", "837291", "723183", "PRIVATE_FIELD"):
        assert sentinel not in encoded


def test_missing_and_period_reducers_show_correct_bases_and_no_fabricated_flows(town):
    first = observe_week(town, 16)
    town.households.extend(household(hid, working=False, can_work=True, rent=0, food=1)
                           for hid in (250000, 260000))
    town.firms[0].owners = []
    town.government_food_week = {"unsold_units": 25, "highest_price": 7}
    town.government_food_households = {}
    town.government.cash_balance = 300
    second = observe_week(town, 17)
    summary = summarize_period([second, first])
    assert (summary["from_week"], summary["to_week"], summary["weeks"]) == (16, 17, 2)
    assert summary["town"]["unemployment_rate"] == pytest.approx(4 / 6)
    assert summary["town"]["unemployed"] == 2
    assert summary["town"]["short_of_food"] == 2
    assert summary["town"]["output"] == 216
    assert summary["food"]["unfilled_affordable_orders_units"] is None
    assert summary["food"]["unsold_units"] == 25
    assert summary["food"]["highest_price"] == 8
    assert summary["food"]["public_shortfall_reason"] is None
    assert summary["groups"]["landlords"] is None
    assert summary["treasury"]["available_now"] == 240
    assert summary["treasury"]["spending"] == 240
    assert "dollars" in summary["read_as"]["treasury"]["spending"]
    assert "unavailable" in summary["read_as"]["missing"]
    town.config.government.count_cannot_work_as_unemployed = True
    population = observe_week(town, 18)
    assert population["town"]["unemployment_denominator"] == 5
    assert population["town"]["unemployment_rate"] == .8


def test_history_is_bounded_nonrecursive_and_uses_only_public_past_measurements(town):
    current = observe_week(town, 120)
    future = {**current, "week": 121, "town": {"households": 999999}}
    period = summarize_period([current])
    past = []
    for week in (99, 89, 79, 69, 59, 49, 39, 29, 121):
        past.append({
            "week": week, "status": "enacted", "applied": {"food_price_ceiling": 2, "api_key": "SECRET_SENTINEL"},
            "decision": {"reason": "Check stock.", "expected": "Fewer unmet orders.", "risk": "https://private.invalid"},
            "report": {**period, "week": week, "to_week": week, "previous_reviews": [{"secret": "HISTORY_SENTINEL"}]},
            "followup": {**deepcopy(period), "from_week": week + 1, "to_week": week + 10,
                         "town": {**period["town"], "firm_id": 222222}},
            "provider": "PROVIDER_SENTINEL", "message": "RAW_ERROR_SENTINEL",
        })
    policy = opening(town)
    profile = validate_profile({"objective": "Compare workers' food access."}, policy)
    report = build_report(town, 120, profile, policy, [current, future], past)
    assert report["weeks"] == 1
    assert report["town"]["households"] == 3
    assert [row["week"] for row in report["previous_reviews"]] == [49, 59, 69, 79, 89, 99]
    item = report["previous_reviews"][-1]
    assert item["expected"] == "Fewer unmet orders."
    assert item["changes"] == {"food_price_ceiling": 2}
    assert item["observed_then"]["town"]["short_of_food"] == item["observed_now"]["town"]["short_of_food"] == 1
    assert item["actual_costs"]["spending"] == 120
    assert "revenue" not in item["actual_costs"]
    encoded = json.dumps(report, allow_nan=False)
    assert encoded.count("previous_reviews") == 1
    for sentinel in ("SENTINEL", "private.invalid", "firm_id", ": 999999"):
        assert sentinel not in encoded
    assert "adverse outcome" in SYSTEM_PROMPT
    allowed = validate_decision(
        json.dumps({"changes": {}, "reason": "Wait.", "expected": "Look at food access.", "risk": "Losses may continue.",
                    "evidence": ["town.households", "food.unsold_units", "treasury.additional_weekly_room_estimate"]}),
        report, town,
    )
    assert allowed["changes"] == {}


def test_observation_reads_real_completed_income_first_week():
    config = clone_config()
    config.payment_sequence = "income_first"
    with use_config(config):
        economy = make_economy(num_households=12, num_firms_per_category=1, seed=42)
        economy.step()
        observed = observe_week(economy, economy.current_tick)
    assert observed["town"]["households"] == 12
    assert observed["town"]["output"] == pytest.approx(sum(economy.last_tick_revenue.values()))
    assert observed["town"]["short_of_food"] == sum(h.food_consumed_this_tick < h.min_food_per_tick
                                                   for h in economy.households)
    assert observed["treasury"]["available_now"] == economy._payment_free_treasury_cash()
    assert observed["treasury"]["revenue"] == economy.government.last_tick_revenue
    assert json.dumps(observed, allow_nan=False)

def test_maximum_multibyte_profile_and_reviews_fit_a_request_without_losing_the_goal(town):
    symbol = chr(0x1F345)
    policy = opening(town)
    profile = validate_profile({
        "objective": symbol * 1200, "beliefs": symbol * 800, "priorities": [symbol * 80] * 6,
    }, policy)
    observed = observe_week(town, 93)
    period = summarize_period([observed])
    history = [{
        "week": week, "status": "held", "applied": {},
        "decision": {"reason": symbol * 600, "expected": symbol * 400, "risk": symbol * 400},
        "report": {**period, "to_week": week},
        "followup": {**period, "from_week": week + 1, "to_week": week + 13},
    } for week in range(15, 93, 13)]
    result = build_report(town, 93, profile, policy, [observed], history)
    assert result["government"] == profile
    assert result["previous_reviews"][-1]["week"] == 80
    assert len(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()) <= 56 * 1024


@pytest.mark.asyncio
async def test_late_groq_review_keeps_full_archive_and_inspects_the_exact_retry(town, monkeypatch):
    from governance import policy

    week = 106
    laws = opening(town)
    profile = validate_profile({
        "objective": "Keep food affordable for renters.",
        "beliefs": "Examine whether funded orders go unfilled before adding production.",
        "favor": ["renters"], "forbidden": ["bailout"], "risk": "cautious",
    }, laws)
    observed = observe_week(town, week)
    period = summarize_period([observed])
    decision = {
        "changes": {}, "reason": "Wait.", "expected": "Watch food access.", "risk": "Stock may run low.",
        "evidence": ["town.households", "food.unsold_units"],
    }
    history = [{
        "week": last, "status": "held", "applied": {},
        "decision": {**decision, "reason": "Consider tradeoffs. " * 30,
                     "expected": "Watch renters. " * 26, "risk": "Watch shops. " * 30},
        "report": {**period, "from_week": last - 12, "to_week": last},
        "followup": {**period, "from_week": last + 1, "to_week": last + 13},
    } for last in range(week - 78, week, 13)]
    requests, validated, events = [], [], []

    def transport(request):
        body = json.loads(request.content)
        requests.append(body)
        answer = {**decision, "evidence": ["town.nonexistent"]} if len(requests) == 1 else decision
        return httpx.Response(200, json={
            "model": body["model"],
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(answer)}}],
        })

    def capture_validation(raw, supplied, economy):
        validated.append(supplied)
        return validate_decision(raw, supplied, economy)

    async def send(event):
        events.append(event)

    monkeypatch.setattr(policy, "validate_decision", capture_validation)
    model = "openai/gpt-oss-20b"
    host = HostedProvider("groq", model, "synthetic-late-budget-key", transport=httpx.MockTransport(transport))
    controller = GovernmentSession(town, "generation", send, lambda: laws, lambda *_: None, provider=host,
                                   settings={"provider": "groq", "model": model, "profile": profile, "wait_seconds": 60})
    controller.history.extend(history)
    controller.resume()
    try:
        for tick in range(week - 12, week + 1):
            controller.observe(tick)
        await controller.boundary(week)
    finally:
        await controller.close()

    review = next(event["review"] for event in events if event["type"] == "GOVERNMENT_REVIEW")
    full, effective = review["report"], review["request_report"]
    assert review["status"] == "held" and review["attempts"] == len(requests) == 2
    assert review["rejections"] == [{"attempt": 1, "code": "evidence", "proposed": {}}]
    assert validated == [effective, effective]
    assert len(full["previous_reviews"]) == 6
    recent = effective["previous_reviews"]
    assert 1 <= len(recent) < 6
    assert [item["week"] for item in recent] == [item["week"] for item in history[-len(recent):]]
    assert recent[-1]["expected"] == history[-1]["decision"]["expected"].strip()
    assert recent[-1]["evidence"] == decision["evidence"]
    assert recent[-1]["observed_now"]["food"]["unsold_units"] == 50
    assert recent[-1]["actual_costs"]["spending"] == 1560
    assert effective["read_as"] != full["read_as"]
    assert {k: v for k, v in effective.items() if k not in {"read_as", "previous_reviews"}} == {
        k: v for k, v in full.items() if k not in {"read_as", "previous_reviews"}
    }
    user_message = json.dumps(effective, ensure_ascii=False, separators=(",", ":"))
    assert requests[0]["messages"] == [
        {"role": "system", "content": review["system"]}, {"role": "user", "content": user_message},
    ]
    corrected_message = user_message + "\n\n" + review["correction"]
    assert requests[1]["messages"][-1]["content"] == corrected_message
    assert estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(corrected_message) <= GROQ_GPT_OSS_INPUT_TOKENS
    assert estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(json.dumps(full, separators=(",", ":"))) > 8000
    published = next(event["period"] for event in events if event["type"] == "GOVERNMENT_PERIOD")
    assert published["read_as"]["town"] == full["read_as"]["town"]
