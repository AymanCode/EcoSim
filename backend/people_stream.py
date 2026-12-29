"""Everyone in the town, packed small, for clients that draw every household.

Tick frames carry detail for a sample of at most 200 households. With
``people_every`` set at SETUP the server also sends a ``PEOPLE`` message with a
few facts about every household, as base64 columns (docs/ISLAND.md, "Everyone,
from the server").

The same message says where each household's money came from and went since the last one (``flows``). The
simulator keeps those figures for a single week, so they are added up here every week.

This module only reads the economy. It draws no random numbers.
"""

from __future__ import annotations

import base64
import json
from itertools import chain
from operator import attrgetter, itemgetter
from typing import Any, Dict, Mapping, Optional, Sequence

import numpy as np

from household_banking import everyday_banking
from household_liquidity import liquid_wealth_array

WORKS, LOOKING, UNABLE, GONE = 0, 1, 2, 3
NO_HOME, OWNS_HOME, BEHIND_ON_RENT = 1, 2, 4


# Read together, one household at a time: a pass per field costs several times more in a big town.
_FIELDS = ("workplace_id", "can_work", "cash_balance", "bank_deposit", "wage", "manager_pay", "rent_arrears",
           "monthly_rent", "happiness", "health", "owns_housing", "renting_from_firm_id", "met_housing_need")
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

    # numpy reads None as NaN, which marks nowhere to work and no landlord.
    table = np.fromiter(chain.from_iterable(map(_read, people)), np.float64, len(people) * len(_FIELDS))
    workplace, can_work, cash, deposit, wage, manager_pay, arrears, rent, happiness, health, owns, landlord, housed = (
        table.reshape(len(people), len(_FIELDS)).T
    )
    employed = ~np.isnan(workplace)
    # The same sum as household_banking.savings_held, for everyone at once.
    savings = liquid_wealth_array(cash, deposit) if everyday_banking() else cash
    owes = _whole(np.ceil(arrears - 0.01), "<u2")
    # The opposite of housingSecurity in the tick frame's trackedSubjects.
    # The simulator also sets owns_housing for tenants, so an owner is someone housed without a landlord.
    owner = (owns != 0) & np.isnan(landlord)
    no_home = (owns == 0) & np.isnan(landlord) & (housed == 0)

    columns = {
        "work": np.where(employed, WORKS, np.where(can_work != 0, LOOKING, UNABLE)).astype("u1"),
        "firm": np.where(employed, workplace, 0).astype("<u4"),
        "savings": _whole(savings, "<u4"),
        "pay": _whole(np.where(employed, wage + manager_pay, 0.0), "<u2"),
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


# Money in is above 0 and money out below. Together they are the change in savings_held.
FLOWS = ("paid", "hall", "share", "own", "pool", "once", "shop", "rent", "care", "bank")
_LEDGER = ("wage", "taxes", "transfers", "stimulus", "dividends", "redistribution", "other", "goods", "rent",
           "healthcare", "education", "bank")
_read_ledger = itemgetter(*_LEDGER)
_FLOW_WIDTH = len(_LEDGER) + 2
_GONE = (0.0,) * _FLOW_WIDTH
SEVERAL = -1


class HouseholdFlows:
    """Every household's money in and out, in $, since the last ``PEOPLE`` message that was sent.

    ``add`` takes in one finished week and has to be called for each. ``clear`` starts the next stretch, so a
    message that could not be sent leaves its weeks to the next one.
    """

    def __init__(self, ids: Sequence[int], households: Sequence[Any]):
        self.ids = ids
        self.since = 0  # the last tick that is not in the totals
        self._totals = np.zeros((len(FLOWS), len(ids)))
        self._payer = np.zeros(len(ids), dtype=np.int64)
        self._deposits = np.array([h.bank_deposit for h in households], dtype=np.float64)

    def add(self, economy: Any) -> None:
        lookup = economy.household_lookup
        lookup_get = lookup.get
        people = [lookup_get(household_id) for household_id in self.ids]
        n = len(people)
        has_gone = None in people
        read_ledger = _read_ledger
        if has_gone:
            flat = chain.from_iterable(
                _GONE if h is None else (*read_ledger(h.last_tick_ledger), h.last_business_money, h.bank_deposit)
                for h in people
            )
        else:
            flat = chain.from_iterable(
                (*read_ledger(h.last_tick_ledger), h.last_business_money, h.bank_deposit)
                for h in people
            )
        table = np.fromiter(flat, dtype=np.float64, count=n * _FLOW_WIDTH).reshape(n, _FLOW_WIDTH).T
        (wage, taxes, transfers, stimulus, dividends, pool, other, goods, rent, healthcare, education, bank,
         business, deposits) = table
        # Money moved into the bank is still saved. Without everyday banking, savings are the cash alone.
        kept = np.maximum(deposits, 0.0) - np.maximum(self._deposits, 0.0) if everyday_banking() else 0.0
        self._deposits = deposits
        totals = self._totals
        totals[0] += wage + taxes
        totals[1] += transfers + stimulus
        totals[2] += dividends
        totals[3] += business
        totals[4] += pool
        totals[5] += other - business
        totals[6] += goods
        totals[7] += rent
        totals[8] += healthcare + education
        totals[9] += bank + kept
        if has_gone:
            gone = [i for i, h in enumerate(people) if h is None]
            totals[:, gone] = 0.0
            self._payer[gone] = 0
        for i in np.flatnonzero(dividends):
            payer = self._owned_payer(economy, people[i])
            self._payer[i] = payer if self._payer[i] in (0, payer) else SEVERAL

    @staticmethod
    def _owned_payer(economy: Any, household: Any) -> int:
        """The one business of theirs that paid *household* this week, or ``SEVERAL`` for any other case.

        Clinics pay bonuses to staff and the bank pays its owners. Neither is a payout from a shop they own.
        """
        bank = economy.bank
        if len(household.last_dividend_firm_ids) != 1 or (
            bank is not None and bank.last_tick_owner_payout and household.household_id in bank.owner_household_ids
        ):
            return SEVERAL
        firm = economy.firm_lookup.get(household.last_dividend_firm_ids[0])
        return firm.firm_id if firm is not None and household.household_id in firm.owners else SEVERAL

    def columns(self) -> Dict[str, np.ndarray]:
        """Whole dollars for each flow, and ``firm``: the business of theirs that paid all of ``share``, or 0."""
        whole = np.rint(self._totals).astype("<i4")
        return {**dict(zip(FLOWS, whole)), "firm": np.maximum(self._payer, 0).astype("<u4")}

    def clear(self, tick: int) -> None:
        self.since = tick
        self._totals[:] = 0.0
        self._payer[:] = 0


def _packed(columns: Mapping[str, np.ndarray]) -> Dict[str, str]:
    return {name: base64.b64encode(values.tobytes()).decode("ascii") for name, values in columns.items()}


class PeopleStream:
    """One run's list of households, fixed at SETUP, and the messages about them."""

    def __init__(self, every: int, households: Sequence[Any], setup_weeks: Optional[int] = None):
        self.every = every
        self.ids = [int(h.household_id) for h in households]
        self.ages = [int(h.age) for h in households]
        self.setup_weeks = setup_weeks
        self.flows = HouseholdFlows(self.ids, households)

    def setup_payload(self) -> Dict[str, Any]:
        """What SETUP_COMPLETE carries under ``people``."""
        return {"every": self.every, "ids": self.ids, "ages": self.ages, "setupWeeks": self.setup_weeks}

    def due(self, tick: int) -> bool:
        return tick == 1 or tick % self.every == 0

    def message(self, tick: int, lookup: Mapping[int, Any]) -> str:
        """The encoded ``PEOPLE`` message for *tick*. Call ``flows.clear(tick)`` once it has gone out."""
        return json.dumps({
            "type": "PEOPLE", "tick": tick, "count": len(self.ids), "columns": _packed(people_columns(self.ids, lookup)),
            "flows": {"from": self.flows.since + 1, "columns": _packed(self.flows.columns())},
        }, separators=(",", ":"))
