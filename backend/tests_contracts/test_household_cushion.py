"""income_first shopping with ``households.personal_cushion``: people save toward their own cushion."""

import contextlib
import io

import numpy as np
import pytest

from config import clone_config, use_config
from household_cushion import comfort_shares, cushion_budgets, own_job_worry, trait_position, worry_level
from tests_contracts.test_received_income_budget import _budget, _settle, _world

CFG = clone_config().households


def _spend(*, income=30.0, weeks=0.0, caution=0.5, patience=0.5, worry=0.0, usual=None, essentials=20.0, min_food=0.0):
    return float(cushion_budgets(
        income=np.array([income]), savings=np.array([weeks * essentials]), essentials=np.array([essentials]),
        min_food_cost=np.array([min_food]), usual_spending=None if usual is None else np.array([usual]),
        caution=np.array([caution]), patience=np.array([patience]), worry=worry, cfg=CFG,
    )[0])


def test_on_by_default():
    assert CFG.personal_cushion is True


def test_careful_household_holds_back_more_of_the_same_income():
    carefree, careful = _spend(weeks=0.5, caution=0.0), _spend(weeks=0.5, caution=1.0)
    assert careful < carefree < 30.0


def test_saving_slows_as_the_cushion_fills_and_stops_when_it_is_full():
    spending = [_spend(weeks=weeks, caution=1.0) for weeks in (0.0, 4.0, 8.0, 12.0)]
    assert spending == sorted(spending) and spending[0] < spending[-1]
    assert spending[0] == pytest.approx(30.0 * (1 - 0.45))
    assert spending[-1] == pytest.approx(30.0)


def test_money_above_the_cushion_is_spent_slowly_and_slowest_by_the_patient():
    hasty, patient = _spend(weeks=112.0, caution=1.0, patience=0.0), _spend(weeks=112.0, caution=1.0, patience=1.0)
    assert hasty == pytest.approx(30.0 + 0.025 * 2000.0)
    assert patient == pytest.approx(30.0 + 0.005 * 2000.0)


@pytest.mark.parametrize("weeks", [0.0, 2.0, 6.0, 12.0, 40.0])
@pytest.mark.parametrize("caution", [0.0, 0.5, 1.0])
def test_bad_news_never_raises_spending(weeks, caution):
    spending = [_spend(weeks=weeks, caution=caution, worry=worry) for worry in (0.0, 0.3, 0.6, 1.0)]
    assert spending == sorted(spending, reverse=True)


def test_worried_household_spends_normally_again_once_its_bigger_cushion_is_full():
    assert _spend(weeks=12.0, caution=1.0, worry=1.0) < 30.0
    assert _spend(weeks=24.0, caution=1.0, worry=1.0) == pytest.approx(30.0)


def test_worry_follows_the_level_and_the_trend():
    assert worry_level(0.05, 0.05, CFG) == 0.0
    assert worry_level(0.50, 0.50, CFG) == 0.5  # still worried after a year of it
    assert worry_level(0.20, 0.20, CFG) < worry_level(0.20, 0.12, CFG) < worry_level(0.60, 0.40, CFG) == 1.0
    assert worry_level(0.20, 0.40, CFG) == worry_level(0.20, 0.20, CFG)  # recovery adds no worry


def test_lost_income_is_bridged_from_savings_and_a_small_dip_is_not():
    bridged = _spend(income=5.0, weeks=5.0, usual=30.0)
    assert bridged > _spend(income=5.0, weeks=5.0)
    assert bridged <= 5.0 + 0.12 * 100.0
    assert _spend(income=27.0, weeks=5.0, usual=30.0) == _spend(income=27.0, weeks=5.0)


def test_minimum_food_comes_first_but_never_from_money_that_is_not_there():
    assert _spend(income=0.0, weeks=5.0, min_food=12.0) == pytest.approx(12.0)
    assert _spend(income=4.0, weeks=0.0, min_food=12.0) == pytest.approx(4.0)


