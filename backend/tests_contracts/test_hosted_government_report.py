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
from governance.report import SYSTEM_PROMPT, build_report, compact_request_report, observe_week, summarize_period
from governance.request_budget import (
    GROQ_GPT_OSS_INPUT_TOKENS, GROQ_GPT_OSS_OUTPUT_TOKENS, GROQ_GPT_OSS_REPORT_TOKENS, estimate_tokens,
)
from governance.session import GovernmentSession
from policy_schema import PROMPT_POLICY_LEVERS
import starter_shops
from server import SimulationManager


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
        payment_book=SimpleNamespace(rent_receipts={111111: 30}, rent_detail={111111: {"relief": 4}}),
        last_tick_gov_subsidy_denied_by_cap=0,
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
    monkeypatch.setattr(
        starter_shops, "forecast_ordinary_public_payroll", lambda *_, minimum_wage=None: 0.0, raising=False,
    )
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
    assert observation["sectors"]["housing"]["revenue"] == 130
    assert observation["town"]["output"] == 108
    assert observation["treasury"]["available_now"] == 940
    assert observation["treasury"]["spending"] == 120
    assert observation["treasury"]["debt_borrowed"] == 18
    assert observation["treasury"]["subsidy_denied"] is None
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
    assert summary["sectors"]["housing"]["revenue"] == 260
    assert summary["treasury"]["available_now"] == 240
    assert summary["treasury"]["spending"] == 240
    assert "dollars" in summary["read_as"]["treasury"]["spending"]
    assert "unavailable" in summary["read_as"]["missing"]
    town.config.government.count_cannot_work_as_unemployed = True
    population = observe_week(town, 18)
    assert population["town"]["unemployment_denominator"] == 5
    assert population["town"]["unemployment_rate"] == .8
    del town.payment_book.rent_receipts
    assert observe_week(town, 18)["sectors"]["housing"]["revenue"] is None


