"""
Simulation Configuration

Centralizes all tunable parameters for the economic simulation.
This replaces scattered "magic numbers" throughout the codebase.
"""

import copy
import math
import sys
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Dict, Iterator, Optional, Tuple


@dataclass
class TimeConfig:
    """Time-related constants."""
    ticks_per_year: int = 52  # One tick = one week
    warmup_ticks: int = 10  # Short warmup to initialize prices and wages


@dataclass
class InflationConfig:
    """Synthetic consumer price measurement and private wage review assumptions.

    ``enabled`` is the single switch for the inflation model (ported 2026-09-29).
    True: the posted consumer price index is observed each post-warmup week and
    legacy private Food/Services firms use the annual pay review instead of the
    weekly wage rules; the disabled-stabilizer pricing branch holds its price.
    False: the pre-port behavior (weekly ``plan_wage``, 50-tick continuing-worker
    raise, revenue-ratio wage cut, 2%/week escalator) and no index observation.

    With the switch on, a reviewed firm's offer floor is ``max(policy/config
    minimum wage, 1.5 x unemployment benefit)`` and it is final (reviewed
    contracts are floored at it on review ticks). In ``plan_wage`` the 1.5x
    floor is not always final: the warm-up path caps offers after it (labor
    share of revenue per worker, 40.0 for firms with no employees) and the
    generic Services path floors only at the minimum wage. So this is stricter
    than the weekly rules; the owner has not decided whether to keep it. A
    firm with no employees sets its offer weekly through
    ``plan_wage`` until its first hire (owner decision 2026-10-01), and a review
    that falls due without payroll does not reset its clock. The switch is read
    live each tick: off for more than 52 ticks and on again, old clocks fire at
    once.
    """

    enabled: bool = True
    basket_weights: Dict[str, float] = field(default_factory=lambda: {
        "food": 0.35, "housing": 0.35, "services": 0.20, "healthcare": 0.10,
    })
    annual_wage_raise_cap: float = 0.10
    distress_wage_cut: float = 0.02
    distress_weeks: int = 8
    payroll_reserve_weeks: float = 8.0


