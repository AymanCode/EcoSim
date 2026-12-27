import asyncio
from datetime import datetime, timezone
from email.utils import format_datetime
import json
from uuid import uuid4

import httpx
import pytest

from governance.provider import HostedProvider, ProviderFailure, validate_connection


class Clock:
    now = 0.0
    epoch = 1_800_000_000

    def monotonic(self):
        return self.now

    def wall_time(self):
        return self.epoch + self.now

    async def wait(self, seconds):
        self.now += seconds


def credential():
    return "synthetic-" + uuid4().hex


def reply(model, text='{"changes":{}}', headers=None, **extra):
    return httpx.Response(200, headers=headers, json={
        "model": model,
        "choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": text}}],
        "usage": {"prompt_tokens": 100, "completion_tokens": 10, "cost": 999},
        **extra,
    })


async def no_wait(seconds):
    pytest.fail(f"Unexpected quota wait of {seconds} seconds")


async def generate(host, *, report=None, on_dispatch=lambda: None, on_wait=no_wait, correction=None):
    return await host.generate(
        "System instructions", {"measure": 3} if report is None else report,
        on_dispatch=on_dispatch, on_wait=on_wait, correction=correction,
    )


@pytest.mark.parametrize(
    "provider,model,served,url",
    [
        ("groq", "openai/gpt-oss-20b", "openai/gpt-oss-20b", "https://api.groq.com/openai/v1/chat/completions"),
        ("groq", "openai/gpt-oss-120b", "openai/gpt-oss-120b", "https://api.groq.com/openai/v1/chat/completions"),
        ("openrouter", "meta-llama/llama-3.3-70b-instruct:free", "meta-llama/llama-3.3-70b-instruct:free",
         "https://openrouter.ai/api/v1/chat/completions"),
        ("openai", "gpt-4o-mini", "gpt-4o-mini-2024-07-18", "https://api.openai.com/v1/chat/completions"),
        ("anthropic", "claude-haiku-4-5", "claude-haiku-4-5-20251001", "https://api.anthropic.com/v1/messages"),
    ],
)
@pytest.mark.asyncio
async def test_exact_wire_requests_and_public_reply(provider, model, served, url, monkeypatch, caplog):
    key = credential()
    marker = "internal provider detail"
    calls = []
    monkeypatch.setenv("HTTPS_PROXY", "http://unused.invalid:8080")
    monkeypatch.setenv("OPENAI_API_KEY", "unused-value")

    async def transport(request):
        calls.append("http")
        assert request.method == "POST" and str(request.url) == url
        assert key.encode() not in request.content
        body = json.loads(request.content)
        assert body["model"] == model and body["stream"] is False
        assert set(body).isdisjoint({"models", "tools", "plugins", "temperature"})
        assert body["messages"][-1] == {"role": "user", "content": '{"measure":3}\n\nSafe correction'}
        if provider == "anthropic":
            assert request.headers["x-api-key"] == key
            assert request.headers["anthropic-version"] == "2023-06-01"
            assert "authorization" not in request.headers
            assert body["system"] == "System instructions" and len(body["messages"]) == 1
            assert body["max_tokens"] == 2048
            return httpx.Response(200, json={
                "model": served, "stop_reason": "end_turn",
                "content": [
                    {"type": "thinking", "thinking": marker},
                    {"type": "redacted_thinking", "data": marker},
                    {"type": "text", "text": '{"changes":'},
                    {"type": "text", "text": "{}}"},
                ],
                "usage": {"input_tokens": 100, "output_tokens": 10},
            })
        assert request.headers["authorization"] == f"Bearer {key}"
        assert "x-api-key" not in request.headers
        assert body["messages"][0] == {"role": "system", "content": "System instructions"}
        if provider == "openrouter":
            assert body["provider"]["allow_fallbacks"] is False
            assert body["reasoning"] == {"exclude": True}
            assert body["max_tokens"] == 2048
        elif provider == "groq":
            assert body["include_reasoning"] is False
            assert body["reasoning_effort"] == "low"
            assert body["max_completion_tokens"] == 1536
        else:
            assert body["max_completion_tokens"] == 2048
        return reply(served, choices=[{
            "finish_reason": "stop", "message": {"content": '{"changes":{}}', "reasoning": marker},
        }], secret_metadata=key)

    host = HostedProvider(provider, model, key, transport=httpx.MockTransport(transport))
    try:
        result = await generate(host, on_dispatch=lambda: calls.append("dispatch"), correction="Safe correction")
        assert calls == ["dispatch", "http"]
        assert result == {
            "text": '{"changes":{}}', "usage": {"input_tokens": 100, "output_tokens": 10}, "quota": {},
        }
        assert key not in repr(host) and key not in caplog.text
    finally:
        await host.aclose()


