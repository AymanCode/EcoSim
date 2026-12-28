"""Explicit, bounded hosted inference for government reviews."""

import asyncio
from dataclasses import dataclass, field
from datetime import datetime
from email.utils import parsedate_to_datetime
import hmac
import json
import math
import re
import secrets
import time

import httpx

from governance.request_budget import (
    CORRECTION_BYTE_RESERVE,
    GROQ_GPT_OSS_INPUT_TOKENS,
    GROQ_GPT_OSS_OUTPUT_TOKENS,
    GROQ_GPT_OSS_REPORT_TOKENS,
    estimate_tokens,
    uses_groq_gpt_oss,
)


_ENDPOINTS = {
    "groq": "https://api.groq.com/openai/v1/chat/completions",
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
    "openai": "https://api.openai.com/v1/chat/completions",
    "anthropic": "https://api.anthropic.com/v1/messages",
}
_MODEL_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:-]*(?:/[a-zA-Z0-9][a-zA-Z0-9._:-]*)*")
_CREDENTIAL = re.compile(r"[!-~]{1,4096}")
_DURATION_PART = re.compile(r"(\d+(?:\.\d+)?)(ms|s|m|h|d)")
_SECONDS_PER_UNIT = {"ms": 0.001, "s": 1, "m": 60, "h": 3600, "d": 86400}
_THINK_TAG = re.compile(r"<\s*/?\s*(?:think|thinking|reasoning|analysis)\b", re.IGNORECASE)
_ESCAPED_CHARACTER = re.compile(r'\\(?:u([a-fA-F0-9]{4})|(["\\/]))')
_SURROGATE = re.compile(r"[\ud800-\udfff]")
_REQUEST_BYTES = 64 * 1024
_RESPONSE_BYTES = 128 * 1024
_TEXT_BYTES = 24 * 1024
_HTTP_SECONDS = 45
_UNKNOWN_RATE_SECONDS = 600
_MAX_COUNT = 2**53 - 1
_ACCOUNT_SALT = secrets.token_bytes(32)


def validate_connection(provider: str, model: str, credential: str) -> None:
    if not isinstance(provider, str) or provider not in _ENDPOINTS:
        raise ValueError("invalid_provider")
    if not isinstance(model, str) or len(model) > 128 or not _MODEL_ID.fullmatch(model):
        raise ValueError("invalid_model")
    lower = model.lower()
    base = lower.removesuffix(":free") if provider == "openrouter" else lower
    if (
        base.startswith(("http:", "https:", "file:", "ftp:", "openrouter/", "perplexity/sonar", "groq/compound"))
        or base in {"auto", "auto-router", "compound", "compound-mini", "typesafe/jev-router"}
        or re.search(r"-search(?:-|$)", base)
        or (provider == "openrouter" and (base.count("/") != 1 or ":" in base))
    ):
        raise ValueError("invalid_model")
    if not isinstance(credential, str) or not _CREDENTIAL.fullmatch(credential):
        raise ValueError("invalid_credential")
    if credential in model:
        raise ValueError("invalid_credential")


class ProviderFailure(Exception):
    def __init__(self, kind: str, *, retry_after=None, quota=None, attempted=False, usage=None):
        super().__init__(kind)
        self.kind = kind
        self.retry_after = retry_after
        self.quota = dict(quota or {})
        self.attempted = attempted
        self.usage = dict(usage or {})


def _count(value):
    if isinstance(value, str) and len(value) <= 16 and re.fullmatch(r"[0-9]+", value):
        value = int(value)
    if type(value) is int and 0 <= value <= _MAX_COUNT:
        return value
    return None


def _seconds(value, wall_now, *, epoch=False):
    if not value or len(value) > 96:
        return None
    value = value.strip()
    if re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value):
        number = float(value)
        if epoch:
            number = (number / 1000 if number >= 1e11 else number) - wall_now
    else:
        parts = list(_DURATION_PART.finditer(value))
        if parts and "".join(part[0] for part in parts) == value:
            number = sum(float(part[1]) * _SECONDS_PER_UNIT[part[2]] for part in parts)
        else:
            try:
                moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
            except ValueError:
                try:
                    moment = parsedate_to_datetime(value)
                except (ValueError, IndexError, OverflowError):
                    return None
            if moment.tzinfo is None:
                return None
            try:
                number = moment.timestamp() - wall_now
            except (OSError, OverflowError, ValueError):
                return None
    return max(0.0, number) if math.isfinite(number) else None


@dataclass
class _Window:
    remaining: int
    limit: int | None
    ends_at: float
    reset_known: bool

    def required(self, demand):
        return min(demand, self.limit) if self.limit else demand


