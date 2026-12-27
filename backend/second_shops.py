"""Someone who already has a business opens another shop.

They use money of their own that they do not need, and they need a reason: most
shops of a trade are full, no shop of theirs there has room to grow, and another
one should leave them at least an ordinary wage. Every shop they have must be
doing well. One person can run one shop, so whoever already runs one hires a
manager, and the new shop has to earn that pay too. Nobody opens another shop in
a trade where theirs already sell a quarter of everything. It starts with what
they learned in the old one. It comes on top of the usual number of businesses in
town, so it takes no newcomer's place.
"""

from __future__ import annotations

import random
from collections import defaultdict
from typing import Any, Dict, List, Optional, Sequence

from config import CONFIG
from founders import TRADES, Opening, expected_to_keep, experience_weight, ordinary_offer
from owner_character import MANAGER_WAGES, OwnerCharacter, between, draw_person, give_character
from payment_payroll import is_private_payroll_firm
from payments import MONEY_EPS


def crowded(shop: Any) -> bool:
    """Whether a shop has turned people away for weeks and has no place left for more staff.

    A Services shop also counts people a neighbour served in the end, so there a
    queue alone says little.
    """
    if shop.lost_sales_streak < CONFIG.firms.lost_sales_sustained_ticks:
        return False
    return not shop._is_generic_services_firm() or len(shop.employees) >= int(shop.production_capacity_units)


def has_room_to_grow(shop: Any) -> bool:
    """Whether its owner would do better to make this shop bigger than to open another.

    More places in a Services shop always cost less than a new shop. A Food shop
    has room until one more person would not earn their pay.
    """
    return shop._is_generic_services_firm() or not crowded(shop) or shop._earns_their_pay(len(shop.employees) + 1)


def oldest(shops: Sequence[Any]) -> Any:
    return min(shops, key=lambda shop: (-shop.age_in_ticks, shop.firm_id))


def character_of(person_id: int, shops: Sequence[Any]) -> OwnerCharacter:
    """A person's character: the one their oldest shop knows, or their own draw when they never had a shop.

    A shop they run themselves says more about them than one they only own a part of.
    """
    known = [shop for shop in shops if shop.owner is not None]
    run = [shop for shop in known if shop.ceo_household_id == person_id]
    return oldest(run or known).owner if known else draw_person(int(CONFIG.random_seed), person_id)


def _doing_well(shop: Any) -> bool:
    return not (shop.survival_mode or shop.saving_for_space or shop.owner_lean_weeks
                or shop.payment_wage_arrears > MONEY_EPS)


def _full_trades(shops: Sequence[Any]) -> List[str]:
    """Trades where at least half the shops are crowded, fullest first. One without any shop is left to newcomers."""
    share = {}
    for trade in TRADES:
        here = [shop for shop in shops if shop.good_category == trade]
        share[trade] = sum(map(crowded, here)) / len(here) if here else 0.0
    return sorted((trade for trade in TRADES if share[trade] >= 0.5), key=lambda trade: -share[trade])


def sells_enough_already(economy: Any, same_trade: Sequence[Any]) -> bool:
    """Whether these shops of one trade sold so much of what the town bought there last week that it takes no more."""
    if not same_trade:
        return False
    trade = same_trade[0].good_category
    whole = sum(firm.last_units_sold for firm in economy.firms if firm.good_category == trade)
    return whole > 0.0 and sum(shop.last_units_sold for shop in same_trade) >= CONFIG.firms.another_shop_share_limit * whole


def _would_make(economy: Any, person: Any, trade: str, same_trade: Sequence[Any]) -> float:
    """What they think another shop would make each week: what theirs does, or a founder's guess without one."""
    if same_trade:
        shop = oldest(same_trade)
        return shop.owner_margin * shop.last_revenue + shop.hired_manager_pay
    return expected_to_keep(economy, person, trade, 0.0)


def runs_a_shop(person_id: int, own: Sequence[Any]) -> bool:
    return any(firm.ceo_household_id == person_id for firm in own)


def plan_second_shop(economy: Any) -> Optional[Opening]:
    """The one person who opens another shop this week, if anyone does."""
    cfg = CONFIG.firms
    private = [firm for firm in economy.firms if is_private_payroll_firm(economy, firm)]
    trades = _full_trades(private)
    if not trades:
        return None
    businesses: Dict[int, List[Any]] = defaultdict(list)
    for firm in economy.firms:
        for owner_id in firm.owners:
            businesses[owner_id].append(firm)
    wage = ordinary_offer(private) if private else 0.0
    able = []
    for person_id, own in businesses.items():
        person = economy.household_lookup.get(person_id)
        if person is None or not person.can_work or person.medical_training_status != "none":
            continue
        wanted = economy._cushion_wanted.get(person_id)
        if wanted is None or economy._money_to_spare(person, wanted) + MONEY_EPS < cfg.owner_cushion_min:
            continue
        shops = [firm for firm in own if is_private_payroll_firm(economy, firm)]
        wait = between(cfg.second_shop_wait_weeks_range, 1.0 - character_of(person_id, shops).ambition)
        if economy.current_tick - person.shop_changed_tick < wait or not all(map(_doing_well, shops)):
            continue
        enough = wage + (MANAGER_WAGES * wage if runs_a_shop(person_id, own) else 0.0)
        for trade in trades:
            same_trade = [shop for shop in shops if shop.good_category == trade]
            if any(map(has_room_to_grow, same_trade)) or sells_enough_already(economy, same_trade):
                continue
            if _would_make(economy, person, trade, same_trade) >= enough:
                able.append(Opening(person, trade, loan=0.0, stake=0.0, own_money=cfg.owner_cushion_min))
                break
    if not able:
        return None
    rng = random.Random(f"second-shop:{int(CONFIG.random_seed)}:{int(economy.current_tick)}")
    return rng.choices(able, [experience_weight(opening.founder) for opening in able])[0]


def pick_manager(economy: Any, owner_id: int, trade: str) -> Optional[int]:
    """Who runs the new shop: its owner if they run none yet, else whoever has the most years in the trade.

    That person has no business or share in the bank and runs no shop. ``None``
    when there is nobody like that, and then the shop does not open.
    """
    if not runs_a_shop(owner_id, economy.firms):
        return owner_id
    taken = {firm.ceo_household_id for firm in economy.firms}
    taken.update(person_id for firm in (*economy.firms, *economy.queued_firms) for person_id in firm.owners)
    taken.update(economy.bank.owner_household_ids if economy.bank is not None else ())
    free = [person for person in economy.households if person.household_id not in taken and person.can_work
            and person.medical_training_status == "none"]
    best = max(free, default=None, key=lambda person: (
        person.category_experience.get(trade, 0), person.skills_level, -person.household_id))
    return None if best is None else best.household_id


def bring_experience(economy: Any, shop: Any, person_id: int) -> None:
    """Set the new shop up the way its owner runs the others, with what they learned in the same trade."""
    shops = [firm for firm in economy.firms if person_id in firm.owners and is_private_payroll_firm(economy, firm)]
    give_character(shop, CONFIG.firms, int(CONFIG.random_seed), character_of(person_id, shops))
    same_trade = [firm for firm in shops if firm.good_category == shop.good_category]
    if same_trade:
        known = oldest(same_trade)
        shop.price, shop.quality_level = known.price, known.quality_level
        shop.people_hired, shop.experience_worth = known.people_hired, known.experience_worth
