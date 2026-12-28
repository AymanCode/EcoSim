"""Versioned, same-origin comparison setup. Credentials never enter SetupConfig."""

from __future__ import annotations

import json
import re
import secrets
from urllib.parse import urlsplit

from governance import policy, provider
from governance.session import GovernmentSession
from policy_vectors import validate_policy_vector


PROTOCOL = 1
_SETUP_KEYS = {"command", "generation", "government_protocol", "government", "credential", "config"}
_TOWN_KEYS = {
    "num_households", "num_firms", "seed", "horizon_ticks", "initial_policy", "frame_profile",
    "payment_sequence", "enable_llm_government", "experiment_id", "arm_label", "arm_count", "experiment_owner",
}
_PRIVATE_KEYS = {
    "credential", "credentials", "apikey", "token", "secret", "password", "authorization", "governmentprotocol",
    "government", "accesskey", "accesstoken", "providerkey",
}
_KEY_PATTERN = re.compile(r"(?:sk-(?:ant-|or-|proj-)?|gsk_|bearer\s+)[A-Za-z0-9._-]{12,}", re.I)


def contains_private_fields(value) -> bool:
    """Reject credentials even when nested in an ordinary config or recording."""
    if isinstance(value, dict):
        return any(
            re.sub("[^a-z]", "", str(key).lower()) in _PRIVATE_KEYS or contains_private_fields(field)
            for key, field in value.items()
        )
    if isinstance(value, list):
        return any(contains_private_fields(item) for item in value)
    return isinstance(value, str) and _KEY_PATTERN.search(value) is not None


def _trusted_browser(socket) -> bool:
    """Use the ASGI scheme, never a client-supplied forwarded header."""
    headers = socket.headers
    if len(headers.getlist("origin")) != 1 or len(headers.getlist("host")) != 1:
        return False
    if socket.scope.get("query_string"):
        return False
    scheme = socket.scope.get("scheme")
    if scheme not in {"ws", "wss"}:
        return False
    host = headers["host"].lower()
    origin = headers["origin"].lower()
    try:
        url = urlsplit(origin)
        valid_port = url.port is None or url.port > 0
    except ValueError:
        return False
    if not valid_port or not url.hostname or url.username is not None or url.password is not None:
        return False
    if scheme == "ws" and url.hostname not in {"localhost", "127.0.0.1", "::1"}:
        return False
    return origin == ("https://" if scheme == "wss" else "http://") + host and url.netloc == host


class SetupProblem(ValueError):
    """Only messages written here are safe to present for protected SETUP."""


def _check_town(config):
    if not isinstance(config, dict) or set(config) - _TOWN_KEYS or contains_private_fields(config):
        raise SetupProblem("Use only comparison settings and starting policies.")
    if config.get("payment_sequence") != "income_first" or config.get("frame_profile") != "lean":
        raise SetupProblem("Comparisons require income first and the lean frame profile.")
    if config.get("enable_llm_government") is not False:
        raise SetupProblem("Turn off the legacy mayor for a comparison.")
    for field in ("num_households", "num_firms", "seed", "arm_count", "horizon_ticks"):
        if field in config and type(config[field]) is not int:
            raise SetupProblem("Check the population, seed, town count and time horizon.")
    for field in ("experiment_id", "experiment_owner", "arm_label"):
        if not isinstance(config.get(field), str) or not re.fullmatch(r"[\w .-]{1,64}", config[field]):
            raise SetupProblem("The comparison needs a valid experiment and town.")
    if config.get("seed") is None or config.get("horizon_ticks") is None:
        raise SetupProblem("Choose a seed and time horizon.")
    opening = config.get("initial_policy", {})
    if not isinstance(opening, dict):
        raise SetupProblem("Check the starting policy.")
    try:
        checked = validate_policy_vector(opening)
    except (TypeError, ValueError, OverflowError):
        raise SetupProblem("Check the starting policy values and grouped controls.") from None
    if any(isinstance(v, bool) or checked[k] != v for k, v in opening.items()):
        raise SetupProblem("Use exact amounts and legal levels for starting policies.")
    return {**config, "initial_policy": checked}


