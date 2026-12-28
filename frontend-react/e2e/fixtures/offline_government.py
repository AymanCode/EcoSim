"""Run the real WebSocket server with in-memory provider responses for Playwright."""

import asyncio
import json
import logging
import os
import sys
from pathlib import Path

import httpx
import uvicorn


async def respond(request):
    body = json.loads(request.content)
    prompt = body["messages"][-1]["content"]
    report, end = json.JSONDecoder().raw_decode(prompt)
    week = report["week"]
    retry = bool(prompt[end:].strip())
    host = request.url.host
    assert "test-credential-" not in prompt
    assert report["town"]["households"] == 100
    paired = report["government"]["objective"] == "Make food easier to afford for the group I favor."
    group, = report["government"]["favor"]
    assert group == "renters" or (paired and group == "landlords")
    if week == 15 and not retry:
        # Let the browser observe a pending request at the week boundary.
        await asyncio.sleep(1.5)
    if host == "api.groq.com" and week == 28:
        return httpx.Response(429, headers={"retry-after": "45"}, json={"error": {"type": "rate_limit_exceeded"}})
    if host == "openrouter.ai" and week == 15:
        return httpx.Response(429, headers={"retry-after": "90"}, json={"error": {"code": 429}})

    changes = {}
    if paired and group == "renters" and week == 15:
        changes = {"food_price_ceiling": 2}
    if week == 15 and host in {"api.groq.com", "api.openai.com"}:
        # Only Groq corrects its plan. OpenAI misses this review and can answer the next one.
        ceiling = 2 if retry and host == "api.groq.com" else -5
        changes = {"food_price_ceiling": ceiling, "wage_tax_rate": 0.19, "profit_tax_rate": 0.24}
    answer = json.dumps({
        "changes": changes,
        "reason": "I want renters to spend less on food." if changes else "Keep the rules while shops adjust.",
        "evidence": ["town.households", f"groups.{group}.members"],
        "expected": "Renters may have more money for housing." if changes else "Existing price trends may continue.",
        "risk": "Small grocers may close if prices stay below cost.",
    })
    if host == "api.anthropic.com":
        return httpx.Response(200, json={
            "model": body["model"], "type": "message", "role": "assistant", "stop_reason": "end_turn",
            "content": [{"type": "text", "text": answer}],
            "usage": {"input_tokens": 1632, "output_tokens": 108},
        })
    return httpx.Response(200, json={
        "model": body["model"],
        "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": answer}}],
        "usage": {"prompt_tokens": 1632, "completion_tokens": 108, "total_tokens": 1740},
    })


def main():
    os.environ["ECOSIM_ENABLE_WAREHOUSE"] = "0"
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
    import server
    from governance import provider

    logging.getLogger("httpx").setLevel(logging.WARNING)
    original_provider = provider.HostedProvider
    initialize = server.SimulationManager.initialize

    def offline(name, model, credential):
        assert credential.startswith("test-credential-")
        return original_provider(name, model, credential, transport=httpx.MockTransport(respond))

    def initialize_comparison(manager, config=None):
        assert config and config["payment_sequence"] == "income_first"
        assert config["num_households"] == 100 and config["seed"] == 42
        assert config["enable_llm_government"] is False
        return initialize(manager, config)

    server.SimulationManager.initialize = initialize_comparison
    provider.HostedProvider = offline
    uvicorn.run(server.app, host="127.0.0.1", port=8002, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