@dataclass
class HouseholdBehaviorConfig:
    """Household behavioral parameters."""

    # Consumption & Savings
    min_savings_rate: float = 0.1  # 10% minimum savings
    max_savings_rate: float = 0.6  # 60% maximum savings
    personality_buckets: int = 6  # Number of savings personality types
    unemployment_spend_sensitivity: float = 0.8

    # Per-household trait ranges (sampled once at initialization)
    spending_tendency_range: Tuple[float, float] = (0.1, 5.0)  # Widened from (0.7,1.3) to match normalization range
    # Widened 2026-10-02 (were (0.8, 1.2), (0.8, 1.2), (0.4, 1.4)) when
    # fix_preference_applied_once went on: same centres, half-widths x2.1
    # (food, services) and x1.6 (housing), so budget-share percentiles stay
    # close to the old preference-squared spread.
    food_preference_range: Tuple[float, float] = (0.58, 1.42)
    services_preference_range: Tuple[float, float] = (0.58, 1.42)
    housing_preference_range: Tuple[float, float] = (0.10, 1.70)
    quality_lavishness_range: Tuple[float, float] = (0.8, 1.3)
    frugality_range: Tuple[float, float] = (0.7, 1.3)
    saving_tendency_range: Tuple[float, float] = (0.0, 1.0)
    health_decay_low_probability: float = 0.60
    health_decay_mid_probability: float = 0.90
    health_decay_low_range: Tuple[float, float] = (0.02, 0.25)
    health_decay_mid_range: Tuple[float, float] = (0.25, 0.45)
    health_decay_high_range: Tuple[float, float] = (0.45, 0.70)

    # Wealth-based saving rate: unused since HouseholdAgent.compute_saving_rate was
    # removed; the batch budget in Economy._batch_plan_consumption uses savings_drawdown_rate.
    low_wealth_reference: float = 0.0  # Minimum wealth for saving calculation
    high_wealth_reference: float = 10000.0  # Typical high wealth (e.g., 90th percentile)

    # Unemployment-based spending (NEW)
    min_spend_fraction: float = 0.3  # Spend 30% when scared
    confidence_multiplier: float = 0.5  # Up to 80% when confident

    # Subsistence spending floor (prevents hoarding during crisis)
    subsistence_min_cash: float = 50.0  # Always spend at least this much if available
    max_spend_fraction: float = 0.9  # Upper bound on discretionary spending fraction

    # healthcare_food_first_reserve (households; re-cut of #47; default on,
    #   kept as a kill-switch). While a household is queued for a healthcare
    #   visit, its weekly consumption budget holds back the visit's expected
    #   out-of-pocket cost (government's
    #   Economy.expected_healthcare_out_of_pocket_all(), #45; a provider with
    #   a NaN or infinite price reserves $0), after minimum
    #   food. Claim order on accessible liquidity L, every payment sequence:
    #   rent and loan installments -> minimum food (min_food_per_tick x the
    #   highest posted price among Food sellers with stock, or among all
    #   active Food firms when none have stock) -> the reserve,
    #   capped at what is left -> the rest. The budget is the flag-off budget
    #   (drawdown on L) capped at L - reserve. Covered care reserves $0. No
    #   money moves; the charge at service is unchanged. No new parameter.
    #   Off: identical to main.
    healthcare_food_first_reserve: bool = True

    # Two weekly-shop rules for payment_sequence="income_first". Each has its own
    # switch; with both off, runs match the previous behavior exactly. Other
    # payment sequences do not read them.
    #
    # food_before_services: tastes split the weekly budget, but a household the
    #   split would leave under min_food_per_tick units buys the missing food,
    #   from the shops it already chose, before services. Everyone else plans
    #   the same basket as before. ("legacy" sets minimum food aside for every
    #   household and then splits the rest, which also moves comfortable
    #   households from services to food.)
    # count_bank_savings: the consumption-loan request, the money part of job
    #   desperation and the employed worker's money-stress job search read cash
    #   plus the withdrawable share of deposits instead of cash alone.
    food_before_services: bool = True
    count_bank_savings: bool = True

    # personal_cushion (income_first shopping only; off: identical to before).
    #   Each household saves toward its own cushion, in weeks of its own minimum
    #   food and rent, and spends by where it stands against it. See
    #   household_cushion.py. It replaces the income-share budget below there,
    #   including crisis_mpc_boost, which raised everyone's spending above 25%
    #   unemployment. Ranges run from the least to the most cautious or patient
    #   household. The numbers are simulator choices, not measurements.
    personal_cushion: bool = True
    cushion_weeks_range: Tuple[float, float] = (1.0, 12.0)  # cushion wanted when nobody is worried
    cushion_fill_range: Tuple[float, float] = (0.18, 0.45)  # share of income held back, bills included, while the cushion is empty
    cushion_excess_spend_range: Tuple[float, float] = (0.005, 0.025)  # weekly share of money above the cushion; patient is low
    cushion_income_drop: float = 0.20  # savings help once income is this far below usual spending
    cushion_draw_range: Tuple[float, float] = (0.06, 0.12)  # most of the savings used in such a week; patient is low
    usual_spending_weight: float = 0.05  # how fast a new week changes what a household is used to
    # Share of a payout from its business, bank or clinic a household puts away;
    #   patient is high. The rest is pay for the next week's shop. US households
    #   in the top 5% of income save about 37% of it and the top 1% about half
    #   (Dynan, Skinner and Zeldes 2004). Using that weekly, for payouts only and
    #   by patience is a simulator choice, not something the study shows.
    payout_saved_range: Tuple[float, float] = (0.10, 0.50)
    comfort_tilt: float = 0.40  # services up and food down by this for the greatest comfort lover, reversed for the plainest
    worry_unemployment_range: Tuple[float, float] = (0.05, 0.50)  # where worry about the level starts and tops out
    worry_unemployment_rise: float = 0.10  # a rise this large over what people remember tops out worry about the trend
    worry_memory_weeks: float = 52.0
    worry_cushion_gain_range: Tuple[float, float] = (0.25, 1.0)  # extra cushion wanted at full worry
    worry_excess_hold: float = 0.60  # share of excess spending held back at full worry
    # own_job_worry (part of personal_cushion; off: everyone shares the town's worry).
    #   A household's worry is part town news and part the risk to its own job.
    own_job_worry: bool = True
    own_job_worry_share: float = 0.50  # how much of a household's worry is about its own job
    job_settle_weeks: float = 52.0  # weeks in a job before a worker feels safe in it
    layoff_share: float = 0.05  # coworkers lost in one week that make the rest worry
    layoff_worry_weeks: int = 13  # how long that worry lasts
    layoff_worry: float = 0.40  # least own-job worry while it lasts
    # hard_times_memory (part of own_job_worry; off: a settled worker forgets being out of work).
    #   Each household remembers the share of its weeks spent out of work with
    #   less saved than it wanted. The memory fades slowly and keeps the worry
    #   about its own job from dropping to zero.
    hard_times_memory: bool = True
    hard_times_memory_weeks: float = 260.0
    hard_times_worry_gain: float = 2.5  # least own-job worry, per unit of that share
    # owners_count_as_working (part of own_job_worry; off: an owner without a
    #   job worries like someone who lost one). Owning a firm or the bank is work.
    owners_count_as_working: bool = True
    # trade_down (part of personal_cushion; off: seller choice ignores savings).
    #   The emptier its cushion, the more a household picks Food and Services
    #   sellers by price and the less by quality.
    trade_down: bool = True
    trade_down_price_weight: float = 5.0  # extra weight on price against the median, times price_sensitivity, with no cushion
    trade_down_quality_drop: float = 0.50  # share of the taste for quality given up with no cushion

    # know_your_worth (income_first only; off: a worker compares the basic
    #   posted wage in its trade with its own full pay, which already includes
    #   skill and experience, so almost nobody looks for a better job).
    #   A worker who looks around judges each trade by what it would pay them
    #   and moves for a raise of its own job_switch_threshold.
    know_your_worth: bool = True
    trade_change_raise: float = 1.5  # changing trade takes this many times that raise

    # quit_when_unpaid (income_first only; off: people keep working for a shop
    #   that does not pay them). After warm-up, a worker who has gone this many
    #   weeks in a row without full pay leaves and looks for other work. The
    #   least patient wait the shortest. What they are owed stays owed. Nobody
    #   applies to a business that owes wages. Doctors and residents stay.
    quit_when_unpaid: bool = True
    unpaid_weeks_range: Tuple[int, int] = (2, 6)  # least patient, most patient

    # Running a shop is work (income_first, after warm-up; no switch). Someone
    #   who runs a shop next to a job quits the job once the shop has paid them
    #   more than a job would for this many weeks in a row. Someone who only
    #   runs a shop looks for a job again once it has paid them less than an
    #   ordinary wage for as long. The most careful wait the longest.
    #   A simulator choice: a month to a quarter of a year.
    day_job_weeks_range: Tuple[int, int] = (4, 13)

    # train_when_worth_it (income_first only; off: anyone out of work with a
    #   skill below 0.5 and over $300 in cash buys a lesson every week).
    #   A person buys a lesson only when the extra pay it brings covers its
    #   price within the years they are willing to wait, and only with savings
    #   above the cushion they want. Savings at the bank count. Doctors and
    #   anyone in medical training are outside this rule.
    train_when_worth_it: bool = True
    training_patience_years: Tuple[float, float] = (2.0, 10.0)  # least to most patient; a simulator choice
    training_cost: float = 100.0  # price of one lesson, whether or not the rule is on
    training_skill_gain: float = 0.005  # skill one lesson adds, whether or not the rule is on

    # everyday_banking (income_first only; off: a household keeps 3 to 10 weeks
    #   of spending, at least $50 a week, as cash before it banks a part of the
    #   rest, and the rules below read cash alone).
    #   Each week a household keeps its own shopping and rent as cash and banks
    #   the rest. The highest price it accepts, the pay it settles for when out
    #   of work, finding a home, starting a firm and paying for bad luck count
    #   its bank money, and so do the reported wealth and poverty figures.
    everyday_banking: bool = True

    # Job acceptance (H1 - no job worse than benefits)
    min_job_premium_over_unemployment: float = 1.05  # Jobs must pay 5% more than unemployment benefits

    # benefit_decides_job_offers (experiment, income_first only, off by default; off:
    #   a private Food shop may not offer less than 1.5 times the benefit, whether
    #   or not anyone would take less). On: only the minimum wage is a legal floor,
    #   and someone out of work turns down a job that would leave them, after wage
    #   tax and with their own skill and experience extras, less than the benefit
    #   times their own ``reservation_markup_over_benefit``. It starts after
    #   warm-up: until then public shops hire the town at the minimum wage, and
    #   with a minimum below the benefit nobody would grow any food.
    benefit_decides_job_offers: bool = False

    # Marginal propensity to consume by income source. Real-economy data:
    # bottom-quintile MPC ~0.95, top-quintile ~0.40. Wage and benefit income
    # flow disproportionately to high-MPC households; dividend income flows
    # to low-MPC households. Splitting prevents the simulation's aggregate
    # saving rate from drifting toward panic-mode (~33% leakage observed).
    mpc_wage: float = 0.85          # earned income — high MPC
    mpc_benefit: float = 0.95       # safety-net income — near-100% MPC (income-targeted welfare)
    mpc_dividend: float = 0.40      # capital income — low MPC (saved/reinvested)

    # Counter-cyclical anti-paradox-of-thrift nudge. When unemployment crosses
    # the crisis threshold, MPC for every income source is bumped up so the
    # simulation does not amplify a downturn via panic-saving.
    crisis_unemployment_threshold: float = 0.25
    crisis_mpc_boost: float = 0.10

    # Legacy aliases retained for reference; not currently consumed.
    mpc_from_wages_employed: float = 0.6  # superseded by mpc_wage
    mpc_from_transfers_unemployed: float = 0.8  # superseded by mpc_benefit

    # Saving behavior (H3 - employed vs unemployed)
    max_saving_rate_absolute: float = 0.2  # Hard cap on saving rate
    unemployed_forced_dissaving_wealth: float = 1000.0  # Below this, long-term unemployed can't save
    unemployed_forced_dissaving_duration: float = 50.0  # Ticks before forced dissaving kicks in

    # Job search intensity (H5 - happiness link)
    base_search_intensity: float = 1.0  # Baseline job search effort
    min_search_intensity: float = 0.5  # Minimum (happy & comfortable)
    max_search_intensity: float = 2.0  # Maximum (desperate)

    # Price Elasticity (NEW - Prompt 4)
    food_elasticity: float = 0.5  # Inelastic (necessity)
    services_elasticity: float = 0.8  # Somewhat elastic
    housing_elasticity: float = 1.5  # Elastic (luxury)

    # Substitution Effect (NEW - Prompt 4)
    max_food_budget_share: float = 0.6  # Can use 60% of budget for food if needed

    # Minimum Consumption (Base needs before elasticity)
    min_food_per_tick: float = 2.0
    min_services_per_tick: float = 1.0
    min_food_per_tick_range: Tuple[float, float] = (1.5, 2.5)
    min_services_per_tick_range: Tuple[float, float] = (0.5, 2.0)

    # Price/Wage Expectations
    initial_expected_wage: float = 10.0
    initial_reservation_wage: float = 8.0
    price_expectation_alpha: float = 0.3  # Price belief smoothing
    wage_expectation_alpha: float = 0.2  # Wage belief smoothing
    reservation_markup_over_benefit: float = 1.1  # Reservation = benefit * 1.1
    default_price_level: float = 10.0  # Fallback when no price history
    min_cash_for_aggressive_job_search: float = 100.0  # Desperation threshold

    # Per-household randomized ranges for expectations and behaviors
    consumption_budget_share_range: Tuple[float, float] = (0.60, 0.80)
    quality_preference_weight_range: Tuple[float, float] = (0.6, 1.5)
    price_sensitivity_range: Tuple[float, float] = (0.6, 1.5)
    expected_wage_range: Tuple[float, float] = (7.0, 15.0)
    reservation_wage_range: Tuple[float, float] = (5.0, 12.0)
    price_expectation_alpha_range: Tuple[float, float] = (0.20, 0.45)
    wage_expectation_alpha_range: Tuple[float, float] = (0.12, 0.35)
    reservation_markup_range: Tuple[float, float] = (1.02, 1.20)
    min_cash_aggressive_search_range: Tuple[float, float] = (60.0, 180.0)
    skill_growth_rate_range: Tuple[float, float] = (0.0005, 0.002)
    # --- Skills dynamics (households skills PR), default on -------------------
    # skills_dynamics: bool, default True. Out of work, a household loses
    #   on-the-job skill at a fixed rate, never below its week-1 skill
    #   (HouseholdAgent.skill_floor): each week Economy._batch_update_skills
    #   sets s = max(f, s - a / 52) when s > f, with a =
    #   skill_loss_per_year_out_of_work. At or below f nothing changes. Paid
    #   education raises f by the skill it buys. On-the-job learning keeps
    #   main's yearly grant (skill_growth_rate * (1 - s) per week worked,
    #   credited every 52 ticks). Off: identical to main (skill never falls).
    skills_dynamics: bool = True
    # skills_weekly_learning: bool, default False. Only read when
    #   skills_dynamics is on. When True, the yearly grant is replaced by a
    #   weekly one, s += g * (1 - s) per week employed (g = the household's
    #   skill_growth_rate trait, the same per-week rate the yearly grant
    #   multiplies by weeks worked). Off by default: no source prefers weekly
    #   crediting.
    skills_weekly_learning: bool = False
    # skill_loss_per_year_out_of_work: float, skill units (0-1 scale) lost per
    #   52 weeks out of work, applied as a / 52 per week and floored at week-1
    #   skill. Valid: finite, 0 <= a <= 1. Default 0.04, a fixed amount per
    #   year (not a share of gains), so a year out costs the same early or
    #   late in a run. Edin & Gustavsson (2008, ILR Review 61(2)) put a year
    #   out of work at about 5.5 percentile points of skill. Cohen, Johnston
    #   & Lindner (2025, AEJ: Applied 17(3)) find no measurable general-skill
    #   decline, so the loss is bounded to on-the-job gains by the floor.
    skill_loss_per_year_out_of_work: float = 0.04
    initial_happiness_range: Tuple[float, float] = (0.60, 0.80)
    initial_morale_range: Tuple[float, float] = (0.60, 0.80)
    happiness_decay_rate_range: Tuple[float, float] = (0.0015, 0.0025)
    morale_decay_rate_range: Tuple[float, float] = (0.015, 0.025)

    # Labor Supply Planning
    desperate_wage_adjustment: float = 0.85  # Accept 15% less when desperate
    comfortable_reservation_mix_baseline: float = 0.7
    comfortable_reservation_mix_expected: float = 0.3

    # Wage Expectation Decay (Unemployed)
    duration_pressure_cap: float = 0.35
    duration_pressure_rate: float = 0.01
    happiness_pressure_cap: float = 0.3
    happiness_pressure_rate: float = 0.5
    happiness_threshold: float = 0.7
    base_wage_decay: float = 0.97
    min_decay_factor: float = 0.5
    wage_floor: float = 10.0
    unemployed_market_anchor_weight: float = 0.4
    unemployed_market_anchor_ticks: int = 8
    unemployed_market_anchor_offer_fraction: float = 0.98
    unemployed_market_anchor_percentile: float = 50.0
    reservation_adjustment_rate: float = 0.1

    # Skill Development
    skill_growth_rate: float = 0.001  # Passive improvement per tick
    education_cost_per_skill_point: float = 1000.0
    education_skill_gain_rate: float = 0.0001  # 0.1 skill per $1000

    # Affordability Scoring
    affordability_skill_component: float = 1.5
    affordability_cash_divisor: float = 400.0
    affordability_wage_divisor: float = 40.0
    affordability_skill_weight: float = 0.3
    affordability_cash_weight: float = 0.35
    affordability_wage_weight: float = 0.35
    affordability_min_score: float = 0.1
    affordability_max_score: float = 4.0

    # Price Cap Calculation
    min_liquid_cash: float = 25.0
    cash_liquidity_factor: float = 0.2
    base_cap_multiplier_1: float = 1.2
    base_cap_multiplier_2: float = 2.5
    median_cap_factor: float = 0.8
    affordability_premium_threshold: float = 2.0
    premium_liquid_multiplier: float = 1.2
    min_price_cap_buffer: float = 1.1

    # Consumption Adjustment
    price_cap_threshold: float = 0.85
    min_price_sensitivity: float = 0.2
    max_price_sensitivity: float = 1.5
    cap_ratio_scaling: float = 3.0
    min_quantity_scale: float = 0.15

    # Wellbeing Dynamics
    happiness_decay_rate: float = 0.002  # Reduced from 0.01 to prevent 0% happiness
    morale_decay_rate: float = 0.02
    health_decay_rate: float = 0.005

    # Wellbeing Updates - Employment (Feature 2: symmetric labor effects)
    employed_happiness_boost: float = 0.03   # Was 0.02; symmetric with unemployment
    unemployed_happiness_penalty: float = 0.003  # Per-tick penalty for unemployment (was 0.03 — unused; now used)

    # Wellbeing Updates - Relative wealth loss and food shortfall
    # Relative wealth-loss: losing X% of cash hurts regardless of absolute level
    wealth_loss_happiness_scaling: float = 0.01   # 10% cash loss → 0.001 happiness loss per tick
    # Food shortfall: not meeting minimum food requirement hurts proportionally
    food_shortfall_happiness_scaling: float = 0.003  # 100% food shortfall → 0.003 happiness loss per tick

    # Wellbeing Updates - Consumption (food/services/healthcare)
    food_health_high_threshold: float = 5.0
    food_health_mid_threshold: float = 2.0
    food_health_high_boost: float = 0.03
    food_health_mid_boost: float = 0.01
    food_starvation_penalty: float = 0.03
    food_health_decay_offset_share: float = 0.40
    service_happiness_base_boost_range: Tuple[float, float] = (0.006, 0.014)
    healthcare_preference_range: Tuple[float, float] = (0.8, 1.2)
    # care_attitude (income_first only; off: everyone is equally willing to go).
    #   healthcare_preference decides how readily a household with a visit due
    #   goes this week. Someone at or below their critical health goes at once.
    care_attitude: bool = True
    care_slowest_share: float = 0.30  # weekly chance of going for the least willing, as a share of the most willing's
    # Healthcare is modeled as a non-storable service (visits), not an inventory good.
    health_recovery_per_medical_unit: float = 0.02  # Legacy fallback for old paths
    healthcare_visit_base_heal: float = 0.18
    # Probabilistic healthcare demand:
    # annual chance = base_chance_pct + missing_health_pct, then spread over interval ticks.
    healthcare_request_base_chance_pct_range: Tuple[float, float] = (0.0, 50.0)
    healthcare_episode_max_visits: int = 6
    healthcare_followup_gap_max_ticks: int = 3
    healthcare_plan_interval_ticks: int = 52
    healthcare_visit_distribution_healthy: Tuple[Tuple[int, float], ...] = (
        (0, 0.30),
        (1, 0.40),
        (2, 0.30),
    )
    healthcare_visit_distribution_below_70: Tuple[Tuple[int, float], ...] = (
        (1, 0.30),
        (2, 0.40),
        (3, 0.30),
    )
    healthcare_visit_distribution_below_30: Tuple[Tuple[int, float], ...] = (
        (2, 0.30),
        (3, 0.40),
        (4, 0.30),
    )
    healthcare_visit_distribution_below_10: Tuple[Tuple[int, float], ...] = (
        (4, 0.50),
        (5, 0.45),
        (6, 0.05),
    )
    healthcare_worker_priority_health_threshold: float = 0.60
    medical_training_ticks: int = 52 * 4
    medical_residency_start_fraction: float = 0.5
    medical_resident_max_capacity: float = 0.5
    medical_doctor_capacity_range: Tuple[float, float] = (2.0, 3.0)
    medical_doctor_expected_wage_range: Tuple[float, float] = (70.0, 110.0)
    medical_doctor_reservation_wage_range: Tuple[float, float] = (45.0, 85.0)
    medical_school_total_cost: float = 220000.0
    medical_school_interest_rate_range: Tuple[float, float] = (0.04, 0.08)
    medical_school_repayment_share_of_wage: float = 0.12
    medical_school_min_payment: float = 5.0
    # Policy toggle: doctors self-stabilize health before shifts via peer consult.
    doctor_health_lock_enabled: bool = True
    doctor_health_lock_value: float = 1.0
    preventive_checkup_probability: float = 0.03
    followup_health_threshold: float = 0.75
    max_followup_visits: int = 3
    followup_interval_ticks: int = 2
    healthcare_urgency_threshold_range: Tuple[float, float] = (0.60, 0.80)
    healthcare_critical_threshold_range: Tuple[float, float] = (0.30, 0.50)
    morale_employed_boost_range: Tuple[float, float] = (0.02, 0.05)
    morale_unemployed_penalty_range: Tuple[float, float] = (0.02, 0.05)
    morale_unhoused_penalty_range: Tuple[float, float] = (0.02, 0.05)

    # Wellbeing Updates - Housing (Feature 2: reduced ongoing penalty)
    unhoused_happiness_penalty: float = 0.02  # Was 0.05; one-time eviction shock is separate

    # Wellbeing Updates - Poverty (Feature 1: exclusive if/elif, no stacking)
    extreme_poverty_threshold: float = 100.0
    extreme_poverty_penalty: float = 0.05
    poverty_threshold: float = 200.0
    poverty_penalty: float = 0.03

    # Wellbeing Updates - Government
    government_happiness_scaling: float = 0.05
    government_health_scaling: float = 0.03

    # Wellbeing Updates - Morale
    wage_satisfaction_boost: float = 0.03
    wage_dissatisfaction_scaling: float = 0.05
    unemployment_morale_penalty: float = 0.05

    # Wellbeing Updates - Health
    health_high_goods_threshold: float = 15.0
    health_low_goods_threshold: float = 5.0
    health_high_goods_boost: float = 0.01
    health_low_goods_penalty: float = 0.02

    # Feature 3: Mercy Floor
    mercy_floor_threshold: float = 0.25     # Below this, natural decay pauses

    # Performance Multiplier (Feature 4: raised floor from 0.5 to 0.75)
    performance_morale_weight: float = 0.5
    performance_health_weight: float = 0.3
    performance_happiness_weight: float = 0.2
    performance_min_multiplier: float = 0.75  # Was 0.5; prevents doom loop
    performance_max_multiplier: float = 1.5

    # Goods Consumption
    consumption_rate: float = 0.1  # 10% per tick
    housing_maintenance_rate: float = 0.01  # 1% per tick (10x faster - fixes housing glut)
    inventory_depletion_threshold: float = 0.001

    # Feature 1: Dynamic Desperation & Skill Hysteresis
    desperation_living_cost_buffer: float = 1.5  # Trigger desperation when cash < living_cost_floor * this
    desperation_wage_discount: float = 0.85  # Accept wages 15% lower when desperate
    # Remediation phase 6 (audit B11), default off = old behavior: labor-supply
    # living cost (and the post-warmup wage floor) reads each category's median
    # posted price this tick instead of price_beliefs["housing"/"food"], keys
    # no writer uses (so they always fell back to default_price_level).
    fix_category_price_beliefs: bool = False
    # skill_decay_unemployment_threshold / skill_decay_rate_per_tick /
    # skill_decay_floor were retired 2026-10-21 (households skills PR): no code
    # read them, and skills_dynamics below is the one skill-loss mechanism
    # (rule R12). Their old values (26 ticks, 0.002/tick, floor 0.1) are
    # recorded in the CHANGELOG entry of that date.

    # Feature 2: Buffer-Stock Consumption Model
    target_wealth_income_ratio_base: float = 4.0  # Base target ratio (modified by thriftiness)
    buffer_stock_save_penalty: float = 0.6  # Spend fraction penalty when below target ratio
    buffer_stock_spend_bonus: float = 1.3  # Spend fraction multiplier when above target ratio

    # Feature 3: Bounded Rationality (Awareness Pool)
    awareness_pool_initial_size: int = 7  # Firms seen per category before organic discovery expands the pool
    awareness_pool_max_size: int = 10  # Max firms per category in awareness pool after discovery growth
    switching_friction_housing: float = 0.15  # 15% utility advantage needed to switch housing firm
    switching_friction_food: float = 0.02  # 2% utility advantage needed to switch food firm
    switching_friction_services: float = 0.05  # 5% utility advantage for services
    # Remediation phase 6 (audit B32), default off = old behavior: seller
    # tie-break noise is hashed per (household, category, firm) within
    # +/- tie_break_scale instead of a +/-0.25 vector indexed by pool position,
    # and switching friction is a margin of |current utility| (additive), so it
    # does not invert for negative utilities.
    fix_seller_choice_noise: bool = False
    tie_break_scale: float = 1e-3
    # Remediation phase 6 (audit B10), on by default since the owner decision of
    # 2026-10-02 (False restores the old behavior): the batch consumption
    # planner uses category_weights as stored (already normalize(base *
    # preference)) instead of multiplying by the preferences a second time, so
    # budget shares scale with preference, not its square.
    fix_preference_applied_once: bool = True
    pool_refresh_interval: int = 4  # Refresh awareness pool every N ticks
    pool_refresh_drop_count: int = 1  # Number of lowest-utility firms to drop per refresh

    # Feature 4: Asymmetric Adaptive Expectations (Prospect Theory)
    price_alpha_up: float = 0.4  # Fast adjustment to price increases (loss aversion)
    price_alpha_down: float = 0.1  # Slow adjustment to price decreases

    # household_deposit_access_rate (0.90) was retired 2026-10-21 (households
    # 29a, folded into #54): no code read it. The accessible share of a deposit
    # is household_liquidity.DEPOSIT_ACCESS_SHARE (0.90), the one definition.

    # Safety Checks
    extreme_negative_cash_threshold: float = -1e6