@pytest.mark.asyncio
async def test_groq_gpt_oss_rejects_oversized_prompt_before_dispatch():
    def unexpected(*_):
        pytest.fail("Oversized prompt reached dispatch")

    host = HostedProvider(
        "groq", "openai/gpt-oss-120b", credential(), transport=httpx.MockTransport(unexpected),
    )
    try:
        with pytest.raises(ProviderFailure) as refusal:
            await generate(host, report={"objective": "word " * 6500}, on_dispatch=unexpected)
        assert refusal.value.kind == "request_too_large"
        assert not refusal.value.attempted
    finally:
        await host.aclose()


@pytest.mark.parametrize("provider,model,key,code", [
    ("unknown", "gpt-4o", "sentinel", "invalid_provider"),
    ([], "gpt-4o", "sentinel", "invalid_provider"),
    ("openai", "https://another.invalid/gpt-4o", "sentinel", "invalid_model"),
    ("openai", "https:other.invalid", "sentinel", "invalid_model"),
    ("openai", "gpt-4o-search-preview", "sentinel", "invalid_model"),
    ("openai", "gpt-4o,gpt-5", "sentinel", "invalid_model"),
    ("openai", "x" * 129, "sentinel", "invalid_model"),
    ("groq", "groq/compound", "sentinel", "invalid_model"),
    ("openrouter", "openrouter/auto", "sentinel", "invalid_model"),
    ("openrouter", "typesafe/jev-router", "sentinel", "invalid_model"),
    ("openrouter", "perplexity/sonar", "sentinel", "invalid_model"),
    ("openrouter", "meta/llama:online", "sentinel", "invalid_model"),
    ("openrouter", "meta/llama:nitro", "sentinel", "invalid_model"),
    ("openrouter", "meta//llama", "sentinel", "invalid_model"),
    ("anthropic", "claude-haiku-4-5", "", "invalid_credential"),
    ("anthropic", "claude-haiku-4-5", "sentinel\r\nheader", "invalid_credential"),
    ("anthropic", "claude-haiku-4-5", "é", "invalid_credential"),
    ("openai", "gpt-4o", "gpt-4o", "invalid_credential"),
])
def test_connection_validation_uses_only_safe_codes(provider, model, key, code):
    with pytest.raises(ValueError) as failure:
        validate_connection(provider, model, key)
    assert str(failure.value) == code


@pytest.mark.parametrize("status,codes,expected", [
    (401, {}, "auth"),
    (401, {"code": "insufficient_quota"}, "auth"),
    (403, {}, "auth"),
    (402, {}, "quota"),
    (429, {"code": "insufficient_quota"}, "quota"),
    (429, {"details": {"error_code": "enforced_spend_limit_reached"}}, "quota"),
    (429, {}, "rate"),
    (200, {"code": 429}, "rate"),
    (404, {}, "invalid"),
    (503, {}, "service"),
    (307, {}, "service"),
])
@pytest.mark.asyncio
async def test_status_classification_does_not_retry_or_relay_upstream_details(status, codes, expected, caplog):
    key = credential()
    requests = []

    def transport(request):
        requests.append(str(request.url))
        assert request.url.host == "api.openai.com"
        return httpx.Response(
            status, headers={"location": "https://different.invalid/", "x-internal": key},
            json={"error": {"message": key, **codes}},
        )

    host = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(transport))
    peer = HostedProvider("openai", "gpt-4o-mini", key, transport=httpx.MockTransport(transport))
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        error = failure.value
        assert (error.kind, error.retry_after, error.attempted, error.quota) == (expected, None, True, {})
        assert key not in repr(error) and key not in caplog.text
        if expected in {"quota", "auth", "rate"}:
            with pytest.raises(ProviderFailure) as refusal:
                await generate(peer)
            assert refusal.value.kind == expected and refusal.value.attempted is False
        assert len(requests) == 1
    finally:
        await host.aclose()
        await peer.aclose()


@pytest.mark.parametrize("content", [
    pytest.param("", id="blank"),
    pytest.param("<think>private</think>{}", id="inline-thinking"),
    pytest.param("\\u003cthinking>private</thinking>{}", id="escaped-thinking"),
    pytest.param("é" * 13_000, id="text-byte-limit"),
    pytest.param("x" * 140_000, id="body-byte-limit"),
])
@pytest.mark.asyncio
async def test_unusable_model_text_is_classified_after_one_dispatch(content):
    dispatched = []
    model = "gpt-4o"
    host = HostedProvider("openai", model, credential(), transport=httpx.MockTransport(lambda request: reply(model, content)))
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host, on_dispatch=lambda: dispatched.append(True))
        assert failure.value.kind == "invalid" and failure.value.attempted is True
        assert dispatched == [True]
    finally:
        await host.aclose()


