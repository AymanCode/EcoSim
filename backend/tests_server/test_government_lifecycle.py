"""Controller-only timing tests. No simulation, outside requests or real timers."""
import asyncio
import copy
from types import SimpleNamespace

import pytest

from governance import session
from governance.provider import ProviderFailure


class Scripted:
    def __init__(self, *answers):
        self.answers = iter(answers)
        self.requests = []
        self.closed = False
        self.releases = 0
        self.dispatched = asyncio.Event()
        self.queue = None

    async def generate(self, system, report, *, on_dispatch, on_wait, correction):
        if self.queue:
            await self.queue(on_wait)
        on_dispatch()
        self.requests.append((copy.deepcopy(report), correction))
        self.dispatched.set()
        answer = next(self.answers)
        if isinstance(answer, Exception):
            raise answer
        if callable(answer):
            answer = await answer()
        return {"text": answer, "usage": {"input_tokens": 11, "output_tokens": 6}, "quota": {"requests_remaining": 9}}

    async def aclose(self):
        self.closed = True
        self.releases += 1


class Clock:
    def __init__(self):
        self.now = 0
        self.waits = []

    async def wait(self, switch, seconds):
        self.waits.append(seconds)
        self.now += seconds
        return switch.is_set()


@pytest.fixture
def town(monkeypatch):
    def period(observations):
        return {"from_week": observations[0], "to_week": observations[-1], "weeks": len(observations)}

    def report(economy, week, profile, policy, observations, previous):
        return {"week": week, "period": period(observations), "previous": [row["week"] for row in previous]}

    def validate(raw, report, economy, *, forecast=None):
        if forecast is not None and raw in ("unaffordable", "law"):
            forecast.update({"amount_tested": 500 if raw == "unaffordable" else 30})
        if raw == "unaffordable":
            raise session.policy._DecisionError("insufficient_cash", {"food_credit_weekly_budget": 500})
        if raw == "hold":
            return {"changes": {}, "reason": "I choose to wait."}
        if raw == "law":
            return {"changes": {"food_price_ceiling": 2.5}, "reason": "I want a lower ceiling."}
        if raw.startswith("{"):
            raise session.policy._DecisionError("forbidden_instrument", {"wage_tax_rate": 0.2})
        raise ValueError("invalid_plan")

    def apply(economy, decision):
        economy.applied.append(decision)
        return decision["changes"]

    monkeypatch.setattr(session.report, "observe_week", lambda econ, w: w)
    monkeypatch.setattr(session.report, "summarize_period", period)
    monkeypatch.setattr(session.report, "build_report", report)
    monkeypatch.setattr(session.policy, "validate_decision", validate)
    monkeypatch.setattr(session.policy, "apply_decision", apply)

    def create(*answers, wait_seconds=60, fixed=False):
        messages, changes = [], []
        clock = Clock()
        provider = Scripted(*answers)
        economy = SimpleNamespace(applied=[])

        async def send(message):
            messages.append(copy.deepcopy(message))

        controller = session.GovernmentSession(
            economy, "generation", send, lambda: {}, lambda *event: changes.append(event),
            settings=None if fixed else {"provider": "groq", "model": "test", "profile": {}, "wait_seconds": wait_seconds},
            provider=None if fixed else provider, clock=lambda: clock.now, wait=clock.wait,
        )
        controller.resume()
        return SimpleNamespace(
            control=controller, messages=messages, changes=changes, clock=clock, provider=provider,
            reviews=lambda: [m["review"] for m in messages if m["type"] == "GOVERNMENT_REVIEW"],
            periods=lambda: [m["period"] for m in messages if m["type"] == "GOVERNMENT_PERIOD"],
            statuses=lambda: [m["status"] for m in messages if m["type"] == "GOVERNMENT_STATUS"],
        )

    return create


async def advance(t, start=1, end=15):
    for week in range(start, end + 1):
        t.control.observe(week)
        await t.control.boundary(week)