@dataclass
class FirmBehaviorConfig:
    """Firm behavioral parameters."""

    # Production & Technology
    default_expected_sales: float = 100.0
    default_production_capacity: float = 200.0
    default_productivity_per_worker: float = 10.0
    default_units_per_worker: float = 20.0
    services_units_per_worker_range: Tuple[float, float] = (1.0, 7.0)

    # Diminishing Returns / Productivity
    production_scaling_exponent: float = 0.9  # Legacy exponent (deprecated)
    diminishing_returns_exponent: float = 0.82  # Unified exponent for capacity/productivity (0.80-0.85)
    min_base_productivity: float = 1.0
    min_target_workers: int = 1
    expected_skill_premium: float = 0.3  # Anticipated wage premium over offer
    min_skeleton_workers: int = 3
    minimum_wage_floor: float = 20.0
    min_labor_share: float = 0.5
    max_labor_share: float = 0.8
    burn_mode_grace_period: int = 15
    high_inventory_factor_small: float = 1.5
    high_inventory_factor_large: float = 2.5
    burn_mode_trigger_streak_small: int = 5
    burn_mode_trigger_streak_large: int = 15
    burn_mode_exit_streak: int = 2
    inventory_exit_epsilon: float = 5.0
    min_expected_sales: float = 10.0
    large_market_inventory_relief: float = 1.3
    large_market_burn_mode_buffer: int = 5
    burn_mode_relief_rate: int = 2
    burn_mode_staff_reduction_factor: float = 0.65
    burn_mode_idle_production_fraction: float = 0.05
    target_labor_share: float = 0.65
    margin_low: float = 0.05
    margin_high: float = 0.20
    target_firms_per_1000_households: int = 30
    max_new_firms_per_tick: int = 10
    large_market_household_threshold: int = 2000
    housing_private_saturation_multiplier: float = 3.0
    min_private_firms_per_competing_sector: int = 2  # floor for food + services; prevents monopoly in small sims

    # Pricing & Costs
    # True (default): a firm grosses its price up by its own last-week effective
    # profit-tax rate. False: the headline lever, as on main.
    price_on_effective_profit_tax: bool = True
    default_unit_cost: float = 5.0
    default_markup: float = 0.3
    default_price: float = 6.5
    default_min_price: float = 5.0

    # PID Pricing (NEW - Prompt 3)
    target_inventory_weeks: float = 2.0  # Target weeks of supply
    days_per_week: float = 7.0
    pid_pressure_decay: float = 0.7  # Integral decay
    pid_integral_gain: float = 0.1  # Integral coefficient
    pid_control_scaling: float = 0.05  # Overall gain
    pid_adjustment_min: float = 0.80  # Max -20% price change
    pid_adjustment_max: float = 1.20  # Max +20% price change
    pid_min_margin: float = 1.05  # 5% above cost minimum
    pid_safety_epsilon: float = 1e-3

    # R&D and Quality
    default_rd_spending_rate: float = 0.05  # 5% of revenue
    quality_improvement_per_rd_dollar: float = 0.0002  # Slowed down 50x (was 0.01)
    quality_decay_rate: float = 0.0  # Quality decay removed
    quality_research_model: str = "instant"
    quality_min: float = 0.0
    quality_max: float = 10.0

    # Adjustment Rates
    sales_expectation_alpha: float = 0.3
    price_adjustment_rate: float = 0.05
    wage_adjustment_rate: float = 0.1
    target_inventory_multiplier: float = 1.5

    # Lost-sales expectation controls. Lost sales are a real demand signal,
    # but noisy and capacity-constrained.
    lost_sales_expectation_weight: float = 0.65
    lost_sales_sustained_weight: float = 0.80
    lost_sales_sustained_ticks: int = 3
    lost_sales_completed_sales_cap: float = 1.50
    lost_sales_near_term_capacity_cap: float = 1.25

    # Expected-sales growth/decay controls. Prevent stockout feedback from
    # compounding expectations indefinitely.
    expected_sales_rising_alpha: float = 0.55
    expected_sales_growth_cap_per_tick: float = 1.25
    expected_sales_stockout_growth_cap_per_tick: float = 1.60
    expected_sales_sustained_stockout_growth_cap_per_tick: float = 2.00
    expected_sales_decay_floor_per_tick: float = 0.70

    # Market-size sanity caps. These scale with population, so they bound
    # impossible interpretations without injecting fake demand.
    expected_sales_observed_ratio_cap: float = 5.0
    expected_sales_market_cap_buffer: float = 1.50
    food_expected_units_per_household_cap: float = 8.0
    services_expected_units_per_household_cap: float = 4.0
    generic_expected_units_per_household_cap: float = 8.0

    # Adaptive hiring throughput, used only when demand is validated.
    adaptive_hiring_enabled: bool = True
    adaptive_hire_growth_fraction: float = 0.12
    adaptive_stockout_hire_growth_fraction: float = 0.20
    adaptive_hire_abs_cap: int = 12
    adaptive_stockout_min_hires: int = 4
    adaptive_hiring_min_cash_runway_ticks: float = 3.0

    # Wage-clearing response when planned vacancies fail because reservations
    # exceed offers.
    reservation_gap_raise_pass_through: float = 0.50
    reservation_gap_min_reject_count: int = 2
    reservation_gap_demand_sellthrough_floor: float = 0.80
    reservation_gap_inventory_weeks_ceiling: float = 2.0
    reservation_gap_max_wage_increase_per_tick: float = 1.25

    # Working-capital diagnostics and bridge credit.
    working_capital_enabled: bool = True
    working_capital_unemployment_trigger: float = 0.20
    working_capital_base_budget_per_tick: float = 15_000.0
    working_capital_budget_per_unemployment_rate: float = 70_000.0
    working_capital_max_budget_per_tick: float = 50_000.0
    working_capital_max_loan_per_firm: float = 12_000.0
    working_capital_min_lost_sales_units: float = 5.0
    working_capital_min_expected_gap_units: float = 10.0
    working_capital_min_sell_through: float = 0.65
    working_capital_max_inventory_weeks: float = 3.0
    working_capital_min_profit_margin: float = -0.10
    working_capital_min_mrpl_margin: float = 0.08
    working_capital_min_net_gain_per_tick: float = 25.0
    working_capital_debt_service_coverage: float = 1.25
    working_capital_term_ticks: int = 52
    working_capital_govt_rate: float = 0.02
    working_capital_spread: float = 0.03
    working_capital_support_ticks: int = 8
    working_capital_hire_fraction: float = 0.15
    working_capital_hire_abs_cap: int = 8
    working_capital_requires_existing_funding_capacity: bool = True

    # Survival-mode turnaround hiring. Disabled unless later credit-backed.
    survival_turnaround_enabled: bool = True
    survival_turnaround_min_lost_sales_units: float = 5.0
    survival_turnaround_min_sell_through: float = 0.70
    survival_turnaround_max_inventory_weeks: float = 2.5
    survival_turnaround_min_profit_margin: float = -0.05
    survival_turnaround_hire_abs_cap: int = 4

    # Hiring/Firing Constraints
    default_max_hires_per_tick: int = 2
    default_max_fires_per_tick: int = 2

    # Production Planning
    housing_saturation_threshold: float = 0.2  # 20% of households
    small_positive_production_floor: float = 10.0

    # Wage Planning
    hiring_success_threshold: float = 1.0
    successful_hiring_wage_reduction: float = 0.05
    no_pressure_wage_drift: float = 0.02
    minimum_wage: float = 1.0

    # Wage Stabilization (prevent explosive wage growth)
    max_wage_increase_per_tick: float = 1.15  # Max +15% per tick
    max_wage_decrease_per_tick: float = 0.85  # Max -15% per tick
    # Remediation phase 6 (audit B12), on by default since the owner decision of
    # 2026-10-02 (False restores the old behavior): a distress wage cut in
    # adjust_wages_to_revenue_ratio also caps the same tick's planned wage
    # offer, and the next tick's labor-outcome ratchet does not lift those
    # workers back to the offer.
    fix_distress_wage_cut_persists: bool = True
    unemployment_damping_min: float = 0.3  # Minimum damping factor at high unemployment
    unemployment_damping_rate: float = 0.8  # How much unemployment reduces wage pressure

    # Dividend Distribution
    # owners_take_spare_cash (income_first only; off: owners only ever share this week's profit).
    #   Each week every owner takes home a small part of their share of the cash
    #   the business does not need. The business first keeps a cushion of weeks of
    #   its own costs and loan payments, longer for cautious owners (low
    #   risk_tolerance), and never less than owner_cushion_min, plus what a
    #   research project still has to be paid. Clinics are left out.
    owners_take_spare_cash: bool = True
    owner_cushion_weeks_range: Tuple[float, float] = (8.0, 28.0)  # boldest owner, most cautious owner
    owner_cushion_min: float = 10000.0  # about what a shop opens with
    owner_cost_memory: float = 0.95  # after a quiet week the costs owners plan for fall at most 5%
    owner_draw_rate: float = 0.05  # part of the spare cash taken each week
    owner_draw_rate_short: float = 0.10  # the same for an owner with less saved than they want

    # owners_choose_staff (income_first only; off: the most skilled applicant is
    #   hired, Food headcount follows each week's target, and cuts start from
    #   the top of the staff list). Private Food and Services shops only.
    #   Hiring goes by best value for the pay, and the weakest fit goes first,
    #   with years at the shop counting in a person's favor. A Food shop keeps
    #   staff it does not need until they have cost about what replacing them
    #   would, and hires once it has been short for a few weeks. Losing sales or
    #   selling out means hiring at once, and money trouble (a negative average
    #   margin or little cash) means cutting at once.
    owners_choose_staff: bool = True

    # food_staff_raise_capacity (experiment, off by default; off: skill, experience,
    #   wellbeing and infrastructure speed up a Food shop's planned output, which is
    #   then capped at what the same number of basic workers could make). On: they
    #   raise that cap, and the shop uses last week's figure for its own staff when
    #   it decides on output, hiring, prices and equipment.
    # food_staff_usual_output is what usual staff make against basic workers. Output
    #   is measured against it, so at the usual figure a shop makes what basic
    #   workers would, and only better or worse staff and infrastructure move it.
    food_staff_raise_capacity: bool = False
    food_staff_usual_output: float = 1.0

    # shops_remember_refusals (experiment, income_first only, off by default; off: a
    #   Food shop cuts its offer by up to 15% in any week with unemployment above
    #   nairu_threshold, and public employers never raise theirs). On, after
    #   warm-up: a shop that was refused last week, or took someone on, does not
    #   cut its offer this week, and public employers and the landlord go halfway
    #   to what people asked for, as private shops do, up to their usual ceiling.
    shops_remember_refusals: bool = False
    applicant_misjudgement: float = 0.10  # a stranger looks up to this much better or worse than they are
    loyalty_per_year: float = 0.05  # how much better each year at the shop makes someone look
    loyalty_max: float = 0.25
    replacement_cost_weeks: int = 8  # weekly pay it costs to replace someone (about 16% of a year's pay)
    short_staffed_weeks: int = 2

    # Owners with a character (income_first only). Private Food and Services
    #   shops only; everywhere else the aggressive, moderate or conservative
    #   label sets how a shop is run and how productive its Food staff are.
    #   - Each owner draws ambition, caution, patience and care for staff
    #     separately, and Food productivity apart from all four. The ranges
    #     below keep the averages the labels gave.
    #   - owner_profit_goal_range is the share of sales an owner wants left after
    #     every cost: the most ambitious first, the most contented last. At the
    #     goal a Food owner stops raising prices, and cuts them while there is
    #     food left to sell and cash to spare. Well under it, they try a higher
    #     price. A Services owner builds the goal into the price.
    owner_risk_tolerance_range: Tuple[float, float] = (0.10, 0.95)  # most cautious, boldest
    owner_price_step_range: Tuple[float, float] = (0.01, 0.11)  # most patient, most hasty
    owner_weekly_staff_change_range: Tuple[int, int] = (1, 3)  # hires by ambition, layoffs by how little they care
    owner_food_units_per_worker_range: Tuple[float, float] = (16.0, 26.4)
    owner_profit_goal_range: Tuple[float, float] = (0.04, 0.14)  # US restaurants keep about 9%, grocers less
    owner_profit_slack: float = 0.03  # how far from the goal profit has to be before the price moves
    owner_profit_memory: float = 0.10  # weight of the newest week in the owner's view of profit
    owner_price_hold_weeks: int = 13  # weeks a Food price stays on the shelf before the owner may change it
    owner_clearance_weeks: int = 4  # the same before a cut to clear a pile of unsold food
    owner_price_worth_changing: float = 0.08  # smallest change worth new tags; the usual one in US shops is 8.5%
    owner_price_change_most: float = 0.15  # largest change at once
    owner_new_shop_weeks: int = 26  # a new shop tries prices freely until it knows its customers
    owner_staff_hold_weeks_range: Tuple[int, int] = (4, 12)  # by patience and care together
    owner_hire_wait_weeks_range: Tuple[int, int] = (1, 3)  # by caution
    owner_space_growth_range: Tuple[float, float] = (0.10, 0.20)  # by ambition
    owner_raise_range: Tuple[float, float] = (0.01, 0.05)  # yearly raise by care

    # What owners learn about people (income_first only; needs owners_choose_staff). Owners
    #   judge applicants better the more people they have hired, and Food owners
    #   learn what experience really adds in their own shop.
    owner_eye_hires: float = 20.0  # hires after which first impressions are half as far off
    owner_eye_floor: float = 0.25  # the best eye still misjudges by this part of applicant_misjudgement
    owner_lesson_speed_range: Tuple[float, float] = (0.02, 0.10)  # weight of the newest week: most patient, most hasty
    owner_experience_floor: float = 0.5  # credit every owner gives for years in the trade, whatever they have seen

    # What owners learn about their trade (income_first only). Owners
    #   grow careful after a near miss, take back a price rise that cost them
    #   customers, and look at their rivals a few times a year.
    owner_setback_caution: float = 0.5  # share of the way to most careful that a fresh setback takes an owner
    owner_setback_weeks: float = 52.0  # a setback loses 1/52 of its weight a week once the danger is over
    owner_price_rise_noticed: float = 0.02  # a price this much above the last settled one is put on trial
    owner_price_trial_weeks_range: Tuple[int, int] = (4, 8)  # weeks of sales before judging it: most hasty, most patient
    owner_takings_slack: float = 0.03  # a smaller fall in weekly takings is taken for chance
    owner_no_raise_weeks: int = 13  # weeks without a new rise after one that backfired
    owner_look_weeks_range: Tuple[int, int] = (13, 26)  # between looks at the other shops: most hasty, most patient
    owner_sales_change_noticed: float = 0.05  # change in own sales between two looks that counts
    owner_similar_quality: float = 1.0  # quality points within which another shop is as good
    owner_goal_step: float = 0.01  # share of sales the profit goal moves by at one look
    owner_goal_most_given_up: float = 0.05  # never further below the goal they opened with
    owner_goal_lowest: float = 0.03  # and never below this

    # The public grocer steps back (income_first only). The public starter shops staff
    #   for the orders they get, and the public grocer shrinks to a small
    #   fallback once private grocers sell most of the food.
    public_grocer_spare_staff: float = 1.15  # staff for this many times its usual weekly orders
    public_grocer_weekly_change: float = 0.25  # share of its staff it can let go, or add, in a week
    public_grocer_look_weeks: int = 8  # weeks of the town's food sales it goes by
    public_grocer_step_back_share: float = 0.50  # private shops' share of food sold at which it steps back
    public_grocer_return_share: float = 0.40  # and the share below which it comes back
    public_grocer_households_per_place: int = 200  # one place per this many households as a fallback, at least two

    # Founders (income_first only). A new shop is opened by someone
    #   who expects it to pay, with their own money in it, and they run it. An
    #   owner can also close a shop that keeps losing money.
    founder_experience_years: float = 5.0  # years in Food or Services that count: each one makes opening a shop likelier
    founder_optimism_range: Tuple[float, float] = (0.6, 1.4)  # a person's guess at sales, against a fair one
    founder_stake_share: float = 0.10  # the founder's own part of a shop opened with a bank loan
    owner_lean_weeks_range: Tuple[int, int] = (13, 52)  # weeks in a row under an ordinary wage before closing, by patience
    owner_closes_after_weeks: int = 52  # nobody gives up in the shop's first year
    # Another shop (income_first only). Someone who already has a business and owner_cushion_min
    # to spare can open one more, on top of target_firms_per_1000_households. In the US 37% of
    # owners with staff still own the business they had before this one (Census, Annual Business
    # Survey 2023). The wait is chosen, not measured.
    second_shop_wait_weeks_range: Tuple[int, int] = (52, 156)  # weeks since they last opened or lost a shop, by ambition
    # Nobody opens another shop in a trade where theirs already sell this share of all units. Chosen,
    # a little under the 30% at which the US merger guidelines (2023) start to object.
    another_shop_share_limit: float = 0.25

    # Feature 1: Emergency Restructuring (Anti-Zombie Firm)
    survival_mode_runway_weeks: float = 2.0  # Trigger survival mode when cash < run_rate * this
    survival_mode_min_layoff_fraction: float = 0.0  # No floor on layoffs in survival mode

    # Feature 2: Scalable Hiring (Proportional MRPL Search)
    mrpl_search_fractions: tuple = (0.05, 0.10)  # Search ±5% and ±10% of current workforce

    # Feature 3: Two-Stage Inventory Defense
    inventory_stage1_threshold: float = 1.5  # Stage 1 (cut production) at inventory > this × target
    inventory_stage1_labor_cut: float = 0.07  # Cut labor by 7% in Stage 1
    inventory_stage2_threshold: float = 3.0  # Stage 2 (cut price) at inventory > this × target
    inventory_stage2_price_cut_min: float = 0.05  # Min price cut in Stage 2
    inventory_stage2_price_cut_max: float = 0.10  # Max price cut in Stage 2

    # Healthcare service mode (queue + capacity, no inventory goods)
    healthcare_capacity_per_worker_default: float = 2.2
    healthcare_backlog_horizon_ticks: float = 6.0
    healthcare_arrivals_ema_alpha: float = 0.2
    healthcare_downsize_idle_ticks: int = 12
    healthcare_baseline_min_workers: int = 2
    healthcare_max_hires_per_tick: int = 6
    healthcare_price_pressure_target: float = 1.0
    healthcare_price_increase_rate: float = 0.06
    healthcare_price_decrease_rate: float = 0.03
    healthcare_price_ceiling_multiplier: float = 6.0
    healthcare_target_profit_margin: float = 0.15
    # Experimental opt-in: the visit price
    # spreads the doctors' wage bill over expected visits (smoothed requests,
    # capped at the visit slots) instead of every slot, moves at most 15% a week,
    # warmup prices visit slots instead of goods units, and Healthcare buys no
    # capital. Default off: the evidence panel found worse household access and
    # wellbeing with it on. Healthcare R&D is removed independently of this flag.
    fix_healthcare_price_covers_payroll: bool = False
    healthcare_staff_population_ratio: float = 0.02   # 2% of households are doctors (economy-wide)
    healthcare_training_enrollment_interval_ticks: int = 52
    healthcare_training_enrollment_interval_after_cap_ticks: int = 104
    healthcare_training_fast_track_cap: int = 10
    # Keep healthcare provider count intentionally sparse so queue/backlog dynamics stay meaningful.
    healthcare_households_per_firm_target: int = 800

    # Fix 21: Capital Stock (two-factor Cobb-Douglas production)
    initial_firm_capital: float = 15.0        # Starting capital units per firm
    capital_depreciation_rate: float = 0.01   # 1% per tick (~70-tick half-life)
    capital_cost_per_unit: float = 500.0      # $ per unit of capital
    alpha_k: float = 0.25                     # Capital share exponent
    alpha_n: float = 0.65                     # Labor share exponent

    # Long-term capital expansion loans (services + housing only).
    # Real-economy framing: SBA-style equipment / real-estate financing. Long
    # term so per-tick payment is small (does not crush operating cash flow),
    # low interest because bank is putting excess reserves to work. Services
    # use the loan to lift production_capacity_units (more workers fit, more
    # output). Housing use the loan to add max_rental_units (construction)
    # which then requires proportionally more property managers.
    long_term_capital_loans_enabled: bool = True
    long_term_capital_term_ticks: int = 520           # ~10 years
    long_term_capital_annual_rate: float = 0.025      # 2.5% baseline
    long_term_capital_min_amount: float = 5_000.0
    long_term_capital_max_amount: float = 25_000.0
    # Economy-wide unemployment at or above which the loan is offered. Since
    # 2026-10-02 read only for Housing and for Services on the payment arms;
    # legacy Services use the firm-level demand trigger below.
    long_term_capital_unemployment_trigger: float = 0.10
    # Legacy Services: offered only to a slot-bound firm whose unmet demand over
    # the last five weeks (service_unmet_demand_window) is at least this share of
    # its output over the same weeks (owner decision 2026-10-02).
    services_expansion_min_excess_demand_ratio: float = 0.25
    long_term_capital_cooldown_ticks: int = 26        # 6-month cooldown per firm
    services_capacity_cost_per_unit: float = 500.0    # services: $500 per capacity unit
    housing_rental_unit_construction_cost: float = 2_000.0  # housing: $2k per unit
    housing_units_per_property_manager: int = 20       # 1 PM per 20 rental units

    # Feature 4: Pro-Cyclical R&D Strategy
    rd_base_rate: float = 0.05  # Base R&D spending as fraction of revenue
    rd_max_rate: float = 0.10  # Maximum R&D spending rate at high margins
    rd_margin_scaling: float = 0.5  # How much margin boosts R&D above base

    # Per-firm randomized ranges for behavioral traits (sampled once at init)
    sales_expectation_alpha_range: Tuple[float, float] = (0.20, 0.40)
    target_inventory_multiplier_range: Tuple[float, float] = (1.2, 1.8)
    target_inventory_weeks_range: Tuple[float, float] = (1.5, 3.0)
    min_price_range: Tuple[float, float] = (3.0, 6.0)
    quality_improvement_per_rd_dollar_range: Tuple[float, float] = (0.0001, 0.0004)
    markup_range: Tuple[float, float] = (0.20, 0.40)
    unit_cost_range: Tuple[float, float] = (4.0, 6.5)

    # Personality trait ranges (sampled once per firm at initialization)
    aggressive_investment_propensity_range: Tuple[float, float] = (0.12, 0.18)
    aggressive_risk_tolerance_range: Tuple[float, float] = (0.82, 0.95)
    aggressive_price_adjustment_range: Tuple[float, float] = (0.08, 0.12)
    aggressive_wage_adjustment_range: Tuple[float, float] = (0.12, 0.18)
    aggressive_rd_spending_range: Tuple[float, float] = (0.06, 0.10)
    aggressive_max_hires_range: Tuple[int, int] = (3, 3)
    aggressive_max_fires_range: Tuple[int, int] = (3, 3)
    aggressive_units_per_worker_range: Tuple[float, float] = (16.0, 20.0)

    conservative_investment_propensity_range: Tuple[float, float] = (0.01, 0.04)
    conservative_risk_tolerance_range: Tuple[float, float] = (0.10, 0.30)
    conservative_price_adjustment_range: Tuple[float, float] = (0.01, 0.04)
    conservative_wage_adjustment_range: Tuple[float, float] = (0.04, 0.07)
    conservative_rd_spending_range: Tuple[float, float] = (0.01, 0.04)
    conservative_max_hires_range: Tuple[int, int] = (1, 1)
    conservative_max_fires_range: Tuple[int, int] = (1, 1)
    conservative_units_per_worker_range: Tuple[float, float] = (23.0, 27.0)

    moderate_investment_propensity_range: Tuple[float, float] = (0.04, 0.07)
    moderate_risk_tolerance_range: Tuple[float, float] = (0.40, 0.60)
    moderate_price_adjustment_range: Tuple[float, float] = (0.04, 0.07)
    moderate_wage_adjustment_range: Tuple[float, float] = (0.08, 0.12)
    moderate_rd_spending_range: Tuple[float, float] = (0.04, 0.07)
    moderate_max_hires_range: Tuple[int, int] = (2, 2)
    moderate_max_fires_range: Tuple[int, int] = (2, 2)
    moderate_units_per_worker_range: Tuple[float, float] = (19.0, 22.0)

    # Housing mortgage underwriting (DSCR/LTV amortizing loan system)
    housing_loan_term_ticks: int = 1040        # 20 years × 52 ticks/year
    housing_min_dscr: float = 1.20             # Minimum debt-service coverage ratio
    housing_max_ltv: float = 0.80              # Maximum loan-to-value ratio
    housing_vacancy_buffer: float = 0.95       # Revenue projection conservatism factor
    housing_max_build_per_tick: int = 2        # Max units built per tick via loan
    housing_unit_market_value: float = 20_000.0  # Collateral value per rental unit
    # Annual property tax rate on a housing firm's assessed value (units x rent x 52),
    # set once the firm builds its first unit; building more units grows the base only.
    housing_property_tax_rate: float = 0.005
    # Land one Food shop uses, in the spaces the land tax counts (land_tax_all_businesses).
    # Homes and Services worker places count one space each; clinics pay nothing.
    food_shop_land_spaces: int = 20
    # Share of a random supply shock's deviation from 1.0 that fades each tick.
    supply_shock_decay_per_tick: float = 0.5

    # Phillips Curve wage algorithm
    nairu_threshold: float = 0.05       # Unemployment rate below which labor is scarce
    unemployment_ma_window: int = 4     # Ticks in short-term unemployment moving average