@pytest.mark.parametrize("payload", [
    b"\xff\xfe",
    b"{truncated",
    b"[" * 1500,
    b'{"model":"gpt-4o","choices":[{"message":{"content":"\\ud800"}}]}',
    b'{"model":"gpt-4o-mini","choices":[{"message":{"content":"{}"}}]}',
    b'{"choices":[{"message":{"content":"{}"}}]}',
    b'{"model":"gpt-4o","choices":[{"finish_reason":"length","message":{"content":"{}"}}]}',
    b'{"model":"gpt-4o","choices":[{"message":{"content":"{}","tool_calls":[{"function":{"name":"private"}}]}}]}',
])
@pytest.mark.asyncio
async def test_malformed_or_nonmatching_reply_is_invalid(payload):
    host = HostedProvider(
        "openai", "gpt-4o", credential(),
        transport=httpx.MockTransport(lambda request: httpx.Response(200, content=payload)),
    )
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        assert failure.value.kind == "invalid" and failure.value.attempted is True
    finally:
        await host.aclose()


@pytest.mark.asyncio
async def test_quota_refusal_survives_closing_the_last_socket_on_that_account():
    key = credential()
    calls = []

    def transport(request):
        calls.append(True)
        return httpx.Response(402)

    host = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(transport))
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        assert failure.value.kind == "quota" and failure.value.attempted is True
    finally:
        await host.aclose()

    replacement = HostedProvider("openai", "gpt-4o-mini", key, transport=httpx.MockTransport(transport))
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(replacement)
        assert failure.value.kind == "quota" and failure.value.attempted is False
        assert calls == [True]
    finally:
        await replacement.aclose()


@pytest.mark.asyncio
async def test_following_request_has_no_provider_cookie():
    cookies = []
    key = credential()

    def transport(request):
        cookies.append(request.headers.get("cookie"))
        return reply("gpt-4o", headers={"set-cookie": f"upstream={key}; Secure; Path=/"})

    host = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(transport))
    try:
        await generate(host)
        await generate(host)
        assert cookies == [None, None]
    finally:
        await host.aclose()


@pytest.mark.asyncio
async def test_oversized_stream_closes_without_reading_remaining_chunks():
    state = []

    class ResponseStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"x" * 100_000
            yield b"x" * 100_000
            pytest.fail("Read beyond the response byte limit")

        async def aclose(self):
            state.append("closed")

    host = HostedProvider(
        "openai", "gpt-4o", credential(),
        transport=httpx.MockTransport(lambda request: httpx.Response(200, stream=ResponseStream())),
    )
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        assert failure.value.kind == "invalid" and failure.value.attempted
        assert state == ["closed"]
    finally:
        await host.aclose()


@pytest.mark.asyncio
async def test_prompt_rejects_credential_and_oversize_and_public_text_redacts_it():
    key = credential()
    requests = []

    def transport(request):
        requests.append(True)
        return reply("gpt-4o", json.dumps({"reason": f"Echoed: {key}"}))

    host = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(transport))
    try:
        for report in ({"secret": key}, {"huge": "x" * 65536}, {"nonfinite": float("inf")}):
            with pytest.raises(ProviderFailure) as failure:
                await generate(host, report=report, on_dispatch=lambda: pytest.fail("Counted an invalid prompt"))
            assert failure.value.kind == "invalid" and failure.value.attempted is False
        assert requests == []
        result = await generate(host)
        assert json.loads(result["text"]) == {"reason": "Echoed: [redacted]"}
        assert requests == [True]
    finally:
        await host.aclose()


@pytest.mark.asyncio
async def test_escaped_credential_is_discarded_before_session_json_decoding():
    key = credential() + "/tail"
    escaped = key.replace("/", "\\/")
    host = HostedProvider(
        "openai", "gpt-4o", key,
        transport=httpx.MockTransport(lambda request: reply("gpt-4o", '{"reason":"' + escaped + '"}')),
    )
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        assert failure.value.kind == "invalid"
        assert failure.value.usage == {"input_tokens": 100, "output_tokens": 10}
        assert key not in str(failure.value)
    finally:
        await host.aclose()