def _check_settings(settings, key, config):
    if not isinstance(settings, dict) or set(settings) - {"provider", "model", "wait_seconds", "profile"}:
        raise SetupProblem("Check the government, provider and model.")
    provider_id, model = settings.get("provider"), settings.get("model")
    try:
        provider.validate_connection(provider_id, model, key)
    except (TypeError, ValueError):
        raise SetupProblem("Check the provider, model ID and session key.") from None
    if contains_private_fields(settings) or key in json.dumps([config, settings], ensure_ascii=False):
        raise SetupProblem("Keep provider keys out of public settings.")
    wait = settings.get("wait_seconds", 60)
    if type(wait) is not int or not 0 <= wait <= 600:
        raise SetupProblem("Set a whole number of seconds from 0 to 600.")
    return {"provider": provider_id, "model": model, "wait_seconds": wait, "profile": settings.get("profile")}


class ComparisonChannel:
    """One protected generation per socket. A fresh run needs a fresh connection."""

    def __init__(self, socket):
        self.socket = socket
        self.generation = secrets.token_hex(16) if _trusted_browser(socket) else None
        self.protected = False

    def capabilities(self):
        if not self.generation:
            return {}
        return {"government_protocol": PROTOCOL, "government_generation": self.generation}

    async def send_json(self, message):
        if self.protected:
            message = {**message, "generation": self.generation}
        await self.socket.send_json(message)

    async def send_text(self, message):
        # Frame projection adds generation before its single serialization.
        await self.socket.send_text(message)

    async def receive(self):
        """Drop the raw frame before processing a command that may contain a key."""
        while True:
            raw = await self.socket.receive_text()
            if len(raw) > 1_048_576:
                await self.send_json({"error": "Payload too large (max 1 MB)"})
                continue
            try:
                data = json.loads(raw)
                if not isinstance(data, dict) or not isinstance(data.get("command"), str):
                    raise ValueError
                protected_setup = data["command"] == "SETUP" and bool(
                    {"government_protocol", "generation", "government", "credential"} & data.keys()
                )
                if not protected_setup and contains_private_fields(data):
                    await self.send_json({"error": "Private fields require a protected comparison."})
                    continue
            except (ValueError, RecursionError):
                await self.send_json({"error": "Invalid JSON"})
                continue
            return data

    def start(self, data, manager):
        if self.protected:
            raise SetupProblem("Reconnect to start a new comparison.")
        self.protected = True  # A failed setup must never fall back to auto-start.
        if not self.generation or data.get("generation") != self.generation:
            raise SetupProblem("Use a new, same-origin secure connection.")
        if type(data.get("government_protocol")) is not int or data["government_protocol"] != PROTOCOL:
            raise SetupProblem("This server and app use different government protocols.")
        if set(data) - _SETUP_KEYS:
            raise SetupProblem("This comparison has unsupported settings.")
        config = _check_town(data.get("config"))
        settings = None
        if "government" in data:
            key = data.pop("credential", None)
            settings = _check_settings(data["government"], key, config)
        elif "credential" in data:
            raise SetupProblem("A fixed town cannot receive a key.")

        manager.initialize(config)
        connection = None
        resolved = manager._snapshot_government_levers()
        try:
            if settings:
                settings["profile"] = policy.validate_profile(settings["profile"], resolved)
            else:
                policy.validate_initial_policy(resolved)
        except (TypeError, ValueError, AttributeError):
            raise SetupProblem("Check the objective, groups, bans and starting policies.") from None
        if settings:
            connection = provider.HostedProvider(settings["provider"], settings["model"], key)
        manager.governance = GovernmentSession(
            manager.economy, self.generation, self.send_json, manager._snapshot_government_levers,
            manager.record_government_change, settings=settings, provider=connection,
        )
        return {"government_protocol": PROTOCOL, **({"government": settings} if settings else {})}
