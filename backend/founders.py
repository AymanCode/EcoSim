"""Who opens a private Food or Services shop, why, and when they close it.

A founder picks the trade they know, guesses what a shop like the others would
leave them, and opens it if that beats what they live on now. They can guess
wrong. They put their own money in and run the shop themselves. An owner whose
shop keeps leaving them less than an ordinary wage pays everyone and closes it.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from statistics import median
from typing import Any, Dict, Optional, Sequence, Set, Tuple

from config import CONFIG
from household_banking import money_in_reach, savings_held
from owner_character import FIRST_SERVICES_PLACES, between, left_last_week
from payment_payroll import is_private_payroll_firm
from payments import MONEY_EPS

TRADES = ("Food", "Services")
SMALLEST_SHOP = 5_000.0  # what a founder needs to open without a loan


@dataclass(frozen=True)
class Opening:
    founder: Any
    trade: str
    loan: float  # what the bank is asked for; 0 when nobody asks
    stake: float  # what the founder puts in next to the loan
    own_money: float  # what they put in without a loan; 0 when they have too little


def optimism(seed: int, household_id: int, bounds: Sequence[float]) -> float:
    """How a person's guess at sales compares with the truth. It is theirs for life."""
    return between(bounds, random.Random(f"optimism:{int(seed)}:{int(household_id)}").random())


def experience_weight(household: Any) -> float:
    """How much likelier years in Food or Services make someone to open a shop."""
    years = sum(household.category_experience.get(trade, 0) for trade in TRADES) / 52.0
    return 1.0 + min(CONFIG.firms.founder_experience_years, years)


def ordinary_offer(shops: Sequence[Any]) -> float:
    """What a usual private shop offers its staff."""
    return median(firm.wage_offer for firm in shops)


def busier_trade(economy: Any) -> str:
    """The trade where more of the shops had a queue at the door this week, or the one with fewer private shops."""
    turned_away = economy.current_tick_unmet_demand_by_firm

    def pull(trade: str) -> Tuple[float, int]:
        shops = [firm for firm in economy.firms if firm.good_category == trade]
        queues = sum(turned_away.get(firm.firm_id, 0.0) > 0.0 for firm in shops)
        return queues / max(1, len(shops)), -sum(not firm.is_baseline for firm in shops)

    return "Food" if pull("Food") > pull("Services") else "Services"


def expected_to_keep(economy: Any, household: Any, trade: str, loan_interest: float) -> float:
    """What this person thinks a shop like the usual one in the trade would leave them each week.

    A new Services shop is small, so there it is a usual shop of that size.
    Everything here can be seen from the street, except what one worker makes,
    which the trade knows. With no private shop to compare with, the gap is plain.
    """
    cfg = CONFIG.firms
    shops = [firm for firm in economy.firms if firm.good_category == trade and is_private_payroll_firm(economy, firm)]
    if not shops:
        return float("inf")
    staff = median(len(firm.employees) for firm in shops)
    if trade == "Services":
        staff = min(staff, FIRST_SERVICES_PLACES)
    units = 0.5 * sum(cfg.owner_food_units_per_worker_range if trade == "Food" else cfg.services_units_per_worker_range)
    sales = staff * units * median(firm.price for firm in shops)
    sales *= optimism(CONFIG.random_seed, household.household_id, cfg.founder_optimism_range)
    wages = staff * median(firm.wage_offer for firm in shops)
    return sales - wages - median(firm.land_tax_due() for firm in shops) - loan_interest


def lives_on(economy: Any, household: Any) -> float:
    """What a person brings in each week now: their wage, or the benefit."""
    return household.wage if household.is_employed else economy.government.get_unemployment_benefit_level()