def test_trait_position_spans_the_configured_range():
    assert trait_position(np.array([0.7, 1.0, 1.3, 9.0]), (0.7, 1.3)).tolist() == pytest.approx([0.0, 0.5, 1.0, 1.0])
    assert trait_position(np.array([1.0]), (1.0, 1.0)).tolist() == [0.5]


def test_comfort_moves_the_shop_between_food_and_services_and_drops_rent():
    shares = {"food": 0.3, "housing": 0.4, "services": 0.3}
    plain, middle, comfort = (comfort_shares(shares, position, 0.4) for position in (0.0, 0.5, 1.0))
    assert middle == pytest.approx({"food": 0.5, "services": 0.5})
    assert plain["services"] < 0.5 < comfort["services"]
    for split in (plain, middle, comfort):
        assert "housing" not in split and sum(split.values()) == pytest.approx(1.0)
    assert comfort_shares({"housing": 1.0}, 0.5, 0.4) == {}


def _town_budget(factory, unemployment, **world):
    cfg, economy, household, _ = _world(factory, **world)
    with use_config(cfg):
        household.saving_tendency = 0.5
        _settle(economy)
        return economy._household_consumption_budgets(unemployment, 0.0, settled_income=True)[0]


def test_bills_are_covered_before_the_shop_and_come_out_of_savings(factory, monkeypatch):
    cfg, economy, household, _ = _world(factory, opening_cash=1000.0, funded=100.0)
    household.renting_from_firm_id, household.monthly_rent = 99, 40.0
    seen = {}
    monkeypatch.setattr("economy.cushion_budgets", lambda **inputs: seen.update(inputs) or cushion_budgets(**inputs))
    with use_config(cfg):
        _settle(economy)
        _budget(economy)
    assert seen["income"].tolist() == pytest.approx([100.0])
    assert seen["savings"].tolist() == pytest.approx([960.0])


def test_rent_is_never_spent_at_the_shops_by_a_household_with_no_savings(factory):
    cfg, economy, household, _ = _world(factory, funded=100.0)
    household.renting_from_firm_id, household.monthly_rent = 99, 90.0
    with use_config(cfg):
        _settle(economy)
        assert _budget(economy) <= 10.0 + 1e-9


def test_high_unemployment_no_longer_makes_everyone_spend_more(factory):
    calm = _town_budget(factory, opening_cash=60.0, funded=100.0, unemployment=0.05)
    slump = _town_budget(factory, opening_cash=60.0, funded=100.0, unemployment=0.40)
    assert slump < calm


def test_looking_at_a_budget_does_not_change_the_household(factory):
    cfg, economy, household, _ = _world(factory, funded=100.0)
    with use_config(cfg):
        _settle(economy)
        assert _budget(economy) == _budget(economy)
    assert household.usual_spending is None and economy._remembered_unemployment is None


def _live_town(sequence, switch, weeks=60, boost=None, opening_cash=None, seed=42):
    from tools.benchmarks.regression_snapshot import _set_seed
    from tools.runners.run_large_simulation import create_large_economy

    cfg = clone_config()
    cfg.payment_sequence = sequence
    cfg.households.personal_cushion = switch
    if boost is not None:
        cfg.households.crisis_mpc_boost = boost
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        _set_seed(seed)
        economy = create_large_economy(num_households=150, num_firms_per_category=3)
        if opening_cash is not None:
            for household in economy.households:
                household.cash_balance, household.bank_deposit = opening_cash, 0.0
        for _ in range(weeks):
            economy.step()
    return economy


def _wealth(economy):
    return [(h.cash_balance, h.bank_deposit, h.food_consumed_this_tick) for h in economy.households]


