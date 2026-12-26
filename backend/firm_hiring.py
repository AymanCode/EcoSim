"""How the owner of a private Food or Services shop picks staff (``firms.owners_choose_staff``).

An owner compares what a person looks likely to add with the usual pay for them,
which is up to 25% more for skill and 3% more per year in the trade. It uses only
what an owner could know: skill, years in the trade, years at this shop, and the
mood and health of the shop's own staff. These are an owner's beliefs about
people. They do not change what anyone actually produces.
"""

from __future__ import annotations

from typing import Any, List, Sequence

import numpy as np

from owner_lessons import first_impression_spread

NEUTRAL_SPIRIT = 0.5  # a shop with no staff yet has nobody to judge by
_MASK = (1 << 64) - 1


def value_for_pay(
    services: bool, skills: Any, years: Any, spirit: float, units_range: Sequence[float], patience: float = 0.5,
    experience_worth: float = 1.0,
) -> np.ndarray:
    """What each person looks likely to add, per dollar of their usual pay.

    A patient owner is less put off by a beginner in Food, a hasty one more.
    ``experience_worth`` is how much of the usual gain from years in Food the owner believes in.
    """
    skills = np.clip(np.asarray(skills, dtype=np.float64), 0.0, 1.0)
    if services:
        # Years in the trade are taken to be worth exactly what they cost.
        low, high = sorted(float(units) for units in units_range)
        return (low + (high - low) * (0.30 * skills + 0.70 * spirit)) / (1.0 + 0.25 * skills)
    # In Food, it is skill that is taken to be worth exactly what it costs.
    years = np.asarray(years, dtype=np.float64)
    return (1.0 + (1.5 - patience) * experience_worth * np.minimum(0.05 * years, 0.50)) / (1.0 + np.minimum(0.03 * years, 0.30)) * np.ones_like(skills)


def misjudgement(seed: int, firm_id: int, household_ids: Any, spread: float) -> np.ndarray:
    """How far off each shop's first impression of each person is, as a factor around 1.

    It depends only on the town's seed, the shop and the person, so a shop does
    not change its mind from week to week.
    """
    key = (int(seed) * 0x9E3779B97F4A7C15 + int(firm_id) * 0xC2B2AE3D27D4EB4F + 0x165667B19E3779F9) & _MASK
    x = np.asarray(household_ids).astype(np.uint64) * np.uint64(0xD6E8FEB86659FD93) + np.uint64(key)
    x = (x ^ (x >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
    x = (x ^ (x >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
    x ^= x >> np.uint64(31)
    return 1.0 + float(spread) * (2.0 * ((x >> np.uint64(11)).astype(np.float64) / float(1 << 53)) - 1.0)


def staff_spirit(firm: Any, household_lookup: dict) -> float:
    """Average health, morale and happiness of the shop's staff, weighted as Services output weighs them."""
    total = count = 0.0
    for household_id in firm.employees:
        person = household_lookup.get(household_id)
        if person is not None:
            total += (0.25 * person.health + 0.25 * person.morale + 0.20 * person.happiness) / 0.70
            count += 1.0
    return min(1.0, max(0.0, total / count)) if count else NEUTRAL_SPIRIT


def owner_patience(firm: Any) -> float:
    return firm.owner.patience if firm.owner is not None else 0.5


def pick_applicants(
    firm: Any, household_lookup: dict, cfg: Any, seed: int,
    household_ids: np.ndarray, skills: np.ndarray, years: np.ndarray, vacancies: int,
) -> np.ndarray:
    """Positions of the ``vacancies`` applicants the owner likes most, best first."""
    services = firm._is_generic_services_firm()
    spirit = staff_spirit(firm, household_lookup) if services else NEUTRAL_SPIRIT
    score = value_for_pay(services, skills, years, spirit, cfg.services_units_per_worker_range,
                          owner_patience(firm), firm.experience_worth)
    score = score * misjudgement(seed, firm.firm_id, household_ids, first_impression_spread(firm, cfg))
    if vacancies < score.size:
        cutoff = np.partition(score, score.size - vacancies)[score.size - vacancies]
        kept = np.nonzero(score >= cutoff)[0]
    else:
        kept = np.arange(score.size)
    return kept[np.lexsort((household_ids[kept], -score[kept]))][:vacancies]


def weakest_first(firm: Any, household_lookup: dict, cfg: Any, household_ids: Sequence[int]) -> List[int]:
    """Staff in the order the owner would let them go.

    Same comparison as hiring, but the owner knows these people, so nothing is
    misjudged, and each year at the shop counts in their favor.
    """
    ids = list(household_ids)
    if len(ids) < 2:
        return ids
    people = [household_lookup.get(household_id) for household_id in ids]
    services = firm._is_generic_services_firm()
    score = value_for_pay(
        services,
        [person.skills_level if person is not None else 0.0 for person in people],
        [person.category_experience.get(firm.good_category, 0) / 52.0 if person is not None else 0.0 for person in people],
        staff_spirit(firm, household_lookup) if services else NEUTRAL_SPIRIT,
        cfg.services_units_per_worker_range, owner_patience(firm), firm.experience_worth,
    )
    years_here = np.array([firm.staff_weeks.get(household_id, 0) / 52.0 for household_id in ids])
    score = score * (1.0 + np.minimum(cfg.loyalty_per_year * years_here, cfg.loyalty_max))
    return [ids[position] for position in np.argsort(score, kind="stable")]
