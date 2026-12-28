"""Food controls use the same starting and manual paths as the other levers."""
import asyncio

import pytest

from server import SetupConfig, SimulationManager


def test_opening_policy_and_repeal_use_distinct_snapshots(monkeypatch):
    monkeypatch.setenv("ECOSIM_ENABLE_WAREHOUSE", "0")
    manager = SimulationManager()
    opening = {"food_price_ceiling": 2.0, "public_grocer": {"weekly_units": 20, "unit_price": 1.5, "weekly_budget": 25}}
    manager.initialize({
        "payment_sequence": "income_first", "frame_profile": "lean", "num_households": 30, "num_firms": 1,
        "seed": 42, "initial_policy": opening,
    })
    applied = manager.setup_config["applied_policy"]
    assert {k: applied[k] for k in opening} == opening
    snapshot = manager._snapshot_government_levers()
    snapshot["public_grocer"]["weekly_budget"] = 1
    assert manager.economy.government.public_grocer["weekly_budget"] == 25

    change = asyncio.run(manager.update_config({"food_price_ceiling": 1.8, "public_grocer": {"weekly_units": 50}}))
    assert change["applied"] == {"food_price_ceiling": 1.8}
    assert set(change["rejected"]) == {"public_grocer"}
    assert manager.economy.government.public_grocer == opening["public_grocer"]
    clear = dict.fromkeys(opening)
    receipt = asyncio.run(manager.update_config(clear))
    assert receipt["applied"] == clear
    assert receipt["effectiveTick"] == 1
    assert {k: manager._snapshot_government_levers()[k] for k in opening} == clear
    assert {k: applied[k] for k in opening} == opening


@pytest.mark.parametrize("value", [True, 0, 1.234, -1, float("nan"), "3.50"])
def test_malformed_ceiling_never_enters_setup(value):
    with pytest.raises(ValueError):
        SetupConfig(payment_sequence="income_first", initial_policy={"food_price_ceiling": value})