def test_live_town_careful_workers_save_more_than_carefree_ones():
    # Everyone starts with the same money, or starting wealth hides 60 weeks of habits.
    # Two towns together, because in one town of 150 luck at work moves the medians a lot.
    towns = [_live_town("income_first", True, opening_cash=300.0, seed=seed) for seed in (42, 43)]
    workers = [h for town in towns for h in town.households if h.is_employed and h.last_dividend_income <= 0.0]
    saved = lambda group: float(np.median([h.cash_balance + h.bank_deposit for h in group]))
    careful = [h for h in workers if h.saving_tendency > 0.67]
    carefree = [h for h in workers if h.saving_tendency < 0.33]
    assert len(careful) >= 5 and len(carefree) >= 5
    assert saved(careful) > 1.5 * saved(carefree)


def test_live_town_ignores_the_old_spending_boost():
    assert _wealth(_live_town("income_first", True, weeks=20, boost=0.10)) == _wealth(
        _live_town("income_first", True, weeks=20, boost=0.0))


def test_performance_mode_remembers_every_week_including_reused_plans():
    economy = _live_town("income_first", True, weeks=0)
    economy.performance_mode = True
    plan_week, seen, paid = economy._plan_payment_consumption, [], []

    def record(tick, **kwargs):
        plan_week(tick, **kwargs)
        # A payout is spent once, also in the weeks that reuse baskets.
        from_payouts = [tick.household_consumption_plans[h.household_id]["payout_budget"] for h in economy.households]
        assert from_payouts == pytest.approx(economy._payout_budgets.tolist())
        paid.append(sum(from_payouts))
        # What a payout added to a budget never becomes a habit.
        budgets = {hid: plan["budget"] - plan.get("payout_budget", 0.0)
                   for hid, plan in tick.household_consumption_plans.items()}
        seen.append((tick.unemployment_rate, budgets))

    economy._plan_payment_consumption = record
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg), contextlib.redirect_stdout(io.StringIO()):
        for week in range(24):
            # A food-credit program opening and closing switches plan reuse off and on.
            economy.government.food_credit_policy = "on" if 10 <= week < 14 else "off"
            economy.step()
    remembered, usual = seen[0][0], dict(seen[0][1])
    for index, (unemployment, budgets) in enumerate(seen):
        remembered += (unemployment - remembered) / cfg.households.worry_memory_weeks
        if index:
            usual = {hid: 0.95 * usual[hid] + 0.05 * budgets[hid] for hid in usual}
    assert len(seen) == 24 and sum(added > 0.0 for added in paid) > 5
    assert economy._remembered_unemployment == pytest.approx(remembered)
    assert {h.household_id: h.usual_spending for h in economy.households} == pytest.approx(usual)
    assert max(h.weeks_in_job for h in economy.households) == 52.0 + 23


@pytest.mark.parametrize("sequence", ["income_late", "legacy"])
def test_other_sequences_are_unchanged(sequence):
    on, off = _live_town(sequence, True, weeks=20), _live_town(sequence, False, weeks=20)
    assert _wealth(on) == _wealth(off)
    assert all(h.usual_spending is None and h.weeks_in_job is None for h in on.households)


def test_own_job_worry_fades_over_a_year_and_returns_when_coworkers_are_let_go():
    weeks = np.array([0.0, 13.0, 26.0, 52.0, 300.0])
    calm = own_job_worry(weeks, np.zeros(5, dtype=bool), CFG)
    shaken = own_job_worry(weeks, np.ones(5, dtype=bool), CFG)
    assert calm.tolist() == pytest.approx([1.0, 0.75, 0.5, 0.0, 0.0])
    assert shaken.tolist() == pytest.approx([1.0, 0.75, 0.5, 0.4, 0.4])


