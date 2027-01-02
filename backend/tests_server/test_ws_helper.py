import signal
import threading
import time

import pytest

import _ws
from _ws import until

ALARM = getattr(signal, "SIGALRM", None)  # Windows has no SIGALRM.


class _NoisySocket:
    """Fake websocket that keeps sending unrelated messages every 0.02 s."""

    def receive_json(self):
        time.sleep(0.02)
        return {"type": "noise"}


class _SilentSocket:
    """Fake websocket that never sends anything."""

    def __init__(self):
        self.closed = threading.Event()

    def receive_json(self):
        self.closed.wait(5)
        return {"type": "late"}


def test_deadline_covers_the_whole_call_not_the_gap_between_messages():
    previous_handler = ALARM and signal.getsignal(ALARM)
    start = time.monotonic()
    with pytest.raises(TimeoutError):
        until(_NoisySocket(), lambda m: False, limit=1000, seconds=0.1)
    assert time.monotonic() - start < 0.5
    assert (ALARM and signal.getsignal(ALARM)) is previous_handler


def test_thread_deadline_covers_the_whole_call_and_a_silent_socket():
    silent = _SilentSocket()
    for ws in (_NoisySocket(), silent):
        start = time.monotonic()
        with pytest.raises(TimeoutError, match="within 0.1 seconds"):
            _ws._with_thread(ws, lambda m: False, 1000, 0.1)
        assert time.monotonic() - start < 0.5
    silent.closed.set()


def test_thread_wait_returns_the_match_and_passes_errors_on():
    assert _ws._with_thread(_NoisySocket(), lambda m: m["type"] == "noise", 5, 5) == {"type": "noise"}
    with pytest.raises(AssertionError, match="within 2 messages"):
        _ws._with_thread(_NoisySocket(), lambda m: False, 2, 5)
    with pytest.raises(KeyError):
        _ws._with_thread(_NoisySocket(), lambda m: m["missing"], 5, 5)