@dataclass
class GovernmentPolicyConfig:
    """Government policy parameters."""

    # Tax & Transfer Rates
    default_wage_tax_rate: float = 0.15
    default_profit_tax_rate: float = 0.20
    default_investment_tax_rate: float = 0.10  # Tax on R&D and capital investments
    # Every business but the clinic pays the government's land_tax lever, dollars per
    # space a week, in place of the landlord's property tax (income_first only).
    land_tax_all_businesses: bool = True
    default_unemployment_benefit: float = 15.0  # Reduced from 30.0 to incentivize work over welfare
    default_min_cash_threshold: float = 100.0
    default_transfer_budget: float = 10000.0

    # Wage Floor Policy (minimum wage tied to unemployment benefit)
    wage_floor_multiplier: float = 1.0  # Minimum wage = unemployment_benefit × 1.0 (reduced from 1.2)

    # Investment Budgets
    # Infrastructure and technology investment disabled — additional production
    # capacity just creates unsold stockpiles without demand-side support.
    infrastructure_investment_budget: float = 0.0
    technology_investment_budget: float = 0.0
    social_investment_budget: float = 750.0
    investment_reserve_threshold: float = 10000.0  # Don't invest below this

    # Economic Multipliers (Initial)
    initial_infrastructure_multiplier: float = 1.0
    initial_technology_multiplier: float = 1.0
    initial_social_multiplier: float = 1.0
    infra_multiplier_target: float = 1.5
    social_multiplier_target: float = 1.5
    infra_multiplier_hard_cap: float = 2.0
    social_multiplier_hard_cap: float = 2.0
    investment_speed: float = 0.02
    unemployment_cutoff_for_investment: float = 0.3
    emergency_loan_trigger: float = 0.08
    emergency_loan_amount: float = 75000.0
    emergency_loan_cash_threshold: float = 40000.0
    emergency_loan_interest: float = 0.01
    emergency_loan_fraction_of_cash: float = 0.05
    emergency_loan_term_years: float = 2.0
    emergency_loan_required_headcount_multiplier: float = 1.3
    emergency_loan_min_headcount: int = 12
    emergency_loan_enforcement_ticks: int = 26
    emergency_loan_penalty_reclaim_fraction: float = 1.0
    public_works_unemployment_threshold: float = 0.25
    public_works_job_fraction: float = 0.2
    public_works_wage: float = 45.0
    public_works_price: float = 1.0

    # Investment Effects
    infrastructure_gain_divisor: float = 1000.0  # $1000 → 0.5% productivity
    infrastructure_gain_rate: float = 0.005
    technology_gain_divisor: float = 500.0  # $500 → 0.5% quality
    technology_gain_rate: float = 0.005
    technology_max_multiplier: float = 1.05  # Cap at 5% improvement
    social_gain_divisor: float = 15000.0
    social_gain_rate: float = 0.005
    social_program_health_scaling: float = 1.0
    healthcare_visit_subsidy_share: float = 0.0

    # Policy Adjustment - Unemployment Thresholds
    high_unemployment_threshold: float = 0.15  # 15%
    low_unemployment_threshold: float = 0.03  # 3%
    high_unemployment_benefit_max: float = 50.0
    high_unemployment_transfer_max: float = 20000.0
    high_unemployment_benefit_increase: float = 1.05
    high_unemployment_transfer_increase: float = 1.1
    low_unemployment_benefit_min: float = 20.0
    low_unemployment_benefit_decrease: float = 0.98

    # Policy Adjustment - Deficit Thresholds
    large_deficit_threshold: float = -10000.0
    large_surplus_threshold: float = 50000.0
    deficit_wage_tax_max: float = 0.30
    deficit_profit_tax_max: float = 0.35
    deficit_tax_increase: float = 1.02
    surplus_wage_tax_min: float = 0.05
    surplus_profit_tax_min: float = 0.10
    surplus_tax_decrease: float = 0.98

    # Policy Adjustment - Counter-Cyclical Transfers
    recession_unemployment_threshold: float = 0.10
    recession_transfer_max: float = 30000.0
    recession_transfer_increase: float = 1.05
    boom_unemployment_threshold: float = 0.05
    boom_cash_threshold: float = 20000.0
    boom_transfer_min: float = 5000.0
    boom_transfer_decrease: float = 0.98

    # Working-capital backstop diagnostics. This is not deficit financing.
    auto_working_capital_backstop: bool = True
    working_capital_backstop_reserve_floor: float = 5_000.0

    # Recession guardrails; warning is observation-only, floor can be enforced later.
    recession_policy_floor_unemployment_threshold: float = 0.30
    recession_policy_warning_unemployment_threshold: float = 0.20

    # Labor-force accounting.
    count_cannot_work_as_unemployed: bool = False

    # Off until diagnostics show health is the blocker.
    health_recovery_stabilizer_enabled: bool = False

    # Soft price stabilization. These cap upward movement only; they are not
    # hard price ceilings and never force below current cost/minimum floors.
    price_stabilization_soft_max_increase: float = 1.03
    price_stabilization_strict_max_increase: float = 1.01
    rent_stabilization_soft_max_increase: float = 1.02
    rent_stabilization_strict_max_increase: float = 1.005

    # Profit-tax schedule. "progressive" (default): UK-style small and main
    # rates with marginal relief, ranked by taxable profit. "flat": every
    # profitable firm pays profit_tax_rate (the comparison folded in from #49).
    # "legacy_cash_rank": main's cash-ranked bands, so this value with
    # firms.price_on_effective_profit_tax False reproduces main. Read each tick.
    profit_tax_style: str = "progressive"

    # Public debt held by the bank (round 1 G1). True (default): when the
    # treasury ends its spending with negative cash, it borrows from the bank,
    # up to the bank's lendable cash (reserves above the reserve requirement),
    # pays weekly interest on what it owes, and repays from cash above its
    # working balance. Whatever the bank cannot lend stays as negative treasury
    # cash. False: no new borrowing, identical to main. Debt already owed when
    # the flag is turned off mid-run keeps paying interest and is repaid from
    # surplus; it is never frozen or forgiven.
    public_debt_enabled: bool = True
    # How much the treasury borrows once it is short:
    # "buffer" (default): borrow back up to the working balance
    # (public_debt_cash_buffer_weeks of spending), as the US Treasury's
    # one-week cash policy does, so cash-limited programs next week see that
    # balance. "zero" remains valid: borrow only the shortfall, back to $0 of
    # cash. Under "zero", cash-gated programs spend $0 while borrowing.
    public_debt_borrow_target: str = "buffer"
    # Risk premium on public debt, added to the bank's current lending rate,
    # per unit of annualized debt/GDP (0.035 = 3.5 basis points per percentage
    # point). Midpoint of Laubach (2009, JEEA 7(4):858-885): a 1 pp rise in
    # projected debt/GDP raises long-term yields 3-4 bp. Range >= 0.
    public_debt_risk_premium: float = 0.035
    # Working balance the treasury keeps before repaying debt, in weeks of its
    # own spending (last tick's outlays). US Treasury policy since May 2015 is
    # a cash balance that covers one week of outflows (Treasury Quarterly
    # Refunding Statement, 6 May 2015). Adaptive: it follows spending. Range >= 0.
    public_debt_cash_buffer_weeks: float = 1.0