def test_household_week_wellbeing_and_surplus_payout_in_citations_and_followup(town):
    renter, second_renter, landlord = town.households
    second_renter.renting_from_firm_id = None
    for field in ("happiness", "health"):
        setattr(renter, field, .2)
        setattr(second_renter, field, .4)
        setattr(landlord, field, .8)
    town.last_tick_gov_bond_purchases = 6000
    town.government.last_tick_spending = 6120
    first = observe_week(town, 14)
    town.last_tick_gov_bond_purchases = 0
    town.government.last_tick_spending = 120
    for field in ("happiness", "health"):
        setattr(renter, field, .8)
        setattr(landlord, field, .2)
    fixed_members = observe_week(town, 15)
    second_renter.renting_from_firm_id = 111111
    second = observe_week(town, 15)
    renter.renting_from_firm_id = second_renter.renting_from_firm_id = None
    empty = observe_week(town, 16)
    renter.renting_from_firm_id = 111111
    town.last_tick_gov_bond_purchases = 6000
    town.government.last_tick_spending = 6120
    followup = summarize_period([empty, observe_week(town, 17)])

    for key in ("happiness", "mean_health"):
        assert first["town"][key] == fixed_members["town"][key] == second["town"][key]
        assert first["groups"]["renters"][key] == .2
        assert fixed_members["groups"]["renters"][key] == .8
        assert first["groups"]["landlords"][key] == .8
        assert first["groups"]["workers"][key] == .2
        assert first["groups"]["unemployed"][key] == .4
        assert first["groups"]["private_grocers"].get(key) is None
        assert summarize_period([empty])["groups"]["renters"][key] is None
        assert summarize_period([first, second, empty])["groups"]["renters"][key] == pytest.approx(1.4 / 3)
    del renter.health
    del town.last_tick_gov_bond_purchases
    missing = observe_week(town, 18)
    assert summarize_period([])["groups"]["renters"] is None
    assert summarize_period([first, missing])["groups"]["renters"]["mean_health"] is None
    assert summarize_period([first, missing])["treasury"]["surplus_distribution_paid"] is None

    laws = opening(town)
    profile = validate_profile({"objective": "Track wellbeing and actual costs."}, laws)
    report = build_report(town, 15, profile, laws, [first, second], [])
    assert report["treasury"]["surplus_distribution_paid"] == 6000
    assert report["treasury"]["spending"] == first["treasury"]["spending"] + second["treasury"]["spending"] == 6240
    paths = ["groups.renters.happiness", "groups.renters.mean_health", "treasury.surplus_distribution_paid",
             "groups.landlords.happiness", "groups.workers.mean_health", "groups.unemployed.happiness",
             "town.households", "town.happiness"]
    plan = {"changes": {}, "reason": "Wait.", "expected": "Watch renter health.", "risk": "Costs may rise."}
    decision = validate_decision(json.dumps({**plan, "evidence": paths}), report, town)
    assert decision["evidence"] == paths
    for bad_paths in (paths + ["town.mean_health"], paths[:-1] + paths[:1]):
        with pytest.raises(ValueError, match="^evidence$"):
            validate_decision(json.dumps({**plan, "evidence": bad_paths}), report, town)

    history = [{"week": 15, "status": "held", "report": report, "decision": decision, "followup": followup}]
    full = build_report(town, 28, profile, laws, [missing], history)
    compact = compact_request_report(full, history)
    for packet in (full, compact):
        item = packet["previous_reviews"][0]
        for key in ("happiness", "mean_health"):
            assert item["cited_results"][f"groups.renters.{key}"] == {
                "before": pytest.approx(1.4 / 3), "after": .8,
            }
        assert item["actual_costs"]["surplus_distribution_paid"] == 6000
        assert item["cited_results"][paths[2]] == {"before": 6000, "after": 6000}
    assert "sum of weekly member counts" in full["read_as"]["groups"]["happiness"]
    assert "summed weekly member counts" in compact["read_as"]["groups"]
    town.payment_book.rent_receipts = {}
    assert observe_week(town, 18)["sectors"]["housing"]["revenue"] == 100
    del town.last_tick_revenue
    assert observe_week(town, 18)["sectors"]["housing"]["revenue"] is None


