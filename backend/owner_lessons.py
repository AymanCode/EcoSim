"""What owners learn about people from the ones they hired (``firms.owners_learn_people``).

Two lessons, both from the owner's own shop. Every hire makes the next first
impression a little better. And a Food owner sees how much more staff with years
in the trade really get done: in a shop where headcount is the limit, that is
less than people say. Neither lesson changes what anyone actually produces.
"""

from __future__ import annotations

from typing import Any, Iterable

from owner_character import between


def first_impression_spread(firm: Any, cfg: Any) -> float:
    """How far off this owner's first impressions can be, smaller the more people they have hired."""
    return cfg.applicant_misjudgement * max(cfg.owner_eye_floor, 1.0 / (1.0 + firm.people_hired / cfg.owner_eye_hires))


def count_hires(firms: Iterable[Any], cfg: Any) -> None:
    """Add this week's new staff to what each owner has seen. Hires the shop could not pay are already gone."""
    if cfg.owners_learn_people:
        for firm in firms:
            if firm.owner_picks_staff:
                firm.people_hired += firm.last_tick_actual_hires


def learn_experience_worth(firm: Any, cfg: Any, made: float, made_without_years: float, extra_expected: float) -> None:
    """Move the owner's belief toward the part of the expected extra output that really came.

    ``made_without_years`` is what the same staff would have made as newcomers to
    the trade. ``extra_expected`` is how much faster their years make them.
    """
    if made <= 0.0 or made_without_years <= 0.0 or extra_expected <= 0.01:
        return
    seen = min(1.0, max(0.0, (made / made_without_years - 1.0) / extra_expected))
    patience = firm.owner.patience if firm.owner is not None else 0.5
    speed = between(cfg.owner_lesson_speed_range, 1.0 - patience)
    belief = firm.experience_worth + speed * (seen - firm.experience_worth)
    firm.experience_worth = max(cfg.owner_experience_floor, belief)