def test_five_years_match_fixed_periods_and_extend_without_repeating_a_call(town):
    async def check():
        ai, fixed = town(*(["hold"] * 20)), town(fixed=True)
        for t in (ai, fixed):
            await advance(t, end=260)
            await t.control.finish(260)
            await t.control.finish(260)
        assert ai.periods() == fixed.periods()
        assert ai.periods()[-1] == {"from_week": 250, "to_week": 260, "weeks": 11}
        assert [r["week"] for r in ai.reviews()] == list(range(15, 261, 13))
        assert len(ai.reviews()) == ai.control.calls == 19
        assert len(ai.provider.requests[-1][0]["previous"]) == 6
        assert ai.control.history[-1]["followup"]["weeks"] == 11
        assert fixed.control.calls == 0 and not fixed.reviews()
        await advance(ai, 261, 262)
        await ai.control.boundary(262)
        await ai.control.finish(262)
        assert ai.periods()[-1] == {"from_week": 250, "to_week": 262, "weeks": 13}
        assert ai.reviews()[-1]["week"] == 262 and len(ai.reviews()) == 20
        assert ai.control.history[-2]["followup"]["weeks"] == 13
        assert not ai.changes

    asyncio.run(check())


def test_rejected_commitment_has_its_own_forecast(town):
    async def check():
        t = town("unaffordable", "law", "unaffordable", "bad")
        await advance(t, end=28)
        first, second = t.reviews()
        assert first["rejections"][0]["proposal_budget"]["amount_tested"] == 500
        assert first["proposal_budget"]["amount_tested"] == 30
        assert "proposal_budget" not in first["decision"]
        assert second.get("proposal_budget") is None
        assert second["rejections"][0]["proposal_budget"]["amount_tested"] == 500
        assert "proposal_budget" not in second["rejections"][1]
        assert len(t.changes) == 1

    asyncio.run(check())


def test_invalid_retry_freezes_one_report_then_ordinary_miss_can_recover(town):
    async def check():
        t = town('{"changes":{"wage_tax_rate":0.2,"password":"hidden"}}', "law", "bad", "bad", "hold")
        await advance(t, end=41)
        assert [r["status"] for r in t.reviews()] == ["enacted", "missed", "held"]
        first, second, third = t.reviews()
        assert first["rejections"][0]["proposed"] == {"wage_tax_rate": 0.2}
        assert first["usage"] == {"input_tokens": 22, "output_tokens": 12}
        assert first["effective_week"] == 16
        assert [r["calls"] for r in t.reviews()] == [2, 4, 5]
        assert t.provider.requests[0][0] == t.provider.requests[1][0]
        assert first["correction"] == t.provider.requests[1][1]
        assert "request_report" not in first
        assert "correction" not in third
        assert "hidden" not in str(t.messages)
        assert second["decision"] is None and third["decision"]["changes"] == {}
        assert len(t.changes) == len(t.control.economy.applied) == 1
        assert t.statuses().count("retrying") == 2

    asyncio.run(check())


def rate(seconds):
    return ProviderFailure("rate", retry_after=seconds, attempted=True)


@pytest.mark.parametrize(("seconds", "allowance", "expected", "waits", "attempts"), [
    (0.5, 60, "held", [0.5], 2), (60, 60, "handoff", [60], 1), (60.1, 60, "handoff", [], 1),
    (None, 60, "handoff", [60], 1), (2, 0, "handoff", [], 1),
])
def test_quota_limits_and_exact_expiry(town, seconds, allowance, expected, waits, attempts):
    async def check():
        t = town(rate(seconds), "hold", wait_seconds=allowance)
        await advance(t)
        assert t.reviews()[0]["status"] == expected
        assert t.clock.waits == waits and t.control.calls == attempts
        if expected == "handoff":
            assert t.provider.closed
            await advance(t, 16, 41)
            assert len(t.reviews()) == 1 and len(t.periods()) == 3
            assert t.control.calls == attempts

    asyncio.run(check())


@pytest.mark.parametrize(("first", "second", "status", "waits"), [
    (rate(5), rate(3), "missed", [5]), (rate(5), rate(56), "handoff", [5]),
    (rate(5), rate(55), "handoff", [5, 55]), ("invalid", rate(4), "missed", []),
    (ProviderFailure("service", attempted=True), "hold", "held", []),
])
def test_two_attempt_budget_includes_invalid_service_and_rate_errors(town, first, second, status, waits):
    async def check():
        t = town(first, second)
        await advance(t)
        assert t.clock.waits == waits and len(t.provider.requests) == 2
        assert t.reviews()[0]["status"] == status

    asyncio.run(check())


