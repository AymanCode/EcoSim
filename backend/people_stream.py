"""Everyone in the town, packed small, for clients that draw every household.

Tick frames carry detail for a sample of at most 200 households. With
``people_every`` set at SETUP the server also sends a ``PEOPLE`` message with a
few facts about every household, as base64 columns (docs/ISLAND.md, "Everyone,
from the server").

This module only reads the economy. It draws no random numbers.
"""

from __future__ import annotations

import base64
import json
from typing import Any, Dict, List, Mapping, Sequence

import numpy as np

from household_banking import everyday_banking
from household_liquidity import liquid_wealth_array

WORKS, LOOKING, UNABLE, GONE = 0, 1, 2, 3
NO_HOME, OWNS_HOME, BEHIND_ON_RENT = 1, 2, 4


def _floats(values: List[Any]) -> np.ndarray:
    return np.array(values, dtype=np.float64)


def _whole(values: np.ndarray, dtype: str, top: int | None = None) -> np.ndarray:
    """Round to whole numbers and hold them inside what *dtype* (or *top*) can carry, so nothing wraps around."""
    return np.clip(np.rint(values), 0, np.iinfo(dtype).max if top is None else top).astype(dtype)


def people_columns(ids: Sequence[int], lookup: Mapping[int, Any]) -> Dict[str, np.ndarray]:
    """One little-endian array per column, in the order of *ids*.

    A household missing from *lookup* has left the economy: ``work`` is ``GONE`` and the rest is 0.
    Call it with the session's configuration in scope, because savings follow its banking rules.
    """
    found = [lookup.get(household_id) for household_id in ids]
    present = None
    people = found
    if None in found:
        present = np.array([h is not None for h in found], dtype=bool)
        people = [h for h in found if h is not None]

    employers = [h.employer_id for h in people]
    employed = np.array([e is not None for e in employers], dtype=bool)
    work = [WORKS if h.employer_id is not None else LOOKING if h.can_work else UNABLE for h in people]
    # The same sum as household_banking.savings_held, with the rule looked up once instead of per household.
    savings = _floats([h.cash_balance for h in people])
    if everyday_banking():
        savings = liquid_wealth_array(savings, _floats([h.bank_deposit for h in people]))
    owes = _whole(np.ceil(_floats([h.rent_arrears for h in people]) - 0.01), "<u2")
    # The opposite of housingSecurity in the tick frame's trackedSubjects.
    no_home = np.array(
        [not (h.owns_housing or h.renting_from_firm_id is not None or h.met_housing_need) for h in people], dtype=bool
    )
    owns = np.array([bool(h.owns_housing) for h in people], dtype=bool)

    columns = {
        "work": np.array(work, dtype="u1"),
        "firm": np.array([e or 0 for e in employers], dtype="<u4"),
        "savings": _whole(savings, "<u4"),
        "pay": _whole(np.where(employed, _floats([h.wage for h in people]), 0.0), "<u2"),
        "owes": owes,
        "rent": _whole(_floats([h.monthly_rent for h in people]), "<u2"),
        "mood": _whole(_floats([h.happiness for h in people]) * 100.0, "u1", 100),
        "health": _whole(_floats([h.health for h in people]) * 100.0, "u1", 100),
        "home": (no_home * NO_HOME + owns * OWNS_HOME + (owes > 0) * BEHIND_ON_RENT).astype("u1"),
    }
    if present is None:
        return columns
    everyone = {}
    for name, values in columns.items():
        full = np.full(len(found), GONE if name == "work" else 0, dtype=values.dtype)
        full[present] = values
        everyone[name] = full
    return everyone


class PeopleStream:
    """One run's list of households, fixed at SETUP, and the messages about them."""

    def __init__(self, every: int, households: Sequence[Any]):
        self.every = every
        self.ids = [int(h.household_id) for h in households]
        self.ages = [int(h.age) for h in households]

    def setup_payload(self) -> Dict[str, Any]:
        """What SETUP_COMPLETE carries under ``people``."""
        return {"every": self.every, "ids": self.ids, "ages": self.ages}

    def due(self, tick: int) -> bool:
        return tick == 1 or tick % self.every == 0

    def message(self, tick: int, lookup: Mapping[int, Any]) -> str:
        """The encoded ``PEOPLE`` message for *tick*."""
        columns = {
            name: base64.b64encode(values.tobytes()).decode("ascii")
            for name, values in people_columns(self.ids, lookup).items()
        }
        return json.dumps(
            {"type": "PEOPLE", "tick": tick, "count": len(self.ids), "columns": columns}, separators=(",", ":")
        )