@pytest.mark.parametrize("provider,model,headers,delay", [
    ("groq", "llama-3.1-8b-instant", {"retry-after": "9"}, 9),
    ("openai", "gpt-4o", {"retry-after": "5", "retry-after-ms": "6250"}, 6.25),
    ("openai", "gpt-4o", {"retry-after": format_datetime(
        datetime.fromtimestamp(Clock.epoch + 20, timezone.utc), usegmt=True
    )}, 20),
    ("groq", "llama-3.1-8b-instant", {
        "x-ratelimit-remaining-tokens": "8000", "x-ratelimit-reset-tokens": "10m",
        "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "1m2.5s",
    }, 62.5),
    ("anthropic", "claude-haiku-4-5", {
        "anthropic-ratelimit-requests-remaining": "0",
        "anthropic-ratelimit-requests-reset": datetime.fromtimestamp(Clock.epoch + 31, timezone.utc).isoformat(),
    }, 31),
    ("openrouter", "meta/llama:free", {
        "x-ratelimit-remaining": "0", "x-ratelimit-reset": str((Clock.epoch + 45) * 1000),
    }, 45),
])
@pytest.mark.asyncio
async def test_known_rate_refusal_preserves_delay_without_dispatching_twice(provider, model, headers, delay):
    clock = Clock()
    calls = []

    def transport(request):
        calls.append(clock.now)
        if len(calls) == 1:
            return httpx.Response(429, headers=headers, content=b"unexpected error body")
        if provider == "anthropic":
            return httpx.Response(200, json={
                "model": model, "stop_reason": "end_turn", "content": [{"type": "text", "text": "{}"}],
            })
        return reply(model)

    host = HostedProvider(
        provider, model, credential(), transport=httpx.MockTransport(transport),
        monotonic=clock.monotonic, wall_time=clock.wall_time,
    )
    try:
        with pytest.raises(ProviderFailure) as failure:
            await generate(host)
        assert failure.value.kind == "rate" and failure.value.attempted is True
        assert failure.value.retry_after == delay and failure.value.quota["reset_seconds"] == delay
        assert calls == [0]
        await generate(host, on_wait=clock.wait)
        assert calls == [0, delay]
    finally:
        await host.aclose()


@pytest.mark.parametrize("request_reset,token_reset", [(4, 12), (12, 4)])
@pytest.mark.asyncio
async def test_request_and_token_windows_pace_same_credential_independently(request_reset, token_reset):
    clock = Clock()
    key = credential()
    model = "llama-3.1-8b-instant"
    calls = []

    def transport(request):
        calls.append(clock.now)
        headers = {
            "x-ratelimit-remaining-requests": "0",
            "x-ratelimit-reset-requests": f"{request_reset}s",
            "x-ratelimit-remaining-tokens": "75",
            "x-ratelimit-reset-tokens": f"{token_reset}s",
        } if len(calls) == 1 else {}
        return reply(model, headers=headers)

    options = {"transport": httpx.MockTransport(transport), "monotonic": clock.monotonic, "wall_time": clock.wall_time}
    host = HostedProvider("groq", model, key, **options)
    peer = HostedProvider("groq", model, key, **options)
    other = HostedProvider("groq", model, credential(), **options)
    try:
        first = await generate(host)
        assert first["quota"] == {"requests_remaining": 0, "tokens_remaining": 75, "reset_seconds": 12}
        await generate(other)
        await generate(peer, on_wait=clock.wait)
        assert calls == [0, 0, 12]
    finally:
        for provider in (host, peer, other):
            await provider.aclose()


@pytest.mark.asyncio
async def test_separate_anthropic_input_and_output_windows_and_model_scope():
    clock = Clock()
    key = credential()
    model = "claude-haiku-4-5"
    other_model = "claude-sonnet-4-6"
    calls = []

    def transport(request):
        requested = json.loads(request.content)["model"]
        calls.append((requested, clock.now))
        headers = {}
        if len(calls) == 1:
            for name, seconds, remaining in (("input", 20, 60), ("output", 90, 80)):
                stem = f"anthropic-ratelimit-{name}-tokens"
                headers[f"{stem}-remaining"] = str(remaining)
                headers[f"{stem}-reset"] = datetime.fromtimestamp(Clock.epoch + seconds, timezone.utc).isoformat()
        return httpx.Response(200, headers=headers, json={
            "model": requested, "stop_reason": "end_turn", "content": [{"type": "text", "text": "{}"}],
            "usage": {"input_tokens": 100, "output_tokens": 50},
        })

    options = {"transport": httpx.MockTransport(transport), "monotonic": clock.monotonic, "wall_time": clock.wall_time}
    host = HostedProvider("anthropic", model, key, **options)
    peer = HostedProvider("anthropic", other_model, key, **options)
    try:
        await generate(host)
        await generate(peer)
        await generate(host, on_wait=clock.wait)
        assert calls == [(model, 0), (other_model, 0), (model, 20)]
    finally:
        await host.aclose()
        await peer.aclose()