@pytest.mark.parametrize(("kind", "expected"), [("auth", "connection_error"), ("quota", "handoff")])
def test_permanent_access_failure_is_distinct_and_has_no_new_calls(town, kind, expected):
    async def check():
        t = town(ProviderFailure(kind, attempted=True))
        await advance(t, end=54)
        assert [r["status"] for r in t.reviews()] == [expected]
        assert t.provider.closed and t.control.calls == 1

    asyncio.run(check())


def test_early_handoff_preserves_last_law_and_keeps_measuring(town):
    async def check():
        t = town("law", rate(9))
        waiting = asyncio.Event()

        async def wait(switch, seconds):
            waiting.set()
            await switch.wait()
            return True

        t.control.wait = wait
        loop = asyncio.create_task(advance(t, end=28))
        await asyncio.wait_for(waiting.wait(), 1)
        assert not t.control.handoff(15)
        assert t.control.handoff(28)
        await loop
        assert not t.control.handoff(28)
        await advance(t, 29, 54)
        assert [r["status"] for r in t.reviews()] == ["enacted", "handoff"]
        assert t.control.calls == 2 and len(t.changes) == 1 and len(t.periods()) == 4

    asyncio.run(check())


@pytest.mark.parametrize("how", ["just_switched", "completed_switch", "expired", "auth", "quota"])
def test_paused_terminal_result_survives_finish_and_extension(town, how):
    async def check():
        blocked, release = asyncio.Event(), asyncio.Event()

        async def wait(switch, seconds):
            blocked.set()
            await switch.wait()
            return True

        async def delayed_failure():
            blocked.set()
            await release.wait()
            raise ProviderFailure(how, attempted=True)

        t = town(delayed_failure if how in ("auth", "quota") else rate(60), "hold")
        t.control.wait = wait
        boundary = asyncio.create_task(advance(t))
        await asyncio.wait_for(blocked.wait(), 1)
        t.control.pause()
        await boundary
        task = t.control._decision_task
        if how == "expired":
            t.clock.now = 60
        elif how in ("auth", "quota"):
            release.set()
            await task
            assert t.reviews()[0]["status"] == ("connection_error" if how == "auth" else "handoff")
        else:
            assert t.control.handoff(15)
            if how == "completed_switch":
                await task
        # In the other switch case FINISH arrives before the waiting task next runs.
        await t.control.finish(15)
        await t.control.finish(15)
        assert t.provider.closed
        t.control.resume()
        await advance(t, 16, 67)
        assert t.control.calls == 1
        assert [r["status"] for r in t.reviews()] == ["connection_error" if how == "auth" else "handoff"]
        assert [p["to_week"] for p in t.periods()] == [15, 28, 41, 54, 67]

    asyncio.run(check())


@pytest.mark.parametrize("reset", [8, 60])
def test_quota_timer_updates_the_stopped_town_without_a_command(town, reset):
    async def check():
        t = town(rate(reset), "law")
        waiting, elapsed = asyncio.Event(), asyncio.Event()

        async def wait(switch, seconds):
            assert seconds == reset
            waiting.set()
            await elapsed.wait()
            return False

        t.control.wait = wait
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(waiting.wait(), 1)
        t.control.pause()
        await loop
        t.clock.now = reset
        if reset == 60:
            elapsed.set()
            await asyncio.wait_for(t.control._decision_task, 1)
            assert [r["status"] for r in t.reviews()] == ["handoff"]
            assert t.provider.releases == 1 and t.control.pending is None
        else:
            capture = t.control.send
            queued = asyncio.Event()

            async def send(message):
                await capture(message)
                if message.get("status") == "queued":
                    queued.set()

            t.control.send = send
            elapsed.set()
            await asyncio.wait_for(queued.wait(), 1)
            assert t.statuses()[-1] == "queued" and not t.control.pending.rate_wait
            assert t.control.pending.remaining == 52 and not t.reviews()
        assert not t.control.active.is_set() and not t.changes and t.control.calls == 1
        if reset < 60:
            t.control.resume()
            await t.control.boundary(15)
            assert len(t.changes) == 1 and t.control.calls == 2
        await t.control.close()

    asyncio.run(check())