def _quota_headers(provider, headers, wall_now):
    if provider == "anthropic":
        namespaces = (
            ("requests", "anthropic-ratelimit-requests", ""),
            ("tokens", "anthropic-ratelimit-tokens", ""),
            ("input", "anthropic-ratelimit-input-tokens", ""),
            ("output", "anthropic-ratelimit-output-tokens", ""),
        )
    else:
        namespaces = [
            ("requests", "x-ratelimit", "-requests"),
            ("tokens", "x-ratelimit", "-tokens"),
        ]
        if provider == "openai":
            namespaces.append(("project", "x-ratelimit", "-project-tokens"))
        if provider == "openrouter":
            namespaces.append(("account_requests", "x-ratelimit", ""))

    windows = {}
    for name, prefix, suffix in namespaces:
        remaining = _count(headers.get(f"{prefix}-remaining{suffix}"))
        limit = _count(headers.get(f"{prefix}-limit{suffix}"))
        reset = _seconds(
            headers.get(f"{prefix}-reset{suffix}"), wall_now, epoch=name == "account_requests"
        )
        if remaining is not None or reset is not None:
            windows[name] = (remaining, limit, reset)
    retry = _seconds(headers.get("retry-after"), wall_now)
    retry_ms = _count(headers.get("retry-after-ms"))
    if retry_ms is not None:
        retry = max(retry or 0, retry_ms / 1000)
    return windows, retry


def _public_quota(windows, reset=None):
    quota = {}
    for label, names in (
        ("requests_remaining", ("requests", "account_requests")),
        ("tokens_remaining", ("tokens", "input", "output", "project")),
    ):
        values = [window[0] for name, window in windows.items() if name in names and window[0] is not None]
        if values:
            quota[label] = min(values)
    if reset is not None:
        quota["reset_seconds"] = reset
    return quota


@dataclass(repr=False)
class _Account:
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    windows: dict = field(default_factory=dict)
    usage: dict = field(default_factory=dict)
    cooldowns: dict[tuple[str | None, bool], float] = field(default_factory=dict)
    terminal: str | None = None
    owners: int = 0
    idle_until: float = 0

    def active_windows(self, scope, now):
        for key, window in list(self.windows.items()):
            if window.ends_at <= now:
                del self.windows[key]
            elif key[0] in (None, scope):
                yield key[1], window

    def delay(self, scope, reset_known, until):
        key = (scope, reset_known)
        self.cooldowns[key] = max(self.cooldowns.get(key, 0), until)

    def blocking(self, scope, now, demand, windows):
        ready_at, unknown = now, False
        for key, until in list(self.cooldowns.items()):
            if until <= now:
                del self.cooldowns[key]
            elif key[0] in (None, scope):
                if key[1]:
                    ready_at = max(ready_at, until)
                else:
                    unknown = True
        for name, window in windows:
            if window.remaining >= window.required(demand[name]):
                continue
            if window.reset_known:
                ready_at = max(ready_at, window.ends_at)
            else:
                unknown = True
        return ready_at - now, unknown


_ACCOUNTS: dict[tuple[str, bytes], _Account] = {}


def _model_matches(provider, requested, actual):
    if actual == requested:
        return True
    if not isinstance(actual, str):
        return False
    if provider == "openai" and re.fullmatch(
        r"(?:gpt-[a-zA-Z0-9.]+|o[1-9])(?:-(?:mini|nano|pro|turbo|preview))?", requested
    ):
        return re.fullmatch(re.escape(requested) + r"-20\d{2}-\d{2}-\d{2}", actual) is not None
    if provider == "anthropic":
        base = requested.removesuffix("-latest")
        if re.fullmatch(r"claude-(?:opus|sonnet|haiku)-4-[0-5]|claude-3(?:-[57])?-(?:opus|sonnet|haiku)", base):
            return re.fullmatch(re.escape(base) + r"-20\d{6}", actual) is not None
    return False


def _object(value):
    return value if isinstance(value, dict) else {}


def _json_object(content):
    try:
        return _object(json.loads(content.decode("utf-8")))
    except (ValueError, RecursionError):
        return {}


def _failure_kind(status, reply):
    if 300 <= status < 400:
        return "service"
    if status in (401, 403):
        return "auth"
    if status == 402:
        return "quota"
    error = _object(reply.get("error"))
    codes = (error.get("code"), error.get("type"), _object(error.get("details")).get("error_code"))
    if any(code in (
        402, "insufficient_quota", "billing_error", "billing_hard_limit_reached", "insufficient_credits",
        "credit_balance_too_low", "enforced_spend_limit_reached",
    ) for code in codes):
        return "quota"
    if any(code in (
        401, 403, "invalid_api_key", "authentication_error", "permission_error",
    ) for code in codes):
        return "auth"
    if status == 429 or any(code in (429, "rate_limit_error", "rate_limit_exceeded") for code in codes):
        return "rate"
    if status == 200 and "error" not in reply:
        return None
    return "invalid" if status in (400, 404, 413, 422) else "service"