def plan_opening(
    economy: Any, spare: Sequence[Tuple[Any, float]], sizes: Dict[str, Tuple[float, bool]],
) -> Optional[Opening]:
    """One person with money to spare thinks about opening a shop this week. ``None`` when nobody opens one.

    ``spare`` pairs each household with its money above next week's needs.
    ``sizes`` gives, for each trade, the money a new shop opens with and whether
    the bank is asked for most of it.
    """
    cfg, bank = CONFIG.firms, economy.bank
    can_ask = bank is not None and economy._bank_startup_enabled()
    loans = {trade: (1.0 - cfg.founder_stake_share) * size if ask and can_ask else 0.0
             for trade, (size, ask) in sizes.items()}
    busy = {owner for firm in (*economy.firms, *economy.queued_firms) for owner in firm.owners}
    busy.update(firm.ceo_household_id for firm in economy.firms if firm.has_hired_manager)
    newcomers_trade = busier_trade(economy)

    least = min(sizes[trade][0] - loans[trade] if loans[trade] else SMALLEST_SHOP for trade in TRADES)
    able, weights = [], []
    for household, money in spare:
        money += MONEY_EPS
        if money < least:
            continue
        if household.household_id in busy or not household.can_work or household.medical_training_status != "none":
            continue
        food, services = (household.category_experience.get(trade, 0) for trade in TRADES)
        trade = newcomers_trade if food == services else "Food" if food > services else "Services"
        size, loan = sizes[trade][0], loans[trade]
        stake = size - loan if loan else 0.0
        if money < (stake or SMALLEST_SHOP):
            continue
        own_money = size if money >= size else SMALLEST_SHOP if money >= SMALLEST_SHOP else 0.0
        able.append(Opening(household, trade, loan, stake, own_money))
        weights.append(experience_weight(household))
    if not able:
        return None
    rng = random.Random(f"founder:{int(CONFIG.random_seed)}:{int(economy.current_tick)}")
    opening = rng.choices(able, weights)[0]
    rate = bank._risk_adjusted_rate(0.5) if opening.loan else 0.0  # what the bank charges a shop it does not know
    keeps = expected_to_keep(economy, opening.founder, opening.trade, opening.loan * rate / 52.0)
    return opening if keeps > lives_on(economy, opening.founder) else None


def fund_opening(economy: Any, firm: Any, opening: Opening, term: int) -> bool:
    """Put the founder's money, and the bank's if it lends, into the new shop. Nothing moves when it falls through."""
    founder, at_bank = opening.founder, opening.founder.bank_deposit
    paid = 0.0
    if (opening.loan and economy._ensure_cash_for_payment(founder, opening.stake)
            and economy._fund_private_startup(firm, opening.loan, term)):
        paid = opening.stake
    elif opening.own_money and economy._ensure_cash_for_payment(founder, opening.own_money):
        paid = opening.own_money
    if paid:
        founder.cash_balance -= paid
        founder.add_ledger_flow("other", -paid)
        founder.last_business_money -= paid
        firm.cash_balance += paid
        return True
    _back_to_bank(economy, founder, at_bank - founder.bank_deposit)
    return False


def _back_to_bank(economy: Any, founder: Any, amount: float) -> None:
    """Return what a founder took out for a plan that fell through."""
    if amount > 0.0:
        founder.cash_balance -= amount
        founder.bank_deposit += amount
        economy.bank.accept_deposit(founder.household_id, amount)
        founder.add_ledger_flow("bank", -amount)


def _in_charge(economy: Any, firm: Any) -> Optional[int]:
    """Who decides about a shop's money: the founder who runs it, or the owner who hired someone to run it."""
    if not economy._founders_have_reasons() or not is_private_payroll_firm(economy, firm):
        return None
    if firm.has_hired_manager:
        return firm.owners[0]
    return firm.ceo_household_id if firm.ceo_household_id in firm.owners else None


def living_pay(economy: Any, firm: Any) -> float:
    """What the founder needs from the shop they run for food and rent this week, before the wage tax on it.

    Nothing for someone who has a job, or whose savings stay as big as they want
    after a week of food and rent. This week's pay comes after the week's shop,
    so that week is always paid from what they already have. The tax is that of
    the lowest wages, which is where this pay nearly always falls.
    """
    founder = economy.household_lookup[firm.ceo_household_id]
    needs = economy._week_essentials.get(founder.household_id)
    if needs is None or founder.is_employed or founder.runs_firm_id != firm.firm_id:
        return 0.0
    if savings_held(founder) - needs >= economy._cushion_wanted.get(founder.household_id, 0.0):
        return 0.0
    government = economy.government
    return needs / (1.0 - government.wage_tax_rate * government.wage_bracket_scalers.get("low", 0.8))