@dataclass
class LaborMarketConfig:
    """Labor market matching parameters."""

    # Wage Percentile Caching
    wage_percentile_cache_interval: int = 5  # Refresh every 5 ticks
    wage_percentile_low: int = 25
    wage_percentile_mid: int = 50
    wage_percentile_high: int = 75

    # Skill-Based Wage Anchoring
    low_skill_threshold: float = 0.4
    high_skill_threshold: float = 0.7

    # Experience & Skill Premiums
    max_skill_premium: float = 0.5  # 50% max for skills
    max_experience_premium: float = 0.5  # 50% max for experience
    experience_premium_per_year: float = 0.05  # 5% per year

    # Production Experience Bonuses
    max_skill_bonus: float = 0.25  # 25% productivity from skills
    experience_bonus_per_year: float = 0.05  # 5% per year

    # Regulatory
    minimum_wage_floor: float = 20.0

    # Remediation phase 6 (audit B13/B14), on by default since the owner
    # decision of 2026-09-29: job switchers open at most
    # switcher_vacancy_cap_per_firm synthetic vacancies per idle private firm
    # without planned layoffs, filled only by switchers, never by a worker's
    # own employer; a laid-off switcher is not put back. False restores the
    # old behavior (one vacancy per switcher at every idle private firm,
    # written into its plan and filled from the whole candidate pool).
    fix_switcher_vacancies: bool = True
    switcher_vacancy_cap_per_firm: int = 1

    # Housing Market
    rent_affordability_share: float = 0.30  # Max share of income for rent
    rent_floor: float = 50.0  # Kept for backward compatibility — not used in equilibrium logic
    rent_floor_absolute_min: float = 10.0  # Hard floor; dynamic floor = p25_wage * rent_affordability_share
    rent_increase_high_occupancy: float = 1.02  # Rent change when >95% occupied
    rent_increase_good_occupancy: float = 1.01  # Rent change when 80-95% occupied
    rent_decrease_moderate_vacancy: float = 0.98  # Rent change when 50-70% occupied
    rent_decrease_high_vacancy: float = 0.95  # Rent change when <50% occupied
    occupancy_high_threshold: float = 0.95
    occupancy_good_threshold: float = 0.80
    occupancy_moderate_threshold: float = 0.70
    occupancy_low_threshold: float = 0.50
    rent_shortage_multiplier: float = 1.05  # Extra increase during housing shortage
    rent_shortage_interval_ticks: int = 13  # How often shortage premium applies
    # Legacy payment path only (payment_sequence="legacy"). True (default):
    # every tick an existing tenant owes the landlord's current posted rent
    # (firm.price), so rent follows the Housing firm's pricing rule (wage bill
    # + debt service + 10% margin, at most +15%/tick, floored at the firm's
    # min_price; FirmAgent.plan_pricing) and any cap applied to that price.
    # False: the tenant keeps the rent written at signing forever (behavior
    # before the 2026-10-16 bug fix); kept only for before/after runs. The
    # named payment arms renew on their own 52-week term
    # (payment_lease_term_ticks) and ignore this key.
    rent_tracks_posted_price: bool = True
    # Legacy payment path only. True (default): rent collected in the housing
    # phase counts as the Housing firm's revenue for this tick's profit tax,
    # last_revenue, net_profit and dividend check, as the named payment arms
    # already do (PaymentBook.rent_receipts). The cash itself moves once, in
    # the housing phase; settlement does not credit it again. False: rent
    # reaches cash only and the firm's profit reads as minus its wage bill
    # (behavior before the 2026-10-16 bug fix); kept for before/after runs.
    rent_booked_as_revenue: bool = True


