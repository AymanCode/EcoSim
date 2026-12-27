"""End-to-end comparison protocol using a real town and only in-memory HTTP."""
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import server
from governance import provider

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
        ws.send_json(setup(generation, config={**SETUP, "initial_policy": {"food_price_ceiling": 9.5}}))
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
