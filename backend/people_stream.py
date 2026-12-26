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
from itertools import chain
from operator import attrgetter
from typing import Any, Dict, Mapping, Sequence

import numpy as np

from household_banking import everyday_banking
from household_liquidity import liquid_wealth_array

WORKS, LOOKING, UNABLE, GONE = 0, 1, 2, 3
NO_HOME, OWNS_HOME, BEHIND_ON_RENT = 1, 2, 4


# Read together, one household at a time: a pass per field costs several times more in a big town.
_FIELDS = ("employer_id", "can_work", "cash_balance", "bank_deposit", "wage", "rent_arrears", "monthly_rent",
           "happiness", "health", "owns_housing", "renting_from_firm_id", "met_housing_need")
_read = attrgetter(*_FIELDS)


def _whole(values: np.ndarray, dtype: str, top: int | None = None) -> np.ndarray:
    """Round to whole numbers and hold them inside what *dtype* (or *top*) can carry, so nothing wraps around."""
    return np.clip(np.rint(values), 0, np.iinfo(dtype).max if top is None else top).astype(dtype)


def people_columns(ids: Sequence[int], lookup: Mapping[int, Any]) -> Dict[str, np.ndarray]:
    """One little-endian array per column, in the order of *ids*.

    A household missing from *lookup* has left the economy: ``work`` is ``GONE`` and the rest is 0.
    Call it with the session's configuration in scope, because savings follow its banking rules.
    """
    found = [lookup.get(household_id) for household_id in ids]
    present = np.array([h is not None for h in found], dtype=bool)
    people = found if present.all() else [h for h in found if h is not None]

    # numpy reads None as NaN, which marks no employer and no landlord.
    table = np.fromiter(chain.from_iterable(map(_read, people)), np.float64, len(people) * len(_FIELDS))
    employer, can_work, cash, deposit, wage, arrears, rent, happiness, health, owns, landlord, housed = (
        table.reshape(len(people), len(_FIELDS)).T
    )
    employed = ~np.isnan(employer)
    # The same sum as household_banking.savings_held, for everyone at once.
    savings = liquid_wealth_array(cash, deposit) if everyday_banking() else cash
    owes = _whole(np.ceil(arrears - 0.01), "<u2")
    # The opposite of housingSecurity in the tick frame's trackedSubjects.
    # The simulator also sets owns_housing for tenants, so an owner is someone housed without a landlord.
    owner = (owns != 0) & np.isnan(landlord)
    no_home = (owns == 0) & np.isnan(landlord) & (housed == 0)

    columns = {
        "work": np.where(employed, WORKS, np.where(can_work != 0, LOOKING, UNABLE)).astype("u1"),
        "firm": np.where(employed, employer, 0).astype("<u4"),
        "savings": _whole(savings, "<u4"),
        "pay": _whole(np.where(employed, wage, 0.0), "<u2"),
        "owes": owes,
        "rent": _whole(rent, "<u2"),
        "mood": _whole(happiness * 100.0, "u1", 100),
        "health": _whole(health * 100.0, "u1", 100),
        "home": (no_home * NO_HOME + owner * OWNS_HOME + (arrears >= 1.0) * BEHIND_ON_RENT).astype("u1"),
    }
    if people is found:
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
