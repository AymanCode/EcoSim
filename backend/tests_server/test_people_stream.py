"""The opt-in PEOPLE message: every household, packed, right after its tick frame."""

import base64
import json
import math
import pickle
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import server  # noqa: E402
from _ws import setup, until  # noqa: E402
from config import clone_config, use_config  # noqa: E402
from household_banking import savings_held  # noqa: E402
from people_stream import FLOWS, HouseholdFlows, people_columns  # noqa: E402

TOWN = {"num_households": 60, "num_firms": 1, "seed": 7, "tracked_households": 60, "horizon_ticks": 8,
        "frame_profile": "lean", "payment_sequence": "income_first"}
TYPES = {"work": "u1", "firm": "<u4", "savings": "<u4", "pay": "<u2", "owes": "<u2", "rent": "<u2",
         "mood": "u1", "health": "u1", "home": "u1"}


@contextmanager
def _connected(monkeypatch):
    monkeypatch.setenv("ECOSIM_ENABLE_WAREHOUSE", "0")
    registry = server.SessionRegistry(max_sessions=2)
    monkeypatch.setattr(server, "session_registry", registry)
    with TestClient(server.app).websocket_connect("/ws") as ws:
        session = until(ws, lambda m: m.get("type") == "SESSION")
        yield ws, registry.get(session["sessionId"])


@pytest.fixture
def town(monkeypatch):
    with _connected(monkeypatch) as connected:
        yield connected


def _setup(ws, **changes):
    reply = setup(ws, {**TOWN, **changes})
    assert reply.get("type") == "SETUP_COMPLETE", reply
    return reply


def _collect(ws, command, last):
    """Send *command* and return every message up to and including the one of type *last*."""
    seen = []

    def check(msg):
        assert "error" not in msg, msg
        seen.append(msg)
        return msg.get("type") == last

    ws.send_json(command)
    until(ws, check)
    return seen


def _to_horizon(ws, command=None):
    return _collect(ws, command or {"command": "START"}, "HORIZON_REACHED")


def _decode(message):
    assert list(message["columns"]) == list(TYPES)
    columns = {name: np.frombuffer(base64.b64decode(message["columns"][name]), dtype=kind)
               for name, kind in TYPES.items()}
    assert {len(values) for values in columns.values()} == {message["count"]}
    return columns


def _order(messages):
    """Frames, PEOPLE and HORIZON_REACHED in the order they arrived; replies to commands left out."""
    names = {"PEOPLE": "people", "HORIZON_REACHED": "horizon"}
    return [("frame" if "metrics" in m else names[m["type"]], m["tick"]) for m in messages
            if "metrics" in m or m.get("type") in names]


def _expected(ticks, every, horizon=None):
    order = []
    for tick in ticks:
        order.append(("frame", tick))
        if tick == 1 or tick % every == 0:
            order.append(("people", tick))
    return order + ([("horizon", horizon)] if horizon else [])


def _person(**changes):
    values = {"workplace_id": None, "can_work": True, "cash_balance": 0.0, "bank_deposit": 0.0, "wage": 0.0, "manager_pay": 0.0,
              "rent_arrears": 0.0, "monthly_rent": 0.0, "happiness": 0.5, "health": 0.5, "owns_housing": False,
              "renting_from_firm_id": None, "met_housing_need": False}
    return SimpleNamespace(**{**values, **changes})


@pytest.mark.parametrize("sequence", ["income_first", "legacy"])
def test_columns_decode_to_the_households(town, sequence):
    ws, manager = town
    reply = _setup(ws, people_every=4, payment_sequence=sequence)
    households = manager.economy.households
    assert reply["people"] == {"every": 4, "ids": [h.household_id for h in households],
                               "ages": [h.age for h in households], "setupWeeks": 10}
    assert reply["config"]["people_every"] == 4
    messages = _to_horizon(ws)
    frame, people = messages[-3], messages[-2]
    assert people["tick"] == frame["tick"] == manager.tick == 8
    assert set(people) == {"type", "tick", "count", "columns", "flows"}
    columns = _decode(people)
    subjects = {s["id"]: s for s in frame["metrics"]["trackedSubjects"]}
    assert len(subjects) == len(households) == people["count"]
    for i, household_id in enumerate(reply["people"]["ids"]):
        h, subject = manager.economy.household_lookup[household_id], subjects[household_id]
        row = {name: int(values[i]) for name, values in columns.items()}
        owes = math.ceil(max(0.0, h.rent_arrears - 0.01))
        with use_config(manager.config):
            assert row["savings"] == round(max(0.0, savings_held(h)))
        assert row["savings"] == round(max(0.0, subject["savings"]))
        assert row["work"] == (0 if subject["isEmployed"] else 1 if subject["canWork"] else 2)
        assert row["firm"] == (h.workplace_id or 0)
        assert row["pay"] == round(h.weekly_earnings(0.0))
        assert row["owes"] == owes and row["rent"] == round(h.monthly_rent)
        assert row["mood"] == round(h.happiness * 100) and row["health"] == round(h.health * 100)
        assert row["home"] == (
            (not subject["housingSecurity"])
            + 2 * (h.owns_housing and h.renting_from_firm_id is None)
            + 4 * (h.rent_arrears >= 1.0)
        )
    assert len(set(columns["savings"].tolist())) > 1


