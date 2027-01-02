"""The guard in the root conftest catches a test that leaks a shared setting."""

from pathlib import Path

import config

pytest_plugins = ["pytester"]

ROOT = Path(__file__).resolve().parents[2]

LEAKS = '''
import pytest
from config import CONFIG, _ACTIVE_CONFIG, clone_config

def test_top_level(): CONFIG.payment_services_project_enabled = True
def test_nested(): CONFIG.households.quit_when_unpaid = False
def test_inside_a_dict(): CONFIG.baseline_prices["Food"] = 999.0
def test_new_name(): CONFIG.firms.not_a_setting = 1
def test_deleted(): del CONFIG.random_seed
def test_section_replaced(): CONFIG.time = clone_config().time.warmup_ticks
def test_active_config(): _ACTIVE_CONFIG.set(clone_config())

@pytest.fixture(scope="module")
def leaky_module_fixture(): CONFIG.time.warmup_ticks = -5
def test_module_fixture(leaky_module_fixture): pass
'''

CLEAN = '''
import pytest
from config import CONFIG, _DEFAULT_CONFIG, clone_config, get_config, use_config

def test_settings_were_put_back():
    assert get_config() is _DEFAULT_CONFIG
    assert CONFIG.payment_services_project_enabled is False
    assert CONFIG.households.quit_when_unpaid is True
    assert CONFIG.baseline_prices["Food"] != 999.0
    assert not hasattr(CONFIG.firms, "not_a_setting")
    assert CONFIG.time.warmup_ticks > 0

def test_copy():
    with use_config(clone_config()):
        CONFIG.payment_services_project_enabled = True

def test_monkeypatch(monkeypatch): monkeypatch.setattr(CONFIG.households, "quit_when_unpaid", False)

@pytest.fixture(scope="module")
def town():
    with use_config(clone_config()):
        CONFIG.random_seed = 42
        yield
def test_module_copy(town): assert CONFIG.random_seed == 42
def test_module_copy_again(town): assert CONFIG.random_seed == 42
'''


def test_each_leak_fails_its_own_test_and_goes_no_further(pytester):
    pytester.makeconftest((ROOT / "conftest.py").read_text(encoding="utf-8"))
    pytester.makepyprojecttoml(f"[tool.pytest.ini_options]\npythonpath = ['{(ROOT / 'backend').as_posix()}']\n")
    pytester.makepyfile(test_a_leaks=LEAKS, test_b_clean=CLEAN)
    settings = config.clone_config(config._DEFAULT_CONFIG)

    # A new process, because this one is being watched by the real guard.
    result = pytester.runpytest_subprocess("-p", "no:cacheprovider", "-rE")

    # Every body passes; each of the eight leaks is then reported at teardown.
    result.assert_outcomes(passed=13, errors=8)
    result.stdout.fnmatch_lines_random([
        "*payment_services_project_enabled: False -> True*",
        "*households.quit_when_unpaid: True -> False*",
        "*baseline_prices: *999.0*",
        "*firms.not_a_setting: added as 1*",
        "*random_seed: * -> removed*",
        "*time: *",
        "*use_config() was entered and never left*",
        "*time.warmup_ticks: * -> -5*",
    ])
    result.stdout.no_fnmatch_line("ERROR *test_b_clean*")
    assert settings == config._DEFAULT_CONFIG
