"""What the docstrings promise about the three spending multipliers, tested as written.

Every expected value here comes from a docstring or the changelog, none from running
the code: how a multiplier builds, where it stops, and how it fades once the money
stops. Spending is set from the configured gain, so changing a program's strength does
not touch these tests.

Two things are not written down anywhere, so nothing here covers them:

- whether the technology multiplier should fade after its funding stops (today it never does);
- how much one dollar of social spending should add.
"""

import math
from types import SimpleNamespace

import pytest

from agents import GovernmentAgent
from config import CONFIG

CAP = 1.15  # "capped at 1.15", in all three docstrings
RICH = 1e9
# Weekly budgets that each add 0.02 at full efficiency. Infrastructure: "+0.5% per $1000".
# Technology: "+0.5% per $500". Social: the configured dollars for one whole point.
PROGRAMS = {
    "infrastructure": SimpleNamespace(
        invest=GovernmentAgent.invest_in_infrastructure, budget="infrastructure_investment_budget",
        multiplier="infrastructure_productivity_multiplier", dollars=lambda: 4_000.0),
    "technology": SimpleNamespace(
        invest=GovernmentAgent.invest_in_technology, budget="technology_investment_budget",
        multiplier="technology_quality_multiplier", dollars=lambda: 2_000.0),
    "social": SimpleNamespace(
        invest=GovernmentAgent.invest_in_social_programs, budget="social_investment_budget",
        multiplier="social_happiness_multiplier", dollars=lambda: 0.02 * CONFIG.government.social_gain_divisor),
}
FADING = ("infrastructure", "social")  # "decays" in the docstring


def _run(program, weeks, *, government=None, funded=True, efficiency=1.0):
    """Weekly values of one multiplier, with its program funded or not."""
    government = government or GovernmentAgent(cash_balance=RICH)
    government.spending_efficiency = efficiency
    setattr(government, program.budget, program.dollars() if funded else 0.0)
    values = []
    for _ in range(weeks):
        spent = program.invest(government)
        assert (spent > 0.0) == funded
        values.append(getattr(government, program.multiplier))
    return government, values


@pytest.mark.parametrize("name", PROGRAMS)
def test_steady_funding_builds_up_week_after_week(name):
    """Infrastructure and technology build over "longer runs"; the social multiplier "accumulates over time"."""
    _, values = _run(PROGRAMS[name], 5)
    assert all(later > earlier for earlier, later in zip([1.0, *values], values)), values


@pytest.mark.parametrize("name", PROGRAMS)
def test_steady_funding_stops_at_the_cap(name):
    government, values = _run(PROGRAMS[name], 200)
    assert max(values) <= CAP + 1e-12
    assert values[-1] == pytest.approx(CAP)


@pytest.mark.parametrize("name", FADING)
def test_benefit_fades_by_five_percent_a_week_once_funding_stops(name):
    """"The excess over 1.0 decays" 5% a week, which is the promised half-life of about 14 weeks."""
    program = PROGRAMS[name]
    government, built = _run(program, 200)
    _, faded = _run(program, 400, government=government, funded=False)
    benefit = built[-1] - 1.0
    assert faded[0] - 1.0 == pytest.approx(0.95 * benefit)  # not back to 1.0 "the moment spending stops"
    half_life = next(week for week, value in enumerate(faded, start=1) if value - 1.0 <= benefit / 2.0)
    assert half_life == math.ceil(math.log(0.5) / math.log(0.95)) == 14
    assert all(1.0 <= later <= earlier for earlier, later in zip(faded, faded[1:]))
    assert faded[-1] == pytest.approx(1.0, abs=1e-6)


@pytest.mark.parametrize("name", FADING)
def test_benefit_that_has_partly_faded_builds_up_again(name):
    """A gap in funding costs only what faded: the program does not start from nothing."""
    program = PROGRAMS[name]
    government, _ = _run(program, 200)
    _, faded = _run(program, 10, government=government, funded=False)
    _, rebuilt = _run(program, 1, government=government)
    assert rebuilt[0] - 1.0 == pytest.approx(0.95 * (faded[-1] - 1.0) + 0.02)


@pytest.mark.parametrize("name", ("infrastructure", "technology"))
def test_gain_is_scaled_by_spending_efficiency(name):
    """Sustained deficits make the same dollars build less, as both docstrings say."""
    _, full = _run(PROGRAMS[name], 1)
    _, strained = _run(PROGRAMS[name], 1, efficiency=0.5)
    assert full[0] - 1.0 == pytest.approx(0.02)
    assert strained[0] - 1.0 == pytest.approx(0.01)


@pytest.mark.parametrize("name", ("infrastructure", "technology"))
def test_program_the_treasury_cannot_cover_adds_nothing(name):
    """"Only spends if ... the treasury can cover the outlay": no part payment and no gain."""
    program = PROGRAMS[name]
    government = GovernmentAgent(cash_balance=program.dollars() - 1.0)
    setattr(government, program.budget, program.dollars())
    assert program.invest(government) == 0.0
    assert government.cash_balance == program.dollars() - 1.0
    assert getattr(government, program.multiplier) == 1.0