def test_packing_edge_cases():
    config = clone_config()
    config.payment_sequence = "income_first"
    people = {
        1: _person(rent_arrears=0.01, cash_balance=-5.0, wage=80.0),
        2: _person(rent_arrears=0.02, renting_from_firm_id=9, cash_balance=10.0, bank_deposit=20.4),
        3: _person(workplace_id=70_000, can_work=False, wage=70_000.0, monthly_rent=70_000.0, rent_arrears=70_000.0,
                   cash_balance=1e12, happiness=1.2, health=-0.1, owns_housing=True),
        4: _person(can_work=False, met_housing_need=True, bank_deposit=-50.0, cash_balance=7.0),
        # A tenant: the simulator sets owns_housing for them too.
        5: _person(owns_housing=True, renting_from_firm_id=9, rent_arrears=1.0),
    }
    with use_config(config):
        columns = people_columns([1, 2, 99, 3, 4, 5], people)
        everyone = people_columns([1, 2, 3, 4, 5], people)
        nobody = people_columns([], {})
    assert {name: values.tolist() for name, values in columns.items()} == {
        "work": [1, 1, 3, 0, 2, 1],
        "firm": [0, 0, 0, 70_000, 0, 0],
        "savings": [0, 30, 0, 2**32 - 1, 7, 0],
        "pay": [0, 0, 0, 65_535, 0, 0],
        "owes": [0, 1, 0, 65_535, 0, 1],
        "rent": [0, 0, 0, 65_535, 0, 0],
        "mood": [50, 50, 0, 100, 50, 50],
        "health": [50, 50, 0, 0, 50, 50],
        "home": [1, 0, 0, 6, 0, 4],
    }
    for name, kind in TYPES.items():
        assert columns[name].dtype == everyone[name].dtype == nobody[name].dtype == np.dtype(kind)
        assert everyone[name].tolist() == np.delete(columns[name], 2).tolist()


def test_someone_who_leaves_keeps_their_place(town):
    ws, manager = town
    ids = _setup(ws, people_every=1)["people"]["ids"]
    gone = manager.economy.household_lookup.pop(ids[3])
    columns = _decode(json.loads(manager.people.message(1, manager.economy.household_lookup)))
    manager.economy.household_lookup[ids[3]] = gone
    assert columns["work"][3] == 3 and (np.delete(columns["work"], 3) != 3).all()
    assert all(values[3] == 0 for name, values in columns.items() if name != "work")


@pytest.mark.parametrize("off", [{}, {"people_every": 0}, {"people_every": None}])
def test_off_adds_no_key_and_no_message(town, off):
    ws, _ = town
    reply = _setup(ws, **off)
    assert set(reply) == {"type", "config", "trackedProfiles"}
    assert "people_every" not in reply["config"]
    assert _order(_to_horizon(ws)) == [("frame", t) for t in range(1, 9)] + [("horizon", 8)]


def test_the_same_seed_gives_the_same_town_on_or_off(monkeypatch):
    def run(**changes):
        with _connected(monkeypatch) as (ws, manager):
            _setup(ws, horizon_ticks=40, **changes)
            frames = [m for m in _to_horizon(ws) if "metrics" in m]
            for frame in frames:
                for timing in ("projectionMs", "serializeMsPrev", "frameBytesPrev", "logs"):
                    del frame[timing]
                del frame["metrics"]["tickComputeMs"]
            return frames, manager._python_random_state, pickle.dumps(manager._numpy_random_state)

    off, on = run(), run(people_every=1)
    assert len(off[0]) == 40
    assert off == on


