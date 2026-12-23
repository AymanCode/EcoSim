"""A bank that a few families own, prices loans to earn a profit and pays that profit out.

``set_up_owned_bank`` turns a ``BankAgent`` into one; a bank without owners keeps the
older fixed-rate behaviour. The numbers below are simulator choices, not measurements.
"""

from __future__ import annotations

import random
from collections import deque
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from agents import BankAgent

START_CASH_PER_FAMILY = 700.0
OWNER_FAMILIES = 3
FIRM_DEBT_CAP_WEEKS = 26.0      # most a firm may owe, in weeks of its revenue
RUNNING_COST = 0.01             # yearly, per dollar lent
MARGIN = 0.02                   # yearly, on top of funding and running cost
LOSS_GIVEN_DEFAULT = 0.70
LENDING_RATE_CAP = 0.20
SAVINGS_RATE_CAP = 0.08
EQUITY_CUSHION = 0.12           # share of assets kept before owners are paid
PROFIT_WINDOW_WEEKS = 13
WEEKS_PER_YEAR = 52.0


def default_chance(credit_score: float) -> float:
    """Assumed yearly chance that a borrower stops paying: 2% at score 1, 27% at score 0."""
    return 0.02 + 0.25 * (1.0 - credit_score) ** 2


def lending_rate(base_rate: float, credit_score: float, guarantee_share: float = 0.0) -> float:
    """Yearly rate covering the bank's costs plus the loss it expects to carry itself."""
    expected_loss = LOSS_GIVEN_DEFAULT * default_chance(credit_score) * (1.0 - guarantee_share)
    return min(LENDING_RATE_CAP, base_rate + expected_loss)


def savings_rate(bank: BankAgent) -> float:
    """Yearly rate the recent profit can carry; savers get more of it when spare cash is short."""
    if bank.total_deposits <= 1.0 or not bank.weekly_profits:
        return 0.0
    yearly_profit = WEEKS_PER_YEAR * sum(bank.weekly_profits) / len(bank.weekly_profits)
    cash_cover = min(1.0, max(0.0, bank.cash_reserves) / bank.total_deposits)
    share = 0.4 + 0.4 * (1.0 - cash_cover)
    return min(SAVINGS_RATE_CAP, max(0.0, yearly_profit) * share / bank.total_deposits)


def set_up_owned_bank(bank: BankAgent, num_households: int, seed: int, guarantee_share: float) -> None:
    """Give the bank its owners, starting cash and lending terms.

    Owners come from their own random stream, so choosing them leaves the rest of the town unchanged.
    """
    bank.owner_household_ids = sorted(
        random.Random(seed * 31 + 7).sample(range(num_households), min(OWNER_FAMILIES, num_households))
    )
    bank.cash_reserves = num_households * START_CASH_PER_FAMILY
    bank.firm_debt_cap_weeks = FIRM_DEBT_CAP_WEEKS
    bank.guarantee_share = guarantee_share
    bank.min_profit_margin_per_tick = 0.0
    bank.weekly_profits = deque(maxlen=PROFIT_WINDOW_WEEKS)


def close_bank_week(economy: Any) -> None:
    """Collect guarantees, pay running costs, reset the base rate and pay owners what is left.

    Runs after deposit interest. A loss stays in ``undistributed_profit`` and must be
    earned back before owners are paid again.
    """
    bank = economy.bank
    if bank is None or not bank.owner_household_ids:
        return

    # What the town hall cannot pay this week stays owed.
    guarantee = min(bank.guarantee_owed, economy._payment_free_treasury_cash())
    if guarantee > 0.0:
        economy.government.cash_balance -= guarantee
        bank.cash_reserves += guarantee
        bank.guarantee_owed -= guarantee
        bank.last_tick_guarantee_received = guarantee
        bank.book_profit(guarantee)

    cost = min(RUNNING_COST / WEEKS_PER_YEAR * bank.loan_book, bank.lendable_cash)
    if cost > 0.0:
        bank.cash_reserves -= cost
        economy._collect_misc_revenue(cost)
        bank.book_profit(-cost)

    bank.weekly_profits.append(bank.profit_since_close)
    bank.profit_since_close = 0.0
    bank.undistributed_profit -= bank.last_tick_deposit_interest_paid

    funding_cost = (bank.deposit_rate * bank.total_deposits
                    / max(bank.loan_book, bank.total_deposits, 1.0))
    bank.base_interest_rate = min(LENDING_RATE_CAP, funding_cost + RUNNING_COST + MARGIN)

    payout = bank.undistributed_profit
    owners = [economy.household_lookup[hid] for hid in bank.owner_household_ids
              if hid in economy.household_lookup]
    if (payout <= 0.0 or not owners or bank.lendable_cash < payout
            or bank.equity - payout < EQUITY_CUSHION * bank.total_assets):
        return
    bank.cash_reserves -= payout
    bank.undistributed_profit = 0.0
    bank.last_tick_owner_payout = payout
    for owner in owners:
        owner.cash_balance += payout / len(owners)
        owner.last_dividend_income += payout / len(owners)
        owner.add_ledger_flow("dividends", payout / len(owners))
