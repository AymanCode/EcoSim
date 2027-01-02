"""Bounded websocket waits shared by the server tests.

``until`` has two bounds: one wall-clock deadline for the whole call and a
message-count limit, so a missing reply fails the test instead of hanging it,
even while unrelated messages keep arriving.
"""

import contextvars
import signal
import threading
from concurrent.futures import Future


def until(ws, predicate, limit=2000, seconds=30):
    """Return the first message matching *predicate*; fail after *seconds* in total or *limit* messages."""
    # Windows has no SIGALRM.
    wait = _with_alarm if hasattr(signal, "SIGALRM") else _with_thread
    return wait(ws, predicate, limit, seconds)


def _first_match(ws, predicate, limit, stopped=lambda: False):
    for _ in range(limit):
        msg = ws.receive_json()
        if stopped():
            return None
        if predicate(msg):
            return msg
    raise AssertionError(f"no matching message within {limit} messages")


def _too_slow(seconds):
    return TimeoutError(f"no matching websocket message within {seconds} seconds")


def _with_alarm(ws, predicate, limit, seconds):
    def _timeout(signum, frame):
        raise _too_slow(seconds)

    previous_handler = signal.signal(signal.SIGALRM, _timeout)
    previous_timer = signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        return _first_match(ws, predicate, limit)
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous_handler)
        signal.setitimer(signal.ITIMER_REAL, *previous_timer)


def _with_thread(ws, predicate, limit, seconds):
    outcome, stop = Future(), threading.Event()

    def _wait():
        try:
            outcome.set_result(_first_match(ws, predicate, limit, stop.is_set))
        except BaseException as error:
            outcome.set_exception(error)

    threading.Thread(target=contextvars.copy_context().run, args=(_wait,), daemon=True).start()
    try:
        return outcome.result(timeout=seconds)
    except TimeoutError:
        if outcome.done():
            raise
        stop.set()
        raise _too_slow(seconds) from None


def setup(ws, config, **kw):
    """Send SETUP with *config* and return the SETUP_COMPLETE or error reply; *kw* goes to ``until``."""
    ws.send_json({"command": "SETUP", "config": config})
    return until(ws, lambda m: m.get("type") == "SETUP_COMPLETE" or "error" in m, **kw)