def _reply_usage(provider, reply):
    raw = _object(reply.get("usage"))
    fields = ("input_tokens", "output_tokens") if provider == "anthropic" else ("prompt_tokens", "completion_tokens")
    return {
        name: count
        for name, field_name in zip(("input_tokens", "output_tokens"), fields)
        if (count := _count(raw.get(field_name))) is not None
    }


def _reply_text(provider, reply):
    if provider == "anthropic":
        if reply.get("stop_reason") not in (None, "end_turn", "stop_sequence"):
            return None
        blocks = reply.get("content")
        if not isinstance(blocks, list):
            return None
        text = []
        for block in blocks:
            block = _object(block)
            if block.get("type") in ("thinking", "redacted_thinking"):
                continue
            if block.get("type") != "text" or not isinstance(block.get("text"), str):
                return None
            text.append(block["text"])
        return "".join(text)
    choices = reply.get("choices")
    if not isinstance(choices, list) or len(choices) != 1:
        return None
    choice = _object(choices[0])
    message = _object(choice.get("message"))
    if choice.get("finish_reason") not in (None, "stop") or any(
        message.get(field) for field in ("tool_calls", "function_call", "executed_tools", "refusal")
    ):
        return None
    text = message.get("content")
    return text if isinstance(text, str) else None