def manager_pay_limit(economy: Any, firm: Any, ordinary_wage: float) -> float:
    """A founder who runs the shop is paid no more than it made last week, or what they need for food and rent.

    While saving for more space they live on what one of the staff earns, or on
    up to twice that when they care less about growing. Hired managers have no
    such limit.
    """
    if firm.has_hired_manager or _in_charge(economy, firm) is None:
        return float("inf")
    limit = max(0.0, firm.last_profit)
    if firm.saving_for_space:
        limit = min(limit, ordinary_wage * (2.0 - firm.owner.ambition))
    return max(limit, living_pay(economy, firm))


def founder_spare_savings(economy: Any, firm: Any) -> float:
    """What the founder in charge of this shop could add to it and still have the savings they want for themselves."""
    founder = economy.household_lookup.get(_in_charge(economy, firm))
    wanted = economy._cushion_wanted.get(_in_charge(economy, firm))
    if founder is None or wanted is None:
        return 0.0
    money = money_in_reach(founder)
    if economy.bank is not None:
        # A bank short of cash cannot pay out the whole deposit.
        money = min(money, founder.cash_balance + max(0.0, economy.bank.cash_reserves))
    return max(0.0, money - wanted)


def take_out_savings(economy: Any, firm: Any, most: float) -> Tuple[float, float]:
    """Get up to ``most`` dollars the founder can spare into their hand, before the bank is asked for the rest.

    Returns the amount, and how much of it came out of the bank.
    """
    amount = min(most, founder_spare_savings(economy, firm))
    if amount <= 0.0:
        return 0.0, 0.0
    founder = economy.household_lookup[_in_charge(economy, firm)]
    at_bank = founder.bank_deposit
    ready = economy._ensure_cash_for_payment(founder, amount)
    withdrawn = at_bank - founder.bank_deposit
    if ready:
        return amount, withdrawn
    _back_to_bank(economy, founder, withdrawn)
    return 0.0, 0.0


def keep_savings(economy: Any, firm: Any, withdrawn: float) -> None:
    """The bank said no, so the founder's money goes back where it was."""
    if withdrawn > 0.0:
        _back_to_bank(economy, economy.household_lookup[_in_charge(economy, firm)], withdrawn)


def put_savings_in_shop(economy: Any, firm: Any, amount: float) -> None:
    """Move ``amount`` that ``take_out_savings`` made ready from the founder into the shop's till."""
    founder = economy.household_lookup[_in_charge(economy, firm)]
    founder.cash_balance -= amount
    founder.add_ledger_flow("other", -amount)
    founder.last_business_money -= amount
    firm.cash_balance += amount


def bank_money(economy: Any, firm: Any) -> float:
    """What of the shop's cash a founder leaves alone because the shop still owes it to the bank."""
    return firm.bank_loan_remaining if _in_charge(economy, firm) is not None else 0.0


def _can_pay_everyone(economy: Any, firm: Any) -> bool:
    """Whether the till covers all wages and loans still owed, with no finished job left to be taxed."""
    state = economy.payment_state
    if state.get("services_pending_receipts", {}).get(firm.firm_id, 0.0) > MONEY_EPS:
        return False
    owed = firm.government_loan_remaining
    owed += sum(amount for (firm_id, _), amount in state["wage_claims"].items() if firm_id == firm.firm_id)
    if economy.bank is not None:
        owed += sum(loan["remaining"] for loan in economy.bank.loans_for("firm", firm.firm_id))
    return firm.cash_balance >= owed


def owners_closing(economy: Any) -> Set[int]:
    """Shops whose owners give up this week. Counts each owner's lean weeks on the way, so call it once a week."""
    cfg = CONFIG.firms
    shops = [firm for firm in economy.firms if is_private_payroll_firm(economy, firm)]
    if not shops:
        return set()
    enough = ordinary_offer(shops)
    closing = set()
    for firm in shops:
        if firm.owner is None or not firm.owners:
            continue
        firm.owner_lean_weeks = firm.owner_lean_weeks + 1 if left_last_week(firm, cfg) < enough else 0
        if (firm.age_in_ticks > cfg.owner_closes_after_weeks
                and firm.owner_lean_weeks >= round(between(cfg.owner_lean_weeks_range, firm.owner.patience))
                and _can_pay_everyone(economy, firm)):
            closing.add(firm.firm_id)
    return closing