@dataclass
class MarketMechanicsConfig:
    """Market clearing and pricing mechanisms."""

    # Price Ceiling Tax
    price_ceiling: float = 50.0
    price_ceiling_tax_rate: float = 0.25  # 25% on excess revenue

    # Firm Exit/Entry
    bankruptcy_threshold: float = -1000.0
    zero_cash_max_streak: int = 12  # Ticks at zero/negative cash before exit
    # Legacy payment path only (payment_sequence="legacy"). True (default): a
    # firm that exits with negative cash has that balance paid before it is
    # removed (Economy._settle_legacy_exit_deficit): a PublicWorks firm's by
    # the treasury, which capitalized it; a private firm's by its lenders in proportion to what each is
    # owed, the bank no further than its cash above required reserves, the
    # treasury the rest. False: the negative balance leaves with the firm,
    # creating that much money (behavior before the 2026-10-22 fix); kept for
    # before/after runs. Which firms exit, and when, is the same either way.
    # The named payment arms settle exits their own way and ignore this key.
    settle_legacy_exit_deficit: bool = True
    max_private_competitors: int = 5
    new_firm_demand_threshold: float = 1000.0  # Min household cash

    # New Firm Initialization
    new_firm_initial_cash: float = 2000.0
    new_firm_initial_inventory: float = 25.0
    new_firm_initial_wage: float = 35.0
    new_firm_initial_price: float = 8.0
    new_firm_initial_expected_sales: float = 20.0
    new_firm_initial_capacity: float = 200.0
    new_firm_initial_productivity: float = 8.0
    new_firm_initial_units_per_worker: float = 15.0


