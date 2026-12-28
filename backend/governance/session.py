"""One live town's observation windows, pause gate and hosted decision history.

Only the stepper calls observe() and boundary(). The network task may finish
during STOP, but it cannot mutate the economy. Nothing here owns a tick clock.
"""

from __future__ import annotations

import asyncio
import copy
import math
import re
import time
from collections import deque
from dataclasses import dataclass, field

from governance import policy, report
from governance.provider import ProviderFailure
from governance.request_budget import uses_groq_gpt_oss


def due(week: int) -> bool:
    return week >= 15 and (week - 15) % 13 == 0


class _Paused(Exception):
    """Leave a shared queue slot without spending an attempt."""


class _Handoff(Exception):
    """The town no longer has permission to make a request."""


@dataclass
class _Review:
    week: int
    report: dict
    remaining: float
    request_report: dict | None = None
    correction: str | None = None
    proposal_budget: dict | None = None
    attempts: int = 0
    usage: dict = field(default_factory=dict)
    quota: dict = field(default_factory=dict)
    rejections: list = field(default_factory=list)
    switch: asyncio.Event = field(default_factory=asyncio.Event)
    rate_wait: bool = False
    handoff_deadline: float | None = None

    @property
    def effective_report(self):
        return self.report if self.request_report is None else self.request_report

    def account(self, usage, quota):
        for key, value in (usage or {}).items():
            if key in {"input_tokens", "output_tokens"} and type(value) is int and value >= 0:
                self.usage[key] = self.usage.get(key, 0) + value
        self.quota.update(quota or {})


def _rejection_code(exc: ValueError) -> str:
    # The validator uses stable, lowercase codes. Never forward parsing errors.
    code = str(exc)
    return code if re.fullmatch(r"[a-z][a-z0-9_]{1,70}", code) else "invalid_plan"


async def _wait_for_switch(event: asyncio.Event, seconds: float) -> bool:
    try:
        await asyncio.wait_for(event.wait(), seconds)
        return True
    except TimeoutError:
        return False