class HostedProvider:
    def __init__(
        self, provider: str, model: str, credential: str, *, transport=None,
        monotonic=time.monotonic, wall_time=time.time, request_timeout=_HTTP_SECONDS,
    ):
        validate_connection(provider, model, credential)
        self._provider = provider
        self._model = model
        self._credential = credential
        self._monotonic = monotonic
        self._wall_time = wall_time
        self._request_timeout = min(request_timeout, _HTTP_SECONDS)
        self._account_key = (provider, hmac.digest(_ACCOUNT_SALT, credential.encode("ascii"), "sha256"))
        now = time.monotonic()
        for key, account in list(_ACCOUNTS.items()):
            if account.owners == 0 and account.idle_until <= now:
                del _ACCOUNTS[key]
        self._account = _ACCOUNTS.get(self._account_key)
        if self._account is None:
            self._account = _ACCOUNTS[self._account_key] = _Account()
        elif self._account.owners == 0:
            self._account.lock = asyncio.Lock()
        self._account.owners += 1
        self._scope = None
        if provider == "anthropic":
            self._scope = re.sub(r"(?:-20\d{6}|-latest)$", "", model)
        if provider == "openrouter":
            self._scope = model
        self._client = httpx.AsyncClient(
            transport=transport,
            trust_env=False,
            follow_redirects=False,
            timeout=self._request_timeout,
        )
        self._generating = set()

    def _prepare(self, system, report, correction, credential):
        provider = self._provider
        groq_gpt_oss = uses_groq_gpt_oss(provider, self._model)
        if (
            not isinstance(system, str) or not isinstance(report, dict)
            or (correction is not None and not isinstance(correction, str))
        ):
            raise ProviderFailure("invalid")
        failed = False
        try:
            user = json.dumps(report, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            if correction:
                user += "\n\n" + correction
            input_bytes = len(system.encode("utf-8")) + len(user.encode("utf-8"))
            if any(credential in value for value in (system, user)) or (
                json.dumps(credential, ensure_ascii=False)[1:-1] in user
            ):
                raise ProviderFailure("invalid")
            if input_bytes > _REQUEST_BYTES:
                raise ProviderFailure("request_too_large" if groq_gpt_oss else "invalid")
            output_limit = 2048
            input_size = input_bytes
            family = self._model.split("/", 1)[-1]
            if (
                (provider == "openrouter" and re.match(
                    r"(?:gpt-5|o[1-9]|gpt-oss|qwen3|deepseek-(?:r1|v3\.[12])|gemini-[23].*think|claude-opus)", family
                ))
                or (provider == "openai" and re.match(r"(?:gpt-5|o[1-9])", self._model))
                or (provider == "groq" and self._model.startswith(("openai/gpt-oss", "qwen/", "deepseek-")))
            ):
                output_limit = 8192
            if groq_gpt_oss:
                input_size = estimate_tokens(system) + estimate_tokens(user)
                token_limit = GROQ_GPT_OSS_INPUT_TOKENS if correction else GROQ_GPT_OSS_REPORT_TOKENS
                if input_size > token_limit:
                    raise ProviderFailure("request_too_large")
                output_limit = GROQ_GPT_OSS_OUTPUT_TOKENS
            body = {"model": self._model, "stream": False}
            messages = [{"role": "user", "content": user}]
            if provider == "anthropic":
                headers = {"x-api-key": credential, "anthropic-version": "2023-06-01"}
                body.update(system=system, max_tokens=output_limit)
            else:
                headers = {"authorization": f"Bearer {credential}"}
                role = "developer" if provider == "openai" and re.match(r"(?:gpt-5|o[1-9])", self._model) else "system"
                messages.insert(0, {"role": role, "content": system})
                if provider == "openrouter":
                    body.update(
                        max_tokens=output_limit,
                        provider={"allow_fallbacks": False, "require_parameters": True},
                        reasoning={"exclude": True},
                    )
                else:
                    body["max_completion_tokens"] = output_limit
                if provider == "groq":
                    if self._model.startswith("openai/gpt-oss"):
                        body["include_reasoning"] = False
                        if groq_gpt_oss:
                            body["reasoning_effort"] = "low"
                    elif self._model.startswith(("qwen/", "deepseek-")):
                        body["reasoning_format"] = "hidden"
            body["messages"] = messages
            headers["accept-encoding"] = "identity"
            request = httpx.Request("POST", _ENDPOINTS[provider], headers=headers, json=body)
        except (TypeError, ValueError, RecursionError):
            failed = True
        if failed:
            raise ProviderFailure("invalid")
        if len(request.content) > _REQUEST_BYTES - (0 if correction else CORRECTION_BYTE_RESERVE):
            raise ProviderFailure("request_too_large")
        return request, input_size, output_limit

    def _demand(self, account, input_size, output_limit):
        groq_gpt_oss = uses_groq_gpt_oss(self._provider, self._model)
        prior_size, usage = account.usage.get(self._model, (input_size, {}))
        prior_input = usage.get("input_tokens")
        input_tokens = input_size if groq_gpt_oss else math.ceil(input_size / 4) + 16
        if prior_input is not None:
            input_tokens = math.ceil(prior_input * input_size / max(1, prior_size))
        output_tokens = output_limit if groq_gpt_oss else usage.get("output_tokens", output_limit)
        total = input_tokens + output_tokens
        if self._provider == "openai":
            total = max(input_tokens, output_limit)
        return {
            "requests": 1, "account_requests": 1, "tokens": total, "project": total,
            "input": input_tokens, "output": output_tokens,
        }

    async def generate(self, system: str, report: dict, *, on_dispatch, on_wait, correction: str | None = None) -> dict:
        credential = self._credential
        if credential is None:
            raise ProviderFailure("service")
        request, input_size, output_limit = self._prepare(system, report, correction, credential)
        task = asyncio.current_task()
        self._generating.add(task)
        try:
            account = self._account
            while True:
                # Lock acquisition is FIFO. Quota waits release the lock before the session handles them.
                async with account.lock:
                    now = self._monotonic()
                    if account.terminal:
                        raise ProviderFailure(account.terminal)
                    demand = self._demand(account, input_size, output_limit)
                    windows = list(account.active_windows(self._scope, now))
                    delay, unknown = account.blocking(self._scope, now, demand, windows)
                    if not delay:
                        if unknown:
                            raise ProviderFailure("rate")
                        on_dispatch()
                        for name, window in windows:
                            window.remaining = max(0, window.remaining - demand[name])
                        return await self._dispatch(request, credential, account, input_size, output_limit)
                await on_wait(delay)
                remaining = now + delay - self._monotonic()
                if remaining > 0:
                    raise ProviderFailure("rate", retry_after=remaining, quota={"reset_seconds": remaining})
        finally:
            self._generating.discard(task)

    async def _dispatch(self, request, credential, account, input_size, output_limit):
        response = None
        body = bytearray()
        oversized = False
        failed = False
        try:
            async with asyncio.timeout(self._request_timeout):
                response = await self._client.send(request, stream=True)
                try:
                    if response.headers.get("content-encoding", "identity").lower() != "identity":
                        oversized = True
                    else:
                        async for chunk in response.aiter_bytes():
                            if len(body) + len(chunk) > _RESPONSE_BYTES:
                                oversized = True
                                break
                            body.extend(chunk)
                finally:
                    await response.aclose()
        except (httpx.HTTPError, TimeoutError):
            failed = True
        finally:
            self._client.cookies.clear()
        if response is None:
            raise ProviderFailure("service", attempted=True)

        reply = _json_object(body) if not (oversized or failed) else {}
        windows, retry_after = _quota_headers(self._provider, response.headers, self._wall_time())
        kind = _failure_kind(response.status_code, reply)
        usage = _reply_usage(self._provider, reply)
        if kind is None and (usage or uses_groq_gpt_oss(self._provider, self._model)):
            account.usage[self._model] = (input_size, usage)
        demand = self._demand(account, input_size, output_limit)
        now = self._monotonic()
        no_retry = kind == "rate" and response.headers.get("x-should-retry", "").lower() == "false"
        scopes = set()
        reported_delays = []
        for name, (remaining, limit, reset) in windows.items():
            scope = None if name == "account_requests" else self._scope
            key = (scope, name)
            previous = account.windows.get(key)
            if previous is not None and previous.ends_at <= now:
                previous = None
            if limit is None and previous is not None:
                limit = previous.limit
            required = min(demand[name], limit) if limit else demand[name]
            blocked = remaining is not None and remaining < required
            reset_only = remaining is None and reset is not None
            if kind == "rate" and (blocked or (reset_only and (previous is None or previous.remaining < required))):
                scopes.add(scope)
                if reset is not None:
                    reported_delays.append(reset)
                    if remaining is None:
                        account.delay(scope, True, now + reset)
            if remaining is not None:
                if reset is None:
                    if blocked and kind == "rate" and not no_retry:
                        reset = retry_after
                    if previous is not None and previous.reset_known:
                        reset = max(reset or 0, previous.ends_at - now)
                ends_at = now + (reset if reset is not None else _UNKNOWN_RATE_SECONDS)
                account.windows[key] = _Window(remaining, limit, ends_at, reset is not None)
            elif previous is not None:
                previous.ends_at = now + reset
                previous.reset_known = True

        if kind == "rate":
            # Only this response can identify the scope of its refusal. Cached
            # counts may have been depleted by the just-dispatched request.
            scope = self._scope if scopes == {self._scope} else None
            if no_retry or (not scopes and retry_after is None):
                account.delay(scope, False, now + _UNKNOWN_RATE_SECONDS)
            elif retry_after is not None:
                account.delay(scope, True, now + retry_after)
                reported_delays.append(retry_after)

        active = list(account.active_windows(self._scope, now))
        delay, _ = account.blocking(self._scope, now, demand, active)
        effective_reset = max(reported_delays, default=None)
        if delay:
            effective_reset = max(effective_reset or 0, delay)
        if no_retry:
            effective_reset = None
        if kind in ("auth", "quota"):
            account.terminal = kind
        quota = _public_quota(windows, effective_reset)
        if kind:
            raise ProviderFailure(
                kind, retry_after=effective_reset if kind == "rate" else None, quota=quota, attempted=True, usage=usage
            )
        if failed:
            raise ProviderFailure("service", quota=quota, attempted=True)

        text = _reply_text(self._provider, reply)
        if (
            text is None or not text.strip() or _SURROGATE.search(text) or len(text.encode("utf-8")) > _TEXT_BYTES
            or _THINK_TAG.search(text) or not _model_matches(self._provider, self._model, reply.get("model"))
        ):
            raise ProviderFailure("invalid", quota=quota, attempted=True, usage=usage)
        text = text.replace(credential, "[redacted]")
        normalized = _ESCAPED_CHARACTER.sub(
            lambda match: chr(int(match[1], 16)) if match[1] else match[2], text
        )
        if credential in normalized or _THINK_TAG.search(normalized):
            raise ProviderFailure("invalid", quota=quota, attempted=True, usage=usage)
        return {"text": text, "usage": usage, "quota": quota}

    async def aclose(self) -> None:
        self._credential = None
        account = self._account
        if account is None:
            return
        self._account = None
        tasks = self._generating - {asyncio.current_task()}
        for task in tasks:
            task.cancel()
        try:
            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)
            await self._client.aclose()
        finally:
            account.owners -= 1
            if account.owners == 0:
                if account.terminal == "auth":
                    account.terminal = None
                now = self._monotonic()
                last_reset = max(
                    max(account.cooldowns.values(), default=0),
                    max((window.ends_at for window in account.windows.values()), default=0),
                )
                keep_seconds = max(0, last_reset - now)
                if account.terminal == "quota":
                    keep_seconds = max(keep_seconds, _UNKNOWN_RATE_SECONDS)
                if keep_seconds:
                    account.idle_until = time.monotonic() + keep_seconds
                else:
                    del _ACCOUNTS[self._account_key]