def test_history_is_bounded_nonrecursive_and_uses_only_public_past_measurements(town):
    current = observe_week(town, 120)
    future = {**current, "week": 121, "town": {"households": 999999}}
    period = summarize_period([current])
    past = []
    for week in (99, 89, 79, 69, 59, 49, 39, 29, 121):
        past.append({
            "week": week, "status": "enacted", "applied": {"food_price_ceiling": 2, "api_key": "SECRET_SENTINEL"},
            "decision": {"reason": "Check stock.", "expected": "Fewer unmet orders.", "risk": "https://private.invalid"},
            "report": {**period, "week": week, "from_week": week, "to_week": week,
                       "previous_reviews": [{"secret": "HISTORY_SENTINEL"}]},
            "followup": {**deepcopy(period), "from_week": week + 1, "to_week": week + 10, "weeks": 10,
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


def test_observation_reads_real_completed_income_first_week(monkeypatch):
    monkeypatch.setenv("ECOSIM_ENABLE_WAREHOUSE", "0")
    manager = SimulationManager()
    manager.initialize({"num_households": 12, "num_firms": 4, "seed": 42, "payment_sequence": "income_first"})
    economy = manager.economy
    with use_config(manager.config), manager._random_scope():
        economy.step()
        observed = observe_week(economy, economy.current_tick)
    housing = next(f for f in economy.firms if f.good_category == "Housing")
    assert housing.is_baseline and housing.owners
    assert observed["groups"]["landlords"]["members"] == len(set(housing.owners))
    assert economy.payment_book.rent_receipts[housing.firm_id] > 0
    ordinary = economy.last_tick_revenue[housing.firm_id]
    actual_rent = economy.payment_book.rent_receipts[housing.firm_id]
    assert observed["sectors"]["housing"]["revenue"] == pytest.approx(ordinary + actual_rent)
    assert observed["town"]["households"] == 12
    assert observed["town"]["output"] == pytest.approx(sum(economy.last_tick_revenue.values()))
    assert observed["town"]["short_of_food"] == sum(h.food_consumed_this_tick < h.min_food_per_tick
                                                   for h in economy.households)
    assert observed["treasury"]["available_now"] == economy._payment_free_treasury_cash()
    assert observed["treasury"]["revenue"] == economy.government.last_tick_revenue
    assert json.dumps(observed, allow_nan=False)

    renter = next(h for h in economy.households if h.renting_from_firm_id == housing.firm_id)
    renter.rent_arrears = 17
    second = deepcopy(housing)
    second.firm_id = 654321
    second.owners = [housing.owners[0], renter.household_id, renter.household_id]
    second.last_profit = 5
    economy.firms.append(second)
    economy.last_tick_sales_units[second.firm_id] = 0
    economy.last_tick_revenue[second.firm_id] = 2
    economy.payment_book.record_rent(second, 10, current=5, arrears=2, relief=3)
    overlap = observe_week(economy, economy.current_tick)
    union = set(housing.owners) | {renter.household_id}
    landlords = overlap["groups"]["landlords"]
    assert landlords["members"] == len(union)
    assert landlords["rent_arrears"] == sum(h.rent_arrears for h in economy.households if h.household_id in union)
    assert overlap["groups"]["renters"]["rent_arrears"] >= 17
    assert landlords["rental_firms"] == 2
    assert landlords["rental_staff"] == len(housing.employees) + len(second.employees)
    assert landlords["rental_profit"] == pytest.approx(housing.last_profit + second.last_profit)
    assert overlap["sectors"]["housing"]["revenue"] == pytest.approx(ordinary + actual_rent + 12)
    second.owners.append(987654)
    unknown = observe_week(economy, economy.current_tick)
    assert unknown["groups"]["landlords"] is None
    assert unknown["sectors"]["housing"]["revenue"] == overlap["sectors"]["housing"]["revenue"]
    for sentinel in ("654321", "987654"):
        assert sentinel not in json.dumps(overlap, allow_nan=False)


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
        "report": {**period, "from_week": week, "to_week": week},
        "followup": {**period, "from_week": week + 1, "to_week": week + 13, "weeks": 13},
    } for week in range(15, 93, 13)]
    result = build_report(town, 93, profile, policy, [observed], history)
    assert result["government"] == profile
    assert result["previous_reviews"][-1]["week"] == 80
    assert len(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()) <= 56 * 1024


@pytest.mark.parametrize("debt,payout", [(0, 6000), (1, 0)])
def test_surplus_distribution_records_real_income_first_payout(monkeypatch, debt, payout):
    manager = SimulationManager()
    manager.initialize({"num_households": 12, "num_firms": 4, "seed": 42, "payment_sequence": "income_first"})
    economy = manager.economy
    economy.government.set_lever("surplus_distribution", "on")
    original = GovernmentAgent.make_investments
    collector = economy._collect_misc_revenue
    received = []

    def at_payout(government):
        government.cash_balance = 100_000 + government.payment_reserved_cash
        government.public_debt = debt
        return original(government)

    def collect(amount):
        received.append(amount)
        collector(amount)

    monkeypatch.setattr(GovernmentAgent, "make_investments", at_payout)
    monkeypatch.setattr(economy, "_collect_misc_revenue", collect)
    with use_config(manager.config), manager._random_scope():
        economy.step()
        period = summarize_period([observe_week(economy, economy.current_tick)])
    assert period["treasury"]["surplus_distribution_paid"] == economy.last_tick_gov_bond_purchases == payout
    assert period["treasury"]["spending"] == economy.government.last_tick_spending
    if payout:
        assert received.count(payout) == 1


@pytest.mark.parametrize("model", ["openai/gpt-oss-20b", "openai/gpt-oss-120b"])
@pytest.mark.asyncio
async def test_late_groq_review_keeps_full_archive_and_inspects_the_exact_retry(town, monkeypatch, model):
    from governance import policy

    week = 106
    laws = opening(town)
    profile = validate_profile({
        "objective": "Keep food affordable for renters.",
        "beliefs": "Examine whether funded orders go unfilled before adding production.",
        "favor": ["landlords", "private_grocers", "renters"], "forbidden": ["bailout"], "risk": "cautious",
    }, laws)
    observed = observe_week(town, week)
    period = summarize_period([observed])
    decision = {
        "changes": {}, "reason": "Wait.", "expected": "Watch food access.", "risk": "Stock may run low.",
        "evidence": ["town.households", "food.unsold_units", "groups.landlords.rental_profit",
                     "groups.renters.rent_arrears", "groups.private_grocers.profit"],
    }
    earlier = deepcopy(period)
    earlier["groups"]["landlords"]["rental_profit"] = 80
    earlier["groups"]["renters"]["rent_arrears"] = 16
    earlier["groups"]["private_grocers"]["profit"] = -4
    history = [{
        "week": last, "status": "enacted", "applied": {"food_price_ceiling": 2},
        "decision": {**decision, "reason": "Consider tradeoffs. " * 30,
                     "expected": "Watch renters. " * 26, "risk": "Watch shops. " * 30},
        "report": {**earlier, "from_week": last - 12, "to_week": last, "weeks": 13,
                   "policy": {**laws, "food_price_ceiling": None}, "budget": {"amount_tested": 150}},
        "proposal_budget": {"amount_tested": 200, "secret": "PRIVATE_SENTINEL"},
        "followup": {**period, "from_week": last + 1, "to_week": last + 13, "weeks": 13},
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

    def capture_validation(raw, supplied, economy, *, forecast):
        assert forecast == {}
        validated.append(supplied)
        return validate_decision(raw, supplied, economy, forecast=forecast)

    async def send(event):
        events.append(event)

    monkeypatch.setattr(policy, "validate_decision", capture_validation)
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
    for item in (recent[-1], full["previous_reviews"][-1]):
        assert item["previous_values"] == {"food_price_ceiling": None}
        assert item["changes"] == {"food_price_ceiling": 2}
        assert item["opening_budget"] == {"amount_tested": 150}
        assert item["proposal_budget"] == {"amount_tested": 200}
        assert item["observed_then"]["to_week"] == 93
        assert item["observed_now"]["from_week"] == 94
        assert item["observed_now"]["to_week"] == 106
        assert item["observed_now"]["groups"]["private_grocers"] == {
            "members": 1, "staff": 1, "closed": 13, "profit": -13, "losing_money": 1,
        }
        assert item["cited_results"] == {
            "town.households": {"before": 3, "after": 3},
            "food.unsold_units": {"before": 50, "after": 50},
            "groups.landlords.rental_profit": {"before": 80, "after": 78},
            "groups.renters.rent_arrears": {"before": 16, "after": 10},
            "groups.private_grocers.profit": {"before": -4, "after": -13},
        }
        assert "PRIVATE_SENTINEL" not in json.dumps(item)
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
    assert all(body["max_completion_tokens"] == GROQ_GPT_OSS_OUTPUT_TOKENS for body in requests)
    assert estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(user_message) <= GROQ_GPT_OSS_REPORT_TOKENS
    assert estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(corrected_message) <= GROQ_GPT_OSS_INPUT_TOKENS
    assert estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(json.dumps(full, separators=(",", ":"))) > 8000
    published = next(event["period"] for event in events if event["type"] == "GOVERNMENT_PERIOD")
    assert published["read_as"]["town"] == full["read_as"]["town"]


def test_history_rejects_misaligned_and_nonfinite_or_unknown_citations(town):
    laws = opening(town)
    profile = validate_profile({"objective": "Follow the rent ledger.", "favor": ["landlords"]}, laws)
    before, after, current = (observe_week(town, week) for week in (15, 16, 28))
    report = summarize_period([before])
    report["groups"]["landlords"]["PRIVATE_SENTINEL"] = 123
    report["groups"]["landlords"]["checkout_cash"] = float("nan")
    report["food"]["public_staff"] = float("inf")
    report["food"]["public_target"] = True
    report["treasury"]["additional_weekly_room_estimate"] = 60
    followup = summarize_period([after])
    followup["groups"]["landlords"]["rental_profit"] = float("inf")
    followup["treasury"]["additional_weekly_room_estimate"] = 80
    history = [{
        "week": 15, "status": "enacted", "report": report, "followup": followup,
        "decision": {"evidence": ["groups.landlords.rental_profit", "groups.landlords.PRIVATE_SENTINEL",
                                  "groups.landlords.checkout_cash", "food.public_staff", "food.public_target",
                                  "treasury.additional_weekly_room_estimate"]},
        "applied": {"food_price_ceiling": 2, "unknown": 3},
    }]
    output = build_report(town, 28, profile, laws, [current], history)
    for packet in (output, compact_request_report(output, history)):
        encoded = json.dumps(packet, allow_nan=False)
        assert "PRIVATE_SENTINEL" not in encoded
        assert packet["previous_reviews"][0]["cited_results"] == {
            "groups.landlords.rental_profit": {"before": 6, "after": None},
            "treasury.additional_weekly_room_estimate": {"before": 60, "after": None},
        }
    history[0]["followup"] = {**followup, "from_week": 17, "to_week": 17}
    output = build_report(town, 28, profile, laws, [current], history)
    assert "observed_now" not in output["previous_reviews"][0]
    history[0]["report"] = {**report, "from_week": 16, "to_week": 16}
    output = build_report(town, 28, profile, laws, [current], history)
    assert "observed_then" not in output["previous_reviews"][0]
    assert "cited_results" not in output["previous_reviews"][0]


def test_compact_history_keeps_the_plan_and_prediction_with_cited_results_when_they_fit(town, monkeypatch):
    from governance import report

    laws = opening(town)
    profile = validate_profile({
        "objective": "Make enough food available near home. Use a public grocer when private shops leave people "
                     "short, even if the extra staff and stock use up money we could spend elsewhere in town.",
        "beliefs": "A public supplier can provide a regular source of affordable food. Give it time to build up "
                   "stock and reach more households.",
        "priorities": ["Supply", "Price", "Hunger", "Wages", "Employment", "Costs"],
        "favor": ["renters", "workers", "unemployed", "landlords", "private_grocers"],
        "patience": "patient", "risk": "balanced",
    }, laws)
    paths = ["groups.renters.happiness", "groups.renters.short_of_food", "food.highest_price",
             "groups.private_grocers.profit"]
    before = summarize_period([observe_week(town, 15)])
    after = summarize_period([observe_week(town, week) for week in range(16, 29)])
    applied = {"food_price_ceiling": 2, "public_grocer": {"weekly_units": 10, "unit_price": 1, "weekly_budget": 50}}
    prediction = "I expect fewer renters to go short of food and lower profits for private grocers."
    history = [{
        "week": 15, "status": "enacted", "report": {**before, "policy": laws}, "followup": after,
        "applied": applied, "decision": {"evidence": paths, "expected": prediction},
    }]
    full = build_report(town, 28, profile, {**laws, **applied}, [observe_week(town, 28)], history)

    def size(packet):
        return estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(json.dumps(packet, ensure_ascii=False, separators=(",", ":")))

    # Allow space for the cited outcome, but not two complete sets of group measurements.
    empty = compact_request_report({**full, "previous_reviews": []}, [])
    budget = size(empty) + 350
    assert budget <= GROQ_GPT_OSS_REPORT_TOKENS
    monkeypatch.setattr(report, "GROQ_GPT_OSS_REPORT_TOKENS", budget)
    compact = compact_request_report(full, history)
    recent, = compact["previous_reviews"]
    assert "observed_then" not in recent and "observed_now" not in recent
    assert recent["changes"] == applied
    assert recent["previous_values"] == {"food_price_ceiling": None, "public_grocer": None}
    assert recent["expected"] == prediction
    assert recent["actual_costs"]["spending"] == 1560
    assert recent["evidence"] == paths
    assert recent["cited_results"] == {path: full["previous_reviews"][0]["cited_results"][path] for path in paths}
    assert size(compact) <= budget

    # Even a long prediction must leave the cited before/after values intact.
    history[0]["decision"]["expected"] = chr(0x1F345) * 400
    verbose = build_report(town, 28, profile, {**laws, **applied}, [observe_week(town, 28)], history)
    smaller = compact_request_report(verbose, history)
    trimmed, = smaller["previous_reviews"]
    assert trimmed["week"] == 15 and "expected" not in trimmed
    assert trimmed["changes"] == applied
    assert trimmed["cited_results"] == recent["cited_results"]
    assert size(smaller) <= budget
    assert verbose["previous_reviews"][0]["expected"] == history[0]["decision"]["expected"]

    citations = {key: recent[key] for key in ("week", "status", "evidence", "cited_results")}
    minimum = {**empty, "previous_reviews": [citations]}
    monkeypatch.setattr(report, "GROQ_GPT_OSS_REPORT_TOKENS", size(minimum))
    assert compact_request_report(verbose, history) == minimum


def test_compact_history_keeps_the_latest_cited_outcome_ahead_of_a_newer_miss(town):
    laws = opening(town)
    path = "town.households"
    period = summarize_period([observe_week(town, 15)])
    history = [
        {"week": 15, "status": "held", "report": period, "decision": {"evidence": [path]},
         "followup": {**period, "from_week": 16, "to_week": 28, "weeks": 13}},
        {"week": 28, "status": "missed", "report": {**period, "from_week": 28, "to_week": 28}},
    ]
    profile = validate_profile({"objective": "Track the latest outcome."}, laws)
    full = build_report(town, 41, profile, laws, [observe_week(town, 41)], history)
    # Fill the remaining room with a valid-size UTF-8 objective until the dated
    # measurements no longer fit together.
    without_history = compact_request_report({**full, "previous_reviews": []}, [])
    first_size = estimate_tokens(SYSTEM_PROMPT) + estimate_tokens(
        json.dumps(without_history, ensure_ascii=False, separators=(",", ":")),
    )
    padding = (GROQ_GPT_OSS_REPORT_TOKENS - first_size - 125) // 4
    assert 0 < padding <= 1200
    full["government"]["objective"] = chr(0x1F345) * padding
    compact = compact_request_report(full, history)
    assert compact["previous_reviews"][0]["week"] == 15
    assert compact["previous_reviews"][0]["cited_results"] == {path: {"before": 3, "after": 3}}
    assert compact["government"] == full["government"]


@pytest.mark.parametrize("model", ["openai/gpt-oss-20b", "openai/gpt-oss-120b"])
@pytest.mark.asyncio
async def test_groq_unfit_current_report_records_zero_attempts(town, model):
    laws = opening(town)
    profile = validate_profile({"objective": "🍅" * 1200, "beliefs": "🍅" * 800}, laws)
    events = []

    async def send(event):
        events.append(event)

    def transport(_):
        pytest.fail("An oversized report reached HTTP dispatch")

    host = HostedProvider("groq", model, "synthetic-unfit-key", transport=httpx.MockTransport(transport))
    controller = GovernmentSession(town, "generation", send, lambda: laws, lambda *_: None, provider=host,
                                   settings={"provider": "groq", "model": model, "profile": profile, "wait_seconds": 60})
    controller.resume()
    try:
        controller.observe(15)
        await controller.boundary(15)
    finally:
        await controller.close()
    review = next(event["review"] for event in events if event["type"] == "GOVERNMENT_REVIEW")
    assert review["status"] == "missed"
    assert review["attempts"] == review["calls"] == 0
    assert "request budget" in review["message"]
    assert review["report"]["government"] == profile
