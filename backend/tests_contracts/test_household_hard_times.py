"""income_first households remember being out of work and short of savings, and owners are not job losers."""

import contextlib
import io

import numpy as np
import pytest

from config import clone_config, use_config
from household_cushion import hard_times_worry
from tests_contracts.test_household_cushion import _live_town, _shop_week
from tests_contracts.test_received_income_budget import _settle, _world

CFG = clone_config().households


def _quiet_town():
    """A new town where nobody owns anything, and only the first ten households have a job."""
    economy = _live_town("income_first", True, weeks=0)
    for firm in economy.firms:
        firm.owners = []
    economy.bank.owner_household_ids = []
    for index, household in enumerate(economy.households):
        household.employer_id = 1 if index < 10 else None
    return economy


def _weeks(economy, count, short):
    for _ in range(count):
        economy._short_of_cushion = np.full(len(economy.households), short)
        _shop_week(economy)


def test_on_by_default():
    assert CFG.hard_times_memory is True and CFG.owners_count_as_working is True


def test_more_remembered_hardship_means_more_worry_up_to_a_limit():
    assert hard_times_worry(np.array([0.0, 0.1, 0.2, 0.4, 1.0]), CFG).tolist() == pytest.approx([0.0, 0.25, 0.5, 1.0, 1.0])


def test_only_weeks_out_of_work_and_short_of_savings_count_and_they_fade():
    economy = _quiet_town()
    worker, jobless = economy.households[0], economy.households[20]
    with use_config(clone_config()):
        _weeks(economy, 52, short=False)
        assert jobless.hard_times == 0.0  # out of work, but as much saved as they want
        _weeks(economy, 52, short=True)
        assert worker.hard_times == 0.0  # short of savings, but in work
        after_a_year = jobless.hard_times
        assert after_a_year == pytest.approx(1.0 - (1.0 - 1.0 / 260.0) ** 52)

        jobless.employer_id = 1
        _weeks(economy, 260, short=True)
        assert jobless.hard_times == pytest.approx(after_a_year * (1.0 - 1.0 / 260.0) ** 260)
        assert 0.0 < jobless.hard_times < 0.4 * after_a_year


def test_a_settled_worker_with_a_hard_past_still_worries():
    economy = _quiet_town()
    with use_config(clone_config()):
        _weeks(economy, 1, short=False)
        scarred, lucky = economy.households[0], economy.households[1]
        scarred.hard_times = 0.2
        worry = economy._worry(0.2)
        assert worry[1] == pytest.approx(0.1)
        assert worry[0] == pytest.approx(0.1 + 0.5 * 0.5)
        lucky.weeks_in_job = scarred.weeks_in_job = -1.0  # a job new this week: the bigger worry counts, not the sum
        assert economy._worry(0.2)[:2].tolist() == pytest.approx([0.6, 0.6])


def test_a_hard_past_holds_back_spending_with_the_same_money(factory):
    budgets = {}
    for memory in (0.0, 0.1, 0.3):
        cfg, economy, household, _ = _world(factory, opening_cash=300.0, funded=100.0)
        with use_config(cfg):
            household.saving_tendency, household.hard_times = 0.5, memory
            household.shop_employer_id, household.weeks_in_job = household.employer_id, 200.0
            _settle(economy)
            budgets[memory] = economy._household_consumption_budgets(0.10, 0.0, settled_income=True)[0]
        assert household.employer_id is not None and household.hard_times == memory  # looking changes nothing
    assert budgets[0.3] < budgets[0.1] < budgets[0.0]


@pytest.mark.parametrize("business", ["firm", "bank"])
def test_an_owner_without_a_job_does_not_worry_like_someone_who_lost_one(business):
    economy = _quiet_town()
    owner, jobless = economy.households[20], economy.households[21]
    if business == "firm":
        economy.firms[0].owners = [owner.household_id]
    else:
        economy.bank.owner_household_ids = [owner.household_id]
    cfg = clone_config()
    with use_config(cfg):
        worry = economy._worry(0.2)
        assert (worry[20], worry[21]) == pytest.approx((0.1, 0.6))
        owner.hard_times = 0.2  # a hard past still counts
        assert economy._worry(0.2)[20] == pytest.approx(0.1 + 0.5 * 0.5)
        owner.hard_times, owner.employer_id = 0.0, 1  # a new job worries an owner like anyone else
        owner.weeks_in_job = -1.0
        owner.shop_employer_id = 1
        assert economy._worry(0.2)[20] == pytest.approx(0.6)
        owner.employer_id = None
        cfg.households.owners_count_as_working = False
    with use_config(cfg):
        assert economy._worry(0.2)[20] == pytest.approx(0.6)
    assert jobless.hard_times == 0.0


def _town(weeks=30, **switches):
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    for name, value in switches.items():
        setattr(cfg.households, name, value)
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(42)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        for _ in range(weeks):
            economy.step()
    return economy


@pytest.mark.parametrize("trade_down", [True, False])
def test_live_town_remembers_only_hard_weeks(trade_down):
    economy = _town(trade_down=trade_down)
    most = 1.0 - (1.0 - 1.0 / 260.0) ** 30
    memories = [h.hard_times for h in economy.households]
    assert 0.0 < max(memories) <= most + 1e-12 and min(memories) == 0.0


def test_weeks_that_reuse_a_plan_still_check_savings():
    economy = _live_town("income_first", True, weeks=0)
    economy.performance_mode = True
    remember, wrong, reused = economy._remember_shop, 0, 0

    def check(plans, unemployment_rate):
        nonlocal wrong, reused
        kept = economy._short_of_cushion.copy()
        economy._household_consumption_budgets(unemployment_rate, 0.0, settled_income=True)
        wrong += int((kept != economy._short_of_cushion).sum())
        reused += economy.current_tick % 5 != 0
        remember(plans, unemployment_rate)

    economy._remember_shop = check
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        for _ in range(24):
            economy.step()
    assert reused > 10 and wrong == 0


def test_switches_off_leave_no_memory():
    assert all(h.hard_times == 0.0 for h in _town(hard_times_memory=False).households)
    assert all(h.hard_times == 0.0 for h in _town(own_job_worry=False).households)


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_have_no_memory(sequence):
    economy = _live_town(sequence, True, weeks=6)
    assert economy._short_of_cushion is None and all(h.hard_times == 0.0 for h in economy.households)