@dataclass
class DebugConfig:
    """Debug and anomaly detection settings."""

    # H4: Household income anomaly detection
    large_household_net_change: float = 10000.0  # Flag cash changes above this threshold
    enable_income_tracking: bool = True  # Track wage/transfer/dividend breakdown
    log_large_changes: bool = False  # Log anomalous household income changes


@dataclass
class SimulationModeConfig:
    """Feature toggles for experimentation."""
    stabilization_enabled: bool = True
    household_stabilizers: bool = True
    firm_stabilizers: bool = True
    government_stabilizers: bool = True


@dataclass
class LLMConfig:
    """LLM integration settings for AI-driven agents."""

    # Provider selection
    provider: str = "lmstudio"  # "ollama" | "lmstudio" | "openrouter" | "groq"
    ollama_base_url: str = "http://localhost:11434"
    # Any OpenAI-compatible local chat server, including LM Studio or llama.cpp.
    lmstudio_base_url: str = "http://127.0.0.1:8080"

    # Model selection per role
    government_model: str = "microsoft/phi-4-mini-reasoning"
    rag_model: str = "microsoft/phi-4-mini-reasoning"
    agent_model: str = "microsoft/phi-4-mini-reasoning"
    openrouter_model: str = "nvidia/nemotron-nano-9b-v2:free"
    groq_model: str = "llama-3.3-70b-versatile"

    # Government LLM agent
    enable_llm_government: bool = False  # opt-in, simulation works without
    government_start_tick: int = 15
    government_start_after_warmup_ticks: int = 5
    government_decision_interval: int = 26
    government_temperature: float = 0.1
    government_top_p: float = 0.8
    government_max_tokens: int = 1200
    government_philosophy: str = "capitalist"  # system prompt flavor
    government_history_window: int = 6  # recent decision cycles shown to the model
    government_impact_horizon: int = 26  # ticks used to evaluate post-policy changes
    government_rolling_windows_ticks: Tuple[int, ...] = (13, 26, 52)

    # Future: LLM-controlled household/firm agents
    enable_llm_agents: bool = False