def test_order_at_the_horizon_after_extend_and_after_a_second_setup(town):
    ws, _ = town
    _setup(ws, people_every=4)
    assert _order(_to_horizon(ws)) == _expected(range(1, 9), 4, 8)
    # A horizon the interval does not divide ends without an extra PEOPLE.
    assert _order(_to_horizon(ws, {"command": "EXTEND", "ticks": 5})) == _expected(range(9, 14), 4, 13)
    assert _setup(ws, people_every=3, num_households=30)["people"]["every"] == 3
    messages = _to_horizon(ws)
    assert _order(messages) == _expected(range(1, 9), 3, 8)
    assert {m["count"] for m in messages if m.get("type") == "PEOPLE"} == {30}
    assert "people" not in _setup(ws)
    assert _order(_to_horizon(ws)) == [("frame", t) for t in range(1, 9)] + [("horizon", 8)]


def test_order_survives_stop_and_start(town):
    ws, manager = town
    horizon = 100  # far enough away that STOP always lands first, even on a busy machine
    _setup(ws, people_every=2, horizon_ticks=horizon)
    ws.send_json({"command": "START"})
    seen = []
    until(ws, lambda m: seen.append(m) or m.get("tick") == 4)
    seen += _collect(ws, {"command": "STOP"}, "STOPPED")
    assert _order(seen) == _expected(range(1, manager.tick + 1), 2)
    assert manager.tick < horizon
    seen += _to_horizon(ws)
    assert _order(seen) == _expected(range(1, horizon + 1), 2, horizon)


@pytest.mark.parametrize("bad", [-1, 53, 2.5, "4", True, [4]])
def test_bad_values_are_refused(town, bad):
    ws, manager = town
    reply = setup(ws, {**TOWN, "people_every": bad})
    assert "people_every" in reply["error"]
    assert manager.economy is None


# --- where the money came from and went ---

LEDGER = ("wage", "transfers", "stimulus", "redistribution", "dividends", "goods", "rent", "healthcare", "education",
          "taxes", "bank", "other")


def _flows(message):
    columns = message["flows"]["columns"]
    assert list(columns) == [*FLOWS, "firm"]
    return {name: np.frombuffer(base64.b64decode(text), dtype="<u4" if name == "firm" else "<i4")
            for name, text in columns.items()}


def _earner(household_id, *, deposit=0.0, business=0.0, payers=(), **ledger):
    return SimpleNamespace(household_id=household_id, bank_deposit=deposit, last_business_money=business,
                           last_dividend_firm_ids=list(payers), last_tick_ledger={**dict.fromkeys(LEDGER, 0.0), **ledger})


def _economy(*people, shops=(), bank=None):
    return SimpleNamespace(household_lookup={h.household_id: h for h in people}, bank=bank,
                           firm_lookup={firm_id: SimpleNamespace(firm_id=firm_id, owners=owners) for firm_id, owners in shops})


@pytest.fixture
def banking():
    config = clone_config()
    config.payment_sequence = "income_first"
    with use_config(config):
        yield


@pytest.mark.parametrize("sequence", ["income_first", "legacy"])
def test_the_flows_add_up_to_every_change_in_savings(town, sequence):
    ws, manager = town
    _setup(ws, people_every=4, horizon_ticks=26, payment_sequence=sequence)
    messages = [m for m in _to_horizon(ws) if m.get("type") == "PEOPLE"]
    assert [(m["flows"]["from"], m["tick"]) for m in messages] == [(1, 1), (2, 4), (5, 8), (9, 12), (13, 16), (17, 20), (21, 24)]
    moved = set()
    for before, after in zip(messages, messages[1:]):
        flows = _flows(after)
        change = _decode(after)["savings"].astype(int) - _decode(before)["savings"].astype(int)
        total = sum(flows[name].astype(int) for name in FLOWS)
        # Ten rounded flows and two rounded savings.
        assert np.abs(change - total).max() <= 6
        moved |= {name for name in FLOWS if flows[name].any()}
    assert {"paid", "hall", "share", "pool", "once", "shop", "rent"} <= moved
    assert (_flows(messages[3])["shop"] <= 0).all() and (_flows(messages[3])["paid"] >= 0).all()


def test_nothing_is_lost_past_16_bits_or_below_zero(banking):
    flows = HouseholdFlows([1, 2], [_earner(1), _earner(2)])
    flows.add(_economy(
        _earner(1, dividends=3_000_000.0, wage=10.0, taxes=-25.0, payers=[7]),
        _earner(2, goods=-90_000.0, other=-4_999.5, business=-5_000.0),
        shops=[(7, [1])],
    ))
    columns = {name: values.tolist() for name, values in flows.columns().items()}
    assert columns["share"] == [3_000_000, 0] and columns["paid"] == [-15, 0]
    assert columns["shop"] == [0, -90_000]
    assert columns["own"] == [0, -5_000] and columns["once"] == [0, 0]
    assert columns["firm"] == [7, 0]


