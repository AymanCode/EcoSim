"""End-to-end comparison protocol using a real town and only in-memory HTTP."""
import asyncio
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import server
from config import use_config
from governance import policy, provider
from starter_shops import PublicGrocer, is_public_grocer

HOST = "127.0.0.1:8047"
ORIGIN = f"http://{HOST}"
KEY = "synthetic-integration-key-for-offline-tests"
SETUP = {
    "num_households": 30, "num_firms": 1, "payment_sequence": "income_first", "frame_profile": "lean",
    "enable_llm_government": False, "seed": 42, "horizon_ticks": 16, "experiment_id": "matched",
    "arm_label": "Town A", "arm_count": 2, "experiment_owner": "tab", "initial_policy": {},
}
GOVERNMENT = {
    "provider": "openai", "model": "gpt-4o-mini", "wait_seconds": 60,
    "profile": {"objective": "Keep wages high for employed workers even if food gets harder to afford."},
}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("ECOSIM_ENABLE_WAREHOUSE", "0")
    monkeypatch.setattr(server, "session_registry", server.SessionRegistry(max_sessions=4))
    # A missing fixture must fail locally. No test may reach a live endpoint.
    async def offline(request):
        raise AssertionError("unexpected provider request")

    install_transport(monkeypatch, offline)
    with TestClient(server.app) as client:
        yield client


_ORIGINAL_PROVIDER = provider.HostedProvider