def test_new_hire_spends_less_than_a_settled_worker_with_the_same_money(factory):
    budgets = {}
    for weeks_in_job in (0.0, 26.0, 60.0):
        cfg, economy, household, _ = _world(factory, opening_cash=300.0, funded=100.0)
        with use_config(cfg):
            household.saving_tendency = 0.5
            household.shop_employer_id, household.weeks_in_job = household.employer_id, weeks_in_job
            _settle(economy)
            budgets[weeks_in_job] = economy._household_consumption_budgets(0.10, 0.0, settled_income=True)[0]
    assert household.employer_id is not None
    assert budgets[0.0] < budgets[26.0] < budgets[60.0]


def _shop_week(economy):
    economy._remember_shop({}, 0.10)
    economy.current_tick += 1


def test_job_memory_follows_hires_layoffs_and_moves():
    economy = _live_town("income_first", True, weeks=0)
    with use_config(clone_config()):
        for household in economy.households:
            household.employer_id = None
        crew, others = economy.households[:10], economy.households[10:13]
        for household in crew:
            household.employer_id = 1
        for household in others[:2]:
            household.employer_id = 2
        _shop_week(economy)
        # Jobs held at the first shop are settled ones; no job is no weeks.
        assert crew[0].weeks_in_job == 52.0 and others[2].weeks_in_job == 0.0

        others[2].employer_id = 1  # hired
        others[0].employer_id = 1  # moved straight to another employer
        _shop_week(economy)
        assert (others[2].weeks_in_job, others[0].weeks_in_job, crew[0].weeks_in_job) == (0.0, 0.0, 53.0)
        assert economy._layoff_weeks == {}

        crew[9].employer_id = None  # one of twelve let go
        let_go_week = economy.current_tick
        weeks, layoff_weeks = economy._job_news()
        assert layoff_weeks == {1: let_go_week} and weeks[9] == 0.0
        assert economy._layoff_weeks == {} and crew[9].weeks_in_job == 53.0  # looking changes nothing
        worry = economy._worry(0.2)
        assert worry[0] == pytest.approx(0.1 + 0.5 * 0.4)  # a settled coworker
        assert worry[11] == pytest.approx(0.1)  # settled elsewhere
        assert worry[9] == pytest.approx(0.6)  # the worker who lost the job
        _shop_week(economy)
        for _ in range(13):
            assert economy._worry(0.2)[0] > 0.1
            _shop_week(economy)
        assert economy._worry(0.2)[0] == pytest.approx(0.1)


def test_a_small_loss_at_a_large_employer_worries_nobody():
    economy = _live_town("income_first", True, weeks=0)
    with use_config(clone_config()):
        for household in economy.households:
            household.employer_id = 1
        _shop_week(economy)
        economy.households[0].employer_id = None
        assert economy._job_news()[1] == {}


def test_without_own_job_worry_everyone_shares_the_towns_worry():
    economy = _live_town("income_first", True, weeks=0)
    cfg = clone_config()
    cfg.households.own_job_worry = False
    with use_config(cfg):
        assert economy._worry(0.3) == 0.3
        economy._remember_shop({}, 0.10)
    assert all(h.weeks_in_job is None for h in economy.households) and economy._layoff_weeks == {}


def test_a_new_firm_with_a_closed_firms_number_is_a_new_job():
    economy = _live_town("income_first", True, weeks=1)
    with use_config(clone_config()):
        firm = economy.firms[0]
        economy.government.baseline_firm_ids.clear()  # public firms never close
        worker, others = economy.households[0], economy.households[1:]
        for household in others:
            household.employer_id = None
        worker.employer_id, firm.employees = firm.firm_id, [worker.household_id]
        _shop_week(economy)
        economy._layoff_weeks[firm.firm_id] = economy.current_tick
        firm.cash_balance, firm.zero_cash_streak = -1e6, 10_000
        economy._handle_firm_exits()
        assert firm not in economy.firms and worker.employer_id is None

        worker.employer_id = firm.firm_id  # hired by the next firm to get this number
        weeks, layoff_weeks = economy._job_news()
    assert weeks[0] == 0.0 and firm.firm_id not in layoff_weeks