@dataclass
class SimulationConfig:
    """Master configuration for the entire simulation."""

    payment_sequence: str = "legacy"
    payment_care_mode: str = "patient_pay"
    payment_assistance: str = "reserve"
    payment_care_request_slope: float = 0.5
    payment_lease_term_ticks: int = 52
    payment_renewal_soft_cap: float = 0.05
    payment_renewal_strict_cap: float = 0.02
    payment_construction_unit_cost: float = 1000.0
    payment_construction_project_cap: int = 4
    payment_construction_lag_ticks: int = 4
    payment_household_default_misses: int = 8
    payment_firm_default_misses: int = 8
    payment_default_cooldown_ticks: int = 26
    payment_annual_quote_shift: float = 0.0
    payment_benefit_wage_floor_multiplier: float = 1.5
    payment_bank_startup_loans_enabled: bool = True
    # A few families own the bank, rates cover cost and risk, and the town hall
    # guarantees part of a firm loan the bank would refuse instead of lending itself.
    payment_owned_bank_enabled: bool = True
    payment_loan_guarantee_share: float = 0.8
    payment_services_project_enabled: bool = False
    payment_food_credit_enabled: bool = False
    payment_services_project_cost: float = 1000.0
    payment_services_project_lag_ticks: int = 1
    payment_debt_service_share: float = 0.35

    # Sub-configurations
    time: TimeConfig = field(default_factory=TimeConfig)
    inflation: InflationConfig = field(default_factory=InflationConfig)
    households: HouseholdBehaviorConfig = field(default_factory=HouseholdBehaviorConfig)
    firms: FirmBehaviorConfig = field(default_factory=FirmBehaviorConfig)
    government: GovernmentPolicyConfig = field(default_factory=GovernmentPolicyConfig)
    labor_market: LaborMarketConfig = field(default_factory=LaborMarketConfig)
    market: MarketMechanicsConfig = field(default_factory=MarketMechanicsConfig)
    debug: DebugConfig = field(default_factory=DebugConfig)
    modes: SimulationModeConfig = field(default_factory=SimulationModeConfig)
    llm: LLMConfig = field(default_factory=LLMConfig)

    # Simulation Scale (Legacy - kept for backward compatibility)
    num_households: int = 10000
    num_firms: int = 100
    random_seed: int = 42
    baseline_prices: Dict[str, float] = field(default_factory=lambda: {
        "Food": 8.0,
        "Housing": 20.0,
        "Services": 10.0,
        "Healthcare": 15.0,
    })

    # Initial Distributions (Legacy)
    initial_cash_min: float = 1000.0
    initial_cash_max: float = 2000.0
    initial_skills_min: float = 0.1
    initial_skills_max: float = 0.9

    def __post_init__(self):
        """Validation and derived values."""
        if self.firms.quality_research_model not in {
            "instant", "scale_only", "project_outcome", "project_cost", "project_cash",
        }:
            raise ValueError("unsupported firm quality research model")
        if not isinstance(self.payment_bank_startup_loans_enabled, bool):
            raise ValueError("payment bank startup loans enabled must be a bool")
        if not isinstance(self.payment_owned_bank_enabled, bool):
            raise ValueError("payment owned bank enabled must be a bool")
        if not 0.0 <= self.payment_loan_guarantee_share <= 1.0:
            raise ValueError("payment loan guarantee share must be in [0, 1]")
        if self.payment_sequence not in {"legacy", "income_first", "income_late"}:
            raise ValueError("unsupported payment sequence")
        if not isinstance(self.payment_food_credit_enabled, bool):
            raise ValueError("grocery credit enabled must be a bool")
        if self.payment_food_credit_enabled and self.payment_sequence != "income_first":
            raise ValueError("grocery credit requires income_first")
        if self.payment_care_mode not in {"patient_pay", "covered"}:
            raise ValueError("unsupported payment care mode")
        if self.payment_assistance not in {"reserve", "care", "rent", "mixed"}:
            raise ValueError("unsupported payment assistance destination")
        if not 0.0 <= self.payment_care_request_slope <= 1.0:
            raise ValueError("payment care request slope must be in [0, 1]")
        if self.payment_lease_term_ticks <= 0:
            raise ValueError("lease term must be positive")
        if not 0.0 <= self.payment_renewal_strict_cap <= self.payment_renewal_soft_cap:
            raise ValueError("renewal caps must be ordered and nonnegative")
        if self.payment_construction_unit_cost <= 0.0 or self.payment_construction_project_cap <= 0 or self.payment_construction_lag_ticks < 0:
            raise ValueError("construction cost/cap must be positive and lag nonnegative")
        if self.payment_household_default_misses not in {4, 8, 12} or self.payment_firm_default_misses not in {4, 8, 12}:
            raise ValueError("payment default misses must be 4, 8 or 12")
        if self.payment_default_cooldown_ticks < 0 or not -0.05 <= self.payment_annual_quote_shift <= 0.05:
            raise ValueError("payment default cooldown/quote shift outside bounds")
        if self.payment_benefit_wage_floor_multiplier not in {0.0, 1.5}:
            raise ValueError("benefit wage floor multiplier must be 0 or 1.5")
        if self.payment_services_project_cost <= 0.0 or self.payment_services_project_lag_ticks < 1:
            raise ValueError("Services project needs positive cost and next-tick-or-later delivery")
        if not 0.0 < self.payment_debt_service_share <= 1.0:
            raise ValueError("payment debt service share must be in (0,1]")
        # Validate time parameters
        if self.time.ticks_per_year <= 0:
            raise ValueError("ticks_per_year must be positive")
        if self.time.warmup_ticks < 0:
            raise ValueError("warmup_ticks cannot be negative")

        if self.government.profit_tax_style not in {"progressive", "flat", "legacy_cash_rank"}:
            raise ValueError(
                "government.profit_tax_style must be 'progressive', 'flat', or "
                f"'legacy_cash_rank', got {self.government.profit_tax_style!r}"
            )
        if not isinstance(self.firms.price_on_effective_profit_tax, bool):
            raise ValueError("firms.price_on_effective_profit_tax must be a bool")

        # Validate the inflation model switch and review assumptions
        inflation = self.inflation
        if not isinstance(inflation.enabled, bool):
            raise ValueError("inflation.enabled must be a bool")
        weights = inflation.basket_weights
        if (not weights
                or any(k not in {"food", "housing", "services", "healthcare"} for k in weights)
                or any(not math.isfinite(float(v)) or v < 0 for v in weights.values())
                or sum(weights.values()) <= 0):
            raise ValueError("inflation.basket_weights must be finite, nonnegative and positive in total")
        if not 0.0 <= inflation.annual_wage_raise_cap <= 1.0:
            raise ValueError("inflation.annual_wage_raise_cap must be in [0, 1]")
        if not 0.0 <= inflation.distress_wage_cut < 1.0:
            raise ValueError("inflation.distress_wage_cut must be in [0, 1)")
        if inflation.distress_weeks < 1 or not inflation.payroll_reserve_weeks > 0:
            raise ValueError("inflation.distress_weeks must be >= 1 and payroll_reserve_weeks positive")

        for name in ("training_cost", "training_skill_gain"):
            value = float(getattr(self.households, name))
            if not math.isfinite(value) or value < 0.0:
                raise ValueError(f"households.{name} must be finite and nonnegative")

        # Validate bounds
        if not (0.0 <= self.households.min_savings_rate <= 1.0):
            raise ValueError("min_savings_rate must be in [0, 1]")
        if not (0.0 <= self.households.max_savings_rate <= 1.0):
            raise ValueError("max_savings_rate must be in [0, 1]")
        if self.households.min_savings_rate > self.households.max_savings_rate:
            raise ValueError("min_savings_rate must be <= max_savings_rate")

        # Validate elasticities (should be positive)
        if self.households.food_elasticity < 0:
            raise ValueError("food_elasticity must be non-negative")
        if self.households.services_elasticity < 0:
            raise ValueError("services_elasticity must be non-negative")
        gov = self.government
        if gov.public_debt_borrow_target not in {"zero", "buffer"}:
            raise ValueError("public_debt_borrow_target must be 'zero' or 'buffer'")
        for name in ("public_debt_risk_premium", "public_debt_cash_buffer_weeks"):
            value = getattr(gov, name)
            if not (math.isfinite(float(value)) and float(value) >= 0.0):
                raise ValueError(f"government.{name} must be finite and >= 0")
        if not (math.isfinite(self.households.tie_break_scale) and self.households.tie_break_scale >= 0.0):
            raise ValueError("tie_break_scale must be finite and non-negative")
        if self.labor_market.switcher_vacancy_cap_per_firm < 0:
            raise ValueError("switcher_vacancy_cap_per_firm must be non-negative")
        ratio = self.firms.services_expansion_min_excess_demand_ratio
        if not (math.isfinite(ratio) and ratio >= 0.0):
            raise ValueError("services_expansion_min_excess_demand_ratio must be finite and non-negative")

        # Skills dynamics (households skills PR)
        for name in ("skills_dynamics", "skills_weekly_learning"):
            if not isinstance(getattr(self.households, name), bool):
                raise ValueError(f"households.{name} must be a bool")
        loss = self.households.skill_loss_per_year_out_of_work
        if isinstance(loss, bool) or not isinstance(loss, (int, float)) or not (math.isfinite(loss) and 0.0 <= loss <= 1.0):
            raise ValueError("skill_loss_per_year_out_of_work must be finite with 0 <= a <= 1")
        lo, hi = self.households.skill_growth_rate_range
        if not (math.isfinite(lo) and math.isfinite(hi) and 0.0 <= lo <= hi <= 0.01):
            raise ValueError("skill_growth_rate_range must be finite with 0 <= lo <= hi <= 0.01")

        # Validate range tuples (low <= high)
        for name, (lo, hi) in [
            ("spending_tendency_range", self.households.spending_tendency_range),
            ("frugality_range", self.households.frugality_range),
            ("health_decay_low_range", self.households.health_decay_low_range),
            ("health_decay_mid_range", self.households.health_decay_mid_range),
            ("health_decay_high_range", self.households.health_decay_high_range),
        ]:
            if lo > hi:
                raise ValueError(f"{name} low ({lo}) must be <= high ({hi})")


_DEFAULT_CONFIG = SimulationConfig()
_ACTIVE_CONFIG: ContextVar[SimulationConfig] = ContextVar(
    "ecosim_active_config",
    default=_DEFAULT_CONFIG,
)
_ACTIVE_CONFIG_GET = _ACTIVE_CONFIG.get


def get_config() -> SimulationConfig:
    """Return the configuration owned by the current execution context."""
    return _ACTIVE_CONFIG_GET()


def clone_config(source: Optional[SimulationConfig] = None) -> SimulationConfig:
    """Create an independent configuration tree for one simulation session."""
    return copy.deepcopy(source or _ACTIVE_CONFIG_GET())


@contextmanager
def use_config(config: SimulationConfig) -> Iterator[SimulationConfig]:
    """Make *config* visible through ``CONFIG`` for the current context only."""
    token = _ACTIVE_CONFIG.set(config if config is not None else _DEFAULT_CONFIG)
    try:
        yield config
    finally:
        _ACTIVE_CONFIG.reset(token)


class _ContextLocalConfig:
    """Compatibility proxy for code that imports the historical ``CONFIG`` name.

    Command-line tools continue to use the process default. Server sessions set
    a context-local configuration, so existing simulation code reads the
    correct session without sharing mutable settings across clients.
    """

    __slots__ = ()

    def __getattribute__(self, name: str):
        if name == "__deepcopy__" or name == "__class__":
            return object.__getattribute__(self, name)
        return getattr(_ACTIVE_CONFIG_GET(), name)

    def __setattr__(self, name: str, value) -> None:
        setattr(_ACTIVE_CONFIG_GET(), name, value)

    def __delattr__(self, name: str) -> None:
        delattr(_ACTIVE_CONFIG_GET(), name)

    def __deepcopy__(self, memo):
        return copy.deepcopy(_ACTIVE_CONFIG_GET(), memo)

    def __repr__(self) -> str:
        return repr(_ACTIVE_CONFIG_GET())


CONFIG = _ContextLocalConfig()

# The historical runtime imports ``config`` from inside ``backend/`` while
# application entry points use ``backend.config``. Keep both names bound to
# one module so they cannot create separate default configuration objects.
if __name__ == "config":
    sys.modules.setdefault("backend.config", sys.modules[__name__])
elif __name__ == "backend.config":
    sys.modules.setdefault("config", sys.modules[__name__])