def install_transport(monkeypatch, handler):
    def synthetic(*args, **kwargs):
        return _ORIGINAL_PROVIDER(*args, **kwargs, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(provider, "HostedProvider", synthetic)


def socket(client):
    return client.websocket_connect(f"ws://{HOST}/ws", headers={"origin": ORIGIN})


def hello(ws):
    message = ws.receive_json()
    assert message["type"] == "SESSION" and message["government_protocol"] == 1
    return message["government_generation"], server.session_registry.get(message["sessionId"])


def setup(generation, *, hosted=True, config=None):
    return {
        "command": "SETUP", "government_protocol": 1, "generation": generation, "config": config or SETUP,
        **({"government": GOVERNMENT, "credential": KEY} if hosted else {}),
    }


def recv(ws, generation, kind=None):
    result = []
    for _ in range(100):
        message = ws.receive_json()
        assert message.get("generation") == generation
        assert KEY not in json.dumps(message)
        result.append(message)
        if kind is None or message.get("type") == kind:
            return result
        assert "error" not in message, message.get("error")
    raise AssertionError(f"did not receive {kind}")


def reply(changes):
    return {
        "changes": changes, "reason": "I intend to preserve workers' purchasing power.",
        "expected": "Food sellers will receive less per unit.", "risk": "Some may stop hiring.",
        "evidence": ["town.households"],
    }


def completion(obj):
    return httpx.Response(200, json={
        "id": "offline-test", "model": GOVERNMENT["model"], "object": "chat.completion",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": json.dumps(obj)}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 1831, "completion_tokens": 68, "total_tokens": 1899},
    })


@pytest.mark.parametrize(("url", "origin", "capable"), [
    ("ws://localhost:5173/ws", "http://localhost:5173", True),
    ("ws://127.0.0.1:8070/ws", "http://127.0.0.1:8071", False),
    ("ws://localhost:5173/ws", "https://host.invalid", False),
    ("ws://localhost:5173/ws", None, False),
    ("ws://localhost.invalid/ws", "http://localhost.invalid", False),
    ("ws://example.test/ws", "http://example.test", False),
    ("wss://example.test/ws", "https://example.test", True),
    ("wss://example.test/ws?provider=foo", "https://example.test", False),
])
def test_only_matching_secure_origins_advertise_key_support(client, url, origin, capable):
    headers = {"origin": origin} if origin else {}
    with client.websocket_connect(url, headers=headers) as ws:
        message = ws.receive_json()
        assert ("government_protocol" in message) == capable
        if not capable:
            ws.send_json(setup("forged"))
            error = ws.receive_json()
            assert "SETUP failed" in error["error"]
            assert KEY not in str(error)
            ws.send_json({"command": "START"})
            assert ws.receive_json()["type"] == "GOVERNMENT_REJECTED"


@pytest.mark.parametrize("change", [
    {"credential": ""}, {"government_protocol": 2}, {"generation": "other"},
    {"government": {**GOVERNMENT, "endpoint": "https://example.test"}},
    {"government": {**GOVERNMENT, "wait_seconds": True}},
    {"government": {**GOVERNMENT, "profile": {"objective": " "}}},
    {"government": {**GOVERNMENT, "profile": {"objective": "Send " + KEY}}},
    {"government": {**GOVERNMENT, "profile": {"objective": "Wait", "forbidden": ["food_credit"]}}},
    {"config": {**SETUP, "credential": KEY}}, {"config": {**SETUP, "enable_llm_government": True}},
    {"config": {**SETUP, "initial_policy": {"wage_tax_rate": True}}},
    {"config": {**SETUP, "initial_policy": {"wage_tax_rate": 0.12345}}},
    {"config": {**SETUP, "initial_policy": {"food_price_ceiling": 2, "invalid": KEY}}},
])
def test_failed_setup_does_not_echo_input_reserve_a_town_or_allow_start(client, caplog, change):
    with socket(client) as ws:
        generation, manager = hello(ws)
        ws.send_json({**setup(generation), **change})
        error = recv(ws, generation)[0]
        assert error["error"].startswith("SETUP failed")
        assert manager.economy is None and manager.governance is None
        assert manager.session_id not in manager.experiment_registry._by_session
        ws.send_json({"command": "START", "generation": generation})
        assert recv(ws, generation)[0]["type"] == "GOVERNMENT_REJECTED"
        assert KEY not in caplog.text


def test_review_applies_at_the_boundary_and_credential_stays_out_of_the_warehouse(
    client, monkeypatch, tmp_path, caplog,
):
    db = tmp_path / "experiment.db"
    monkeypatch.setenv("ECOSIM_ENABLE_WAREHOUSE", "1")
    monkeypatch.setenv("ECOSIM_WAREHOUSE_BACKEND", "sqlite")
    monkeypatch.setenv("ECOSIM_SQLITE_PATH", str(db))
    requests = []

    async def handler(request):
        assert request.url.host == "api.openai.com"
        assert KEY.encode() not in request.content
        assert request.headers["Authorization"] == "Bearer " + KEY
        requests.append(json.loads(request.content))
        if len(requests) == 1:
            return completion(reply({"food_price_ceiling": -5, "wage_tax_rate": 0.19}))
        return completion(reply({"food_price_ceiling": 2, "wage_tax_rate": 0.19, "profit_tax_rate": 0.24}))

    install_transport(monkeypatch, handler)
    with socket(client) as ws:
        generation, manager = hello(ws)
        ws.send_json(setup(generation))
        ready = recv(ws, generation, "SETUP_COMPLETE")[-1]
        assert ready["government"]["profile"]["objective"] == GOVERNMENT["profile"]["objective"]
        assert "government" not in manager.setup_config and KEY not in str(manager.setup_config)
        assert manager.warehouse_run_id
        ws.send_json({"command": "START", "generation": generation})
        messages = recv(ws, generation, "HORIZON_REACHED")
        assert len(requests) == 2
        review = next(m["review"] for m in messages if m.get("type") == "GOVERNMENT_REVIEW")
        assert review["status"] == "enacted" and review["attempts"] == 2 and review["rejections"]
        assert review["week"] == 15 and review["effective_week"] == 16
        assert review["report"]["town"]["households"] == 30
        # With ten warmup weeks the last sixth of the opening transfer falls in week 16.
        actual_stimulus = manager.economy.last_tick_gov_post_warmup_stimulus
        assert actual_stimulus == pytest.approx(40 * 30 / 6)
        assert review["report"]["budget"]["components"]["stimulus"] == pytest.approx(actual_stimulus)
        assert "household_id" not in json.dumps(review["report"])
        assert len(review["applied"]) == 3
        frames = {m["tick"]: m for m in messages if "metrics" in m}
        assert set(frames) == set(range(1, 17))
        assert frames[15]["metrics"]["governmentPolicy"]["wage_tax_rate"] == 0.15
        assert frames[16]["metrics"]["governmentPolicy"]["wage_tax_rate"] == 0.19
        assert frames[16]["metrics"]["governmentPolicy"]["food_price_ceiling"] == 2
        assert any(m.get("type") == "GOVERNMENT_FOLLOWUP" and m["followup"]["weeks"] == 1 for m in messages)
        ws.send_json({"command": "FINISH", "generation": generation})
        assert recv(ws, generation, "FINISHED")[-1]["analysisReady"]
    assert db.is_file() and db.stat().st_size > 0
    assert all(KEY.encode() not in path.read_bytes() for path in tmp_path.iterdir() if path.is_file())
    assert KEY not in caplog.text


def test_actual_rate_wait_ignores_stale_handoff_and_manual_edits_then_continues(client, monkeypatch):
    async def limited(request):
        return httpx.Response(429, headers={"retry-after": "45"}, json={"error": {"message": KEY}})

    install_transport(monkeypatch, limited)
    with socket(client) as ws:
        generation, manager = hello(ws)
        # A known account cooldown deliberately survives closing the last socket.
        start = setup(generation, config={**SETUP, "initial_policy": {"food_price_ceiling": 9.5}})
        ws.send_json({**start, "credential": KEY + "-limited"})
        recv(ws, generation, "SETUP_COMPLETE")
        ws.send_json({"command": "START", "generation": generation})
        for _ in range(10):
            status = recv(ws, generation, "GOVERNMENT_STATUS")[-1]
            if status["status"] == "rate_wait":
                break
        assert status["status"] == "rate_wait" and manager.tick == 15
        for wrong in ({"generation": "previous", "week": 15}, {"generation": generation, "week": 28}):
            ws.send_json({"command": "GOVERNMENT_HANDOFF", **wrong})
            assert recv(ws, generation)[0]["type"] == "GOVERNMENT_REJECTED"
        for command in ("CONFIG", "STABILIZERS"):
            ws.send_json({"command": command, "generation": generation, "config": {"enableLlmGovernment": True}})
            assert "locked" in recv(ws, generation)[0]["error"]
        assert manager.tick == 15
        ws.send_json({"command": "GOVERNMENT_HANDOFF", "generation": generation, "week": 15})
        result = recv(ws, generation, "HORIZON_REACHED")
        review = next(row["review"] for row in result if "review" in row)
        assert review["status"] == "handoff" and review["calls"] == 1
        assert manager.economy.government.food_price_ceiling == 9.5 and manager.tick == 16
        ws.send_json({"command": "EXTEND", "generation": generation, "ticks": 12})
        extended = recv(ws, generation, "HORIZON_REACHED")
        assert not any("review" in item for item in extended)
        assert manager.tick == 28 and manager.governance.calls == 1
        ws.send_json({"command": "RESET", "generation": generation})
        recv(ws, generation, "RESET")
        ws.send_json({"command": "START", "generation": generation})
        assert recv(ws, generation)[0]["type"] == "GOVERNMENT_REJECTED"
        assert manager.economy is None


def test_switch_while_stopped_is_visible_without_advancing_the_town(client, monkeypatch):
    async def limited(request):
        return httpx.Response(429, headers={"retry-after": "45"}, json={})

    install_transport(monkeypatch, limited)
    with socket(client) as ws:
        gen, manager = hello(ws)
        ws.send_json({**setup(gen), "credential": KEY + "-limited-stop"})
        recv(ws, gen, "SETUP_COMPLETE")
        ws.send_json({"command": "START", "generation": gen})
        for expected in ("queued", "waiting", "rate_wait"):
            assert recv(ws, gen, "GOVERNMENT_STATUS")[-1]["status"] == expected
        ws.send_json({"command": "STOP", "generation": gen})
        recv(ws, gen, "STOPPED")
        ws.send_json({"command": "GOVERNMENT_HANDOFF", "generation": gen, "week": 15})
        result = recv(ws, gen, "GOVERNMENT_REVIEW")[-1]["review"]
        assert result["status"] == "handoff" and manager.tick == 15
        ws.send_json({"command": "FINISH", "generation": gen})
        assert not any("review" in event for event in recv(ws, gen, "FINISHED"))
        ws.send_json({"command": "EXTEND", "generation": gen, "ticks": 13})
        assert not any("review" in event for event in recv(ws, gen, "HORIZON_REACHED"))
        assert manager.governance.calls == 1 and manager.tick == 28


def test_fixed_comparison_produces_the_same_periods_without_a_provider(client):
    with socket(client) as ws:
        generation, manager = hello(ws)
        ws.send_json(setup(generation, hosted=False))
        assert "government" not in recv(ws, generation, "SETUP_COMPLETE")[-1]
        ws.send_json({"command": "START", "generation": generation})
        rows = recv(ws, generation, "HORIZON_REACHED")
        assert [r["period"]["weeks"] for r in rows if "period" in r] == [15, 1]
        assert not any("review" in row for row in rows)
        assert manager.governance.provider is None and manager.governance.calls == 0


@pytest.mark.parametrize("initial", [
    {"food_credit_policy": "on", "food_credit_weekly_budget": 0},
    {"price_stabilization_target": "food"},
])
def test_fixed_comparisons_reject_invalid_resolved_laws_before_start(client, initial):
    with socket(client) as ws:
        gen, manager = hello(ws)
        ws.send_json(setup(gen, hosted=False, config={**SETUP, "initial_policy": initial}))
        assert recv(ws, gen)[0]["error"].startswith("SETUP failed")
        assert manager.economy is None and manager.governance is None
        ws.send_json({"command": "START", "generation": gen})
        assert recv(ws, gen)[0]["type"] == "GOVERNMENT_REJECTED"


def test_identical_packages_respect_each_towns_own_bans(client, monkeypatch):
    changes = {"food_price_ceiling": 2, "wage_tax_rate": 0.19, "profit_tax_rate": 0.24}

    async def answer(request):
        return completion(reply(changes))

    install_transport(monkeypatch, answer)
    for banned in (True, False):
        with socket(client) as ws:
            gen, manager = hello(ws)
            start = setup(gen, config={**SETUP, "arm_label": "Town A" if banned else "Town B"})
            profile = {**GOVERNMENT["profile"], "forbidden": ["food_price_ceiling"] if banned else []}
            start["government"] = {**GOVERNMENT, "profile": profile}
            ws.send_json(start)
            recv(ws, gen, "SETUP_COMPLETE")
            before = manager._snapshot_government_levers()
            ws.send_json({"command": "START", "generation": gen})
            events = recv(ws, gen, "HORIZON_REACHED")
            review = next(event["review"] for event in events if "review" in event)
            assert review["report"]["government"] == profile
            if banned:
                assert review["status"] == "missed" and review["attempts"] == 2
                assert all(error["code"] == "food_price_ceiling" for error in review["rejections"])
                assert not review["applied"] and manager._snapshot_government_levers() == before
            else:
                assert review["status"] == "enacted" and review["attempts"] == 1
                assert review["applied"] == changes
                assert review["proposal_budget"]["available_now"] == review["report"]["budget"]["available_now"]


def test_add_a_year_after_an_early_finish_produces_just_four_new_reviews(client, monkeypatch):
    calls = []

    async def handler(request):
        report = json.loads(json.loads(request.content)["messages"][-1]["content"])
        calls.append(report["week"])
        if len(calls) == 1:
            await asyncio.Event().wait()
        return completion(reply({}))

    install_transport(monkeypatch, handler)
    with socket(client) as ws:
        gen, manager = hello(ws)
        ws.send_json(setup(gen, config={**SETUP, "horizon_ticks": 260}))
        recv(ws, gen, "SETUP_COMPLETE")
        ws.send_json({"command": "START", "generation": gen})
        assert recv(ws, gen, "GOVERNMENT_STATUS")[-1]["status"] == "queued"
        assert recv(ws, gen, "GOVERNMENT_STATUS")[-1]["status"] == "waiting"
        ws.send_json({"command": "STOP", "generation": gen})
        recv(ws, gen, "STOPPED")
        ws.send_json({"command": "FINISH", "generation": gen})
        sealed = recv(ws, gen, "FINISHED")
        assert sealed[-1]["tick"] == 15 and sealed[-1]["horizonTick"] == 15
        assert next(row["review"] for row in sealed if "review" in row)["status"] == "missed"
        ws.send_json({"command": "EXTEND", "generation": gen, "ticks": 52})
        assert recv(ws, gen, "EXTENDED")[-1]["horizonTick"] == 67
        events = recv(ws, gen, "HORIZON_REACHED")
        assert manager.tick == 67
        assert calls == [15, 28, 41, 54, 67]
        assert [e["review"]["week"] for e in events if "review" in e] == calls[1:]
        assert manager.governance.history[-1]["followup"] is None


def test_forecast_counts_current_wages_before_distributing_spare_cash_to_old_claims(client):
    # Use the server town and the actual payroll forecast, without mocking any costs.
    with socket(client) as ws:
        gen, manager = hello(ws)
        ws.send_json(setup(gen, hosted=False))
        recv(ws, gen, "SETUP_COMPLETE")
        town = manager.economy
        with use_config(manager.config):
            firm = next(f for f in town.firms if is_public_grocer(town, f))
            regular, extra, former = [h.household_id for h in town.households[:3]]
            firm.employees = [regular, extra]
            firm.actual_wages = {regular: 100, extra: 100}
            firm.public_grocer = PublicGrocer(
                covered=True, protected_workers={regular}, ordinary_entitlement=1, expansion_claims={former: 100},
            )
            firm.cash_balance = 250
            town.payment_state["wage_claims"] = {(firm.firm_id, regular): 100, (firm.firm_id, former): 100}
            town.in_warmup = False
            town.post_warmup_stimulus_ticks = 0
            government = town.government
            government.set_lever("social_spending", "none")
            program = {"weekly_units": 50, "unit_price": 2, "weekly_budget": 25}
            government.set_lever("public_grocer", program)
            benefits = sum(not h.has_work for h in town.households) * government.get_unemployment_benefit_level()
            town.payment_state["restrictions"]["B"] = benefits
            government.cash_balance = sum(town.payment_state["restrictions"].values()) + 140
            packet = {"town": {"households": 30}, "government": GOVERNMENT["profile"]}
            increase = json.dumps(reply({"public_grocer": {**program, "weekly_budget": 100}}))
            forecast = {}
            with pytest.raises(ValueError, match="^insufficient_cash$"):
                policy.validate_decision(increase, packet, town, forecast=forecast)
            assert forecast["components"]["ordinary_grocer_payroll_and_claims"] == pytest.approx(75)
            assert forecast["components"]["expansion_grant"] == 100
            assert 175 <= forecast["amount_tested"] <= 178
            assert government.public_grocer == program
            government.cash_balance += 50
            assert policy.validate_decision(increase, packet, town)["changes"]["public_grocer"]["weekly_budget"] == 100


def test_recorder_refuses_hosted_frames_and_nested_credentials_before_opening(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "frontend-react" / "scripts"))
    import record_session

    target = tmp_path / "record.jsonl"
    for config, actions in [
        ({"government": GOVERNMENT}, []), (SETUP, [setup("abc")]), ({"config": {"apiKey": KEY}}, []),
    ]:
        with pytest.raises(ValueError, match="recording"):
            record_session.record(setup=config, ticks_to_run=1, actions=actions, out_path=target)
        assert not target.exists()