@pytest.mark.asyncio
async def test_fifo_and_queue_release_when_callback_raises_or_waiter_cancels():
    key = credential()
    started = asyncio.Event()
    finish = asyncio.Event()
    calls = []
    paused = RuntimeError("session paused")

    def pause():
        raise paused

    async def transport(request):
        order = json.loads(request.content)["messages"][-1]["content"]
        calls.append(json.loads(order)["order"])
        if len(calls) == 1:
            started.set()
            await finish.wait()
        return reply("gpt-4o")

    hosts = [HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(transport)) for _ in range(5)]
    try:
        first = asyncio.create_task(generate(hosts[0], report={"order": 0}))
        await started.wait()
        waiters = []
        for index, host in enumerate(hosts[1:], start=1):
            callback = pause if index == 2 else lambda: None
            waiters.append(asyncio.create_task(generate(host, report={"order": index}, on_dispatch=callback)))
            await asyncio.sleep(0)
        waiters[0].cancel()
        finish.set()
        await first
        results = await asyncio.wait_for(asyncio.gather(*waiters, return_exceptions=True), timeout=1)
        assert isinstance(results[0], asyncio.CancelledError)
        assert results[1] is paused
        assert all(result["text"] == '{"changes":{}}' for result in results[2:])
        assert calls == [0, 3, 4]
    finally:
        for host in hosts:
            await host.aclose()


@pytest.mark.asyncio
async def test_wait_callback_runs_outside_account_slot_and_handoff_propagates_unchanged():
    clock = Clock()
    key = credential()
    model = "claude-haiku-4-5"
    peer_model = "claude-sonnet-4-6"
    waiting = asyncio.Event()
    handoff = asyncio.Event()
    requested_handoff = RuntimeError("player requested handoff")
    calls = []

    def transport(request):
        requested = json.loads(request.content)["model"]
        calls.append(requested)
        headers = {
            "anthropic-ratelimit-requests-remaining": "0",
            "anthropic-ratelimit-requests-reset": "20s",
        } if len(calls) == 1 else {}
        return httpx.Response(200, json={
            "model": requested, "content": [{"type": "text", "text": "{}"}],
        }, headers=headers)

    async def wait(seconds):
        assert seconds == 20
        waiting.set()
        await handoff.wait()
        raise requested_handoff

    options = {"transport": httpx.MockTransport(transport), "monotonic": clock.monotonic}
    host = HostedProvider("anthropic", model, key, **options)
    peer = HostedProvider("anthropic", peer_model, key, **options)
    try:
        await generate(host)
        review = asyncio.create_task(generate(host, on_wait=wait))
        await asyncio.wait_for(waiting.wait(), timeout=1)
        await asyncio.wait_for(generate(peer), timeout=1)
        handoff.set()
        with pytest.raises(RuntimeError) as failure:
            await review
        assert failure.value is requested_handoff
        assert calls == [model, peer_model]
    finally:
        await host.aclose()
        await peer.aclose()


@pytest.mark.asyncio
async def test_inflight_timeout_connection_failure_and_close_release_same_account():
    key = credential()
    started = asyncio.Event()
    calls = []

    async def stuck(request):
        calls.append("stuck")
        started.set()
        await asyncio.Future()

    async def broken(request):
        calls.append("broken")
        raise httpx.ConnectError(key, request=request)

    timed = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(stuck), request_timeout=0.01)
    failing = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(broken))
    closed = HostedProvider("openai", "gpt-4o", key, transport=httpx.MockTransport(stuck))
    healthy = HostedProvider(
        "openai", "gpt-4o", key, transport=httpx.MockTransport(lambda request: reply("gpt-4o")),
    )
    try:
        for host in (timed, failing):
            with pytest.raises(ProviderFailure) as failure:
                await generate(host)
            assert failure.value.kind == "service" and failure.value.attempted is True
            assert failure.value.__context__ is None
        started.clear()
        cancelled = asyncio.create_task(generate(closed))
        await asyncio.wait_for(started.wait(), timeout=1)
        await closed.aclose()
        with pytest.raises(asyncio.CancelledError):
            await cancelled
        assert (await asyncio.wait_for(generate(healthy), timeout=1))["text"] == '{"changes":{}}'
        assert calls == ["stuck", "broken", "stuck"]
    finally:
        for host in (timed, failing, closed, healthy):
            await host.aclose()