def test_moving_money_into_savings_is_not_a_flow(banking):
    flows = HouseholdFlows([1], [_earner(1, deposit=100.0)])
    flows.add(_economy(_earner(1, deposit=150.0, bank=-50.0)))
    assert flows.columns()["bank"].tolist() == [0]
    flows.add(_economy(_earner(1, deposit=150.0, bank=200.0)))  # a loan
    flows.add(_economy(_earner(1, deposit=120.0, bank=30.0 - 15.8)))  # money taken out, and a repayment
    assert flows.columns()["bank"].tolist() == [184]


def test_a_payout_names_a_business_only_when_it_is_the_one_they_own(banking):
    bank = SimpleNamespace(last_tick_owner_payout=0.0, owner_household_ids=[5])
    people = range(1, 7)
    flows = HouseholdFlows(list(people), [_earner(i) for i in people])

    def week(**payers):
        flows.add(_economy(
            _earner(1, dividends=10.0, payers=[7]),
            _earner(2, dividends=10.0, payers=[7, 8]),  # two shops
            _earner(3, dividends=10.0, payers=[9]),  # a clinic's bonus to its staff
            _earner(4, dividends=10.0, payers=payers["fourth"]),
            _earner(5, dividends=10.0, payers=[8]),  # an owner of the bank too
            _earner(6),
            shops=[(7, [1, 2, 4]), (8, [2, 4, 5]), (9, [])], bank=bank,
        ))

    week(fourth=[7])
    assert flows.columns()["firm"].tolist() == [7, 0, 0, 7, 8, 0]
    bank.last_tick_owner_payout = 30.0
    week(fourth=[8])
    assert flows.columns()["firm"].tolist() == [7, 0, 0, 0, 0, 0]
    flows.clear(4)
    bank.last_tick_owner_payout = 0.0
    week(fourth=[8])
    assert flows.columns()["firm"].tolist() == [7, 0, 0, 8, 8, 0]


def test_someone_who_leaves_takes_their_flows_along(banking):
    flows = HouseholdFlows([1, 2], [_earner(1, deposit=40.0), _earner(2, deposit=40.0)])
    flows.add(_economy(_earner(1, deposit=40.0), _earner(2, deposit=40.0, wage=30.0, dividends=5.0, payers=[7]),
                       shops=[(7, [2])]))
    assert flows.columns()["paid"].tolist() == [0, 30] and flows.columns()["firm"].tolist() == [0, 7]
    flows.add(_economy(_earner(1, deposit=40.0)))
    flows.add(_economy(_earner(1, deposit=40.0)))
    assert all(values.tolist() == [0, 0] for values in flows.columns().values())


def test_weeks_that_could_not_be_sent_go_with_the_next_message(town, monkeypatch):
    ws, manager = town
    _setup(ws, people_every=4)
    sent = manager.active_websocket.send_text
    lost = []

    async def send_text(text):
        if text.startswith('{"type":"PEOPLE","tick":4') and not lost:
            lost.append(json.loads(text))
            raise RuntimeError("the socket went away")
        await sent(text)

    monkeypatch.setattr(manager.active_websocket, "send_text", send_text)
    ws.send_json({"command": "START"})
    until(ws, lambda m: m.get("tick") == 4 and "metrics" in m)
    ws.send_json({"command": "STOP"})
    until(ws, lambda m: m.get("type") == "STOPPED")
    assert lost[0]["flows"]["from"] == 2
    people = [m for m in _to_horizon(ws) if m.get("type") == "PEOPLE"]
    assert [(m["flows"]["from"], m["tick"]) for m in people] == [(2, 8)]


def test_pause_extend_and_reset_keep_the_weeks_honest(town):
    ws, manager = town
    _setup(ws, people_every=4, horizon_ticks=6)
    first = [m for m in _to_horizon(ws) if m.get("type") == "PEOPLE"]
    more = _collect(ws, {"command": "EXTEND", "ticks": 6}, "HORIZON_REACHED")
    assert [(m["flows"]["from"], m["tick"]) for m in [*first, *more] if m.get("type") == "PEOPLE"] == [(1, 1), (2, 4), (5, 8), (9, 12)]
    ws.send_json({"command": "RESET"})
    until(ws, lambda m: m.get("type") == "RESET")
    assert manager.people.flows.since == 0 and not manager.people.flows.columns()["shop"].any()


def test_two_towns_never_share_their_totals(banking):
    one, two = (HouseholdFlows([1], [_earner(1)]) for _ in range(2))
    one.add(_economy(_earner(1, wage=50.0)))
    assert one.columns()["paid"].tolist() == [50] and two.columns()["paid"].tolist() == [0]
