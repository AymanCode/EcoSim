"""Fail any test that leaves the shared simulation settings changed.

Code that runs outside ``use_config`` reads and writes one process-wide default
config, so a setting changed there reaches every later test. A test that needs a
different setting should work on a copy: ``with use_config(clone_config()):``.
"""

import copy

import pytest

import config

pytest_plugins = ["tests_contracts.both_orders"]

_PRISTINE = copy.deepcopy(config._DEFAULT_CONFIG)
_MISSING = object()


def _restore(live, pristine, path=""):
    """Put ``live`` back to ``pristine`` in place and describe what had changed."""
    changes = []
    now, before = vars(live), vars(pristine)
    for name in sorted(now.keys() | before.keys()):
        here = f"{path}{name}"
        current, original = now.get(name, _MISSING), before.get(name, _MISSING)
        if hasattr(original, "__dict__") and type(current) is type(original):
            changes += _restore(current, original, f"{here}.")
        elif original is _MISSING:
            changes.append(f"{here}: added as {current!r}")
            delattr(live, name)
        elif type(current) is not type(original) or current != original:
            shown = "removed" if current is _MISSING else repr(current)
            changes.append(f"{here}: {original!r} -> {shown}")
            setattr(live, name, copy.deepcopy(original))
    return changes


@pytest.fixture(autouse=True)
def shared_settings_stay_unchanged():
    # Compared with the settings at startup, not at the start of this test, so a
    # change made by a module fixture is caught too. Being the outermost function
    # fixture, this checks after monkeypatch has undone its own changes.
    active = config.get_config()
    yield
    problems = _restore(config._DEFAULT_CONFIG, _PRISTINE)
    if config.get_config() is not active:
        config._ACTIVE_CONFIG.set(active)
        problems.append("use_config() was entered and never left")
    if problems:
        pytest.fail("This test left shared settings changed: " + "; ".join(problems), pytrace=False)