class GovernmentSession:
    """A socket-bound comparison. Fixed towns only take the observations."""

    def __init__(
        self, economy, generation: str, send, snapshot, record_change,
        *, settings: dict | None = None, provider=None, clock=time.monotonic, wait=_wait_for_switch,
    ):
        self.economy = economy
        self.economy.observe_government = True
        self.generation = generation
        self.send = send
        self.snapshot = snapshot
        self.record_change = record_change
        self.settings = copy.deepcopy(settings)
        self.provider = provider
        self.clock = clock
        self.wait = wait
        self.active = asyncio.Event()
        self.paused = asyncio.Event()
        self.paused.set()
        self.closed = False
        self.terminal = None
        self.calls = 0
        self.history = deque(maxlen=6)
        self.pending: _Review | None = None
        self._decision_task: asyncio.Task | None = None
        self._terminal_task: asyncio.Task | None = None
        self._terminal_sending = False
        self.consumed = 0
        self.observations = []
        self.published = 0

    def resume(self):
        if not self.closed:
            self.paused.clear()
            self.active.set()

    def pause(self):
        self.active.clear()
        self.paused.set()

    def observe(self, week: int):
        self.observations.append(report.observe_week(self.economy, week))

    async def _emit(self, kind: str, **data):
        if not self.closed:
            await self.send({"type": "GOVERNMENT_" + kind, "generation": self.generation, **data})

    async def _period(self, week: int):
        if self.published == week or not self.observations:
            return
        period = report.summarize_period(self.observations)
        self.published = week
        await self._emit("PERIOD", period=period)
        if self.history and self.history[-1]["week"] + 1 == period["from_week"]:
            last = self.history[-1]
            last["followup"] = period
            await self._emit("FOLLOWUP", week=last["week"], followup=period)

    def _freeze(self, week: int) -> _Review:
        previous = list(self.history)
        observation = report.build_report(
            self.economy, week, self.settings["profile"], self.snapshot(),
            self.observations, previous,
        )
        observation = copy.deepcopy(observation)
        request_report = None
        if uses_groq_gpt_oss(self.settings["provider"], self.settings["model"]):
            request_report = report.compact_request_report(observation, previous)
        self.pending = _Review(week, observation, self.settings["wait_seconds"], request_report=request_report)
        self._decision_task = None
        return self.pending

    async def boundary(self, week: int):
        """Run after the frame, including before an exact review-week horizon."""
        if self.closed or not due(week) or self.consumed >= week:
            return
        await self._period(week)
        if self.closed or self.consumed >= week:
            return
        if self.provider is None:
            self.consumed = week
            self.observations.clear()
            return
        review = self.pending or self._freeze(week)
        task = self._decision_task
        if task is not None and task.done():
            await self._consume_completed(review, task)
            return
        if not self.active.is_set():
            return
        if task is None:
            task = self._decision_task = asyncio.create_task(self._run_review(review))
        stopped = asyncio.create_task(self.paused.wait())
        try:
            # asyncio.wait leaves a dispatched request alive across STOP.
            await asyncio.wait((task, stopped), return_when=asyncio.FIRST_COMPLETED)
        finally:
            stopped.cancel()
        if task.done():
            await self._consume_completed(review, task)

    async def _run_review(self, review: _Review):
        result = await self._decide(review)
        if result[0] in {"handoff", "connection_error"}:
            await self._consume(review, *result)
            return None
        return result

    async def _consume_completed(self, review: _Review, task: asyncio.Task):
        if task.cancelled():
            return
        result = task.result()
        if result is not None and (self.active.is_set() or result[0] in {"handoff", "connection_error"}):
            await self._consume(review, *result)

    async def _status(self, review: _Review, status: str, **extra):
        if self.pending is review:
            await self._emit(
                "STATUS", week=review.week, status=status, attempts=review.attempts, calls=self.calls,
                quota=dict(review.quota), usage=dict(review.usage), **extra,
            )

    def handoff(self, week: int) -> bool:
        review = self.pending
        if not review or not review.rate_wait or type(week) is not int or week != review.week:
            return False
        review.switch.set()
        return True

    async def switch_to_fixed(self, week: int) -> bool:
        if not self.handoff(week):
            return False
        # STOP has taken the stepper out of boundary(). A switch can still
        # take effect while paused, without resuming or consuming a week.
        if not self.active.is_set():
            await self._seal_review(self.pending)
        return True

    async def _rate_wait(self, review: _Review, seconds: float | None):
        left = review.remaining
        known = seconds is not None and math.isfinite(seconds) and seconds >= 0
        if left <= 0 or (known and seconds > left):
            raise _Handoff("The provider needs longer than the remaining wait.")
        delay = min(seconds, left) if known else left
        if delay <= 0:
            return
        expires = delay >= left
        review.rate_wait = True
        started = self.clock()
        review.handoff_deadline = started + left if expires else None
        try:
            await self._status(
                review, "rate_wait", wait_seconds=math.ceil(delay), remaining_seconds=math.ceil(delay),
                message="Waiting for the provider's limit to reset.",
            )
            remaining = max(0.0, delay - (self.clock() - started))
            if review.switch.is_set() or (remaining and await self.wait(review.switch, remaining)):
                raise _Handoff("You chose to keep the current rules for the rest of this run.")
        finally:
            review.rate_wait = False
            review.remaining = max(0.0, left - max(0.0, self.clock() - started))
        if expires or review.remaining <= 0:
            raise _Handoff("The wait ended. The current rules will stay in force.")
        if not self.active.is_set():
            await self._status(review, "queued")

    async def _attempt(self, review: _Review, correction: str | None):
        notice = None
        provider = self.provider

        def dispatch():
            nonlocal notice
            if self.closed or self.pending is not review or self.provider is not provider:
                raise asyncio.CancelledError
            if not self.active.is_set():
                raise _Paused
            if review.attempts >= 2:
                raise RuntimeError("Review attempt limit reached")
            review.attempts += 1
            self.calls += 1
            review.correction = correction
            notice = asyncio.create_task(self._status(review, "waiting"))

        async def cooldown(seconds):
            if not self.active.is_set():
                raise _Paused
            await self._rate_wait(review, seconds)

        await self._status(review, "queued")
        if self.closed or self.pending is not review or self.provider is not provider:
            raise asyncio.CancelledError
        if not self.active.is_set():
            raise _Paused
        try:
            return await provider.generate(
                report.SYSTEM_PROMPT, copy.deepcopy(review.effective_report),
                on_dispatch=dispatch, on_wait=cooldown, correction=correction,
            )
        finally:
            if notice is not None:
                await notice

    async def _decide(self, review: _Review):
        """Return a checked choice, never write policy or trigger another week."""
        correction = None
        try:
            while review.attempts < 2:
                await self.active.wait()
                if self.closed or self.pending is not review:
                    raise asyncio.CancelledError
                if review.attempts:
                    await self._status(review, "retrying", message=correction or "Trying once more.")
                before = review.attempts
                try:
                    response = await self._attempt(review, correction)
                except _Paused:
                    continue
                except ProviderFailure as exc:
                    review.account(exc.usage, exc.quota)
                    if exc.kind == "request_too_large":
                        return "missed", None, "The government report exceeded the provider's request budget."
                    if exc.kind == "auth":
                        return "connection_error", None, "Access failed. Start a new run with a valid key and model."
                    if exc.kind == "quota":
                        raise _Handoff("The provider reports no remaining credit or quota.")
                    if exc.kind == "rate":
                        reset = exc.retry_after
                        if review.attempts == 2 and reset is not None and 0 <= reset < review.remaining:
                            break
                        await self._rate_wait(review, reset)
                    else:
                        if review.attempts == before:
                            return "connection_error", None, "The provider connection is unavailable."
                        invalid = exc.kind == "invalid"
                        code = "invalid_response" if invalid else "provider_error"
                        review.rejections.append({"attempt": review.attempts, "code": code})
                        correction = "Return the requested JSON object only." if invalid else None
                        await self._status(
                            review, "invalid" if invalid else "connection_error",
                            message="The reply was unreadable." if invalid else "The request failed.",
                        )
                    continue
                if review.attempts == before:
                    return "connection_error", None, "The provider did not send the request."
                review.account(response.get("usage"), response.get("quota"))
                forecast = {}
                try:
                    decision = policy.validate_decision(
                        response["text"], review.effective_report, self.economy, forecast=forecast,
                    )
                except ValueError as exc:
                    code = _rejection_code(exc)
                    review.rejections.append({
                        "attempt": review.attempts, "code": code, "proposed": getattr(exc, "proposed", {}),
                        **({"proposal_budget": forecast} if forecast else {}),
                    })
                    correction = (
                        report.EVIDENCE_CORRECTION if code == "evidence"
                        else f"The last plan failed validation ({code}). Return one complete, permitted plan."
                    )
                    await self._status(review, "invalid", message=correction)
                    continue
                review.proposal_budget = forecast or None
                return ("enacted" if decision["changes"] else "held"), decision, None
        except _Handoff as exc:
            return "handoff", None, str(exc)
        return "missed", None, "No valid plan arrived in two attempts. The same rules continue."

    async def _consume(self, review: _Review, status: str, decision: dict | None, message: str | None, *, seal=False):
        # No await between the identity check, application and consumption.
        if self.closed or self.pending is not review or self.consumed >= review.week:
            return
        applied = {}
        if status == "enacted":
            try:
                applied = policy.apply_decision(self.economy, decision)
            except (ValueError, RuntimeError):
                review.rejections.append({"attempt": review.attempts, "code": "application_failed"})
                status, message = "missed", "The complete plan could not take effect. The prior rules continue."
            for name, value in applied.items():
                self.record_change(name, value, decision["reason"])
        record = {
            "week": review.week, "effective_week": review.week + 1, "status": status,
            "attempts": review.attempts, "calls": self.calls, "usage": review.usage, "quota": review.quota,
            "provider": self.settings["provider"], "model": self.settings["model"],
            "report": review.report, "system": report.SYSTEM_PROMPT, "decision": decision,
            "applied": applied, "rejections": review.rejections, "message": message, "followup": None,
        }
        if review.attempts and review.request_report is not None and review.request_report != review.report:
            record["request_report"] = review.request_report
        if review.correction:
            record["correction"] = review.correction
        if decision is not None and review.proposal_budget:
            record["proposal_budget"] = review.proposal_budget
        self.pending = None
        self.consumed = review.week
        self.observations.clear()
        self.history.append(record)
        task = self._decision_task if seal else None
        if task is not None and not task.done():
            task.cancel()
        if status in {"handoff", "connection_error"}:
            self.terminal = status
            provider, self.provider = self.provider, None
            terminal = self._terminal_task = asyncio.create_task(self._complete_terminal(provider, task, record))
            # Stopping the stepper or cancelling a command must leave cleanup owned by close().
            await asyncio.wait((terminal,))
            if not self.closed:
                terminal.result()
            return
        if task is not None:
            await asyncio.gather(task, return_exceptions=True)
        await self._emit("REVIEW", review=record)

    async def _complete_terminal(self, provider, task, record):
        if task is not None:
            await asyncio.gather(task, return_exceptions=True)
        await provider.aclose()
        self._terminal_sending = True
        try:
            await self._emit("REVIEW", review=record)
        finally:
            self._terminal_sending = False

    async def _seal_review(self, review: _Review):
        """Preserve a terminal outcome even if the player paused before its delivery."""
        result = ("missed", None, "This run finished before the plan took effect.")
        if review.switch.is_set():
            result = ("handoff", None, "You chose to keep the current rules for the rest of this run.")
        elif review.handoff_deadline is not None and self.clock() >= review.handoff_deadline:
            result = ("handoff", None, "The wait ended. The current rules will stay in force.")
        elif self._decision_task and self._decision_task.done() and not self._decision_task.cancelled():
            completed = self._decision_task.result()
            if completed and completed[0] in {"handoff", "connection_error", "missed"}:
                result = completed
        await self._consume(review, *result, seal=True)

    async def finish(self, week: int):
        """Seal an interrupted review. Retain a partial observation window for EXTEND."""
        await self._period(week)
        if due(week) and week > self.consumed:
            if self.provider:
                review = self.pending or self._freeze(week)
                await self._seal_review(review)
            else:
                self.observations.clear()
                self.consumed = week

    async def close(self):
        self.closed = True
        self.pause()
        decision = self._decision_task
        if self.pending is not None and decision is not None and not decision.done():
            decision.cancel()
        self.pending = None
        provider, self.provider = self.provider, None
        terminal = self._terminal_task
        if terminal is not None and self._terminal_sending:
            terminal.cancel()
        tasks = tuple(task for task in (decision, terminal) if task is not None)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        if provider is not None:
            await provider.aclose()