@pytest.mark.parametrize("kind", ["auth", "quota"])
def test_blocked_terminal_delivery_does_not_block_commands_or_lose_cleanup(town, kind):
    async def check():
        dispatched, respond = asyncio.Event(), asyncio.Event()
        sending, cancelled = asyncio.Event(), asyncio.Event()

        async def failure():
            dispatched.set()
            await respond.wait()
            raise ProviderFailure(kind, attempted=True)

        t = town(failure)
        capture = t.control.send

        async def send(message):
            await capture(message)
            if message["type"] == "GOVERNMENT_REVIEW":
                sending.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    cancelled.set()

        t.control.send = send
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(dispatched.wait(), 1)
        t.control.pause()
        await loop
        respond.set()
        await asyncio.wait_for(sending.wait(), 1)
        assert t.control.provider is None and t.provider.releases == 1
        t.control.resume()
        await asyncio.wait_for(t.control.boundary(15), 1)
        t.control.pause()
        await asyncio.wait_for(t.control.finish(15), 1)
        t.control.resume()
        await asyncio.wait_for(advance(t, 16, 67), 1)
        await asyncio.wait_for(t.control.close(), 1)
        assert cancelled.is_set() and t.control._decision_task.done() and t.control._terminal_task.done()
        assert len(t.reviews()) == t.provider.releases == t.control.calls == 1
        assert not t.changes and not t.control.economy.applied

    asyncio.run(check())


def test_close_joins_provider_release_when_finish_claims_an_expiring_wait(town):
    async def check():
        t = town(rate(60))
        waiting, closing, release = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def wait(switch, seconds):
            waiting.set()
            await asyncio.Event().wait()

        async def close_provider():
            closing.set()
            await release.wait()
            t.provider.releases += 1

        t.control.wait = wait
        t.provider.aclose = close_provider
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(waiting.wait(), 1)
        t.control.pause()
        await loop
        t.clock.now = 60
        finish = asyncio.create_task(t.control.finish(15))
        await asyncio.wait_for(closing.wait(), 1)
        disconnect = asyncio.create_task(t.control.close())
        await asyncio.sleep(0)
        assert not disconnect.done() and t.control.provider is None
        assert t.control.terminal == "handoff" and t.control.pending is None
        release.set()
        await asyncio.wait_for(asyncio.gather(finish, disconnect), 1)
        assert t.provider.releases == t.control.calls == 1
        assert not t.reviews() and not t.changes

    asyncio.run(check())


@pytest.mark.parametrize("answer", ["law", "bad"])
def test_stop_during_dispatch_freezes_the_answer_and_any_retry(town, answer):
    async def check():
        release = asyncio.Event()

        async def slow():
            await release.wait()
            return answer

        t = town(slow, "law")
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(t.provider.dispatched.wait(), 1)
        t.control.pause()
        await asyncio.wait_for(loop, 1)
        release.set()
        for _ in range(5):
            await asyncio.sleep(0)
        assert not t.changes and not t.reviews() and t.control.calls == 1
        t.control.resume()
        await asyncio.wait_for(t.control.boundary(15), 1)
        await t.control.boundary(15)
        assert t.control.calls == (1 if answer == "law" else 2)
        assert len(t.changes) == len(t.reviews()) == 1

    asyncio.run(check())


def test_stop_in_shared_queue_does_not_spend_an_attempt(town):
    async def check():
        t = town("hold")
        queued, release = asyncio.Event(), asyncio.Event()

        async def queue(on_wait):
            queued.set()
            await release.wait()

        t.provider.queue = queue
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(queued.wait(), 1)
        t.control.pause()
        await loop
        release.set()
        await asyncio.sleep(0)
        assert t.control.calls == 0 and not t.reviews()
        t.control.resume()
        await t.control.boundary(15)
        assert len(t.provider.requests) == 1 and t.reviews()[0]["status"] == "held"

    asyncio.run(check())


@pytest.mark.parametrize("closing", [True, False])
def test_cancel_or_finish_cannot_apply_a_late_result(town, closing):
    async def check():
        async def late():
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                return "law"

        t = town(late, "hold")
        loop = asyncio.create_task(advance(t))
        await asyncio.wait_for(t.provider.dispatched.wait(), 1)
        t.control.pause()
        await loop
        if closing:
            await t.control.close()
            assert not t.reviews() and t.provider.closed
        else:
            await t.control.finish(15)
            assert t.reviews()[0]["status"] == "missed"
            t.control.resume()
            await t.control.boundary(15)
            await advance(t, 16, 28)
            assert t.control.calls == 2 and t.reviews()[1]["status"] == "held"
        assert not t.changes

    asyncio.run(check())
