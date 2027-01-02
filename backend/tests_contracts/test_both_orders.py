"""The second run in both_orders.py picks the right tests and fails the run when one of them fails."""

from pathlib import Path

pytest_plugins = ["pytester"]

ROOT = Path(__file__).resolve().parents[2]

TESTS = '''
import pytest
from agents import FirmAgent
from config import CONFIG, clone_config, use_config
from tests_contracts.factories import make_economy, make_firm

@pytest.fixture(scope="module")
def shared(): return make_economy(num_households=2, num_firms_per_category=1)

def test_first_to_share(shared): pass
def test_second_to_share(shared): assert shared.payment_sequence
def test_own_town(): make_economy(num_households=2, num_firms_per_category=1)
def test_firm_without_a_town(): make_firm(firm_id=1, category="Food")._benefit_wage_floor_multiplier()
def test_neither(): assert CONFIG.payment_sequence
def test_only_right_on_legacy(shared): assert shared.payment_sequence == "legacy"

def test_stuck_on_legacy():
    settings = clone_config()
    settings.payment_sequence = "legacy"
    with use_config(settings):
        make_economy(num_households=2, num_firms_per_category=1)

@pytest.mark.parametrize("order", ["legacy", "income_first"])
def test_already_on_both(order):
    settings = clone_config()
    settings.payment_sequence = order
    with use_config(settings):
        make_economy(num_households=2, num_firms_per_category=1)
'''
# Same file and test name as one that is listed in ONE_ORDER.
LISTED = '''
from tests_contracts.factories import make_economy
def test_old_path_clawback_reduces_sales_once_and_is_not_a_debt_payment():
    make_economy(num_households=2, num_firms_per_category=1)
'''


def test_second_run_picks_the_tests_that_only_used_legacy(pytester):
    pytester.makeconftest((ROOT / "conftest.py").read_text(encoding="utf-8"))
    pytester.makepyprojecttoml(f"[tool.pytest.ini_options]\npythonpath = ['{(ROOT / 'backend').as_posix()}']\n")
    pytester.makepyfile(test_orders=TESTS, test_firm_research=LISTED)

    result = pytester.runpytest_subprocess("-p", "no:cacheprovider", "-v")

    second = {line.split("@income_first ")[0].split("::")[1]: line.split("@income_first ")[1].split()[0]
              for line in result.outlines if "@income_first " in line and line.startswith("test_")}
    assert second == {
        "test_first_to_share": "PASSED", "test_second_to_share": "PASSED", "test_own_town": "PASSED",
        "test_firm_without_a_town": "PASSED", "test_only_right_on_legacy": "FAILED", "test_stuck_on_legacy": "FAILED",
    }
    result.assert_outcomes(passed=10 + 4, failed=2)
    assert result.ret == 1  # every test passes the first time, so this comes from the second run alone
