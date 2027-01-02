"""
EcoSim Agent System

Defines the four core agent types for the economic simulation:
HouseholdAgent, FirmAgent, BankAgent, and GovernmentAgent. Each agent
encapsulates its own decision-making logic for labor, consumption,
production, pricing, credit, and fiscal policy.
"""

# Navigation Index
# - Imports and shared agent primitives: approx. lines 28-71
# - HouseholdAgent state and tick accounting: approx. lines 72-364
# - HouseholdAgent personality and market awareness: approx. lines 365-786
# - HouseholdAgent category purchase planning: approx. lines 787-1065
# - HouseholdAgent employment and consumption planning: approx. lines 1066-1592
# - HouseholdAgent healthcare demand and medical finance: approx. lines 1593-1876
# - HouseholdAgent outcomes, education, and wellbeing: approx. lines 1877-2293
# - FirmAgent state and serialization: approx. lines 2294-2640
# - FirmAgent configuration and production economics helpers: approx. lines 2641-3052
# - FirmAgent health diagnostics and labor-plan helpers: approx. lines 3053-3448
# - FirmAgent production and labor planning: approx. lines 3449-4270
# - FirmAgent investment, pricing, and wage planning: approx. lines 4271-4992
# - FirmAgent outcomes, expansion, and distributions: approx. lines 4993-5651
# - BankAgent credit, deposits, and telemetry: approx. lines 5652-6099
# - GovernmentAgent policy levers and fiscal planning: approx. lines 6100-7018

# -----------------------------------------------------------------------------
# Section: Imports and shared agent primitives
# -----------------------------------------------------------------------------
import math
import random
import statistics
import zlib
from collections import deque
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Callable, Dict, List, Optional

import numpy as np

from config import CONFIG, _ACTIVE_CONFIG, get_config
from firm_research import PROJECT_MODELS, RESEARCH_CATEGORIES, ResearchBudget, ResearchState
from household_banking import money_in_reach
from household_liquidity import accessible_liquidity

_get_active_config = _ACTIVE_CONFIG.get
from owned_bank import lending_rate, savings_rate
from owner_character import OwnerCharacter, short_staffed_weeks, staff_hold_weeks
from owner_trade_lessons import TradeMemory, highest_price
from price_tags import holds_price, note_tag, price_in_mind, tag_price
from starter_shops import PublicGrocer, plan_staff
from policy_schema import (
    LAND_TAX_DEFAULT, ORDERED_LEVERS as POLICY_ORDERED_LEVERS, SIMPLE_ENUM_LEVERS, TAX_LIMITS, VALID_LEVERS,
    normalize_food_credit_budget,
    FOOD_POLICY_LEVERS,
    normalize_food_policy,
)


from utils.category_utils import get_good_category

if TYPE_CHECKING:
    from economy import Economy


@dataclass(slots=True)
class LoanContract:
    """Amortizing mortgage contract for housing firm expansion."""

    principal_remaining: float
    pmt_per_tick: float
    ticks_remaining: int
    origination_tick_rate: float  # per-tick rate = annual_rate / 52
    missed_payments: int = 0
    claim_id: str = ""
    contract_version: int = 1
    last_missed_tick: Optional[int] = None
    first_due_tick: int = 0


@dataclass(frozen=True, slots=True)
class AwarenessMarketView:
    """Precomputed category data shared across household awareness refreshes."""

    firm_ids: tuple[int, ...]
    valid_firm_ids: frozenset[int]
    firm_lookup: Dict[int, Dict[str, float]]
    category_crc32: int = 0
    firm_quality_price: Dict[int, tuple[float, float]] = field(default_factory=dict)


def build_awareness_market_views(
    category_market_info: Dict[str, List[Dict[str, float]]]
) -> Dict[str, AwarenessMarketView]:
    views: Dict[str, AwarenessMarketView] = {}
    for category, all_firms in category_market_info.items():
        if not all_firms:
            continue
        firm_ids = tuple(int(f["firm_id"]) for f in all_firms if f.get("price", 0.0) > 0)
        if not firm_ids:
            continue
        category_key = category.lower()
        firm_lookup = {int(f["firm_id"]): f for f in all_firms}
        firm_quality_price = {
            fid: (float(f.get("quality", 0.0)), float(f.get("price", 0.0)))
            for fid, f in firm_lookup.items()
        }
        view = AwarenessMarketView(
            firm_ids=firm_ids,
            valid_firm_ids=frozenset(firm_ids),
            firm_lookup=firm_lookup,
            category_crc32=zlib.crc32(category_key.encode("utf-8")),
            firm_quality_price=firm_quality_price,
        )
        views[category] = view
        if category_key not in views:
            views[category_key] = view
    return views


class AgentMixin:
    """Shared behaviour for all agent types."""

    # Empty slots so that @dataclass(slots=True) on the agent classes takes
    # effect: without this, every instance still carries a __dict__.
    __slots__ = ()


# -----------------------------------------------------------------------------
# Section: HouseholdAgent state and tick accounting
# -----------------------------------------------------------------------------
@dataclass(slots=True)
class HouseholdAgent(AgentMixin):
    """
    Represents a household in the economic simulation.

    Households work for firms, consume goods, and form expectations
    about prices and wages. Behavior is deterministic when seeded.
    """

    # Identification and traits
    household_id: int
    skills_level: float  # 0.0 to 1.0, used in hiring
    age: int

    # Economic state
    cash_balance: float
    goods_inventory: Dict[str, float] = field(default_factory=dict)
    employer_id: Optional[int] = None
    wage: float = 0.0
    owns_housing: bool = False  # Track if household already owns housing
    renting_from_firm_id: Optional[int] = None  # Firm ID of housing provider (rental)
    monthly_rent: float = 0.0  # Current rent amount paid per tick
    rent_arrears: float = 0.0
    rent_notice_remaining: int = 0
    lease_renewal_tick: int = -1
    payment_care_due_retry: bool = False
    payment_care_accepted_quote: float = float("inf")
    payment_pre_policy_liquidity: float = float("inf")
    payment_care_episode_id: int = 0
    payment_care_due_tick: int = -1
    payment_care_planning_liquidity: float = 0.0
    stabilization_disabled: bool = False  # Experiment flag

    # H4: Income breakdown tracking (for debugging and anomaly detection)
    last_wage_income: float = 0.0
    last_transfer_income: float = 0.0
    last_dividend_income: float = 0.0
    last_other_income: float = 0.0
    last_week_payout: float = 0.0  # What its business, bank or clinic paid it last week; counts as pay at this week's shop
    last_consumption_spending: float = 0.0
    last_tick_cash_start: float = 0.0  # Cash at start of tick for change calculation
    last_tick_deposit_start: float = 0.0  # Bank deposit at the same moment, so wellbeing measures liquid wealth
    last_tick_ledger: Dict[str, float] = field(default_factory=dict)
    ledger_cash_start: float = 0.0
    # $ put into (-) or got back from (+) a business it owns this tick, apart from payouts. Also in the ledger's
    # "other"; written for the PEOPLE message only and read by no rule.
    last_business_money: float = 0.0
    last_dividend_firm_ids: List[int] = field(default_factory=list)
    owned_firm_ids: List[int] = field(default_factory=list)
    shop_changed_tick: int = 0  # Week this person last opened or lost a shop (second_shops.py)
    is_misc_beneficiary: bool = False
    education_active_this_tick: bool = False

    # Per-category purchase receipt — populated by economy after goods market clearing
    last_food_units: float = 0.0        # Units of food purchased this tick
    last_food_spend: float = 0.0        # $ spent on food this tick
    last_housing_units: float = 0.0     # Units of housing purchased this tick
    last_housing_spend: float = 0.0     # $ spent on housing this tick
    last_services_units: float = 0.0    # Units of services purchased this tick
    last_services_spend: float = 0.0    # $ spent on services this tick
    last_healthcare_units: float = 0.0  # Visits completed this tick
    last_healthcare_spend: float = 0.0  # $ paid out of pocket for healthcare this tick
    last_healthcare_provider_id: Optional[int] = None
    last_purchase_breakdown: Dict[str, Any] = field(default_factory=dict)  # good_name -> {units, spend}
    # Preferences and heuristics
    consumption_budget_share: Optional[float] = None  # Legacy field (overridden by savings_rate_target if set)
    good_weights: Dict[str, float] = field(default_factory=dict)  # DEPRECATED: use category_weights
    category_weights: Dict[str, float] = field(default_factory=dict)  # category -> share of budget
    savings_rate_target: Optional[float] = None  # long-run desired savings share [0,1]
    default_purchase_style: str = "value"
    purchase_styles: Dict[str, str] = field(default_factory=dict)  # category -> cheap/value/quality

    # Quality/price preferences
    quality_preference_weight: Optional[float] = None  # elasticity for quality in purchase decisions
    price_sensitivity: Optional[float] = None  # elasticity for price in purchase decisions

    # Experience tracking
    category_experience: Dict[str, int] = field(default_factory=dict)  # category -> ticks worked

    # Expectations and beliefs
    price_beliefs: Dict[str, float] = field(default_factory=dict)
    expected_wage: Optional[float] = None  # initial default wage expectation
    reservation_wage: Optional[float] = None  # minimum acceptable wage

    # Config / tuning parameters
    price_expectation_alpha: Optional[float] = None  # [0,1] for price smoothing
    wage_expectation_alpha: Optional[float] = None  # [0,1] for wage smoothing
    reservation_markup_over_benefit: Optional[float] = None  # reservation = benefit * markup
    default_price_level: float = 10.0  # fallback when no price history
    min_cash_for_aggressive_job_search: Optional[float] = None  # threshold for wage flexibility

    # Skill development
    skill_growth_rate: Optional[float] = None  # base skill improvement per tick when employed
    education_cost_per_skill_point: float = 1000.0  # cost to improve skill by 0.1
    last_skill_update_tick: int = 0  # Tick when skills were last increased (for rate limiting)
    employed_ticks_since_skill_update: int = 0  # Ticks worked since the last skill grant (B31)
    skill_floor: Optional[float] = None  # Week-1 skill; skills_dynamics never wears skill below it
    last_wage_update_tick: int = 0  # Tick when wage premiums were last increased (for rate limiting)

    # Wellbeing and performance factors
    happiness: Optional[float] = None  # 0-1 scale, affects productivity and consumption
    morale: Optional[float] = None  # 0-1 scale, affects work performance
    health: float = 1.0  # 0-1 scale, affects productivity and skill development
    unemployment_duration: int = 0  # consecutive ticks without employment

    # Wellbeing dynamics
    happiness_decay_rate: Optional[float] = None  # Matches config default; was 0.01 (bug)
    morale_decay_rate: Optional[float] = None  # Morale decays faster than happiness
    health_decay_rate: Optional[float] = None  # Dynamic per-tick health decay (set in __post_init__)
    health_decay_per_year: Optional[float] = None  # Annual health decay characteristic (set in __post_init__)

    # Medical loan tracking
    medical_loan_principal: float = 0.0  # Original medical loan amount
    medical_loan_remaining: float = 0.0  # Remaining balance with interest
    medical_loan_payment_per_tick: float = 0.0  # Scheduled bank payment; fallback derives its own floor
    medical_loan_bank_serviced: bool = False  # Includes treasury-funded loans on the bank ledger

    # Bank deposit account (optional — 0.0 when no bank exists)
    bank_deposit: float = 0.0
    deposit_buffer_weeks: Optional[float] = None  # Weeks of expenses to keep liquid before depositing
    deposit_fraction: Optional[float] = None  # Fraction of excess cash deposited per tick
    savings_drawdown_rate: Optional[float] = None  # Fraction of cash savings spent per tick (personality-derived)

    # Fix 25: Consumption credit (small loans to bridge income shocks)
    needs_consumption_loan: bool = False
    consumption_loan_amount: float = 0.0
    consumption_loan_remaining: float = 0.0   # Tracks outstanding consumption debt
    consumption_loan_payment_per_tick: float = 0.0
    subsistence_min_cash: float = 50.0        # Minimum cash needed for subsistence

    # Medical workforce pipeline
    medical_training_status: str = "none"  # one of: none, student, resident, doctor
    medical_training_start_tick: int = -1
    medical_school_debt_principal: float = 0.0
    medical_school_debt_remaining: float = 0.0
    medical_school_annual_interest_rate: Optional[float] = None
    medical_school_weekly_interest_rate: Optional[float] = None
    medical_school_payment_per_tick: float = 0.0
    medical_doctor_capacity_cap: Optional[float] = None
    medical_doctor_expected_wage_anchor: Optional[float] = None
    medical_doctor_reservation_wage_anchor: Optional[float] = None

    # On-the-job search ("newspaper" mechanic)
    # Counts down each tick; when 0 an employed worker samples the market.
    # Initialized randomly in __post_init__ so workers are staggered.
    job_search_cooldown: Optional[int] = None
    job_switch_threshold: Optional[float] = None  # switch if new offer > current wage * (1 + threshold)

    # Minimum consumption requirements per tick
    min_food_per_tick: Optional[float] = None  # Minimum food units needed per tick
    min_services_per_tick: Optional[float] = None  # Minimum services units needed per tick
    met_housing_need: bool = False  # Track if housing service was consumed this tick
    spending_tendency: Optional[float] = None  # Multiplier for overall spend appetite
    food_preference: Optional[float] = None
    services_preference: Optional[float] = None
    housing_preference: Optional[float] = None
    quality_lavishness: Optional[float] = None
    frugality: Optional[float] = None  # Higher = saves more
    saving_tendency: Optional[float] = None  # Innate thriftiness [0.0, 1.0], initialized randomly in __post_init__
    usual_spending: Optional[float] = None  # Smoothed weekly shopping budget (personal_cushion); None before the first shop
    shop_employer_id: Optional[int] = None  # Employer, or the shop they run, at the last weekly shop (own_job_worry)
    weeks_in_job: Optional[float] = None  # Weekly shops with that employer, 0 out of work; None before the first shop
    runs_firm_id: Optional[int] = None  # The private shop they run (shopkeepers)
    manager_pay: float = 0.0  # What running it paid them last week, before tax
    manager_take_home: float = 0.0  # The same after tax; counts as pay at this week's shop
    shop_pay_streak: int = 0  # Weeks in a row it paid more than a job would; below zero, weeks it paid less
    hard_times: float = 0.0  # Remembered share of weeks out of work and short of savings (hard_times_memory)
    household_service_happiness_base_boost: Optional[float] = None
    healthcare_preference: Optional[float] = None
    healthcare_request_base_chance_pct: Optional[float] = None
    healthcare_urgency_threshold: Optional[float] = None
    healthcare_critical_threshold: Optional[float] = None
    morale_employed_boost: Optional[float] = None
    morale_unemployed_penalty: Optional[float] = None
    morale_unhoused_penalty: Optional[float] = None
    food_consumed_last_tick: float = 0.0
    food_consumed_this_tick: float = 0.0
    services_consumed_last_tick: float = 0.0
    services_consumed_this_tick: float = 0.0
    healthcare_consumed_this_tick: float = 0.0  # Service visits completed this tick
    care_plan_due_ticks: List[int] = field(default_factory=list)
    care_plan_heal_deltas: List[float] = field(default_factory=list)
    care_plan_anchor_tick: int = -1
    pending_visit_heal_delta: float = 0.0
    pending_healthcare_visits: int = 0
    next_healthcare_request_tick: int = 0
    last_checkup_tick: int = -52
    queued_healthcare_firm_id: Optional[int] = None
    healthcare_queue_enter_tick: int = -1

    # Feature 3: Bounded Rationality - Awareness Pool
    awareness_pool: Dict[str, List[int]] = field(default_factory=dict)  # category -> list of firm_ids
    current_primary_firm: Dict[str, Optional[int]] = field(default_factory=dict)  # category -> firm_id
    last_pool_refresh_tick: int = 0  # Last tick when awareness pool was refreshed
    # category -> (pool list object, its length, set of its ids). Written by
    # _cache_awareness_pool_set whenever refresh_awareness_pool assigns a pool.
    _awareness_pool_set_cache: Dict[str, tuple[List[int], int, set[int]]] = field(
        default_factory=dict, init=False, repr=False
    )
    _purchase_tie_break_noise_cache: Dict[str, tuple[int, np.ndarray, int, np.ndarray]] = field(
        default_factory=dict, init=False, repr=False
    )
    # fix_seller_choice_noise only: category -> (firm_ids bytes, scale, noise).
    _firm_tie_break_noise_cache: Dict[str, tuple[bytes, float, np.ndarray]] = field(
        default_factory=dict, init=False, repr=False
    )

    def __post_init__(self) -> None:
        """Validate invariants after initialization and set derived state.

        Performs the following initialization sequence:
        1. Validates all probability/cap fields are within acceptable ranges
        2. Seeds personality traits deterministically from household_id
        3. Resets per-tick ledger fields
        4. Detects initial housing ownership from inventory

        Raises:
            ValueError: If any field fails validation (budget share, savings rate,
                alpha parameters, skills level, or negative age).

        Note:
            This method is called automatically by the @dataclass(slots=True)
            decorator after __init__.  All random sampling is seeded from
            CONFIG.random_seed + household_id so that identical seeds produce
            identical agent behavior.
        """
        self._initialize_personality_preferences()
        self.reset_tick_ledger()

        if not (0.0 <= self.consumption_budget_share <= 1.0):
            raise ValueError(
                f"consumption_budget_share must be in [0,1], got {self.consumption_budget_share}"
            )

        if not (0.0 <= self.savings_rate_target <= 1.0):
            raise ValueError(
                f"savings_rate_target must be in [0,1], got {self.savings_rate_target}"
            )
        if not (0.0 <= self.price_expectation_alpha <= 1.0):
            raise ValueError(
                f"price_expectation_alpha must be in [0,1], got {self.price_expectation_alpha}"
            )
        if not (0.0 <= self.wage_expectation_alpha <= 1.0):
            raise ValueError(
                f"wage_expectation_alpha must be in [0,1], got {self.wage_expectation_alpha}"
            )
        if not (0.0 <= self.skills_level <= 1.0):
            raise ValueError(f"skills_level must be in [0,1], got {self.skills_level}")
        if self.age < 0:
            raise ValueError(f"age cannot be negative, got {self.age}")
        for good, quantity in self.goods_inventory.items():
            if quantity > 0 and get_good_category(good) == "housing":
                self.owns_housing = True
                break

    def reset_tick_ledger(self) -> None:
        """Reset per-tick cash-flow visibility fields for a new simulation tick.

        Clears all ledger entries to zero and snapshots the current cash balance
        so that net cash movement can be computed at tick end.

        Side Effects:
            - Resets ``ledger_cash_start`` to current ``cash_balance``
            - Zeros all ``last_tick_ledger`` categories
            - Keeps last week's dividends in ``last_week_payout`` for this week's shop
            - Clears wage/transfer/dividend income tracking fields
            - Resets ``education_active_this_tick`` flag

        Note:
            This should be called once at the beginning of each tick before
            any income, spending, or tax operations are applied.
        """
        self.ledger_cash_start = self.cash_balance
        self.last_tick_ledger = {
            "wage": 0.0,
            "transfers": 0.0,
            "stimulus": 0.0,
            "redistribution": 0.0,
            "dividends": 0.0,
            "goods": 0.0,
            "rent": 0.0,
            "healthcare": 0.0,
            "education": 0.0,
            "taxes": 0.0,
            "bank": 0.0,
            "other": 0.0,
            "net": 0.0,
        }
        self.last_wage_income = 0.0
        self.last_transfer_income = 0.0
        self.last_week_payout = self.last_dividend_income
        self.last_dividend_income = 0.0
        self.last_other_income = 0.0
        self.last_business_money = 0.0
        self.last_dividend_firm_ids = []
        self.education_active_this_tick = False

    def add_ledger_flow(self, key: str, amount: float) -> None:
        """Accumulate a signed cash flow into the current tick ledger.

        Thread-safe ledger update that tracks where household cash is coming
        from or going to during the current tick.

        Args:
            key: Ledger category (e.g., "wage", "transfers", "goods",
                 "rent", "healthcare", "education", "taxes", "bank").
            amount: Signed cash flow (+ for inflow, - for outflow).

        Note:
            Amounts near zero (|amount| <= 1e-12) are ignored to prevent
            floating-point noise from polluting the ledger.
        """
        if abs(amount) <= 1e-12:
            return
        self.last_tick_ledger[key] = self.last_tick_ledger.get(key, 0.0) + float(amount)

    def finalize_tick_ledger(self) -> None:
        """Finalize the net cash delta for the current tick.

        Computes the actual cash movement during the tick by comparing
        the current balance against the snapshot taken at ledger reset.

        Side Effects:
            - Updates ``last_tick_ledger["net"]`` with the realized
              cash delta (positive = inflow, negative = outflow).

        Note:
            This should be called once at the end of each tick after all
            income, spending, and tax operations have been applied.
        """
        self.last_tick_ledger["net"] = float(self.cash_balance - self.ledger_cash_start)

    # -------------------------------------------------------------------------
    # Section: HouseholdAgent personality and market awareness
    # -------------------------------------------------------------------------
    def _initialize_personality_preferences(self) -> None:
        """Initialize household personality traits deterministically from config ranges.

        Samples all behavioral parameters (spending tendency, preferences,
        savings behavior, etc.) from ``CONFIG.households`` ranges using a
        seeded RNG so that identical ``random_seed`` values produce
        identical agent personalities.

        The following traits are set:
        - ``spending_tendency``, ``food_preference``, ``services_preference``,
          ``housing_preference``, ``quality_lavishness``, ``frugality``
        - ``saving_tendency`` (governs ``deposit_buffer_weeks`` and
          ``deposit_fraction``)
        - ``savings_drawdown_rate`` (personality-driven fraction of savings
          consumed per tick)
        - Healthcare-related preferences and thresholds
        - Medical training parameters (capacity, wages, school debt)
        - Health decay characteristic (annual loss → per-tick rate)
        - Category weights (budget allocation across food/housing/services)
        - Purchase styles per category (cheap / value / quality)

        Side Effects:
            - Populates ~30 personality-driven fields from config ranges
            - Sets ``category_weights`` and ``purchase_styles``
            - Computes ``health_decay_rate`` from annual characteristic

        Note:
            The RNG seed is ``CONFIG.random_seed + household_id * 9973`` so
            that each household gets a unique but deterministic trait set.
        """
        config = CONFIG.households
        jitter = 1e-6

        def sample_range(value_range: tuple[float, float], clip_min: float = 0.0, clip_max: float = 1.0e9) -> float:
            low, high = value_range
            if high < low:
                low, high = high, low
            sampled = rng.uniform(low, high) + rng.uniform(-jitter, jitter)
            return max(clip_min, min(clip_max, sampled))

        rng = random.Random(CONFIG.random_seed + self.household_id * 9973)

        # Constructor arguments win (audit B30). Every draw happens in the same
        # order whatever the caller supplied, and every conditional draw depends
        # only on sampled values, so omitted fields get the values a default
        # household gets.
        def keep(name: str, value: object) -> None:
            if getattr(self, name) is None:
                setattr(self, name, value)

        keep("savings_rate_target", sample_range(
            (config.min_savings_rate, config.max_savings_rate),
            clip_min=0.0,
            clip_max=1.0,
        ))
        self.savings_rate_target = max(config.min_savings_rate, min(config.max_savings_rate, self.savings_rate_target))

        # Traits: deterministic pseudo-random sampled from config ranges
        keep("spending_tendency", sample_range(config.spending_tendency_range, clip_min=0.1, clip_max=5.0))
        keep("food_preference", sample_range(config.food_preference_range, clip_min=0.1, clip_max=5.0))
        keep("services_preference", sample_range(config.services_preference_range, clip_min=0.1, clip_max=5.0))
        keep("housing_preference", sample_range(config.housing_preference_range, clip_min=0.1, clip_max=5.0))
        keep("quality_lavishness", sample_range(config.quality_lavishness_range, clip_min=0.1, clip_max=5.0))
        keep("frugality", sample_range(config.frugality_range, clip_min=0.1, clip_max=5.0))
        keep("saving_tendency", sample_range(config.saving_tendency_range, clip_min=0.0, clip_max=1.0))

        # Bank deposit behavior derived from saving_tendency.
        # saving_tendency ~ [0, 1]:  0 = spendthrift, 1 = extreme saver
        # Population mean saving_tendency ≈ 0.5 → mean buffer ≈ 6 weeks, mean fraction ≈ 0.20
        # Range: buffer 3-10 weeks, fraction 0.05-0.40
        st = self.saving_tendency
        keep("deposit_buffer_weeks", 3.0 + 7.0 * st)       # [3, 10] weeks
        keep("deposit_fraction", 0.05 + 0.35 * st)          # [0.05, 0.40]

        # Savings drawdown rate: fraction of cash savings drawn per tick for consumption.
        # Spenders (high spending_tendency, low saving_tendency) draw down faster.
        # Savers (low spending_tendency, high saving_tendency) draw down slowly.
        # spend_norm in [0,1], st in [0,1]: spender_score peaks at spend=max, save=min
        spend_norm = (self.spending_tendency - 0.1) / 4.9  # normalize spending_tendency to [0,1]
        spender_score = spend_norm * (1.0 - st)            # [0,1]: 1 = max spender, 0 = max saver
        keep("savings_drawdown_rate", 0.01 + 0.04 * spender_score)  # [1%, 5%] per tick

        keep("household_service_happiness_base_boost", sample_range(
            config.service_happiness_base_boost_range,
            clip_min=0.0,
            clip_max=1.0,
        ))
        keep("healthcare_preference", sample_range(config.healthcare_preference_range, clip_min=0.1, clip_max=5.0))
        keep("healthcare_request_base_chance_pct", sample_range(
            config.healthcare_request_base_chance_pct_range,
            clip_min=0.0,
            clip_max=50.0,
        ))
        sampled_urgency = sample_range(
            config.healthcare_urgency_threshold_range,
            clip_min=0.05,
            clip_max=0.99,
        )
        keep("healthcare_urgency_threshold", sampled_urgency)
        critical_threshold = sample_range(
            config.healthcare_critical_threshold_range,
            clip_min=0.01,
            clip_max=0.95,
        )
        # Keep critical below urgency. Whether to draw a margin depends only on
        # the sampled pair; the margin applies to the final urgency.
        if critical_threshold >= sampled_urgency:
            critical_margin = rng.uniform(0.01, 0.05)
            critical_threshold = max(
                0.01,
                self.healthcare_urgency_threshold - critical_margin + rng.uniform(-jitter, jitter),
            )
        elif critical_threshold >= self.healthcare_urgency_threshold:
            # Supplied urgency below the sampled critical: fixed mid margin, no draw.
            critical_threshold = max(0.01, self.healthcare_urgency_threshold - 0.03)
        keep("healthcare_critical_threshold", critical_threshold)
        keep("morale_employed_boost", sample_range(config.morale_employed_boost_range, clip_min=0.0, clip_max=1.0))
        keep("morale_unemployed_penalty", sample_range(config.morale_unemployed_penalty_range, clip_min=0.0, clip_max=1.0))
        keep("morale_unhoused_penalty", sample_range(config.morale_unhoused_penalty_range, clip_min=0.0, clip_max=1.0))
        keep("medical_doctor_capacity_cap", sample_range(
            config.medical_doctor_capacity_range,
            clip_min=0.5,
            clip_max=5.0,
        ))
        keep("medical_doctor_expected_wage_anchor", sample_range(
            config.medical_doctor_expected_wage_range,
            clip_min=20.0,
            clip_max=500.0,
        ))
        keep("medical_doctor_reservation_wage_anchor", sample_range(
            config.medical_doctor_reservation_wage_range,
            clip_min=10.0,
            clip_max=500.0,
        ))
        annual_interest = sample_range(
            config.medical_school_interest_rate_range,
            clip_min=0.0,
            clip_max=0.5,
        )
        keep("medical_school_annual_interest_rate", annual_interest)
        keep("medical_school_weekly_interest_rate",
             self.medical_school_annual_interest_rate / max(1.0, float(CONFIG.time.ticks_per_year)))

        # Initialize health decay characteristic (annual health loss)
        # Distribution: majority lose 0-20 per year, some 20-30, very few 30-50
        rand_val = rng.random()
        if rand_val < config.health_decay_low_probability:
            health_decay_per_year = sample_range(config.health_decay_low_range, clip_min=0.0, clip_max=1.0)
        elif rand_val < config.health_decay_mid_probability:
            health_decay_per_year = sample_range(config.health_decay_mid_range, clip_min=0.0, clip_max=1.0)
        else:  # 5% of people: 30-50 health loss per year (chronic conditions)
            health_decay_per_year = sample_range(config.health_decay_high_range, clip_min=0.0, clip_max=1.0)
        keep("health_decay_per_year", health_decay_per_year)

        # Convert annual decay to per-tick decay (52 ticks per year)
        keep("health_decay_rate", self.health_decay_per_year / 52.0)

        if not self.category_weights:
            self.category_weights = {
                "food": 0.34,
                "housing": 0.33,
                "services": 0.33,
            }
        biased_weights = {
            "food": self.category_weights.get("food", 0.0) * self.food_preference,
            "housing": self.category_weights.get("housing", 0.0) * self.housing_preference,
            "services": self.category_weights.get("services", 0.0) * self.services_preference,
        }
        self.category_weights = self._normalize_category_weights(biased_weights)

        if not self.purchase_styles:
            style_options = ["cheap", "value", "quality"]
            base_offset = self.household_id % len(style_options)
            for idx, category in enumerate(sorted(self.category_weights.keys())):
                style = style_options[(base_offset + idx) % len(style_options)]
                self.purchase_styles[category] = style
        self.purchase_styles = {
            category.lower(): self.purchase_styles[category].lower()
            for category in self.purchase_styles
        }
        self.default_purchase_style = self.default_purchase_style.lower()

        # --- Additional per-household randomized parameters ---
        keep("consumption_budget_share", sample_range(config.consumption_budget_share_range, clip_min=0.1, clip_max=1.0))
        keep("quality_preference_weight", sample_range(config.quality_preference_weight_range, clip_min=0.1, clip_max=5.0))
        keep("price_sensitivity", sample_range(config.price_sensitivity_range, clip_min=0.1, clip_max=5.0))
        sampled_expected = sample_range(config.expected_wage_range, clip_min=1.0, clip_max=200.0)
        keep("expected_wage", sampled_expected)
        reservation_wage = sample_range(config.reservation_wage_range, clip_min=1.0, clip_max=200.0)
        # Keep a sampled reservation_wage below expected_wage. Whether to draw the
        # factor depends only on the sampled pair; it scales the final expected wage.
        if reservation_wage >= sampled_expected:
            reservation_wage = self.expected_wage * rng.uniform(0.6, 0.9)
        elif reservation_wage >= self.expected_wage:
            # Supplied expected wage below the sampled reservation: fixed factor, no draw.
            reservation_wage = self.expected_wage * 0.75
        keep("reservation_wage", reservation_wage)
        keep("price_expectation_alpha", sample_range(config.price_expectation_alpha_range, clip_min=0.01, clip_max=1.0))

        # Stagger on-the-job search cooldowns so not all workers check simultaneously.
        # 1..52: cooldowns do not tick during warmup, so 0 would let a household
        # job-shop on every warmup tick (B31). A draw of 0 maps to 52 instead of
        # calling randint(1, 52), whose rejection sampling can consume a different
        # number of values and shift this household's later draws.
        keep("job_search_cooldown", rng.randint(0, 52) or 52)
        keep("job_switch_threshold", sample_range((0.10, 0.25), clip_min=0.05, clip_max=0.50))
        keep("wage_expectation_alpha", sample_range(config.wage_expectation_alpha_range, clip_min=0.01, clip_max=1.0))
        keep("reservation_markup_over_benefit", sample_range(config.reservation_markup_range, clip_min=1.0, clip_max=2.0))
        keep("min_cash_for_aggressive_job_search", sample_range(config.min_cash_aggressive_search_range, clip_min=10.0, clip_max=1000.0))
        keep("skill_growth_rate", sample_range(config.skill_growth_rate_range, clip_min=0.0, clip_max=0.01))
        keep("happiness", sample_range(config.initial_happiness_range, clip_min=0.0, clip_max=1.0))
        keep("morale", sample_range(config.initial_morale_range, clip_min=0.0, clip_max=1.0))
        keep("happiness_decay_rate", sample_range(config.happiness_decay_rate_range, clip_min=0.0, clip_max=0.1))
        keep("morale_decay_rate", sample_range(config.morale_decay_rate_range, clip_min=0.0, clip_max=0.1))
        keep("min_food_per_tick", sample_range(config.min_food_per_tick_range, clip_min=0.5, clip_max=10.0))
        keep("min_services_per_tick", sample_range(config.min_services_per_tick_range, clip_min=0.1, clip_max=5.0))

    def _normalize_category_weights(self, weights: Dict[str, float]) -> Dict[str, float]:
        """Normalize spending-category budget weights so they sum to 1.0.

        Negative weights are clamped to zero and duplicate category keys
        (differing only in case) are merged.  If every weight is non-positive,
        falls back to an equal split across food / housing / services so the
        household never ends up with a zero-budget plan.

        Args:
            weights: Raw category → weight mapping (may contain mixed-case keys).

        Returns:
            Lowercased category → fraction mapping that sums to 1.0.

        Example:
            Input:  {"Food": 0.5, "food": 0.3, "housing": -0.1, "services": 0.2}
            Output: {"food": 0.615, "services": 0.385}  (housing clamped to 0)
        """
        normalized: Dict[str, float] = {}
        total = 0.0
        for category, weight in weights.items():
            weight = max(0.0, weight)
            if weight <= 0:
                continue
            category_key = category.lower()
            normalized[category_key] = normalized.get(category_key, 0.0) + weight
            total += weight

        if total <= 0:
            fallback_categories = ["food", "housing", "services"]
            normalized = {cat: 1.0 / len(fallback_categories) for cat in fallback_categories}
            total = 1.0

        return {category: weight / total for category, weight in normalized.items()}

    def _get_affordability_score(self) -> float:
        """
        Calculate a normalized affordability score based on skills, cash, and wages.

        Returns:
            Float in [0.1, 4.0] representing how flexible the household can be on prices.
        """
        wage_basis = (self.wage + self.manager_pay) or self.expected_wage
        skill_component = self.skills_level * 1.5
        cash_component = min(3.0, money_in_reach(self) / 400.0)
        wage_component = min(3.0, wage_basis / 40.0)

        score = 0.3 * skill_component + 0.35 * cash_component + 0.35 * wage_component
        return max(0.1, min(4.0, score))

    def _get_category_price_cap(
        self,
        category: str,
        options: Optional[List[Dict[str, float]]] = None,
        precomputed_prices: Optional[tuple] = None,
    ) -> float:
        """
        Determine the maximum acceptable price for a category this tick.
        """
        if precomputed_prices:
            min_price, median_price, max_price = precomputed_prices
        else:
            prices = [opt.get("price", 0.0) for opt in options if opt.get("price", 0.0) > 0]
            if not prices:
                return 0.0

            prices.sort()
            min_price = prices[0]
            max_price = prices[-1]
            median_price = prices[len(prices) // 2]

        affordability = self._get_affordability_score()
        wage_basis = (self.wage + self.manager_pay) or self.expected_wage
        liquid_cash = max(25.0, money_in_reach(self) * 0.2 + wage_basis)

        base_cap = min_price * (1.2 + 2.5 * affordability)
        median_cap = median_price * (0.8 + affordability)
        premium_cap = max_price * min(affordability, 2.5)

        price_cap = max(base_cap, median_cap, premium_cap)
        price_cap = min(price_cap, liquid_cash)

        if affordability > 2.0:
            price_cap = max(price_cap, min(liquid_cash * 1.2, max_price))

        price_cap *= self.quality_lavishness

        return max(min_price * 1.1, price_cap)

    def refresh_awareness_pool(
        self,
        category_market_info: Dict[str, List[Dict[str, float]]],
        current_tick: int,
        awareness_market_views: Optional[Dict[str, AwarenessMarketView]] = None,
    ) -> None:
        """
        Feature 3: Refresh the bounded awareness pool for firm selection.

        Every pool_refresh_interval ticks, drop the lowest-utility firm from each
        category's pool and randomly sample a new firm from the global market to
        simulate organic discovery. Also initializes pools if empty.

        Mutates state: awareness_pool, last_pool_refresh_tick.

        Args:
            category_market_info: category -> list of firm dicts with firm_id, price, quality
            current_tick: Current simulation tick
            awareness_market_views: Optional shared category data precomputed for this tick
        """
        cfg = get_config()
        config = cfg.households
        max_pool = int(config.awareness_pool_max_size)
        initial_pool = min(
            max_pool,
            max(1, int(getattr(config, "awareness_pool_initial_size", max_pool))),
        )
        refresh_interval = max(1, int(config.pool_refresh_interval))
        refresh_count = max(1, int(config.pool_refresh_drop_count))
        refresh_due = current_tick - self.last_pool_refresh_tick >= refresh_interval
        refresh_attempted = False
        base_seed = (
            int(cfg.random_seed)
            ^ ((self.household_id + 1) * 2_654_435_761)
            ^ ((current_tick + 1) * 2_246_822_519)
        )
        awareness_pool = self.awareness_pool
        current_primary_firm = self.current_primary_firm
        lavishness = self.quality_lavishness
        sensitivity = self.price_sensitivity

        for category, all_firms in category_market_info.items():
            if not all_firms:
                continue
            category_key = category.lower()
            market_view = None
            if awareness_market_views is not None:
                market_view = awareness_market_views.get(category)
                if market_view is None:
                    market_view = awareness_market_views.get(category_key)
            if market_view is not None:
                all_firm_ids = market_view.firm_ids
                valid_firm_set = market_view.valid_firm_ids
                cat_crc32 = market_view.category_crc32 or zlib.crc32(category_key.encode("utf-8"))
            else:
                all_firm_ids = [int(f["firm_id"]) for f in all_firms if f.get("price", 0.0) > 0]
                valid_firm_set = set(all_firm_ids)
                cat_crc32 = zlib.crc32(category_key.encode("utf-8"))
            if not all_firm_ids:
                continue

            raw_pool = awareness_pool.get(category_key)
            same_key = raw_pool is not None
            if not same_key and category != category_key:
                raw_pool = awareness_pool.get(category)

            # Fast path: when refresh is not due and the existing pool has no stale entries,
            # keep the exact same list object so downstream matrix caches remain valid.
            if raw_pool:
                all_valid = True
                for fid in raw_pool:
                    if type(fid) is not int or fid not in valid_firm_set:
                        all_valid = False
                        break
                if all_valid and same_key and len(raw_pool) <= max_pool:
                    if not refresh_due:
                        continue
                    if len(raw_pool) < max_pool and len(all_firm_ids) <= len(raw_pool):
                        refresh_attempted = True
                        continue
                if all_valid:
                    current_pool = list(raw_pool)
                else:
                    current_pool = [int(fid) for fid in raw_pool if int(fid) in valid_firm_set]
            else:
                current_pool = []

            if not current_pool:
                # Initialize: sample up to max_pool firms from the market
                sample_size = min(initial_pool, len(all_firm_ids))
                rng = random.Random((base_seed ^ cat_crc32) & 0xFFFFFFFF)
                current_pool = rng.sample(all_firm_ids, sample_size)
            elif refresh_due and len(current_pool) < max_pool:
                # Pool is below capacity — fill up before doing drop/add rotation.
                # This ensures the pool grows when new firms enter the market.
                if len(all_firm_ids) > len(current_pool):
                    pool_set = set(current_pool)
                    candidates = [fid for fid in all_firm_ids if fid not in pool_set]
                    fill_count = min(refresh_count, max_pool - len(current_pool), len(candidates))
                    if fill_count > 0 and candidates:
                        rng = random.Random((base_seed ^ cat_crc32) & 0xFFFFFFFF)
                        current_pool.extend(rng.sample(candidates, fill_count))
                refresh_attempted = True
            elif refresh_due:
                # Periodic refresh: drop lowest-utility firms, add new random ones
                primary = current_primary_firm.get(category_key)
                # Compute utility for each firm in pool; keep original index for exact tie-break order.
                pool_utilities = []
                if market_view is not None and market_view.firm_quality_price:
                    qp_map = market_view.firm_quality_price
                    for idx_p, fid in enumerate(current_pool):
                        if fid == primary:
                            continue
                        qp = qp_map.get(fid)
                        if qp is not None:
                            pool_utilities.append((lavishness * qp[0] - sensitivity * qp[1], idx_p, fid))
                        else:
                            pool_utilities.append((-float("inf"), idx_p, fid))
                else:
                    firm_lookup = (
                        market_view.firm_lookup
                        if market_view is not None
                        else {int(f["firm_id"]): f for f in all_firms}
                    )
                    for idx_p, fid in enumerate(current_pool):
                        if fid == primary:
                            continue
                        info = firm_lookup.get(fid)
                        if info:
                            utility = (lavishness * info.get("quality", 0.0)
                                       - sensitivity * info.get("price", 0.0))
                            pool_utilities.append((utility, idx_p, fid))
                        else:
                            pool_utilities.append((-float("inf"), idx_p, fid))

                if pool_utilities:
                    pool_utilities.sort()
                    drop_window_size = max(1, len(pool_utilities) // 2)
                    drop_pool = [item[2] for item in pool_utilities[:drop_window_size]]
                    drop_count = min(refresh_count, len(drop_pool))
                    rng = random.Random((base_seed ^ cat_crc32) & 0xFFFFFFFF)
                    dropped_ids = set(rng.sample(drop_pool, drop_count))
                    current_pool = [fid for fid in current_pool if fid not in dropped_ids]

                    pool_set = set(current_pool)
                    candidates = [fid for fid in all_firm_ids if fid not in pool_set]
                    add_count = min(len(dropped_ids), len(candidates), max_pool - len(current_pool))
                    if add_count > 0 and candidates:
                        current_pool.extend(rng.sample(candidates, add_count))
                refresh_attempted = True

            # Enforce max pool size
            if len(current_pool) > max_pool:
                current_pool = current_pool[:max_pool]

            if category != category_key:
                awareness_pool.pop(category, None)
            awareness_pool[category_key] = current_pool
            # Invalidate lazily; _get_awareness_pool_set rebuilds on demand.
            self._awareness_pool_set_cache.pop(category_key, None)

        if refresh_attempted:
            self.last_pool_refresh_tick = current_tick

    def _get_switching_friction(self, category: str) -> float:
        """Return the switching friction threshold for a given category."""
        config = CONFIG.households
        frictions = {
            "housing": config.switching_friction_housing,
            "food": config.switching_friction_food,
            "services": config.switching_friction_services,
            "healthcare": config.switching_friction_services,
        }
        return frictions.get(category.lower(), config.switching_friction_food)

    def _cache_awareness_pool_set(self, category: str, pool: List[int]) -> set[int]:
        category_key = category.lower()
        pool_set = {int(fid) for fid in pool}
        self._awareness_pool_set_cache[category_key] = (pool, len(pool), pool_set)
        return pool_set

    def _get_awareness_pool_set(self, category: str) -> Optional[set[int]]:
        category_key = category.lower()
        pool = self.awareness_pool.get(category_key)
        if pool is None and category != category_key:
            pool = self.awareness_pool.get(category)
        if not pool:
            return None
        cached = self._awareness_pool_set_cache.get(category_key)
        # refresh_awareness_pool always assigns a new list and caches its set,
        # so an identity and length check replaces rebuilding a tuple signature.
        # A pool assigned or grown elsewhere without caching is rebuilt here.
        if cached is not None and cached[0] is pool and cached[1] == len(pool):
            return cached[2]
        return self._cache_awareness_pool_set(category_key, pool)

    def _get_purchase_tie_break_noise(self, category: str, length: int) -> np.ndarray:
        length = int(length)
        if length <= 0:
            empty = np.empty(0, dtype=np.float64)
            empty.setflags(write=False)
            return empty
        cached = self._purchase_tie_break_noise_cache.get(category)
        if cached is not None:
            cached_length, cached_noise, last_length, last_noise = cached
            if last_length == length:
                return last_noise
            if cached_length >= length:
                noise = cached_noise if cached_length == length else cached_noise[:length]
                self._purchase_tie_break_noise_cache[category] = (
                    cached_length,
                    cached_noise,
                    length,
                    noise,
                )
                return noise
        category_seed = zlib.crc32(category.encode("utf-8"))
        tie_break_seed = ((self.household_id * 1_315_423_911) ^ category_seed) & 0xFFFFFFFF
        cache_length = max(length, int(CONFIG.households.awareness_pool_max_size))
        cached_noise = np.random.default_rng(seed=tie_break_seed).uniform(
            -0.25,
            0.25,
            size=cache_length,
        )
        cached_noise.setflags(write=False)
        noise = cached_noise if cache_length == length else cached_noise[:length]
        self._purchase_tie_break_noise_cache[category] = (
            cache_length,
            cached_noise,
            length,
            noise,
        )
        return noise

    def _firm_tie_break_noise(self, category: str, firm_ids: np.ndarray) -> np.ndarray:
        """fix_seller_choice_noise (audit B32): tie-break noise keyed by firm id.

        A splitmix64 hash of (household_id, category, firm_id) mapped to
        +/- ``tie_break_scale``, so a firm keeps its value when the pool is
        reordered or resized. Pure arithmetic: no RNG is consumed. The last
        result per category is cached by the firm-id bytes, since the pool
        usually repeats from tick to tick.
        """
        firm_ids = np.asarray(firm_ids)
        scale = float(CONFIG.households.tie_break_scale)
        ids_bytes = firm_ids.tobytes()
        cached = self._firm_tie_break_noise_cache.get(category)
        if cached is not None and cached[0] == ids_bytes and cached[1] == scale and cached[2].size == firm_ids.size:
            return cached[2]
        key = np.uint64(((int(self.household_id) & 0xFFFFFFFF) << 32) | zlib.crc32(category.encode("utf-8")))
        x = firm_ids.astype(np.uint64) * np.uint64(0x9E3779B97F4A7C15) ^ key
        x ^= x >> np.uint64(30)
        x *= np.uint64(0xBF58476D1CE4E5B9)
        x ^= x >> np.uint64(27)
        x *= np.uint64(0x94D049BB133111EB)
        x ^= x >> np.uint64(31)
        unit = (x >> np.uint64(11)).astype(np.float64) * (1.0 / 9007199254740992.0)
        noise = (2.0 * unit - 1.0) * scale
        noise.setflags(write=False)
        self._firm_tie_break_noise_cache[category] = (ids_bytes, scale, noise)
        return noise

    @staticmethod
    def _beats_primary(best_utility: float, current_utility: float, friction: float) -> bool:
        """Whether the best firm clears the switching-friction margin over the primary.

        Old rule ``best > current * (1 + friction)`` inverts for negative
        utilities; under fix_seller_choice_noise (audit B32) the margin is
        ``friction * |current|`` added to the current utility, which equals the
        old rule for positive utilities.
        """
        if CONFIG.households.fix_seller_choice_noise:
            return best_utility > current_utility + friction * max(abs(current_utility), 1e-9)
        return best_utility > current_utility * (1.0 + friction)

    def _filter_category_arrays_to_awareness_pool(
        self,
        category: str,
        arrays: Dict[str, object],
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        firm_ids = arrays["firm_ids"]
        prices = arrays["prices"]
        qualities = arrays["qualities"]
        pool_set = self._get_awareness_pool_set(category)
        if not pool_set:
            return firm_ids, prices, qualities

        indices_by_firm_id = arrays.get("indices_by_firm_id")
        if indices_by_firm_id:
            selected_indices = []
            for fid in pool_set:
                positions = indices_by_firm_id.get(int(fid))
                if positions:
                    selected_indices.extend(positions)
            if selected_indices:
                selected_indices.sort()
                index_array = np.fromiter(
                    selected_indices,
                    dtype=np.intp,
                    count=len(selected_indices),
                )
                return firm_ids[index_array], prices[index_array], qualities[index_array]
            return firm_ids[:0], prices[:0], qualities[:0]

        mask = np.array([int(fid) in pool_set for fid in firm_ids], dtype=bool)
        if mask.any():
            return firm_ids[mask], prices[mask], qualities[mask]
        return firm_ids[:0], prices[:0], qualities[:0]

    def _apply_switching_friction(
        self,
        category: str,
        best_firm_id: int,
        best_utility: float,
        firm_utilities: Dict[int, float]
    ) -> int:
        """
        Feature 3: Apply switching friction - a new firm must beat the current primary
        firm's utility by a friction threshold to become the new primary target.

        Returns the firm_id to actually purchase from (may be current primary).
        """
        current_primary = self.current_primary_firm.get(category)
        if current_primary is None or current_primary not in firm_utilities:
            # No existing primary, adopt the best
            self.current_primary_firm[category] = best_firm_id
            return best_firm_id

        current_utility = firm_utilities[current_primary]
        friction = self._get_switching_friction(category)

        # New firm must exceed current primary by friction threshold
        if self._beats_primary(best_utility, current_utility, friction):
            self.current_primary_firm[category] = best_firm_id
            return best_firm_id
        else:
            return current_primary

    # -------------------------------------------------------------------------
    # Section: HouseholdAgent category purchase planning
    # -------------------------------------------------------------------------
    def _plan_category_purchases(
        self,
        budget: float,
        price_cache: Optional[Dict[str, tuple]] = None,
        biased_weights_override: Optional[Dict[str, float]] = None,
        category_fraction_override: Optional[Dict[str, float]] = None,
        category_array_cache: Optional[Dict[str, Dict[str, object]]] = None,
        debug_category_fractions: Optional[Dict[str, float]] = None,
        min_food_first: bool = False,
        cushion_gap: float = 0.0,
    ) -> Dict[int, float]:
        """
        Plan purchases using budget allocations influenced by preferences/traits.
        Feature 3: Softmax utilities only computed on the awareness pool (not all firms).

        With ``min_food_first`` (the live legacy shopping decision), the money
        for ``min_food_per_tick`` units at the mean posted Food price, bounded
        by the budget and the food satiation cap, is set aside for food before
        the category fractions split the rest, and at least that much is spent
        on food.

        ``cushion_gap`` (0 to 1, ``CONFIG.households.trade_down``) is how empty
        the household's cushion is. It moves the choice among known Food and
        Services sellers toward cheaper ones; the category budgets stay the same.
        """
        planned: Dict[int, float] = {}

        lavishness = self.quality_lavishness
        sensitivity = self.price_sensitivity
        household_cfg = CONFIG.households

        allowed_categories = {"food", "housing", "services"}
        if category_fraction_override is not None:
            fractions = {
                k.lower(): v
                for k, v in category_fraction_override.items()
                if v > 0 and k.lower() in allowed_categories
            }
        elif biased_weights_override is not None:
            biased = {
                k.lower(): v
                for k, v in biased_weights_override.items()
                if k.lower() in allowed_categories
            }
            total_bias = sum(biased.values())
            if total_bias <= 0:
                return planned
            fractions = {cat: weight / total_bias for cat, weight in biased.items() if weight > 0}
        else:
            biased = {
                "food": self.category_weights.get("food", 0.0) * self.food_preference,
                "housing": self.category_weights.get("housing", 0.0) * self.housing_preference,
                "services": self.category_weights.get("services", 0.0) * self.services_preference,
            }
            total_bias = sum(biased.values())
            if total_bias <= 0:
                return planned
            fractions = {cat: weight / total_bias for cat, weight in biased.items() if weight > 0}

        # Proportional food priority: the less food eaten relative to the
        # health-sustaining threshold, the more budget shifts to food from
        # other categories.  At zero food, all discretionary budget goes to food.
        food_target = max(self.min_food_per_tick, household_cfg.food_health_high_threshold)
        if self.food_consumed_last_tick < food_target:
            shortfall = 1.0 - (self.food_consumed_last_tick / max(0.1, food_target))
            # Shift from services first (luxury), then housing (partial)
            services_share = max(0.0, fractions.get("services", 0.0))
            services_shift = shortfall * services_share
            fractions["services"] = services_share - services_shift
            # Also shift from housing when severely short on food
            housing_share = max(0.0, fractions.get("housing", 0.0))
            housing_shift = max(0.0, shortfall - 0.3) * housing_share * 0.5  # kicks in below 70% food
            fractions["housing"] = housing_share - housing_shift
            fractions["food"] = fractions.get("food", 0.0) + services_shift + housing_shift

        # Services comfort floor: if services were under-consumed last tick, pull a
        # moderate share from housing (not food) back into services.
        services_target = max(0.1, self.min_services_per_tick)
        if self.services_consumed_last_tick < services_target:
            shortfall = 1.0 - (self.services_consumed_last_tick / services_target)
            housing_share = max(0.0, fractions.get("housing", 0.0))
            shift = 0.5 * shortfall * housing_share
            fractions["housing"] = housing_share - shift
            fractions["services"] = fractions.get("services", 0.0) + shift

        total_fraction = sum(max(v, 0.0) for v in fractions.values())
        if total_fraction <= 0:
            return planned
        fractions = {cat: max(0.0, share) / total_fraction for cat, share in fractions.items() if share > 0}
        if debug_category_fractions is not None:
            debug_category_fractions.clear()
            debug_category_fractions.update(fractions)

        # Precompute food satiation cap once (avg_price is same for all households)
        food_avg_price = 0.0
        food_max_budget_cap = float('inf')
        if category_array_cache and "food" in category_array_cache:
            food_avg_price = float(category_array_cache["food"]["prices"].mean())
            if food_avg_price > 0:
                food_max_budget_cap = household_cfg.food_health_high_threshold * food_avg_price

        food_floor = 0.0
        if min_food_first and fractions.get("food", 0.0) > 0 and food_avg_price > 0:
            food_floor = max(0.0, min(self.min_food_per_tick * food_avg_price, budget, food_max_budget_cap))

        housing_share = fractions.pop("housing", 0.0)
        housing_budget_cap = max(0.0, (budget - food_floor) * housing_share)
        remaining_budget = budget - food_floor
        housing_qty_remaining = 1.0

        if housing_budget_cap > 0 and remaining_budget > 0:
            h_arrays = category_array_cache.get("housing") if category_array_cache else None
            if h_arrays is not None:
                h_firm_ids, h_prices, h_qualities = self._filter_category_arrays_to_awareness_pool(
                    "housing",
                    h_arrays,
                )

                if h_firm_ids.size > 0:
                    precomputed = price_cache.get("housing") if price_cache else None
                    price_cap = self._get_category_price_cap(
                        "housing", None,
                        precomputed_prices=precomputed,
                    )
                    if price_cap > 0:
                        value_ratios = h_qualities / np.maximum(h_prices, 1e-9)
                        style = self.purchase_styles.get("housing", self.default_purchase_style)
                        if style == "cheap":
                            chosen_idx = int(h_prices.argmin())
                        elif style == "quality":
                            chosen_idx = int(h_qualities.argmax())
                        else:  # "value" or default
                            chosen_idx = int(value_ratios.argmax())

                        chosen_price = float(h_prices[chosen_idx])
                        if chosen_price > 0:
                            # Switching friction using arrays
                            inv_price_cap = 1.0 / max(price_cap, 1e-6)
                            h_utils = lavishness * h_qualities - sensitivity * (h_prices * inv_price_cap)
                            chosen_fid = int(h_firm_ids[chosen_idx])
                            chosen_util = float(h_utils[chosen_idx])
                            h_util_map = dict(zip(h_firm_ids.tolist(), h_utils.tolist()))
                            target_id = self._apply_switching_friction(
                                "housing", chosen_fid, chosen_util, h_util_map
                            )
                            target_idx_arr = np.where(h_firm_ids == target_id)[0]
                            if target_idx_arr.size > 0:
                                t_idx = int(target_idx_arr[0])
                                price = float(h_prices[t_idx])
                            else:
                                price = chosen_price
                                target_id = chosen_fid
                            allowed_budget = min(remaining_budget, housing_budget_cap)
                            qty = min(housing_qty_remaining, allowed_budget / price)
                            if qty > 0:
                                cost = qty * price
                                remaining_budget = max(0.0, remaining_budget - cost)
                                housing_qty_remaining -= qty
                                planned[target_id] = planned.get(target_id, 0.0) + qty

        total_other_share = sum(fractions.values())
        weights_remaining = total_other_share

        for category, share in fractions.items():
            floor = food_floor if category == "food" else 0.0
            if share <= 0 or remaining_budget + floor <= 0 or weights_remaining <= 0:
                continue
            if floor > 0:
                # Food's set-aside joins the pool it is drawn from, whatever happens below.
                remaining_budget += floor
                food_floor = 0.0

            # Use precomputed arrays from cache
            arrays = category_array_cache.get(category) if category_array_cache else None
            if arrays is None:
                weights_remaining -= share
                continue

            firm_ids, prices, qualities = self._filter_category_arrays_to_awareness_pool(
                category,
                arrays,
            )

            if firm_ids.size == 0:
                weights_remaining -= share
                continue

            precomputed = price_cache.get(category) if price_cache else None
            price_cap = self._get_category_price_cap(
                category, None,
                precomputed_prices=precomputed,
            )
            if price_cap <= 0:
                weights_remaining -= share
                continue

            category_budget = floor + (remaining_budget - floor) * (share / weights_remaining)
            weights_remaining -= share
            if category_budget <= 0:
                continue

            # Food satiation cap (precomputed avg_price)
            if category == "food" and food_avg_price > 0:
                category_budget = min(category_budget, food_max_budget_cap)

            # Utilities and softmax weights (only on awareness pool)
            inv_price_cap = 1.0 / max(price_cap, 1e-6)
            utilities = lavishness * qualities - sensitivity * (prices * inv_price_cap)
            if cushion_gap > 0.0:
                usual_price = max(precomputed[1] if precomputed else float(np.median(prices)), 1e-6)
                utilities -= cushion_gap * (
                    household_cfg.trade_down_quality_drop * lavishness * qualities
                    + household_cfg.trade_down_price_weight * sensitivity * (prices / usual_price)
                )
            # Add deterministic seeded noise to break ties in purchasing decisions.
            if household_cfg.fix_seller_choice_noise:
                utilities += self._firm_tie_break_noise(category, firm_ids)
            else:
                utilities += self._get_purchase_tie_break_noise(category, len(utilities))

            # Switching friction - determine primary firm
            best_idx = int(utilities.argmax())
            best_fid = int(firm_ids[best_idx])
            best_util = float(utilities[best_idx])
            # Build utility map only for switching friction check
            primary = self.current_primary_firm.get(category)
            if primary is not None:
                primary_arr = np.where(firm_ids == primary)[0]
                if primary_arr.size > 0:
                    current_util = float(utilities[int(primary_arr[0])])
                    friction = self._get_switching_friction(category)
                    if self._beats_primary(best_util, current_util, friction):
                        self.current_primary_firm[category] = best_fid
                        primary_fid = best_fid
                    else:
                        primary_fid = primary
                else:
                    self.current_primary_firm[category] = best_fid
                    primary_fid = best_fid
            else:
                self.current_primary_firm[category] = best_fid
                primary_fid = best_fid

            # Boost the primary firm's weight in the softmax distribution
            primary_mask = firm_ids == primary_fid
            utilities[primary_mask] += 0.5  # Loyalty bonus for primary firm

            max_u = utilities.max()
            weights = np.exp(utilities - max_u)
            weight_sum = weights.sum()
            if weight_sum <= 0:
                continue
            shares = weights / weight_sum

            firm_budgets = category_budget * shares
            quantities = firm_budgets / prices
            cap_ratio = prices / price_cap
            clamped_sensitivity = max(0.2, min(1.5, sensitivity))
            adjustments = np.where(
                cap_ratio > 0.85,
                np.maximum(0.15, 1.0 - clamped_sensitivity * (cap_ratio - 0.85) * 3.0),
                1.0
            )
            quantities *= adjustments
            # Filter to positive quantities and accumulate into planned dict
            pos_mask = quantities > 0
            prices_pos = prices[pos_mask]
            spent = float((quantities[pos_mask] * prices_pos).sum())
            if 0.0 < spent < floor:
                # The minimum-food money is spent on food, not returned by the
                # expensive-seller adjustment.
                quantities = quantities * (floor / spent)
                spent = float((quantities[pos_mask] * prices_pos).sum())
            fids_pos = firm_ids[pos_mask].tolist()
            qtys_pos = quantities[pos_mask].tolist()
            for fid, qty in zip(fids_pos, qtys_pos):
                planned[fid] = planned.get(fid, 0.0) + qty
            remaining_budget = max(0.0, remaining_budget - min(spent, remaining_budget))

        return planned

    def _top_up_minimum_food(
        self,
        planned: Dict[int, float],
        budget: float,
        category_array_cache: Dict[str, Dict[str, object]],
    ) -> Dict[int, float]:
        """
        Raise a planned basket to ``min_food_per_tick`` units of food, or as close as the budget allows.

        A basket that already covers the minimum is returned untouched, and so
        is one with no known Food shop to buy from. Otherwise the household buys
        more from the Food shops it already chose, in the same proportions (from
        the cheapest shop it knows if it chose none), paid for with money the
        basket left unspent, then the housing share, then services. The basket
        never costs more than ``budget``.
        """
        food = category_array_cache.get("food")
        if food is None:
            return planned
        shop_ids, shop_prices, _ = self._filter_category_arrays_to_awareness_pool("food", food)
        if shop_ids.size == 0:
            return planned
        price_of = dict(zip(shop_ids.tolist(), shop_prices.tolist()))
        chosen = {firm_id: qty for firm_id, qty in planned.items() if firm_id in price_of and qty > 0.0}
        food_units = sum(chosen.values())
        missing = self.min_food_per_tick - food_units
        if missing <= 0.0:
            return planned

        food_cost = sum(qty * price_of[firm_id] for firm_id, qty in chosen.items())
        other_costs = {}
        for category in ("housing", "services"):
            arrays = category_array_cache.get(category)
            prices = dict(zip(arrays["firm_ids"].tolist(), arrays["prices"].tolist())) if arrays else {}
            other_costs[category] = {
                firm_id: qty * prices[firm_id] for firm_id, qty in planned.items() if firm_id in prices
            }
        if food_units <= 0.0:
            chosen, food_units = {int(shop_ids[int(shop_prices.argmin())]): 1.0}, 1.0
        price = sum(qty * price_of[firm_id] for firm_id, qty in chosen.items()) / food_units
        extra = min(missing * price, max(0.0, budget - food_cost))
        if extra <= 0.0:
            return planned

        topped_up = dict(planned)
        to_free = extra - max(0.0, budget - food_cost - sum(sum(c.values()) for c in other_costs.values()))
        for costs in other_costs.values():
            cost = sum(costs.values())
            if to_free <= 0.0 or cost <= 0.0:
                continue
            freed = min(to_free, cost)
            for firm_id in costs:
                topped_up[firm_id] *= 1.0 - freed / cost
            to_free -= freed
        for firm_id, qty in chosen.items():
            topped_up[firm_id] = topped_up.get(firm_id, 0.0) + extra / price * qty / food_units
        return topped_up

    # -------------------------------------------------------------------------
    # Section: HouseholdAgent employment and consumption planning
    # -------------------------------------------------------------------------
    @property
    def is_employed(self) -> bool:
        """Check if household is currently employed."""
        return self.employer_id is not None

    @property
    def has_work(self) -> bool:
        """Whether they are at work: for an employer, or running a shop."""
        return self.employer_id is not None or self.runs_firm_id is not None

    @property
    def workplace_id(self) -> Optional[int]:
        """The business they work at: their employer, or else the shop they run."""
        return self.runs_firm_id if self.employer_id is None else self.employer_id

    def weekly_earnings(self, benefit: float) -> float:
        """What they bring in each week before tax: pay from a job and from running a shop, or the benefit."""
        return self.wage + self.manager_pay if self.has_work else benefit

    @property
    def can_work(self) -> bool:
        """
        Check whether the household is healthy enough to participate in labor matching.

        Health below 0.10 means the household is too sick to work this tick.
        The performance multiplier already degrades output for unhealthy workers;
        this threshold only excludes the truly incapacitated.
        """
        return self.health >= 0.10

    def to_dict(self) -> Dict[str, object]:
        """
        Serialize all fields to basic Python types.

        Returns:
            Dictionary representation of the household state
        """
        return {
            "household_id": self.household_id,
            "skills_level": self.skills_level,
            "age": self.age,
            "cash_balance": self.cash_balance,
            "goods_inventory": dict(self.goods_inventory),
            "employer_id": self.employer_id,
            "wage": self.wage,
            "owns_housing": self.owns_housing,
            "renting_from_firm_id": self.renting_from_firm_id,
            "monthly_rent": self.monthly_rent,
            "rent_arrears": self.rent_arrears,
            "rent_notice_remaining": self.rent_notice_remaining,
            "lease_renewal_tick": self.lease_renewal_tick,
            "payment_pre_policy_liquidity": self.payment_pre_policy_liquidity if math.isfinite(self.payment_pre_policy_liquidity) else None,
            "payment_care_episode_id": self.payment_care_episode_id,
            "payment_care_due_tick": self.payment_care_due_tick,
            "payment_care_due_retry": self.payment_care_due_retry,
            "payment_care_planning_liquidity": self.payment_care_planning_liquidity,
            "payment_care_accepted_quote": self.payment_care_accepted_quote if math.isfinite(self.payment_care_accepted_quote) else None,
            "met_housing_need": self.met_housing_need,
            "spending_tendency": self.spending_tendency,
            "food_preference": self.food_preference,
            "services_preference": self.services_preference,
            "housing_preference": self.housing_preference,
            "healthcare_preference": self.healthcare_preference,
            "healthcare_request_base_chance_pct": self.healthcare_request_base_chance_pct,
            "quality_lavishness": self.quality_lavishness,
            "frugality": self.frugality,
            "usual_spending": self.usual_spending,
            "last_week_payout": self.last_week_payout,
            "shop_employer_id": self.shop_employer_id,
            "weeks_in_job": self.weeks_in_job,
            "runs_firm_id": self.runs_firm_id,
            "manager_pay": self.manager_pay,
            "manager_take_home": self.manager_take_home,
            "shop_pay_streak": self.shop_pay_streak,
            "hard_times": self.hard_times,
            "household_service_happiness_base_boost": self.household_service_happiness_base_boost,
            "healthcare_urgency_threshold": self.healthcare_urgency_threshold,
            "healthcare_critical_threshold": self.healthcare_critical_threshold,
            "morale_employed_boost": self.morale_employed_boost,
            "morale_unemployed_penalty": self.morale_unemployed_penalty,
            "morale_unhoused_penalty": self.morale_unhoused_penalty,
            "food_consumed_this_tick": self.food_consumed_this_tick,
            "services_consumed_this_tick": self.services_consumed_this_tick,
            "healthcare_consumed_this_tick": self.healthcare_consumed_this_tick,
            "care_plan_due_ticks": list(self.care_plan_due_ticks),
            "care_plan_heal_deltas": list(self.care_plan_heal_deltas),
            "care_plan_anchor_tick": self.care_plan_anchor_tick,
            "pending_visit_heal_delta": self.pending_visit_heal_delta,
            "pending_healthcare_visits": self.pending_healthcare_visits,
            "next_healthcare_request_tick": self.next_healthcare_request_tick,
            "last_checkup_tick": self.last_checkup_tick,
            "queued_healthcare_firm_id": self.queued_healthcare_firm_id,
            "healthcare_queue_enter_tick": self.healthcare_queue_enter_tick,
            "consumption_budget_share": self.consumption_budget_share,
            "good_weights": dict(self.good_weights),
            "category_weights": dict(self.category_weights),
            "savings_rate_target": self.savings_rate_target,
            "purchase_styles": dict(self.purchase_styles),
            "quality_preference_weight": self.quality_preference_weight,
            "price_sensitivity": self.price_sensitivity,
            "category_experience": dict(self.category_experience),
            "price_beliefs": dict(self.price_beliefs),
            "expected_wage": self.expected_wage,
            "reservation_wage": self.reservation_wage,
            "price_expectation_alpha": self.price_expectation_alpha,
            "wage_expectation_alpha": self.wage_expectation_alpha,
            "reservation_markup_over_benefit": self.reservation_markup_over_benefit,
            "default_price_level": self.default_price_level,
            "min_cash_for_aggressive_job_search": self.min_cash_for_aggressive_job_search,
            "min_food_per_tick": self.min_food_per_tick,
            "min_services_per_tick": self.min_services_per_tick,
            "medical_training_status": self.medical_training_status,
            "medical_training_start_tick": self.medical_training_start_tick,
            "medical_school_debt_principal": self.medical_school_debt_principal,
            "medical_school_debt_remaining": self.medical_school_debt_remaining,
            "medical_school_payment_per_tick": self.medical_school_payment_per_tick,
            "medical_doctor_capacity_cap": self.medical_doctor_capacity_cap,
            "bank_deposit": self.bank_deposit,
            "medical_loan_principal": self.medical_loan_principal,
            "medical_loan_remaining": self.medical_loan_remaining,
            "medical_loan_bank_serviced": self.medical_loan_bank_serviced,
        }

    def _money_within_reach(self) -> float:
        """Money this household weighs when deciding to borrow or to look for work.

        On ``income_first`` with ``count_bank_savings`` on, this is cash plus the
        deposits the bank would pay out this week; otherwise cash alone.
        """
        if CONFIG.payment_sequence == "income_first" and CONFIG.households.count_bank_savings:
            return accessible_liquidity(self.cash_balance, self.bank_deposit)
        return self.cash_balance

    def pay_on_offer(self, wage_offer: float, category: str) -> float:
        """What a basic offer in ``category`` would pay this worker.

        The same skill and experience extras labor matching adds at hiring.
        """
        experience_years = self.category_experience.get(category, 0) / 52.0
        return wage_offer * (1.0 + self.skills_level * 0.25 + min(experience_years * 0.03, 0.3))

    def lowest_offer_over_benefit(self, category: str, benefit: float, wage_tax_share: float) -> float:
        """Basic offer in ``category`` at which a job leaves someone out of work better off than the benefit.

        ``wage_tax_share`` is the share of pay that wage tax takes; the benefit
        is not taxed. How much better is their own ``reservation_markup_over_benefit``.
        """
        pay_wanted = benefit * float(self.reservation_markup_over_benefit or 1.0) / (1.0 - wage_tax_share)
        return pay_wanted / self.pay_on_offer(1.0, category)

    def pay_worth_moving_for(self, category: str, employer_category: Optional[str]) -> float:
        """Pay that makes a job in ``category`` worth leaving the current one for (``know_your_worth``)."""
        raise_wanted = self.job_switch_threshold
        if category != employer_category:
            raise_wanted *= CONFIG.households.trade_change_raise
        return self.wage * (1.0 + raise_wanted)

    def _better_job_offer(
        self, category_posted_wages: Optional[Dict[str, float]], employer_category: Optional[str],
    ) -> Optional[float]:
        """The basic offer that is worth moving for, or None when no trade pays enough more (``know_your_worth``).

        A worker wants its own ``job_switch_threshold`` as a raise, and
        ``trade_change_raise`` times that to leave its trade. It aims for the
        trade whose average offer beats that by most. Housing and healthcare
        hire separately.
        """
        best, best_offer = 0.0, None
        for category, posted in (category_posted_wages or {}).items():
            if category.lower() in {"housing", "healthcare"} or posted <= 0.0:
                continue
            pay_wanted = max(0.01, self.pay_worth_moving_for(category, employer_category))
            extras = self.pay_on_offer(1.0, category)
            ratio = posted * extras / pay_wanted
            if ratio >= 1.0 and (best_offer is None or ratio > best):
                best, best_offer = ratio, pay_wanted / extras
        return best_offer

    def plan_labor_supply(
        self,
        unemployment_benefit: float = 0.0,
        mean_posted_wage: float = 0.0,
        category_posted_wages: Optional[Dict[str, float]] = None,
        employer_category: Optional[str] = None,
        category_expected_prices: Optional[Dict[str, float]] = None,
        *,
        _cfg=None,
        _everyday: Optional[bool] = None,
    ) -> Dict[str, object]:
        """
        Decide whether to search for job and what wage to require.

        Uses the household's reservation_wage field, which is adapted over time
        from realized labor outcomes in apply_labor_outcome().

        Does not mutate state; returns a plan dict.

        Args:
            unemployment_benefit: Government support (unused - kept for API compatibility)
            mean_posted_wage: Mean wage currently being posted by hiring firms.
                Used as a fallback newspaper signal.
            category_posted_wages: Optional per-category posted wage means.
            employer_category: Current employer category for employed workers.
            category_expected_prices: Median posted price per lowercase category,
                passed only under ``fix_category_price_beliefs`` (audit B11);
                None keeps the old price_beliefs["housing"/"food"] lookups.

        Returns:
            Dict with household_id, searching_for_job, reservation_wage, skills_level,
            and job_switching (True if an employed worker is actively shopping for better pay)
        """
        cfg = get_config() if _cfg is None else _cfg
        hh_config = cfg.households
        reservation_wage_for_tick = self.reservation_wage

        # Dynamic living cost based on price beliefs
        if category_expected_prices is not None:
            expected_housing_price = category_expected_prices.get("housing", self.default_price_level)
            expected_food_price = category_expected_prices.get("food", self.default_price_level)
        else:
            expected_housing_price = self.price_beliefs.get("housing", self.default_price_level)
            expected_food_price = self.price_beliefs.get("food", self.default_price_level)
        living_cost = 0.3 * expected_housing_price + self.min_food_per_tick * expected_food_price

        # Desperation scaling: the worse off you are, the lower your standards.
        desperation = 0.0

        # Money desperation: ramps from 0→1 as money within reach drops below 2× living cost
        if _everyday is None:
            _everyday = cfg.payment_sequence == "income_first" and hh_config.count_bank_savings
        if _everyday:
            dep = self.bank_deposit
            money = self.cash_balance + 0.90 * (dep if dep > 0.0 else 0.0)
        else:
            money = self.cash_balance
        cash_threshold = living_cost * 2.0
        if money < cash_threshold:
            denom = cash_threshold if cash_threshold >= 1.0 else 1.0
            ratio = money / denom
            desperation += 1.0 - (ratio if ratio > 0.0 else 0.0)

        # Health desperation: sick people can't be picky
        health = self.health
        if health < 0.5:
            desperation += (0.5 - health) * 2.0  # 0→1 as health 0.5→0

        # Unemployment duration desperation: patience runs out
        unemp_dur = self.unemployment_duration
        if unemp_dur > 0:
            dur_denom = hh_config.unemployed_forced_dissaving_duration * 0.4
            if dur_denom < 1.0:
                dur_denom = 1.0
            d_part = unemp_dur / dur_denom
            desperation += 1.0 if d_part > 1.0 else d_part

        # Homelessness desperation: unhoused households accept lower wages faster
        if self.renting_from_firm_id is None:
            desperation += 0.3

        # Clamp total desperation to [0, 1]
        desperation *= 0.5
        if desperation > 1.0:
            desperation = 1.0

        # Scale reservation wage: at full desperation, accept desperation_wage_discount of normal
        wage_floor_fraction = 1.0 - (1.0 - hh_config.desperation_wage_discount) * desperation
        reservation_wage_for_tick *= wage_floor_fraction

        is_employed = self.employer_id is not None
        if not is_employed and mean_posted_wage > 0.0:
            benefit_floor = unemployment_benefit * hh_config.min_job_premium_over_unemployment
            anchor_offer = mean_posted_wage * hh_config.unemployed_market_anchor_offer_fraction
            market_acceptance_target = benefit_floor if benefit_floor >= anchor_offer else anchor_offer
            anchor_ticks = float(hh_config.unemployed_market_anchor_ticks)
            if anchor_ticks < 1.0:
                anchor_ticks = 1.0
            market_pressure = unemp_dur / anchor_ticks
            if market_pressure > 1.0:
                market_pressure = 1.0
            market_anchored_reservation = (
                (1.0 - market_pressure) * reservation_wage_for_tick
                + market_pressure * market_acceptance_target
            )
            if market_anchored_reservation < reservation_wage_for_tick:
                reservation_wage_for_tick = market_anchored_reservation

        # Absolute floor: never go below $1 (any job beats no job)
        if reservation_wage_for_tick < 1.0:
            reservation_wage_for_tick = 1.0

        # Search if unemployed or if money stress is severe.
        searching_for_job = (not is_employed) or (money < living_cost)

        posted_wage_signal = mean_posted_wage
        if (
            is_employed
            and employer_category is not None
            and category_posted_wages is not None
            and category_posted_wages.get(employer_category, 0.0) > 0.0
        ):
            posted_wage_signal = float(category_posted_wages[employer_category])

        # On-the-job search ("newspaper" mechanic)
        can_work = health >= 0.10
        med_status = self.medical_training_status
        job_switching = False
        if (is_employed
                and can_work
                and med_status != "student" and med_status != "resident" and med_status != "doctor"
                and self.job_search_cooldown <= 0
                and posted_wage_signal > 0.0):
            if cfg.payment_sequence == "income_first" and hh_config.know_your_worth:
                better_offer = self._better_job_offer(category_posted_wages, employer_category)
                if better_offer is not None:
                    searching_for_job = job_switching = True
                    reservation_wage_for_tick = 1.0 if better_offer < 1.0 else better_offer
            elif posted_wage_signal >= self.wage * (1.0 + self.job_switch_threshold):
                searching_for_job = True
                job_switching = True

        if not can_work:
            searching_for_job = False
            job_switching = False

        return {
            "household_id": self.household_id,
            "searching_for_job": searching_for_job,
            "reservation_wage": reservation_wage_for_tick,
            "skills_level": self.skills_level,
            "medical_only": med_status == "resident" or med_status == "doctor",
            "job_switching": job_switching,
        }

    def tick_job_search_cooldown(self, rng: "random.Random") -> None:
        """Decrement job search cooldown and reset when it expires.

        Called once per tick by the economy before plan_labor_supply.
        Reset uses 52 ± up to 5 ticks of jitter so workers don't
        synchronise after the first reset.
        """
        if self.job_search_cooldown > 0:
            self.job_search_cooldown -= 1
        else:
            # Reset: will be able to check next year (± jitter)
            self.job_search_cooldown = 52 + rng.randint(-5, 5)

    def maybe_request_consumption_loan(
        self, bank: Optional["BankAgent"] = None, *, _everyday: Optional[bool] = None,
    ) -> None:
        """Fix 25: Request a small consumption loan if money within reach is critically low.

        Conditions: money within reach (see ``_money_within_reach``) below subsistence, credit score >= 0.4, total
        consumption debt < 4× weekly wage.  Sets needs_consumption_loan and
        consumption_loan_amount flags for processing by the economy.
        """
        self.needs_consumption_loan = False
        self.consumption_loan_amount = 0.0

        if _everyday is None:
            money = self._money_within_reach()
        elif _everyday:
            dep = self.bank_deposit
            money = self.cash_balance + 0.90 * (dep if dep > 0.0 else 0.0)
        else:
            money = self.cash_balance
        if money >= self.subsistence_min_cash:
            return
        if bank is None:
            return

        credit_score = bank.household_credit_scores.get(self.household_id, 0.5)
        if credit_score < 0.4:
            return

        amount = self.subsistence_min_cash * 4.0

        # Leverage check: total consumption debt < 4× weekly income baseline
        weekly_wage = self.weekly_earnings(self.expected_wage * 0.5)
        income_baseline = max(weekly_wage, self.subsistence_min_cash)
        if self.consumption_loan_remaining + amount > income_baseline * 4.0:
            return

        self.needs_consumption_loan = True
        self.consumption_loan_amount = amount

    # -------------------------------------------------------------------------
    # Section: HouseholdAgent healthcare demand and medical finance
    # -------------------------------------------------------------------------
    def _deterministic_unit_random(self, current_tick: int, salt: int = 0, *, _seed: Optional[int] = None) -> float:
        """
        Fast deterministic pseudo-random draw in [0, 1) without object allocation.
        """
        seed = (
            (int(_get_active_config().random_seed) if _seed is None else _seed)
            ^ ((self.household_id + 1) * 2_654_435_761)
            ^ ((current_tick + 1) * 2_246_822_519)
            ^ ((salt + 1) * 3_266_489_917)
        ) & 0xFFFFFFFF
        seed = (1_664_525 * seed + 1_013_904_223) & 0xFFFFFFFF
        return seed / 4_294_967_296.0

    def should_request_healthcare_service(
        self,
        current_tick: int,
        *,
        _seed: Optional[int] = None,
        _plan_interval: Optional[int] = None,
        _max_visits: Optional[int] = None,
        _max_gap: Optional[int] = None,
    ) -> bool:
        """
        Probabilistic healthcare demand model with follow-up episodes.

        1) Episode trigger probability (annualized):
           base_chance_pct + missing_health_pct
        2) Multi-visit episode size scales with missing health.
        3) Follow-ups are spaced over time so one household does not monopolize care.
        """
        if current_tick < self.next_healthcare_request_tick:
            return False

        if self.pending_healthcare_visits <= 0:
            missing_health_pct = (1.0 - self.health) * 100.0
            if missing_health_pct < 0.0:
                missing_health_pct = 0.0
            elif missing_health_pct > 100.0:
                missing_health_pct = 100.0
            base_chance_pct = float(self.healthcare_request_base_chance_pct)
            if base_chance_pct < 0.0:
                base_chance_pct = 0.0
            elif base_chance_pct > 50.0:
                base_chance_pct = 50.0
            annual_chance_pct = base_chance_pct + missing_health_pct
            if annual_chance_pct > 100.0:
                annual_chance_pct = 100.0

            # Spread annual chance across the planning window to keep per-tick load stable.
            if _plan_interval is None:
                hc_cfg = _get_active_config().households
                demand_window_ticks = int(hc_cfg.healthcare_plan_interval_ticks)
                if demand_window_ticks < 1:
                    demand_window_ticks = 1
            else:
                demand_window_ticks = _plan_interval
            tick_request_probability = annual_chance_pct / (100.0 * demand_window_ticks)

            raw_seed = int(_get_active_config().random_seed) if _seed is None else _seed
            s = (
                raw_seed
                ^ ((self.household_id + 1) * 2_654_435_761)
                ^ ((current_tick + 1) * 2_246_822_519)
                ^ (18 * 3_266_489_917)
            ) & 0xFFFFFFFF
            s = (1_664_525 * s + 1_013_904_223) & 0xFFFFFFFF
            if s / 4_294_967_296.0 >= tick_request_probability:
                return False

            max_visits = max(1, int(_get_active_config().households.healthcare_episode_max_visits)) if _max_visits is None else _max_visits
            additional_visits = int(round((missing_health_pct / 100.0) * (max_visits - 1)))
            v = 1 + additional_visits
            self.pending_healthcare_visits = 1 if v < 1 else (max_visits if v > max_visits else v)

        visits_remaining = self.pending_healthcare_visits if self.pending_healthcare_visits > 1 else 1
        missing_health = 1.0 - self.health
        if missing_health < 0.0:
            missing_health = 0.0
        self.pending_visit_heal_delta = missing_health / float(visits_remaining)
        rem = self.pending_healthcare_visits - 1
        self.pending_healthcare_visits = rem if rem > 0 else 0

        max_gap = max(1, int(_get_active_config().households.healthcare_followup_gap_max_ticks)) if _max_gap is None else _max_gap
        gap_ticks = 1 + int(self.health * (max_gap - 1))
        self.next_healthcare_request_tick = current_tick + gap_ticks
        return True

    def medical_visit_capacity(self) -> float:
        """
        Visits per tick contributed by this household when employed at healthcare firm.
        """
        if self.medical_training_status == "doctor":
            capped = max(0.5, self.medical_doctor_capacity_cap)
            return min(capped, 2.0 + 1.0 * self.skills_level)
        return 0.0

    def take_medical_loan(self, loan_amount: float) -> None:
        """
        Take out a medical loan to cover healthcare costs.

        Loan terms:
        - Interest rate: 1-3% annually (random, scaled by 52 ticks/year)
        - Amount owed: the amortized total over a 52-tick term (``v2_payment``)
        - Repayment: 10% of wage per tick
        - Only available to employed households

        Args:
            loan_amount: Amount to borrow for medical expenses
        """

        # Deterministic interest rate seeded by household and loan amount so runs are reproducible
        _loan_rng = random.Random(CONFIG.random_seed + self.household_id * 6_700_417 + int(loan_amount * 100))
        annual_interest_rate = _loan_rng.uniform(0.01, 0.03)

        # Amount owed: the amortized total over the bank medical loan's 52-tick
        # term (payment_loans.v2_payment), as bank loans charge. Repayment below
        # still follows make_medical_loan_payment's wage-floor rule.
        from payment_loans import v2_payment
        term_ticks = 52
        total_repayment = term_ticks * v2_payment(
            loan_amount, annual_interest_rate, term_ticks, int(CONFIG.time.ticks_per_year)
        )

        # Set loan terms
        self.medical_loan_principal = loan_amount
        self.medical_loan_remaining = total_repayment
        self.medical_loan_payment_per_tick = 0.0
        self.medical_loan_bank_serviced = False

        # Grant the loan (add to cash balance)
        self.cash_balance += loan_amount
        self.add_ledger_flow("bank", loan_amount)

    def legacy_medical_installment_due(self) -> float:
        """This tick's scheduled payment on the legacy unregistered medical loan (0 if none)."""
        if self.medical_loan_remaining <= 0 or self.medical_loan_bank_serviced:
            return 0.0
        min_wage = CONFIG.government.default_unemployment_benefit * CONFIG.government.wage_floor_multiplier
        return min(0.10 * min_wage, self.medical_loan_remaining)

    def make_medical_loan_payment(self) -> float:
        """
        Service only the legacy unregistered medical loan, using the wage floor.

        Registered bank loans (including treasury-funded ones) are settled by
        Economy._collect_bank_loan_repayments before household settlement.

        Returns:
            Amount paid toward loan this tick

        Mutates state by deducting payment from cash and reducing loan balance.
        """
        if self.medical_loan_remaining <= 0 or self.medical_loan_bank_serviced:
            return 0.0

        payment_amount = min(self.legacy_medical_installment_due(), self.cash_balance)

        if payment_amount <= 0:
            return 0.0

        self.cash_balance -= payment_amount
        self.medical_loan_remaining -= payment_amount
        self.add_ledger_flow("bank", -payment_amount)

        if self.medical_loan_remaining <= 0:
            self.medical_loan_payment_per_tick = 0.0
            self.medical_loan_principal = 0.0

        return payment_amount

    # -------------------------------------------------------------------------
    # Section: HouseholdAgent outcomes, education, and wellbeing
    # -------------------------------------------------------------------------
    def apply_labor_outcome(
        self,
        outcome: Dict[str, object],
        market_wage_anchor: Optional[float] = None,
        current_tick: int = 0,
        *,
        _hh_config=None,
        _everyday: Optional[bool] = None,
        _weekly_learning: Optional[bool] = None,
    ) -> None:
        """
        Update employment status and wage beliefs based on labor market outcome.

        Mutates state.

        Args:
            outcome: Dict with employer_id (int | None), wage (float), and employer_category (str | None)
            market_wage_anchor: Optional market-paid wage to nudge expectations toward
            current_tick: Current simulation tick (for rate-limiting skill/wage growth)
        """
        self.employer_id = outcome["employer_id"]
        self.wage = outcome["wage"]
        self._apply_labor_history(
            outcome.get("employer_category"), market_wage_anchor, current_tick,
            _hh_config=_hh_config, _everyday=_everyday, _weekly_learning=_weekly_learning,
        )

    def _apply_labor_history(
        self, employer_category: Optional[str],
        market_wage_anchor: Optional[float] = None, current_tick: int = 0,
        *,
        _hh_config=None,
        _everyday: Optional[bool] = None,
        _weekly_learning: Optional[bool] = None,
    ) -> None:
        """Credit history once after the coordinator finalizes funded employment."""
        hh_config = get_config().households if _hh_config is None else _hh_config

        # Track experience in category (increment by 1 tick if employed)
        if self.employer_id is not None or self.runs_firm_id is not None:
            self.unemployment_duration = 0
            if employer_category is not None:
                cat_exp = self.category_experience
                cat_exp[employer_category] = cat_exp.get(employer_category, 0) + 1

            weekly_learning = (
                bool(hh_config.skills_dynamics and hh_config.skills_weekly_learning)
                if _weekly_learning is None else _weekly_learning
            )
            if weekly_learning:
                self.employed_ticks_since_skill_update = 0
                self.last_skill_update_tick = current_tick
            else:
                self.employed_ticks_since_skill_update += 1
                if current_tick - self.last_skill_update_tick >= 52:
                    skill_improvement = self.skill_growth_rate * (1.0 - self.skills_level)
                    total_improvement = skill_improvement * self.employed_ticks_since_skill_update
                    new_skill = self.skills_level + total_improvement
                    self.skills_level = 1.0 if new_skill > 1.0 else new_skill
                    self.last_skill_update_tick = current_tick
                    self.employed_ticks_since_skill_update = 0

        # Update wage expectations
        if self.employer_id is not None and self.wage > 0.0:
            # Employed: update expected wage toward actual wage
            alpha = self.wage_expectation_alpha
            self.expected_wage = alpha * self.wage + (1.0 - alpha) * self.expected_wage
        elif self.runs_firm_id is None:
            self.unemployment_duration += 1

            # Adaptive decay: the more desperate, the faster expectations drop.
            dur_p = self.unemployment_duration * hh_config.duration_pressure_rate
            duration_pressure = hh_config.duration_pressure_cap if dur_p > hh_config.duration_pressure_cap else dur_p
            # Cash pressure: broke people adjust fast
            cash_pressure = 0.0
            cash_threshold = hh_config.poverty_threshold
            if _everyday is None:
                money = money_in_reach(self)
            elif _everyday:
                dep = self.bank_deposit
                money = self.cash_balance + 0.90 * (dep if dep > 0.0 else 0.0)
            else:
                money = self.cash_balance
            if money < cash_threshold:
                denom = cash_threshold if cash_threshold >= 1.0 else 1.0
                cp = (cash_threshold - money) / denom * hh_config.happiness_pressure_cap
                cash_pressure = hh_config.happiness_pressure_cap if cp > hh_config.happiness_pressure_cap else cp
            # Health pressure: sick people take what they can get
            health_pressure = 0.0
            if self.health < hh_config.happiness_threshold:
                hp = (hh_config.happiness_threshold - self.health) * hh_config.happiness_pressure_rate
                health_pressure = 0.2 if hp > 0.2 else hp

            df = hh_config.base_wage_decay - duration_pressure - cash_pressure - health_pressure
            decay_factor = hh_config.min_decay_factor if df < hh_config.min_decay_factor else df
            de = self.expected_wage * decay_factor
            decayed_expectation = hh_config.wage_floor if de < hh_config.wage_floor else de

            if market_wage_anchor is not None:
                anchor_weight = hh_config.unemployed_market_anchor_weight
                self.expected_wage = (
                    (1.0 - anchor_weight) * decayed_expectation
                    + anchor_weight * market_wage_anchor
                )
            else:
                self.expected_wage = decayed_expectation

        # Reservation wage tracks expected wage — faster when desperate
        if self.unemployment_duration > 5:
            res_rate = hh_config.reservation_adjustment_rate * 3.0
        else:
            res_rate = hh_config.reservation_adjustment_rate * 1.5
        self.reservation_wage = res_rate * self.expected_wage + (1.0 - res_rate) * self.reservation_wage

    def maybe_active_education(self) -> float:
        """
        Buy a lesson when unemployed, below 0.5 skill and holding over $300 in cash.

        ``Economy._train_if_worth_it`` replaces this test when
        ``CONFIG.households.train_when_worth_it`` applies.

        Returns:
            float: Cost paid if education was pursued, 0.0 otherwise
        """
        if self.has_work:
            return 0.0
        if self.skills_level >= 0.5 or self.cash_balance <= 300.0:
            return 0.0
        return self.buy_lesson()

    def training_pays_off(self) -> bool:
        """Whether one lesson earns back its price within the years this person is willing to wait.

        The person takes the pay they expect to earn and works out how much more
        the added skill would bring, given their best experience.
        """
        root_cfg = _get_active_config()
        cfg = root_cfg.households
        low, high = cfg.frugality_range
        patience = min(1.0, max(0.0, (self.frugality - low) / (high - low))) if high > low else 0.5
        shortest, longest = cfg.training_patience_years
        trade = max(self.category_experience, key=self.category_experience.get, default="")
        gain = min(cfg.training_skill_gain, 1.0 - self.skills_level)
        raise_a_week = self.expected_wage * 0.25 * gain / self.pay_on_offer(1.0, trade)
        years = shortest + (longest - shortest) * patience
        return raise_a_week * root_cfg.time.ticks_per_year * years >= cfg.training_cost

    def buy_lesson(self) -> float:
        """Pay for one lesson in cash and gain its skill. Returns the price paid, 0.0 if cash is short."""
        price = CONFIG.households.training_cost
        if self.cash_balance + 1e-9 >= price:  # a bank withdrawal can land a hair short
            cost = min(price, self.cash_balance)
            self.cash_balance -= cost
            before = self.skills_level
            self.skills_level = min(1.0, self.skills_level + CONFIG.households.training_skill_gain)
            if CONFIG.households.skills_dynamics:
                # Paid schooling is not an on-the-job gain: it raises the floor
                # that wear-off while out of work stops at, so it is not lost.
                if self.skill_floor is None:
                    self.skill_floor = before
                self.skill_floor = min(1.0, self.skill_floor + (self.skills_level - before))
            self.education_active_this_tick = True
            self.add_ledger_flow("education", -cost)
            return cost  # Return cost so caller can route it back into the economy
        return 0.0

    def get_performance_multiplier(self) -> float:
        """
        Calculate overall performance multiplier based on wellbeing.

        Feature 4: Floor raised from 0.5x to 0.75x to prevent doom loop.
        A depressed worker is slower, but not catastrophically unproductive.

        Returns:
            Multiplier in range [0.75, 1.5]
            - Lowest wellbeing  = 0.75x performance
            - Perfect wellbeing = 1.50x performance
        """
        hc = _get_active_config().households

        wellbeing_score = (
            self.morale * hc.performance_morale_weight +
            self.health * hc.performance_health_weight +
            self.happiness * hc.performance_happiness_weight
        )

        # Map [0, 1] wellbeing → [min_mult, max_mult]
        perf_range = hc.performance_max_multiplier - hc.performance_min_multiplier
        performance_multiplier = hc.performance_min_multiplier + (wellbeing_score * perf_range)

        return performance_multiplier


# -----------------------------------------------------------------------------
# Section: FirmAgent state and serialization
# -----------------------------------------------------------------------------
@dataclass(slots=True)
class FirmHealthSnapshot:
    """Shared per-tick firm health inputs used by multiple planners."""

    cash_runway_ticks: float
    smoothed_profit_margin: float
    sell_through_rate: float
    inventory_weeks: float
    unfilled_positions_streak: int
    worker_turnover_this_tick: int
    survival_mode: bool
    burn_mode: bool
    category_wage_anchor_p75: float


# decision_diagnostics keys written only by the firm planners (plan_production_and_labor,
# plan_capital_investment, plan_pricing, plan_wage and their helpers). Cleared at the
# start of each tick's planning (audit B22). Other writers (labor apply, settlement,
# the economy) own their keys; healthcare_current_profit_margin and
# healthcare_target_margin are shared with settlement and are left alone.
_PLANNER_DIAGNOSTIC_PREFIXES = (
    "hiring_block_", "survival_turnaround_", "production_governor_", "services_",
    "pricing_", "housing_", "baseline_food_", "expected_sales_", "capital_", "lost_sales_",
    "wage_review_",
)
_PLANNER_DIAGNOSTIC_KEYS = frozenset((
    "adaptive_hiring_allowed", "demand_supports_hiring", "hire_limit_effective",
    "last_tick_unmet_units", "observed_demand_units", "raw_lost_sales_units",
    "stockout_expected_sales_step_cap", "max_affordable_base_wage",
    "median_rejected_reservation_wage", "reservation_gap_wage_offer_next", "wage_raise_reason",
    "healthcare_break_even_price", "healthcare_queue_overload_ratio",
    "healthcare_surge_multiplier", "healthcare_target_price",
    "service_break_even_price", "service_capacity_for_pricing", "service_debt_service_for_pricing",
    "service_markup_next", "service_total_cost_per_unit", "service_utilization",
    "service_utilization_for_wage_recovery", "service_variable_cost_per_unit",
    "service_wage_bill_for_pricing", "service_wage_recovery_cut", "service_weak_demand_streak",
))


@dataclass(frozen=True, slots=True)
class ServiceSpaceObservation:
    """One qualifying week of installed capacity and settled Services demand."""

    tick: int
    installed_places: int
    Q: float
    S: float
    R: float
    L: float
    p: float
    c: float
    g: Optional[float] = None
    O: Optional[float] = None

    def is_valid(self) -> bool:
        values = (self.Q, self.S, self.R, self.L, self.p, self.c,
                  getattr(self, "g", None), getattr(self, "O", None))
        if not all(isinstance(value, (int, float)) and math.isfinite(value) and value >= 0
                   for value in values):
            return False
        unit_tolerance = 1e-6
        return (
            self.Q > 0 and self.S / self.Q >= 0.95
            and self.S <= self.Q + unit_tolerance
            and self.R <= self.S + unit_tolerance and self.O <= self.L + unit_tolerance
        )


@dataclass(slots=True)
class FirmAgent(AgentMixin):
    """Represents a firm in the economic simulation.

    Firms produce goods, hire workers, set prices and wages, and respond
    to market conditions.  Each firm is assigned a personality
    (aggressive / moderate / conservative) that governs its risk tolerance,
    price adjustment speed, and R&D intensity.

    Behavior is deterministic when the simulation RNG is seeded — per-agent
    random draws derive from the firm's ID so that identical seeds produce
    identical trajectories.
    """

    # Identity & product (required fields first)
    firm_id: int
    good_name: str
    cash_balance: float
    inventory_units: float

    # Identity & product (optional fields with defaults)
    good_category: str = "Generic"  # e.g., "Food", "Housing", "Services"
    quality_level: float = 5.0  # 0-10 scale, affects market share
    employees: List[int] = field(default_factory=list)  # household_ids
    owners: List[int] = field(default_factory=list)  # household_ids who own this firm

    # Production & technology
    expected_sales_units: float = 100.0  # moving average
    production_capacity_units: float = 200.0  # max units per tick
    productivity_per_worker: float = 10.0  # units per worker per tick
    units_per_worker: float = 20.0  # hiring heuristic target

    # Labour market state
    wage_offer: float = 50.0
    payment_wage_arrears: float = 0.0
    payment_prior_unmet_units: float = 0.0
    planned_headcount: int = 0
    planned_hires_count: int = 0
    planned_layoffs_ids: List[int] = field(default_factory=list)
    last_tick_planned_hires: int = 0
    last_tick_actual_hires: int = 0
    unfilled_positions_streak: int = 0
    last_tick_unfilled_vacancies: int = 0
    last_tick_reservation_reject_count: int = 0
    last_tick_median_rejected_reservation_wage: float = 0.0
    last_tick_failed_match_reason: str = ""

    # Pricing & costs
    unit_cost: float = 5.0  # cost per unit produced
    pricing_operating_unit_cost: float = 0.0  # cash operating cost per stable-throughput unit (no depreciation); used for price floors
    markup: float = 0.3  # markup over unit_cost
    price: float = 6.5  # current price

    # Quality and R&D
    rd_spending_rate: float = 0.05  # fraction of revenue spent on R&D each tick
    quality_improvement_per_rd_dollar: float = 0.0002  # quality points per $ of R&D (slowed 50x)
    quality_decay_rate: float = 0.0  # quality decay removed
    accumulated_rd_investment: float = 0.0  # total R&D spending lifetime
    research_state: Optional[ResearchState] = None
    usual_costs: float = 0.0  # Weekly costs owners plan their cushion for (owners_take_spare_cash)

    # Hidden happiness boost (Services category only) - households don't know this value
    happiness_boost_per_unit: float = 0.0  # 0.0 to 0.05 happiness gain per unit consumed

    # Healthcare service mode (non-storable): queue + visit capacity
    healthcare_queue: List[int] = field(default_factory=list)
    healthcare_capacity_per_worker: float = 0.0
    healthcare_backlog_horizon_ticks: float = 0.0
    healthcare_arrivals_ema: float = 0.0
    healthcare_requests_last_tick: float = 0.0
    healthcare_completed_visits_last_tick: float = 0.0
    healthcare_idle_streak: int = 0
    healthcare_capacity_carryover: float = 0.0
    rent_arrears_receivable_by_tenant: Dict[int, float] = field(default_factory=dict)

    # Config / tuning
    sales_expectation_alpha: float = 0.3  # [0,1] for smoothing sales
    price_adjustment_rate: float = 0.05  # small positive adjustment rate
    wage_adjustment_rate: float = 0.1  # small positive adjustment rate
    target_inventory_multiplier: float = 1.5  # desired inventory as multiple of expected sales
    min_price: float = 5.0  # hard floor on price
    decision_diagnostics: Dict[str, object] = field(default_factory=dict)
    max_hires_per_tick: int = 2
    max_fires_per_tick: int = 2
    target_inventory_weeks: float = 2.0  # desired weeks of supply buffer
    price_pressure: float = 0.0  # accumulator for pricing control

    # Firm personality & strategy
    # "aggressive": High risk, high reward - invests heavily, adjusts prices aggressively
    # "conservative": Low risk, stable - minimal investment, gradual adjustments
    personality: str = "moderate"  # "aggressive", "moderate", or "conservative"
    investment_propensity: float = 0.05  # Fraction of profits to invest (varies by personality)
    risk_tolerance: float = 0.5  # 0-1 scale, affects pricing and hiring decisions
    is_baseline: bool = False
    baseline_production_quota: float = 500.0
    actual_wages: Dict[int, float] = field(default_factory=dict)
    # (employees list, its length, actual_wages dict, its length, wage_offer, bill);
    # see _current_wage_bill. Cleared by _invalidate_wage_bill_cache.
    _wage_bill_cache: Optional[tuple] = field(default=None, init=False, repr=False, compare=False)
    # Self-financed housing construction cost set by invest_in_unit_expansion and
    # routed to the misc pool by Economy.step (phase 6.6), which resets it to 0.
    _pending_construction_cost: float = field(default=0.0, init=False, repr=False, compare=False)
    last_tick_total_costs: float = 0.0  # Track costs for dividend calculation
    last_tick_operating_cash_cost_nonwage: float = 0.0
    payout_ratio: float = 0.0  # Fraction of net profit paid as dividends
    net_profit: float = 0.0  # Track last tick net profit
    pending_healthcare_worker_bonus: float = 0.0
    # fix_distress_wage_cut_persists only (audit B12): 1 = a distress wage cut
    # happened this tick, 2 = one happened last tick; 0 otherwise.
    distress_wage_cut_state: int = 0
    # Binding policy minimum wage (GovernmentAgent.get_minimum_wage()), set by the
    # economy before each tick's firm planning; 0.0 until then (audit B19).
    policy_minimum_wage: float = 0.0
    # Inflation model (CONFIG.inflation.enabled): True while the economy's annual
    # pay review owns this firm's offer and future contracts (legacy, post-warmup,
    # private Food/Services). Set each tick in firm planning.
    annual_wage_control: bool = False

    # This tick's taxable profit (positive and finite, else 0) and the profit
    # tax settled against it. pricing_profit_tax_rate is the rate plan_pricing
    # grosses up by once a valid week has been recorded; until then the gross-up
    # uses the lever. Left at these defaults on the legacy cash-rank path with
    # headline pricing, so a metrics plugin sees the same zeros as main.
    last_taxable_profit: float = 0.0
    last_profit_tax_paid: float = 0.0
    pricing_profit_tax_rate: float = 0.20
    pricing_profit_tax_rate_known: bool = False
    pricing_rate_nonfinite_count: int = 0

    # Economy grants this only during a legitimate private entry attempt.
    startup_loan_entitled: bool = False
    startup_loan_originated: bool = False

    # Loan tracking (for government startup loans)
    government_loan_principal: float = 0.0  # Original loan amount
    government_loan_remaining: float = 0.0  # Remaining balance
    loan_payment_per_tick: float = 0.0  # Weekly payment amount
    loan_support_ticks: int = 0  # Ticks remaining to meet hiring commitment
    loan_required_headcount: int = 0  # Target headcount promised when accepting aid
    ceo_household_id: Optional[int] = None  # CEO owner (gets high salary)

    # Long-term capital expansion loan tracking (services + housing only).
    last_long_term_loan_tick: int = -10000
    saving_for_space: bool = False  # Its owner wants the big extension and cannot pay for it yet
    total_long_term_loans_received: float = 0.0

    # Housing-specific properties (only for housing firms)
    max_rental_units: int = 0  # Maximum number of tenants (0-50 for housing firms)
    current_tenants: List[int] = field(default_factory=list)  # household_ids renting
    property_tax_rate: float = 0.0  # Annual property tax rate based on units
    land_tax_rate: float = 0.0  # Government's land tax this week, dollars per space (land_tax_all_businesses)
    owner_picks_staff: bool = False  # Whether this shop's owner follows firms.owners_choose_staff this week
    owner: Optional[OwnerCharacter] = None  # The owner's traits (owner_character.py)
    profit_goal: float = 0.0  # Share of sales the owner wants left after every cost
    owner_margin: float = 0.0  # Share of sales left after every cost lately, as the owner sees it
    price_in_mind: Optional[float] = None  # What a Food owner would charge if new tags cost no trouble
    price_held_weeks: int = 0  # Weeks since the price last changed
    people_hired: int = 0  # Hires since warm-up (owner_lessons.py)
    staff_output_multiplier: float = 1.0  # Output of last week's staff against basic workers (``firms.food_staff_raise_capacity``)
    experience_worth: float = 1.0  # How much of the usual gain from years in the trade the owner believes in
    owner_lean_weeks: int = 0  # Weeks in a row the shop left its owner less than an ordinary wage (founders.py)
    second_shop: bool = False  # Opened by someone who already had a business (second_shops.py)
    hired_manager_pay: float = 0.0  # What the manager its owner hired was paid last week
    public_grocer: Optional[PublicGrocer] = None  # What the public grocer knows of the food trade (starter_shops.py)
    quality_spending_seen: float = 0.0  # accumulated_rd_investment at the owner's last look
    # What the owner learned about the trade (owner_trade_lessons.py)
    owner_setback: float = 0.0  # 1 in a week of nearly running out of money, then fading
    trade_memory: Optional[TradeMemory] = None  # Prices tried and the last look at other shops
    recent_staff_targets: List[int] = field(default_factory=list)  # Staff it needed in recent weeks, newest last
    sees_job_changers: bool = False  # Healthy, nobody spare: may take on someone who asks (owner_picks_staff)
    staff_weeks: Dict[int, int] = field(default_factory=dict)  # Weeks each current worker has been here (owner_picks_staff)
    age_in_ticks: int = 0
    burn_mode: bool = False
    high_inventory_streak: int = 0
    low_inventory_streak: int = 0
    last_units_sold: float = 0.0
    last_units_produced: float = 0.0  # Track production for pricing decisions
    # Temporary productivity multiplier from a random supply shock; decays back
    # to 1.0 (CONFIG.firms.supply_shock_decay_per_tick) (audit B26).
    supply_shock_multiplier: float = 1.0
    last_revenue: float = 0.0
    last_profit: float = 0.0
    revenue_ema: float = 0.0
    profit_ema: float = 0.0
    smoothed_profit_margin: float = 0.0
    cash_runway_ticks: float = float("inf")
    last_sell_through_rate: float = 0.5
    inventory_weeks: float = 0.0
    last_tick_raw_lost_sales_units: float = 0.0
    last_tick_lost_sales_used_units: float = 0.0
    last_tick_observed_demand_units: float = 0.0
    last_tick_expected_sales_uncapped: float = 0.0
    last_tick_expected_sales_market_cap: float = 0.0
    lost_sales_streak: int = 0
    # Reality-anchored sales velocity (EMA of actual last_units_sold). Used as
    # denominator for inventory_weeks and production governor so the firm cannot
    # use its own (potentially inflated) expected_sales_units to declare itself
    # under-stocked. Breaks the stockout-expansion feedback loop.
    sales_velocity_ema: float = 0.0
    # Streak/cooldown gating for stockout expansion ratchet so transient
    # stockouts do not compound expectations exponentially.
    stockout_streak: int = 0
    stockout_cooldown: int = 0
    burn_mode_active: bool = False  # Track whether firm is in inventory burn mode
    zero_cash_streak: int = 0  # Consecutive ticks with zero or negative cash
    worker_turnover_this_tick: int = 0  # Workers lost to competitors this tick (on-the-job switching)
    stabilization_disabled: bool = False  # Experiment flag
    survival_mode: bool = False  # Feature 1: Emergency restructuring flag
    pricing_rejection_streak: int = 0  # Consecutive ticks market rejected current price

    # Bank credit tracking (optional — unused when no bank exists)
    bank_loan_principal: float = 0.0       # Sum of active bank loan principals
    bank_loan_remaining: float = 0.0       # Sum of active bank loan remaining balances
    bank_loan_payment_per_tick: float = 0.0  # Total per-tick payment across all bank loans
    trailing_revenue_12t: float = 0.0      # EMA of revenue over ~12 ticks for leverage check

    # Fix 21: Capital stock (two-factor Cobb-Douglas production)
    capital_stock: float = 15.0               # Units of capital (abstract)
    capital_depreciation_rate: float = 0.01   # Fraction depreciated per tick
    capital_cost_per_unit: float = 500.0      # $ per unit of capital
    capital_investment_this_tick: float = 0.0 # Units invested this tick (reset each Phase 1)
    needs_investment_loan: bool = False        # Set in Phase 1; processed in Phase 1.5
    investment_loan_amount: float = 0.0        # $ amount needed from bank
    current_loan_rate: float = 0.05           # Last used lending rate (for MPK calc)

    # Housing expansion loans (for deadlock resolution)
    needs_housing_expansion_loan: bool = False  # Set in Phase 6.6; processed in Phase 6.6b
    housing_expansion_loan_amount: float = 0.0  # $ amount needed from bank for unit expansion

    # Amortizing housing mortgage stack (new DSCR/LTV system)
    housing_active_loans: List[LoanContract] = field(default_factory=list)

    # Services infrastructure upgrades: capacity means employee slots.
    # Desired after-tax return is distinct from the last quote-implied markup.
    service_target_markup_after_tax: Optional[float] = None
    # None initializes to installed slots; later reductions retain their intent.
    service_staffing_target: Optional[int] = None
    service_staffing_recovery_streak: int = 0
    service_staffing_recovery_counted_tick: int = -1
    service_capacity_observation_tick: int = -1
    service_full_utilization_streak: int = 0
    needs_service_infrastructure_loan: bool = False
    service_infrastructure_loan_amount: float = 0.0
    service_infrastructure_loan_remaining: float = 0.0
    service_infrastructure_loan_payment_per_tick: float = 0.0
    service_weak_demand_streak: int = 0
    # age_in_ticks of the tick whose observation the streak last counted (-1: none).
    service_weak_demand_counted_tick: int = -1
    # Rolling firm-specific Services unmet-demand window (last 5 ticks).
    service_unmet_demand_window: List[float] = field(default_factory=list)
    service_space_history: List[ServiceSpaceObservation] = field(default_factory=list)
    # Baseline Food: fire half of employees once at warmup→post-warmup transition.
    baseline_food_post_warmup_transition_done: bool = False
    working_capital_support_ticks: int = 0
    working_capital_loan_received_last_tick: float = 0.0
    working_capital_total_received: float = 0.0
    working_capital_hire_budget_workers: int = 0
    received_bailout_this_tick: bool = False
    received_working_capital_this_tick: bool = False
    last_hiring_block_reason: str = ""
    last_hiring_block_flags: Dict[str, object] = field(default_factory=dict)
    last_working_capital_candidate: bool = False
    last_working_capital_denial_reason: str = ""
    last_working_capital_need: float = 0.0
    last_working_capital_estimated_payment: float = 0.0
    last_working_capital_estimated_net_gain: float = 0.0
    last_viable_expansion_workers: int = 0
    last_marginal_worker_revenue: float = 0.0
    last_marginal_worker_cost: float = 0.0
    last_marginal_worker_margin: float = 0.0
    last_turnaround_candidate: bool = False

    def __post_init__(self):
        """Validate invariants after initialization."""
        if self.production_capacity_units < 0:
            raise ValueError(
                f"production_capacity_units cannot be negative, got {self.production_capacity_units}"
            )
        if self.productivity_per_worker < 0:
            raise ValueError(
                f"productivity_per_worker cannot be negative, got {self.productivity_per_worker}"
            )
        if not (0.0 <= self.quality_level <= 10.0):
            raise ValueError(f"quality_level must be in [0,10], got {self.quality_level}")
        if (CONFIG.firms.quality_research_model != "instant" and self.is_baseline
                and self.good_category.lower() in RESEARCH_CATEGORIES):
            self.quality_level = 0.1
        if not (0.0 <= self.sales_expectation_alpha <= 1.0):
            raise ValueError(
                f"sales_expectation_alpha must be in [0,1], got {self.sales_expectation_alpha}"
            )
        if self.price_adjustment_rate < 0:
            raise ValueError(
                f"price_adjustment_rate must be non-negative, got {self.price_adjustment_rate}"
            )
        if self.wage_adjustment_rate < 0:
            raise ValueError(
                f"wage_adjustment_rate must be non-negative, got {self.wage_adjustment_rate}"
            )
        if self.markup < 0:
            raise ValueError(f"markup cannot be negative, got {self.markup}")
        if self.target_inventory_multiplier < 0:
            raise ValueError(
                f"target_inventory_multiplier cannot be negative, got {self.target_inventory_multiplier}"
            )
        if self.rd_spending_rate < 0:
            raise ValueError(f"rd_spending_rate cannot be negative, got {self.rd_spending_rate}")
        if self.payout_ratio <= 0:
            rng = random.Random(CONFIG.random_seed + self.firm_id * 7919)
            self.payout_ratio = rng.uniform(0.0, 0.5)

        if self.good_category.lower() == "healthcare":
            # Healthcare is non-storable service throughput.
            self.inventory_units = 0.0
            if self.healthcare_capacity_per_worker <= 0.0:
                self.healthcare_capacity_per_worker = CONFIG.firms.healthcare_capacity_per_worker_default
            if self.healthcare_backlog_horizon_ticks <= 0.0:
                self.healthcare_backlog_horizon_ticks = CONFIG.firms.healthcare_backlog_horizon_ticks
        if self.good_category.lower() == "services":
            # Generic services are per-tick capacity; any seed stock is invalid.
            self.inventory_units = 0.0

        # Sample personality-driven behavioral traits once at initialization.
        self.set_personality(self.personality)
        self.pricing_operating_unit_cost = self.unit_cost

    def to_dict(self) -> Dict[str, object]:
        """
        Serialize all fields to basic Python types.

        Returns:
            Dictionary representation of the firm state
        """
        return {
            "firm_id": self.firm_id,
            "good_name": self.good_name,
            "good_category": self.good_category,
            "quality_level": self.quality_level,
            "cash_balance": self.cash_balance,
            "inventory_units": self.inventory_units,
            "employees": list(self.employees),
            "owners": list(self.owners),
            "expected_sales_units": self.expected_sales_units,
            "production_capacity_units": self.production_capacity_units,
            "productivity_per_worker": self.productivity_per_worker,
            "units_per_worker": self.units_per_worker,
            "wage_offer": self.wage_offer,
            "planned_headcount": self.planned_headcount,
            "planned_hires_count": self.planned_hires_count,
            "planned_layoffs_ids": list(self.planned_layoffs_ids),
            "last_tick_planned_hires": self.last_tick_planned_hires,
            "last_tick_actual_hires": self.last_tick_actual_hires,
            "price": self.price,
            "unit_cost": self.unit_cost,
            "markup": self.markup,
            "min_price": self.min_price,
            "max_hires_per_tick": self.max_hires_per_tick,
            "max_fires_per_tick": self.max_fires_per_tick,
            "is_baseline": self.is_baseline,
            "baseline_production_quota": self.baseline_production_quota,
            "personality": self.personality,
            "investment_propensity": self.investment_propensity,
            "risk_tolerance": self.risk_tolerance,
            "target_inventory_weeks": self.target_inventory_weeks,
            "price_pressure": self.price_pressure,
            "payout_ratio": self.payout_ratio,
            "net_profit": self.net_profit,
            "last_revenue": self.last_revenue,
            "last_profit": self.last_profit,
            "revenue_ema": self.revenue_ema,
            "profit_ema": self.profit_ema,
            "smoothed_profit_margin": self.smoothed_profit_margin,
            "cash_runway_ticks": self.cash_runway_ticks,
            "last_sell_through_rate": self.last_sell_through_rate,
            "inventory_weeks": self.inventory_weeks,
            "unfilled_positions_streak": self.unfilled_positions_streak,
            "last_units_sold": self.last_units_sold,
            "startup_loan_originated": self.startup_loan_originated,
            "government_loan_remaining": self.government_loan_remaining,
            "loan_payment_per_tick": self.loan_payment_per_tick,
            "bank_loan_principal": self.bank_loan_principal,
            "bank_loan_remaining": self.bank_loan_remaining,
            "bank_loan_payment_per_tick": self.bank_loan_payment_per_tick,
            "service_full_utilization_streak": self.service_full_utilization_streak,
            "service_target_markup_after_tax": self.service_target_markup_after_tax,
            "service_staffing_target": self.service_staffing_target,
            "service_staffing_recovery_streak": self.service_staffing_recovery_streak,
            "needs_service_infrastructure_loan": self.needs_service_infrastructure_loan,
            "service_infrastructure_loan_amount": self.service_infrastructure_loan_amount,
            "service_infrastructure_loan_remaining": self.service_infrastructure_loan_remaining,
            "service_infrastructure_loan_payment_per_tick": self.service_infrastructure_loan_payment_per_tick,
            "service_weak_demand_streak": self.service_weak_demand_streak,
            "trailing_revenue_12t": self.trailing_revenue_12t,
            "age_in_ticks": self.age_in_ticks,
            "burn_mode": self.burn_mode,
            "high_inventory_streak": self.high_inventory_streak,
            "low_inventory_streak": self.low_inventory_streak,
            "survival_mode": self.survival_mode,
            "healthcare_queue": list(self.healthcare_queue),
            "healthcare_capacity_per_worker": self.healthcare_capacity_per_worker,
            "healthcare_backlog_horizon_ticks": self.healthcare_backlog_horizon_ticks,
            "healthcare_arrivals_ema": self.healthcare_arrivals_ema,
            "healthcare_requests_last_tick": self.healthcare_requests_last_tick,
            "healthcare_completed_visits_last_tick": self.healthcare_completed_visits_last_tick,
            "healthcare_capacity_carryover": self.healthcare_capacity_carryover,
            **({"research_state": self.research_state.to_dict()} if self.research_state is not None else {}),
        }

    # -------------------------------------------------------------------------
    # Section: FirmAgent configuration and production economics helpers
    # -------------------------------------------------------------------------
    def set_personality(self, personality: str) -> None:
        """
        Set firm personality and adjust behavior parameters accordingly.

        Each personality type maps to a specific risk/behavior profile:
        - **Aggressive**: High investment propensity, aggressive pricing, higher risk tolerance,
          higher R&D spending, larger hiring/firing limits (up to 10 per tick)
        - **Conservative**: Low investment, gradual pricing adjustments, lower risk tolerance,
          minimal R&D, smaller hiring/firing limits (1-3 per tick)
        - **Moderate**: Balanced approach between aggressive and conservative

        All parameters are sampled from ranges defined in ``CONFIG.firms`` using the
        firm's deterministic RNG (seeded from firm_id), ensuring reproducible
        behavior across simulation runs with the same seed.

        Args:
            personality: One of "aggressive", "conservative", or "moderate"
                (case-insensitive; defaults to "moderate" if unrecognized)

        Side Effects:
            - Updates self.personality, self.investment_propensity, self.risk_tolerance
            - Updates self.price_adjustment_rate, self.wage_adjustment_rate
            - Updates self.rd_spending_rate, self.max_hires_per_tick, self.max_fires_per_tick
            - Updates self.units_per_worker (for services, clamped to 1-7 range)
            - For non-baseline firms: also randomizes sales_expectation_alpha,
              target_inventory_multiplier, target_inventory_weeks, min_price,
              quality_improvement_per_rd_dollar, markup, unit_cost
        """
        self.personality = personality.lower()
        config = CONFIG.firms
        jitter = 1e-6
        seed_offset = {"aggressive": 17, "conservative": 31, "moderate": 53}.get(self.personality, 53)
        rng = random.Random(CONFIG.random_seed + self.firm_id * 10007 + seed_offset)

        def sample_float(value_range: tuple[float, float], clip_min: float = 0.0, clip_max: float = 1.0e9) -> float:
            low, high = value_range
            if high < low:
                low, high = high, low
            value = rng.uniform(low, high) + rng.uniform(-jitter, jitter)
            return max(clip_min, min(clip_max, value))

        def sample_int(value_range: tuple[int, int], clip_min: int = 0, clip_max: int = 1_000_000) -> int:
            low, high = value_range
            if high < low:
                low, high = high, low
            sampled = rng.randint(int(low), int(high))
            return max(clip_min, min(clip_max, sampled))

        if self.personality == "aggressive":
            self.investment_propensity = sample_float(config.aggressive_investment_propensity_range, 0.0, 1.0)
            self.risk_tolerance = sample_float(config.aggressive_risk_tolerance_range, 0.0, 1.0)
            self.price_adjustment_rate = sample_float(config.aggressive_price_adjustment_range, 0.0, 1.0)
            self.wage_adjustment_rate = sample_float(config.aggressive_wage_adjustment_range, 0.0, 1.0)
            self.rd_spending_rate = sample_float(config.aggressive_rd_spending_range, 0.0, 1.0)
            self.max_hires_per_tick = sample_int(config.aggressive_max_hires_range, 1, 10)
            self.max_fires_per_tick = sample_int(config.aggressive_max_fires_range, 1, 10)
            self.units_per_worker = sample_float(config.aggressive_units_per_worker_range, 1.0, 1_000.0)
        elif self.personality == "conservative":
            self.investment_propensity = sample_float(config.conservative_investment_propensity_range, 0.0, 1.0)
            self.risk_tolerance = sample_float(config.conservative_risk_tolerance_range, 0.0, 1.0)
            self.price_adjustment_rate = sample_float(config.conservative_price_adjustment_range, 0.0, 1.0)
            self.wage_adjustment_rate = sample_float(config.conservative_wage_adjustment_range, 0.0, 1.0)
            self.rd_spending_rate = sample_float(config.conservative_rd_spending_range, 0.0, 1.0)
            self.max_hires_per_tick = sample_int(config.conservative_max_hires_range, 1, 10)
            self.max_fires_per_tick = sample_int(config.conservative_max_fires_range, 1, 10)
            self.units_per_worker = sample_float(config.conservative_units_per_worker_range, 1.0, 1_000.0)
        else:
            self.personality = "moderate"
            self.investment_propensity = sample_float(config.moderate_investment_propensity_range, 0.0, 1.0)
            self.risk_tolerance = sample_float(config.moderate_risk_tolerance_range, 0.0, 1.0)
            self.price_adjustment_rate = sample_float(config.moderate_price_adjustment_range, 0.0, 1.0)
            self.wage_adjustment_rate = sample_float(config.moderate_wage_adjustment_range, 0.0, 1.0)
            self.rd_spending_rate = sample_float(config.moderate_rd_spending_range, 0.0, 1.0)
            self.max_hires_per_tick = sample_int(config.moderate_max_hires_range, 1, 10)
            self.max_fires_per_tick = sample_int(config.moderate_max_fires_range, 1, 10)
            self.units_per_worker = sample_float(config.moderate_units_per_worker_range, 1.0, 1_000.0)

        if self.good_category.lower() == "services":
            self.units_per_worker = sample_float(config.services_units_per_worker_range, 1.0, 7.0)
            self.productivity_per_worker = self.units_per_worker

        # --- Per-firm randomized behavioral traits (independent of personality) ---
        # Skip for baseline (government safety-net) firms to preserve stable pricing
        if not self.is_baseline:
            self.sales_expectation_alpha = sample_float(config.sales_expectation_alpha_range, 0.01, 1.0)
            self.target_inventory_multiplier = sample_float(config.target_inventory_multiplier_range, 0.5, 10.0)
            self.target_inventory_weeks = sample_float(config.target_inventory_weeks_range, 0.5, 10.0)
            self.min_price = sample_float(config.min_price_range, 0.5, 50.0)
            self.quality_improvement_per_rd_dollar = sample_float(config.quality_improvement_per_rd_dollar_range, 0.0, 0.01)
            self.markup = sample_float(config.markup_range, 0.05, 1.0)
            self.unit_cost = sample_float(config.unit_cost_range, 1.0, 50.0)

    # --- Capacity / productivity helpers ---
    def _firm_config(self):
        """Return the shared ``CONFIG.firms`` dataclass for firm-level tuning knobs."""
        return _get_active_config().firms

    def _debt_service_per_tick(self) -> float:
        """Scheduled loan installments per tick, each counted once.

        ``bank_loan_payment_per_tick`` already includes every bank loan's
        installment: service-infrastructure loans and housing mortgages are
        added to it at origination (legacy) or rebuilt into it from the
        registered claims (payment arm). ``loan_payment_per_tick`` is the
        treasury's direct loans, which are outside the bank mirror.
        """
        return (
            float(getattr(self, "bank_loan_payment_per_tick", 0.0) or 0.0)
            + float(getattr(self, "loan_payment_per_tick", 0.0) or 0.0)
        )

    def _minimum_wage(self) -> float:
        """Wage floor: the config floor or this tick's policy minimum, whichever is higher."""
        return max(float(self._firm_config().minimum_wage_floor), float(self.policy_minimum_wage))

    def get_wage_offer_floor(self, unemployment_benefit: float) -> float:
        """Floor term this firm's wage-offer rule applies this tick ($/tick).

        Read-only: recomputes the floor that ``plan_wage``, or for firms under
        annual pay review ``WageReview.plan`` (called by ``Economy``), puts
        under the offer. Mutates nothing. Call it during or after the tick's
        firm planning: it reads ``policy_minimum_wage`` and
        ``annual_wage_control``, which ``Economy`` sets for the tick before
        wages are planned.

        By rule:

        - Annual pay review (``annual_wage_control``), and private Food and
          other non-Services, non-healthcare firms on ``plan_wage``:
          ``max(minimum wage, multiplier x unemployment_benefit)``. The
          multiplier is 1.5, or ``CONFIG.payment_benefit_wage_floor_multiplier``
          for Food and Services under a non-legacy payment sequence.
        - Minimum wage only: government baseline firms, private healthcare,
          firms with stabilization disabled, and generic Services firms on
          ``plan_wage`` (not under annual review). Their branches never apply
          the benefit floor; the economy-wide minimum-wage enforcement after
          planning lifts them to the minimum wage.

        Where the benefit floor applies, a few later steps inside
        ``plan_wage`` can still post below it: the warm-up/revenue-share path
        caps offers after flooring (labor-share cap, no-revenue hold, and a
        $40 cap for firms with no employees), and the hire-failure 5% bump
        returns without re-flooring. Posted offers are therefore at least the
        minimum wage always, and at least this value except on those steps.

        Args:
            unemployment_benefit: current benefit per unemployed household per
                tick (``GovernmentAgent.get_unemployment_benefit_level()``).

        Returns:
            The floor in currency per tick.
        """
        minimum_wage = self._minimum_wage()
        if self.annual_wage_control:
            return max(minimum_wage, float(unemployment_benefit) * 1.5)
        if (
            self.is_baseline
            or self.stabilization_disabled
            or self.good_category.lower() == "healthcare"
            or self._is_generic_services_firm()
        ):
            return minimum_wage
        return max(minimum_wage, float(unemployment_benefit) * self._benefit_wage_floor_multiplier())

    def _pay_asked_by_refusers(self) -> float:
        """Median pay asked last week by people who turned this shop's open jobs down, or 0."""
        if (self.last_tick_actual_hires < self.last_tick_planned_hires
                and self.last_tick_failed_match_reason == "reservation_above_wage_offer"
                and self.last_tick_reservation_reject_count >= self._firm_config().reservation_gap_min_reject_count):
            return float(self.last_tick_median_rejected_reservation_wage)
        return 0.0

    def _benefit_wage_floor_multiplier(self) -> float:
        """Multiple of the unemployment benefit a private offer must clear."""
        if CONFIG.payment_sequence != "legacy" and self.good_category.lower() in {"food", "services"}:
            if CONFIG.payment_sequence == "income_first" and CONFIG.households.benefit_decides_job_offers:
                return 0.0  # job seekers compare the offer with the benefit themselves
            return CONFIG.payment_benefit_wage_floor_multiplier
        return 1.5

    def _is_generic_services_firm(self) -> bool:
        """Generic services are per-tick flow capacity, not storable production."""
        return self.good_category.lower() == "services"

    def _service_units_per_worker(self) -> float:
        """Clamp service throughput to the intended 1-7 units-per-worker range."""
        config = self._firm_config()
        low, high = config.services_units_per_worker_range
        if high < low:
            low, high = high, low
        return max(low, min(high, self.units_per_worker))

    def _service_staffing_limit(self) -> int:
        """Installed space and retained staffing intent, without advancing state."""
        slots = max(0, int(self.production_capacity_units))
        if self.is_baseline or self.service_staffing_target is None:
            return slots
        return max(0, min(slots, int(self.service_staffing_target)))

    def _service_space_expansion_supported(self) -> bool:
        """Common physical/sales evidence; subtype credit checks remain separate."""
        slots = max(0, int(self.production_capacity_units))
        return (
            self._is_generic_services_firm()
            and slots > 0
            and len(self.employees) >= slots
            and self.last_units_produced > 0.0
            and self.service_full_utilization_streak >= 5
            and sum(value > 1e-9 for value in self.service_unmet_demand_window) >= 2
        )

    def _add_service_worker_slots(self, added_slots: float) -> None:
        """Install funded space, permit staffing it, and restart shortage evidence."""
        old_slots = max(0, int(self.production_capacity_units))
        self.production_capacity_units += added_slots
        if self.service_staffing_target is not None:
            gained = max(0, int(self.production_capacity_units) - old_slots)
            self.service_staffing_target = min(
                int(self.production_capacity_units), self.service_staffing_target + gained
            )
        self.service_staffing_recovery_streak = 0
        # The next planner still sees production from before installation.
        # Start recovery evidence after that stale observation has passed.
        self.service_staffing_recovery_counted_tick = self.age_in_ticks + 1
        self.service_full_utilization_streak = 0
        self.service_unmet_demand_window.clear()
        self.service_space_history = []

    def land_spaces(self) -> int:
        """Spaces the land tax counts: homes, Services worker places, or a Food shop's fixed plot."""
        category = self.good_category.lower()
        if category == "housing":
            return max(0, int(self.max_rental_units))
        if category == "food":
            return self._firm_config().food_shop_land_spaces
        if self._is_generic_services_firm():
            return max(0, int(self.production_capacity_units))
        return 0

    def land_tax_due(self) -> float:
        """This week's land tax; zero unless the government taxes all business land."""
        return self.land_tax_rate * self.land_spaces() if self.land_tax_rate > 0.0 else 0.0

    def _service_pricing_costs(self) -> tuple[float, float, float]:
        """Return throughput, payroll, and scheduled repayments plus land tax for planned quotes."""
        workers = max(1, len(self.employees) + int(self.planned_hires_count or 0)
                      - len(self.planned_layoffs_ids or []))
        capacity = max(0.0, float(self.last_units_produced))
        if capacity <= 0.0:
            slots = max(0, int(self.production_capacity_units))
            if slots > 0:
                workers = min(workers, slots)
            capacity = self._capacity_for_workers(workers)
        wage_bill = self._current_wage_bill()
        if wage_bill <= 0.0:
            wage_bill = float(self.wage_offer) * workers
        # As in _debt_service_per_tick, the bank mirror includes infrastructure
        # installments and direct Treasury loans are separate. Bound each mirror
        # by its outstanding balance: the last payment can be a partial one.
        bank_due = min(max(0.0, float(self.bank_loan_payment_per_tick)),
                       max(0.0, float(self.bank_loan_remaining)))
        treasury_due = min(max(0.0, float(self.loan_payment_per_tick)),
                           max(0.0, float(self.government_loan_remaining)))
        return max(capacity, 1.0), wage_bill, bank_due + treasury_due + self.land_tax_due()

    def _refresh_service_weak_demand_streak(self) -> float:
        """Update the Services weak-demand streak once per tick.

        Both the labor planner and the wage planner call this every tick; the
        streak counts the tick's observation once, keyed by ``age_in_ticks``
        (which ``plan_production_and_labor`` advances once per tick, before
        ``plan_wage`` runs), so identical weak ticks keep advancing it.
        """
        utilization = max(0.0, float(self.last_units_sold)) / max(float(self.last_units_produced), 1e-6)
        if self.is_baseline or not self._is_generic_services_firm():
            self.service_weak_demand_streak = 0
            self.service_weak_demand_counted_tick = -1
            return utilization

        if self.age_in_ticks != self.service_weak_demand_counted_tick:
            weak_demand_tick = utilization < 0.75 and self.last_profit < 0.0
            if weak_demand_tick:
                self.service_weak_demand_streak += 1
            if utilization >= 0.90 or self.last_profit >= 0.0:
                self.service_weak_demand_streak = 0
            self.service_weak_demand_counted_tick = self.age_in_ticks

        self.decision_diagnostics["service_utilization_for_wage_recovery"] = utilization
        self.decision_diagnostics["service_weak_demand_streak"] = self.service_weak_demand_streak
        return utilization

    def _capacity_for_workers(self, worker_count: float) -> float:
        """Two-factor Cobb-Douglas capacity: TFP * K^alpha_k * N^alpha_n."""
        config = self._firm_config()
        if worker_count <= 0:
            return 0.0
        if self._is_generic_services_firm():
            return self._service_units_per_worker() * worker_count
        units = max(self.units_per_worker, config.min_base_productivity) * self.staff_output_multiplier
        K = max(self.capital_stock, 0.01)
        return units * (K ** config.alpha_k) * (worker_count ** config.alpha_n)

    def _productivity_per_worker(self, worker_count: float) -> float:
        """Average worker productivity implied by the frontier."""
        if worker_count <= 0:
            return 0.0
        return self._capacity_for_workers(worker_count) / worker_count

    def _workers_for_sales(self, target_output: float) -> int:
        """Inverse of the two-factor capacity function to meet desired output."""
        config = self._firm_config()
        if target_output <= 0:
            return config.min_target_workers
        if self._is_generic_services_firm():
            units = max(self._service_units_per_worker(), 1e-6)
            return max(config.min_target_workers, math.ceil(target_output / units))
        units = max(self.units_per_worker, config.min_base_productivity) * self.staff_output_multiplier
        K = max(self.capital_stock, 0.01)
        effective_tfp = units * (K ** config.alpha_k)
        required = (target_output / max(effective_tfp, 1e-6)) ** (1.0 / config.alpha_n)
        return max(config.min_target_workers, math.ceil(required))

    def _category_expected_sales_market_cap(self, total_households: int) -> float:
        """Population-scaled upper bound for durable expected demand."""
        config = self._firm_config()
        if total_households <= 0:
            return max(float(config.min_expected_sales), float(self.production_capacity_units))

        category = (self.good_category or "").lower()
        if category == "food":
            per_household_cap = float(config.food_expected_units_per_household_cap)
        elif category == "services":
            per_household_cap = float(config.services_expected_units_per_household_cap)
        else:
            per_household_cap = float(config.generic_expected_units_per_household_cap)

        return max(
            float(config.min_expected_sales),
            float(total_households) * per_household_cap * float(config.expected_sales_market_cap_buffer),
        )

    def _bounded_observed_demand_units(
        self,
        completed_sales_units: float,
        raw_lost_sales_units: float,
        total_households: int,
    ) -> tuple[float, float, float]:
        """Return bounded completed-sales plus lost-sales demand signal."""
        config = self._firm_config()
        completed = max(0.0, float(completed_sales_units))
        raw_lost = max(0.0, float(raw_lost_sales_units))
        market_cap = self._category_expected_sales_market_cap(total_households)

        if raw_lost > 0.0:
            self.lost_sales_streak += 1
        else:
            self.lost_sales_streak = max(0, int(self.lost_sales_streak) - 1)
        sustained = self.lost_sales_streak >= int(config.lost_sales_sustained_ticks)

        current_workers = len(self.employees)
        near_term_workers = current_workers + max(1, int(self.max_hires_per_tick))
        near_term_capacity = max(0.0, self._capacity_for_workers(near_term_workers))

        completed_sales_cap = max(
            float(config.min_expected_sales),
            completed * float(config.lost_sales_completed_sales_cap),
        )
        near_term_capacity_cap = max(
            float(config.min_expected_sales),
            near_term_capacity * float(config.lost_sales_near_term_capacity_cap),
        )

        lost_sales_cap = max(completed_sales_cap, near_term_capacity_cap)
        lost_used = min(raw_lost, lost_sales_cap)

        weight = (
            float(config.lost_sales_sustained_weight)
            if sustained
            else float(config.lost_sales_expectation_weight)
        )
        observed = completed + weight * lost_used
        observed = min(observed, market_cap)

        if observed > 0.0:
            ratio_cap = observed * float(config.expected_sales_observed_ratio_cap)
            market_cap = min(market_cap, max(float(config.min_expected_sales), ratio_cap))

        return observed, lost_used, market_cap

    def _expected_skill_premium(self) -> float:
        """Baseline expectation for skill + experience wage premia."""
        return self._firm_config().expected_skill_premium

    def _current_wage_bill(self) -> float:
        """Current payroll burden using actual wages when available.

        The sum is cached until the roster, the wage map or wage_offer changes.
        Reassigning employees or actual_wages, changing either's length, or
        changing wage_offer is detected here; code that rewrites wages or swaps
        roster members in place calls _invalidate_wage_bill_cache().
        """
        employees = self.employees
        wages = self.actual_wages
        wage_offer = self.wage_offer
        cached = self._wage_bill_cache
        if (
            cached is not None
            and cached[0] is employees
            and cached[1] == len(employees)
            and cached[2] is wages
            and cached[3] == len(wages)
            and cached[4] == wage_offer
        ):
            return cached[5]
        bill = sum(wages.get(employee_id, wage_offer) for employee_id in employees)
        self._wage_bill_cache = (employees, len(employees), wages, len(wages), wage_offer, bill)
        return bill

    def _invalidate_wage_bill_cache(self) -> None:
        """Drop the cached wage bill after an in-place roster or wage change."""
        self._wage_bill_cache = None

    def _effective_base_wage_cost(self) -> float:
        """Expected per-worker base labor cost including normal skill premia."""
        return float(self.wage_offer) * max(1.0, 1.0 + self._expected_skill_premium())

    def _marginal_worker_economics(
        self,
        current_workers: Optional[int] = None,
    ) -> tuple[float, float, float]:
        """Return revenue, labor cost, and margin for one additional worker."""
        if current_workers is None:
            current_workers = len(self.employees)

        current_workers = max(0, int(current_workers))
        before_capacity = self._capacity_for_workers(current_workers)
        after_capacity = self._capacity_for_workers(current_workers + 1)
        marginal_units = max(0.0, after_capacity - before_capacity)

        revenue = marginal_units * max(0.0, float(self.price))
        cost = self._effective_base_wage_cost()
        margin = revenue - cost

        self.last_marginal_worker_revenue = revenue
        self.last_marginal_worker_cost = cost
        self.last_marginal_worker_margin = margin

        return revenue, cost, margin

    def _estimate_working_capital_payment(
        self,
        amount: float,
        annual_rate: float,
        term_ticks: int,
    ) -> float:
        """Estimate the per-tick installment of a working-capital bridge.

        Uses the amortized installment every bank loan charges
        (``payment_loans.v2_payment``) for these terms.
        """
        from payment_loans import v2_payment

        amount = max(0.0, float(amount))
        term_ticks = max(1, int(term_ticks))
        annual_rate = max(0.0, float(annual_rate))
        return v2_payment(amount, annual_rate, term_ticks, int(CONFIG.time.ticks_per_year))

    def clear_planner_diagnostics(self) -> None:
        """Drop last tick's planner-owned decision_diagnostics before planning again."""
        diagnostics = self.decision_diagnostics
        for key in [key for key in diagnostics
                    if key in _PLANNER_DIAGNOSTIC_KEYS or key.startswith(_PLANNER_DIAGNOSTIC_PREFIXES)]:
            del diagnostics[key]

    def _record_hiring_block(self, reason: str, **payload: object) -> None:
        """Record why planned hiring did not move forward this tick."""
        self.last_hiring_block_reason = str(reason)
        self.last_hiring_block_flags = dict(payload)
        self.decision_diagnostics["hiring_block_reason"] = str(reason)
        for key, value in payload.items():
            self.decision_diagnostics[f"hiring_block_{key}"] = value

    def _survival_turnaround_gate(
        self,
        health_snapshot: FirmHealthSnapshot,
        in_warmup: bool = False,
    ) -> tuple[bool, Dict[str, object]]:
        """Return whether survival-mode hiring is allowed by funded turnaround credit."""
        config = self._firm_config()
        category = (self.good_category or "").lower()
        credit_active = (
            int(getattr(self, "working_capital_support_ticks", 0) or 0) > 0
            and int(getattr(self, "working_capital_hire_budget_workers", 0) or 0) > 0
        )
        lost_sales = float(getattr(self, "last_tick_lost_sales_used_units", 0.0) or 0.0)
        sell_through = float(getattr(health_snapshot, "sell_through_rate", 0.0) or 0.0)
        inventory_weeks = float(health_snapshot.inventory_weeks)
        profit_margin = float(health_snapshot.smoothed_profit_margin)
        _, _, marginal_margin = self._marginal_worker_economics()
        estimated_net_gain = float(getattr(self, "last_working_capital_estimated_net_gain", 0.0) or 0.0)
        demand_validated = (
            lost_sales >= float(config.survival_turnaround_min_lost_sales_units)
            or sell_through >= float(config.survival_turnaround_min_sell_through)
        )
        allowed = (
            bool(config.survival_turnaround_enabled)
            and not self.is_baseline
            and not in_warmup
            and category not in {"housing", "healthcare", "publicworks"}
            and credit_active
            and demand_validated
            and inventory_weeks <= float(config.survival_turnaround_max_inventory_weeks)
            and profit_margin >= float(config.survival_turnaround_min_profit_margin)
            and marginal_margin > 0.0
            and estimated_net_gain >= float(config.working_capital_min_net_gain_per_tick)
        )
        payload: Dict[str, object] = {
            "credit_active": bool(credit_active),
            "lost_sales": lost_sales,
            "sell_through": sell_through,
            "inventory_weeks": inventory_weeks,
            "profit_margin": profit_margin,
            "marginal_worker_margin": marginal_margin,
            "estimated_net_gain": estimated_net_gain,
            "demand_validated": bool(demand_validated),
            "hire_budget_workers": int(getattr(self, "working_capital_hire_budget_workers", 0) or 0),
        }
        self.last_turnaround_candidate = bool(demand_validated and credit_active)
        self.decision_diagnostics["survival_turnaround_allowed"] = bool(allowed)
        self.decision_diagnostics["survival_turnaround_candidate"] = bool(self.last_turnaround_candidate)
        for key, value in payload.items():
            self.decision_diagnostics[f"survival_turnaround_{key}"] = value
        return allowed, payload

    def _healthcare_labor_price_targets(
        self, profit_tax_rate: float = 0.0, in_warmup: bool = False
    ) -> Dict[str, float]:
        """Return healthcare break-even and target visit price from labor costs.

        By default, divide the wage bill by all doctor visit slots. The
        experimental payroll-price flag instead uses smoothed weekly requests
        (``healthcare_arrivals_ema``), capped at slots; warmup still uses slots.
        Effective per-doctor wage
        is floored at the higher of the config floor and the policy minimum
        (``_minimum_wage``) so wage_offer drift below minimum cannot underprice
        the visit. Gross margin is inflated by the
        profit-tax rate so the after-tax margin matches the 15% target.
        """
        if self.good_category.lower() != "healthcare":
            return {"break_even_price": 0.0, "target_price": 0.0, "current_margin": 0.0}

        firm_config = self._firm_config()
        capacity = max(1.0, len(self.employees) * max(self.healthcare_capacity_per_worker, 0.1))
        if in_warmup or not firm_config.fix_healthcare_price_covers_payroll:
            expected_visits = capacity
        else:
            expected_visits = min(capacity, max(1.0, float(self.healthcare_arrivals_ema)))

        # Enforce the minimum wage on the per-worker wage used for pricing.
        min_wage_floor = self._minimum_wage()
        effective_wage = max(float(self.wage_offer), min_wage_floor)
        wage_bill = effective_wage * max(1, len(self.employees))

        # Flat 15% after-tax margin over labor cost. Inflate gross margin so that
        # after profit_tax_rate is applied, the realised net margin matches 15%.
        break_even = wage_bill / expected_visits
        target_after_tax_margin = 0.15
        gross_margin = target_after_tax_margin / max(1.0 - self._gross_up_profit_tax_rate(profit_tax_rate), 0.10)
        target = break_even * (1.0 + gross_margin)

        current_margin = (float(self.price) - break_even) / max(float(self.price), 1e-9)
        return {
            "break_even_price": break_even,
            "target_price": target,
            "current_margin": current_margin,
            "expected_visits": expected_visits,
        }

    def _gross_up_profit_tax_rate(self, headline_rate: float) -> float:
        """Rate used to inflate a gross margin so the after-tax margin is the target.

        ``firms.price_on_effective_profit_tax`` false (main's behavior): the lever.
        True: this firm's last settled effective rate, or the lever when none
        has been recorded yet or the stored rate is not finite.
        """
        headline = float(headline_rate)
        enabled = CONFIG.firms.price_on_effective_profit_tax
        if not isinstance(enabled, bool):
            raise ValueError("firms.price_on_effective_profit_tax must be a bool")
        if not enabled or not self.pricing_profit_tax_rate_known:
            return headline
        rate = float(self.pricing_profit_tax_rate)
        if not math.isfinite(rate):
            self.pricing_rate_nonfinite_count += 1
            return headline
        return min(0.60, max(0.0, rate))

    def record_effective_profit_tax(
        self,
        taxable_profit: float,
        tax_paid: float,
        headline_rate: float,
        update_pricing_rate: bool,
    ) -> None:
        """Remember this tick's taxable profit and profit tax, and maybe the pricing rate.

        A positive finite profit with a finite tax sets the effective rate
        (tax ÷ profit), clamped to [0, 0.60]. Zero tax on a positive profit
        records 0. A loss keeps the last valid rate, or the lever when there
        is none yet. A non-finite profit or tax is counted and falls back the
        same way. ``update_pricing_rate`` is false when prices still use the lever.
        """
        headline = float(headline_rate)
        try:
            profit = float(taxable_profit)
        except (TypeError, ValueError):
            profit = float("nan")
        try:
            tax = float(tax_paid)
        except (TypeError, ValueError):
            tax = float("nan")
        if not math.isfinite(profit) or profit <= 0.0:
            self.last_taxable_profit = 0.0
            self.last_profit_tax_paid = 0.0 if not math.isfinite(tax) else max(0.0, tax)
            if not math.isfinite(profit):
                self.pricing_rate_nonfinite_count += 1
            if update_pricing_rate and not self.pricing_profit_tax_rate_known:
                self.pricing_profit_tax_rate = headline
            return
        self.last_taxable_profit = profit
        if not math.isfinite(tax):
            self.last_profit_tax_paid = 0.0
            self.pricing_rate_nonfinite_count += 1
            if update_pricing_rate and not self.pricing_profit_tax_rate_known:
                self.pricing_profit_tax_rate = headline
            return
        self.last_profit_tax_paid = tax
        if not update_pricing_rate:
            return
        if tax == 0.0:
            rate = 0.0
        else:
            rate = tax / profit
            if not math.isfinite(rate):
                self.pricing_rate_nonfinite_count += 1
                if not self.pricing_profit_tax_rate_known:
                    self.pricing_profit_tax_rate = headline
                return
        self.pricing_profit_tax_rate = min(0.60, max(0.0, rate))
        self.pricing_profit_tax_rate_known = True

    def _profit_ema_alpha(self) -> float:
        """Approximate 4-tick smoothing window."""
        return 2.0 / 5.0

    def _aggressiveness(self) -> float:
        """Map existing risk tolerance onto a reusable response weight."""
        return max(0.5, min(1.5, 0.7 + 0.8 * self.risk_tolerance))

    def _conservatism(self) -> float:
        """Inverse of aggressiveness so cautious firms protect cash sooner."""
        return max(0.5, min(1.5, 1.5 - 0.8 * self.risk_tolerance))

    def _expansion_runway_gate_ticks(self) -> float:
        """Runway threshold below which firms stop expanding."""
        return max(4.0, min(8.0, 8.0 - 4.0 * self.risk_tolerance))

    def _vacancy_patience_ticks(self) -> int:
        """How long a firm tolerates failed hiring before raising wage pressure."""
        return max(2, min(5, int(round(4.5 - 2.5 * self.risk_tolerance))))

    def _wage_cap_multiplier(self) -> float:
        """Firm-specific cap multiplier to avoid synchronized wage ceilings."""
        return max(1.05, min(1.35, 1.10 + 0.25 * self.risk_tolerance))

    # -------------------------------------------------------------------------
    # Section: FirmAgent health diagnostics and labor-plan helpers
    # -------------------------------------------------------------------------
    def refresh_health_snapshot(
        self,
        sell_through_rate: float = 0.5,
        category_wage_anchor_p75: float = 0.0,
    ) -> FirmHealthSnapshot:
        """Compute and persist the shared firm-health view once for the tick.

        Calculates key health metrics used by multiple downstream planning methods
        (production, pricing, wage-setting). Uses exponential moving averages
        (EMA) for revenue and profit to smooth short-term fluctuations.

        Metrics computed:
        - ``cash_runway_ticks``: How long the firm can survive at current burn rate
        - ``smoothed_profit_margin``: EMA of profit/revenue ratio
        - ``sell_through_rate``: Clamped to [0.0, 1.5] for downstream use
        - ``inventory_weeks``: Current inventory as weeks of expected sales
        - ``unfilled_positions_streak``: Consecutive ticks with hiring shortfalls

        Args:
            sell_through_rate: Current tick's sell-through rate (units_sold/units_produced)
            category_wage_anchor_p75: 75th percentile wage in the firm's category
                (used for wage cap calculations)

        Returns:
            FirmHealthSnapshot: Immutable snapshot of firm health metrics

        Side Effects:
            - Updates self.revenue_ema, self.profit_ema (exponential moving averages)
            - Updates self.smoothed_profit_margin
            - Updates self.cash_runway_ticks
            - Updates self.last_sell_through_rate
            - Updates self.inventory_weeks (for non-services firms)
            - Updates self.unfilled_positions_streak
        """
        alpha = self._profit_ema_alpha()
        if self.revenue_ema <= 0.0 and self.profit_ema == 0.0 and self.age_in_ticks <= 1:
            self.revenue_ema = max(0.0, float(self.last_revenue))
            self.profit_ema = float(self.last_profit)
        else:
            self.revenue_ema = (1.0 - alpha) * self.revenue_ema + alpha * max(0.0, float(self.last_revenue))
            self.profit_ema = (1.0 - alpha) * self.profit_ema + alpha * float(self.last_profit)

        if self.revenue_ema > 1e-6:
            self.smoothed_profit_margin = self.profit_ema / self.revenue_ema
        else:
            self.smoothed_profit_margin = -1.0 if self.profit_ema < 0.0 else 0.0

        wage_bill = self._current_wage_bill()
        if wage_bill > 0.0 and self.employees:
            self.cash_runway_ticks = float(self.cash_balance) / max(wage_bill, 1.0)
        else:
            self.cash_runway_ticks = float("inf")

        self.last_sell_through_rate = max(0.0, min(1.5, float(sell_through_rate)))

        # Sales velocity EMA — anchors planning to actual realised demand rather
        # than the firm's own (ratchet-inflated) expectations. Cold-start from
        # last_units_sold to avoid a 0-velocity bootstrap that triggers spurious
        # stockout signals on the first real tick.
        velocity_alpha = 0.3
        observed_sales = max(0.0, float(self.last_units_sold))
        if self.sales_velocity_ema <= 0.0 and self.age_in_ticks <= 1:
            self.sales_velocity_ema = observed_sales
        else:
            self.sales_velocity_ema = (
                (1.0 - velocity_alpha) * self.sales_velocity_ema
                + velocity_alpha * observed_sales
            )

        if self._is_generic_services_firm():
            self.inventory_units = 0.0
            self.inventory_weeks = 0.0
            self.high_inventory_streak = 0
            self.low_inventory_streak = 0
            self.burn_mode = False
            self.burn_mode_active = False
        else:
            # FIX A: inventory_weeks uses ACTUAL sales velocity, not expected_sales.
            # Old formula let an inflated expectation make a real glut look "low stock".
            # Cold-start fallback: when a firm has no sales history yet (velocity_ema
            # not populated AND no recent sale), use expected_sales_units so the
            # firm doesn't see itself as glutted purely from a missing baseline.
            has_sales_signal = self.sales_velocity_ema > 0.0 or self.last_units_sold > 0.0
            if has_sales_signal:
                velocity_floor = max(1.0, self.sales_velocity_ema, float(self.last_units_sold))
            else:
                velocity_floor = max(1.0, float(self.expected_sales_units))
            self.inventory_weeks = max(0.0, float(self.inventory_units)) / velocity_floor

        # FIX B: track stockout streak so the expansion ratchet only fires after a
        # SUSTAINED stockout signal. Single-tick stockouts (noise) no longer
        # ratchet expectations upward.
        stockout_signal = (
            self.last_sell_through_rate >= 0.98
            and self.inventory_weeks <= max(0.1, self.target_inventory_weeks * 0.15)
        )
        if stockout_signal:
            self.stockout_streak = min(self.stockout_streak + 1, 12)
        else:
            self.stockout_streak = 0
        if self.stockout_cooldown > 0:
            self.stockout_cooldown -= 1

        hires_shortfall = max(0, int(self.last_tick_planned_hires) - int(self.last_tick_actual_hires))
        if hires_shortfall > 0:
            self.unfilled_positions_streak += 1
        elif self.last_tick_planned_hires > 0 and self.last_tick_actual_hires >= self.last_tick_planned_hires:
            self.unfilled_positions_streak = 0
        else:
            self.unfilled_positions_streak = max(0, self.unfilled_positions_streak - 1)

        return FirmHealthSnapshot(
            cash_runway_ticks=float(self.cash_runway_ticks),
            smoothed_profit_margin=float(self.smoothed_profit_margin),
            sell_through_rate=float(self.last_sell_through_rate),
            inventory_weeks=float(self.inventory_weeks),
            unfilled_positions_streak=int(self.unfilled_positions_streak),
            worker_turnover_this_tick=int(self.worker_turnover_this_tick),
            survival_mode=bool(self.survival_mode),
            burn_mode=bool(self.burn_mode),
            category_wage_anchor_p75=max(0.0, float(category_wage_anchor_p75)),
        )

    def _profit_optimal_workers(
        self,
        current_workers: int,
        expected_sales: float,
        effective_wage_cost: float
    ) -> int:
        """
        Feature 2: Proportional MRPL search for profit-maximizing staffing.

        Instead of a fixed ±2 worker neighborhood, evaluate staffing levels at
        ±5% and ±10% of current workforce (plus the demand-implied target).
        This scales proportionally with firm size.
        """
        config = self._firm_config()
        candidate_workers = set()

        # Proportional search: ±5% and ±10% of current workforce
        for fraction in config.mrpl_search_fractions:
            delta = max(1, int(current_workers * fraction))
            candidate_workers.add(max(config.min_target_workers, current_workers - delta))
            candidate_workers.add(max(config.min_target_workers, current_workers + delta))

        # Always include current level and demand-implied target
        candidate_workers.add(max(config.min_target_workers, current_workers))
        candidate_workers.add(self._workers_for_sales(expected_sales))

        best_workers = max(config.min_target_workers, current_workers)
        best_profit = -float("inf")
        for workers in sorted(candidate_workers):
            capacity = self._capacity_for_workers(workers)
            expected_output = min(capacity, expected_sales)
            expected_revenue = expected_output * max(self.price, 0.0)
            expected_wage_bill = workers * effective_wage_cost
            expected_profit = expected_revenue - expected_wage_bill
            if expected_profit > best_profit:
                best_profit = expected_profit
                best_workers = workers
        return best_workers

    def _destabilized_production_plan(self) -> Dict[str, object]:
        """Simplified aggressive plan when stabilizers are disabled."""
        config = self._firm_config()
        current_workers = len(self.employees)
        target_output = max(self.production_capacity_units, self.expected_sales_units)
        target_workers = self._workers_for_sales(target_output)
        hire_limit = max(1, int(math.ceil(max(current_workers, 1) * 0.10)))
        if not self.is_baseline and current_workers == 0:
            target_workers = min(target_workers, 2)
            hire_limit = min(hire_limit, 2)
        planned_hires = min(max(0, target_workers - current_workers), hire_limit)
        planned_production_units = min(
            self._capacity_for_workers(max(current_workers + planned_hires, config.min_target_workers)),
            self.production_capacity_units
        )
        return self._stamp_labor_plan(planned_production_units, planned_hires, [])

    def _plan_healthcare_service_labor(
        self,
        in_warmup: bool = False,
        total_households: int = 0,
    ) -> Dict[str, object]:
        """
        Backlog-driven staffing plan for healthcare service firms.

        No goods are produced; workers convert directly into visit capacity.
        """
        firm_config = self._firm_config()
        current_workers = len(self.employees)
        backlog = len(self.healthcare_queue)
        capacity_per_worker = max(0.1, self.healthcare_capacity_per_worker)
        horizon = max(1.0, self.healthcare_backlog_horizon_ticks)
        arrivals = max(0.0, self.healthcare_arrivals_ema)

        desired_capacity = arrivals + (backlog / horizon)

        if backlog <= 0 and arrivals < 0.1:
            self.healthcare_idle_streak += 1
        else:
            self.healthcare_idle_streak = 0

        if self.healthcare_idle_streak >= firm_config.healthcare_downsize_idle_ticks:
            desired_capacity *= 0.5

        desired_workers = math.ceil(desired_capacity / capacity_per_worker) if desired_capacity > 0 else 0
        desired_workers = max(firm_config.min_target_workers, desired_workers)
        # Population-scaled doctor target (2% of households by default). Used as
        # both cap and baseline-firm floor so the baseline healthcare provider
        # adapts to population size instead of running on a fixed minimum (which
        # left 200-household economies under-staffed at only 2 doctors).
        population_cap_workers = 0
        if total_households > 0:
            population_cap_workers = max(
                1,
                int(math.ceil(total_households * firm_config.healthcare_staff_population_ratio)),
            )
            desired_workers = min(desired_workers, population_cap_workers)
        if self.is_baseline:
            scaled_floor = max(
                firm_config.healthcare_baseline_min_workers,
                population_cap_workers,
            )
            desired_workers = max(desired_workers, scaled_floor)
        if in_warmup and self.is_baseline:
            warmup_floor = max(
                firm_config.healthcare_baseline_min_workers + 2,
                population_cap_workers + 2,
            )
            desired_workers = max(desired_workers, warmup_floor)

        backlog_hire_signal = int(
            math.ceil(
                backlog / max(1.0, horizon * capacity_per_worker)
            )
        ) if backlog > 0 else 0
        hire_limit = max(
            3,
            min(
                firm_config.healthcare_max_hires_per_tick,
                max(int(max(current_workers, 1) * 0.20), backlog_hire_signal)
            )
        )
        layoff_limit = max(1, int(max(current_workers, 1) * 0.05))
        planned_hires = 0
        planned_layoffs: List[int] = []
        delta = desired_workers - current_workers
        if delta > 0:
            planned_hires = min(delta, hire_limit)
        elif delta < 0:
            layoff_count = min(-delta, layoff_limit)
            if layoff_count > 0:
                planned_layoffs = self.employees[:layoff_count]

        self.planned_hires_count = planned_hires
        self.planned_layoffs_ids = planned_layoffs
        self.last_tick_planned_hires = planned_hires
        self.expected_sales_units = max(firm_config.min_expected_sales, desired_capacity)

        return {
            "firm_id": self.firm_id,
            "planned_production_units": 0.0,
            "planned_hires_count": planned_hires,
            "planned_layoffs_ids": planned_layoffs,
            "updated_expected_sales": self.expected_sales_units,
        }

    def _plan_services_capacity_labor(
        self,
        health_snapshot: FirmHealthSnapshot,
        in_warmup: bool = False,
        total_households: int = 0,
        minimum_wage_floor: Optional[float] = None,
    ) -> Dict[str, object]:
        """Plan generic Services as current-tick capacity, not inventory production."""
        firm_config = self._firm_config()
        current_workers = len(self.employees)
        self.last_turnaround_candidate = False
        self._refresh_service_weak_demand_streak()
        service_units_per_worker = max(1.0, min(7.0, self._service_units_per_worker()))
        service_worker_slots = max(0, int(self.production_capacity_units))
        if total_households > 0:
            service_worker_slots = min(service_worker_slots, int(total_households))
        if not self.is_baseline and self.service_staffing_target is None:
            self.service_staffing_target = service_worker_slots
        elif not self.is_baseline:
            self.service_staffing_target = max(0, min(service_worker_slots, self.service_staffing_target))
        target_workers = min(service_worker_slots, self._service_staffing_limit())

        wage_bill = self._current_wage_bill()
        rolling_revenue = max(self.revenue_ema, max(self.last_revenue, 0.0))
        survival_pressure = (
            current_workers > 0
            and health_snapshot.cash_runway_ticks < firm_config.survival_mode_runway_weeks
        )

        useful_workers = target_workers
        if survival_pressure:
            self.survival_mode = True
            if rolling_revenue > 0.0 and wage_bill > 0.0:
                avg_wage = wage_bill / max(current_workers, 1)
                useful_workers = min(target_workers, int(rolling_revenue / max(avg_wage, 1.0)))
                useful_workers = max(firm_config.min_skeleton_workers, useful_workers)
            else:
                useful_workers = min(target_workers, firm_config.min_skeleton_workers)
        elif health_snapshot.cash_runway_ticks >= firm_config.survival_mode_runway_weeks * 2.0:
            self.survival_mode = False

        # Profits can recover because a cut worked, without customers returning.
        # Only completed sales at a staffed target support one trial re-expansion.
        if not self.is_baseline and self.service_staffing_recovery_counted_tick != self.age_in_ticks:
            recovering = (
                not in_warmup
                and not survival_pressure
                and target_workers < service_worker_slots
                and current_workers >= target_workers
                and self.last_units_produced > 0.0
                and self.last_units_sold / self.last_units_produced >= 0.90
            )
            self.service_staffing_recovery_streak = (
                min(3, self.service_staffing_recovery_streak + 1) if recovering else 0
            )
            self.service_staffing_recovery_counted_tick = self.age_in_ticks
            if self.service_staffing_recovery_streak >= 3:
                target_workers = min(service_worker_slots, target_workers + 1)
                self.service_staffing_target = target_workers
                useful_workers = target_workers
                self.service_staffing_recovery_streak = 0

        minimum_wage = (
            float(minimum_wage_floor)
            if minimum_wage_floor is not None
            else firm_config.minimum_wage_floor
        )
        if (
            not self.is_baseline
            and not in_warmup
            and self.service_weak_demand_streak >= 5
            and self.wage_offer <= minimum_wage + 1e-6
            and current_workers > 1
        ):
            target_workers = min(target_workers, current_workers - 1)
            useful_workers = min(useful_workers, target_workers)
            self.decision_diagnostics["services_headcount_last_resort"] = True
        elif (
            self.owner is not None
            and self.owner_margin < 0.0
            and self.last_profit < 0.0
            and self.last_units_sold < 0.90 * self.last_units_produced
            and current_workers > 1
        ):
            # The shop has been losing money and has idle staff: one a week goes.
            target_workers = min(target_workers, current_workers - 1)
            useful_workers = min(useful_workers, target_workers)

        planned_layoffs: List[int] = []
        if current_workers > useful_workers:
            planned_layoffs = self.employees[:current_workers - useful_workers]

        turnaround_allowed, turnaround_payload = self._survival_turnaround_gate(
            health_snapshot,
            in_warmup=in_warmup,
        ) if survival_pressure else (False, {})
        if survival_pressure and turnaround_allowed:
            planned_hires = min(
                max(0, target_workers - current_workers),
                int(firm_config.survival_turnaround_hire_abs_cap),
                int(getattr(self, "working_capital_hire_budget_workers", 0) or 0),
            )
            if planned_hires > 0:
                planned_layoffs = []
                useful_workers = max(useful_workers, current_workers + planned_hires)
                self.decision_diagnostics["survival_turnaround_hiring"] = True
        elif survival_pressure:
            planned_hires = 0
            self._record_hiring_block(
                "survival_pressure_no_credit_backed_turnaround",
                **turnaround_payload,
            )
        else:
            planned_hires = max(0, target_workers - current_workers)
            lost_sales = float(self.last_tick_raw_lost_sales_units)
            sell_through = float(health_snapshot.sell_through_rate)
            if (
                planned_hires == 0
                and service_worker_slots > 0
                and target_workers == service_worker_slots
                and (lost_sales > 0.0 or sell_through >= 0.95)
            ):
                # Diagnostics only: demand is there but every worker slot is filled.
                self._record_hiring_block(
                    "services_slot_cap",
                    worker_slots=service_worker_slots,
                    current_workers=current_workers,
                    lost_sales_units=lost_sales,
                    sell_through=sell_through,
                )
        effective_workers = max(0, current_workers + planned_hires - len(planned_layoffs))
        if not self.is_baseline and planned_layoffs:
            self.service_staffing_target = min(target_workers, effective_workers)
            self.service_staffing_recovery_streak = 0
        service_workers_planned = min(effective_workers, service_worker_slots)
        planned_capacity = self._capacity_for_workers(service_workers_planned)

        self.inventory_units = 0.0
        self.inventory_weeks = 0.0
        self.high_inventory_streak = 0
        self.low_inventory_streak = 0
        self.burn_mode = False
        self.burn_mode_active = False
        for key in list(self.decision_diagnostics.keys()):
            if key.startswith("production_governor_"):
                del self.decision_diagnostics[key]

        self.decision_diagnostics["services_worker_slots"] = service_worker_slots
        self.decision_diagnostics["services_units_per_worker"] = service_units_per_worker
        self.decision_diagnostics["services_target_workers"] = target_workers
        self.decision_diagnostics["services_effective_workers_planned"] = effective_workers
        self.decision_diagnostics["services_workers_planned_for_capacity"] = service_workers_planned
        self.decision_diagnostics["services_planned_capacity"] = planned_capacity
        self.decision_diagnostics["services_survival_pressure"] = survival_pressure
        self.decision_diagnostics["services_target_after_weak_demand"] = target_workers
        if planned_hires > 0:
            self.last_hiring_block_reason = ""
            self.last_hiring_block_flags = {}
            self.decision_diagnostics["hiring_block_reason"] = ""

        return self._stamp_labor_plan(planned_capacity, planned_hires, planned_layoffs)

    # -------------------------------------------------------------------------
    # Section: FirmAgent production and labor planning
    # -------------------------------------------------------------------------
    def _stamp_labor_plan(
        self,
        planned_production_units: float,
        planned_hires: int,
        planned_layoffs: List[int],
    ) -> Dict[str, object]:
        """Record this tick's labor plan on the firm and return the plan dict.

        Sets ``planned_hires_count``, ``planned_layoffs_ids`` and
        ``last_tick_planned_hires``; the returned dict carries the same values
        and the firm's current ``expected_sales_units``.
        """
        self.planned_hires_count = planned_hires
        self.planned_layoffs_ids = planned_layoffs
        self.last_tick_planned_hires = planned_hires
        return {
            "firm_id": self.firm_id,
            "planned_production_units": planned_production_units,
            "planned_hires_count": planned_hires,
            "planned_layoffs_ids": planned_layoffs,
            "updated_expected_sales": self.expected_sales_units,
        }

    def count_staff_weeks(self) -> None:
        """Add a week at this shop to everyone who works here, and forget those who left."""
        known = self.staff_weeks
        self.staff_weeks = {household_id: known.get(household_id, 0) + 1 for household_id in self.employees}

    def _steady_staff_target(self, target: int, current: int, *, hire_now: bool, cut_now: bool) -> int:
        """Smooth this week's staffing need the way an owner would (``owners_choose_staff``).

        Letting someone go means paying to replace them later, so the shop keeps
        people it does not need until they have cost about that much, then goes
        down to the most it needed in that time. It hires for a gap that lasts.
        """
        config = self._firm_config()
        if self.owner is not None:
            hold, wait = staff_hold_weeks(self, config), short_staffed_weeks(self, config)
        else:
            hold, wait = config.replacement_cost_weeks, config.short_staffed_weeks
        hold, wait = max(1, int(hold)), max(1, int(wait))
        recent = self.recent_staff_targets
        recent.append(int(target))
        del recent[:-max(hold, wait)]
        if current <= 0:
            recent.clear()
            return target
        if target > current and not hire_now:
            return max(current, min(recent[-wait:])) if len(recent) >= wait else current
        if target < current and not cut_now:
            return min(current, max(recent[-hold:])) if len(recent) >= hold else current
        return target

    def _worth_keeping_everyone(self, health: FirmHealthSnapshot, *, turned_customers_away: bool) -> bool:
        """Whether an owner short of cash still keeps all the staff.

        They do while the shop is not losing money, customers were turned away
        last week, and the last person taken on brings in more than they cost.
        """
        if self.owner is None or not turned_customers_away or health.smoothed_profit_margin < 0.0:
            return False
        return self._earns_their_pay(len(self.employees))

    def _earns_their_pay(self, staff: int) -> bool:
        """Whether the last of ``staff`` people brings in more than they cost when the shop sells all it makes."""
        brings_in = self.price * (self._capacity_for_workers(staff) - self._capacity_for_workers(staff - 1))
        return brings_in > self._effective_base_wage_cost()

    def _would_rather_hire(self, health: FirmHealthSnapshot) -> bool:
        """Whether the owner of a sold-out shop takes on staff instead of charging more.

        They do once they make their goal, if one more person would earn their
        pay and there is money to take someone on.
        """
        return (
            self.owner is not None
            and self.owner_margin >= self.profit_goal
            and health.smoothed_profit_margin >= 0.0
            and health.cash_runway_ticks >= self._firm_config().survival_mode_runway_weeks * 2.0
            and self._earns_their_pay(len(self.employees) + 1)
        )

    def plan_production_and_labor(
        self,
        last_tick_sales_units: float,
        in_warmup: bool = False,
        total_households: int = 0,
        global_unsold_inventory: float = 0.0,
        private_housing_inventory: float = 0.0,
        large_market: bool = False,
        post_warmup_cooldown: bool = False,
        health_snapshot: Optional[FirmHealthSnapshot] = None,
        minimum_wage_floor: Optional[float] = None,
        last_tick_unmet_units: float = 0.0,
    ) -> Dict[str, object]:
        """
        Decide how much to produce and how many workers are needed.

        NEW ECONOMIC LOGIC:
        1. Goal: Sell EVERYTHING (current production + existing inventory)
        2. Hiring decision: Will additional workers generate more revenue than cost?
        3. Pricing: Lower price aggressively to clear inventory
        4. Wage cuts: Only as last resort when revenue can't cover payroll

        FIRM THINKING:
        - "If I hire X more workers, they produce Y more units"
        - "If I sell all Y units at price P, I get revenue R"
        - "Does R > (wage × X)? If yes, hire them!"
        - "I want to sell ALL inventory, not just new production"

        Does not mutate state; returns a plan dict.

        Args:
            last_tick_sales_units: Actual units sold in the previous tick
            last_tick_unmet_units: Firm-level lost sales/backorders from the previous tick

        Returns:
            Dict with firm_id, planned_production_units, planned_hires_count, planned_layoffs_ids
        """
        firm_config = self._firm_config()
        self.last_turnaround_candidate = False
        self.sees_job_changers = False
        # FIX A precondition: stamp last_units_sold and age BEFORE refreshing the
        # health snapshot so sales_velocity_ema and inventory_weeks are computed
        # from this tick's actual sales rather than a stale lagging value.
        self.age_in_ticks += 1
        self.last_units_sold = last_tick_sales_units
        if health_snapshot is None:
            health_snapshot = self.refresh_health_snapshot(
                sell_through_rate=self.last_sell_through_rate,
                category_wage_anchor_p75=self.wage_offer,
            )

        completed_sales = max(0.0, float(last_tick_sales_units or 0.0))
        raw_lost_sales = max(0.0, float(last_tick_unmet_units or 0.0))
        observed_demand_units, lost_sales_used, market_cap = self._bounded_observed_demand_units(
            completed_sales_units=completed_sales,
            raw_lost_sales_units=raw_lost_sales,
            total_households=total_households,
        )

        previous_expected = max(float(firm_config.min_expected_sales), float(self.expected_sales_units))
        stockout_like = (
            raw_lost_sales > 0.0
            or (
                float(health_snapshot.sell_through_rate) >= 0.95
                and float(health_snapshot.inventory_weeks) <= max(0.25, self.target_inventory_weeks * 0.50)
            )
        )
        sustained_stockout = (
            stockout_like
            and int(getattr(self, "lost_sales_streak", 0)) >= int(firm_config.lost_sales_sustained_ticks)
        )

        alpha = float(self.sales_expectation_alpha)
        if observed_demand_units > previous_expected:
            alpha = max(alpha, float(firm_config.expected_sales_rising_alpha))

        uncapped_smoothed_sales = (
            alpha * observed_demand_units
            + (1.0 - alpha) * previous_expected
        )

        if sustained_stockout:
            growth_multiplier = float(firm_config.expected_sales_sustained_stockout_growth_cap_per_tick)
        elif stockout_like:
            growth_multiplier = float(firm_config.expected_sales_stockout_growth_cap_per_tick)
        else:
            growth_multiplier = float(firm_config.expected_sales_growth_cap_per_tick)

        growth_cap = previous_expected * growth_multiplier
        decay_floor = previous_expected * float(firm_config.expected_sales_decay_floor_per_tick)

        if previous_expected > market_cap:
            bounded_expected_sales = min(
                market_cap,
                max(float(firm_config.min_expected_sales), uncapped_smoothed_sales),
            )
        elif observed_demand_units >= previous_expected:
            bounded_expected_sales = min(
                market_cap,
                max(
                    float(firm_config.min_expected_sales),
                    min(uncapped_smoothed_sales, growth_cap),
                ),
            )
        else:
            bounded_expected_sales = min(
                market_cap,
                max(
                    float(firm_config.min_expected_sales),
                    uncapped_smoothed_sales,
                    min(decay_floor, market_cap),
                ),
            )

        self.expected_sales_units = bounded_expected_sales
        production_governor_sales_velocity = max(0.0, observed_demand_units)

        self.last_tick_raw_lost_sales_units = raw_lost_sales
        self.last_tick_lost_sales_used_units = lost_sales_used
        self.last_tick_observed_demand_units = observed_demand_units
        self.last_tick_expected_sales_uncapped = uncapped_smoothed_sales
        self.last_tick_expected_sales_market_cap = market_cap

        self.decision_diagnostics["last_tick_unmet_units"] = raw_lost_sales
        self.decision_diagnostics["raw_lost_sales_units"] = raw_lost_sales
        self.decision_diagnostics["lost_sales_used_units"] = lost_sales_used
        self.decision_diagnostics["lost_sales_streak"] = int(getattr(self, "lost_sales_streak", 0))
        self.decision_diagnostics["observed_demand_units"] = observed_demand_units
        self.decision_diagnostics["expected_sales_uncapped"] = uncapped_smoothed_sales
        self.decision_diagnostics["expected_sales_market_cap"] = market_cap
        self.decision_diagnostics["expected_sales_bounded"] = self.expected_sales_units

        is_housing_producer = self.good_category.lower() == "housing"
        if is_housing_producer:
            # Housing semantics: housing does NOT hire on demand and CANNOT see
            # demand the way producible-goods firms do. Real-world rule: as
            # long as max_rental_units < total_households, demand is treated
            # as effectively infinite — every household always wants a home if
            # they can afford it. Worker count is bounded by skeleton property-
            # management staff, not by demand_workers. Adding more units is a
            # capital decision, not a hiring decision.
            self.expected_sales_units = max(
                firm_config.min_expected_sales,
                float(max(1, self.max_rental_units))
            )
            # Housing firms retain a skeleton crew for property management
            # rather than firing everyone each tick (which causes wasteful churn).
            # Long-term capital loans add max_rental_units; staff scales with
            # capacity so a larger portfolio gets proportionally more managers.
            units_per_pm = max(1, int(firm_config.housing_units_per_property_manager))
            scaled_pm_count = int(math.ceil(max(1, int(self.max_rental_units)) / units_per_pm))
            min_staff = max(
                firm_config.min_skeleton_workers,
                firm_config.min_target_workers,
                scaled_pm_count,
            )
            current_workers = len(self.employees) if self.employees else 0
            planned_layoffs = []
            if current_workers > min_staff:
                excess = current_workers - min_staff
                planned_layoffs = list(self.employees[:excess])
            return self._stamp_labor_plan(
                0.0, max(0, min_staff - current_workers), planned_layoffs
            )

        if self.good_category.lower() == "healthcare":
            return self._plan_healthcare_service_labor(
                in_warmup=in_warmup,
                total_households=total_households,
            )

        if self._is_generic_services_firm():
            return self._plan_services_capacity_labor(
                health_snapshot,
                in_warmup=in_warmup,
                total_households=total_households,
                minimum_wage_floor=minimum_wage_floor,
            )

        if self.stabilization_disabled:
            return self._destabilized_production_plan()

        housing_market_saturated = False
        if total_households > 0:
            if private_housing_inventory > total_households * firm_config.housing_private_saturation_multiplier:
                firm_high_inventory = self.inventory_units > 2.0 * max(1.0, self.expected_sales_units)
                if firm_high_inventory:
                    housing_market_saturated = True

        expected_baseline = max(firm_config.min_expected_sales, self.expected_sales_units)
        demand_workers = max(
            firm_config.min_target_workers,
            self._workers_for_sales(min(expected_baseline, self.production_capacity_units))
        )

        if large_market:
            high_inventory_factor = firm_config.high_inventory_factor_large * firm_config.large_market_inventory_relief
            trigger_streak_threshold = (
                firm_config.burn_mode_trigger_streak_large +
                firm_config.large_market_burn_mode_buffer
            )
        else:
            high_inventory_factor = firm_config.high_inventory_factor_small
            trigger_streak_threshold = firm_config.burn_mode_trigger_streak_small

        high_inventory = self.inventory_units > high_inventory_factor * expected_baseline
        low_sellthrough = health_snapshot.sell_through_rate < 0.5

        if high_inventory and low_sellthrough:
            self.high_inventory_streak += 1
            self.low_inventory_streak = 0
        else:
            relief = max(1, firm_config.burn_mode_relief_rate)
            self.high_inventory_streak = max(0, self.high_inventory_streak - relief)
            if self.last_units_sold >= 0.8 * expected_baseline:
                self.low_inventory_streak += 1
            else:
                self.low_inventory_streak = max(0, self.low_inventory_streak - relief)

        if (
            not self.burn_mode
            and self.age_in_ticks >= firm_config.burn_mode_grace_period
            and self.high_inventory_streak >= trigger_streak_threshold
        ):
            self.burn_mode = True

        if self.burn_mode and (
            self.low_inventory_streak >= firm_config.burn_mode_exit_streak
            or self.inventory_units < firm_config.inventory_exit_epsilon
        ):
            self.burn_mode = False
            self.high_inventory_streak = 0
            self.low_inventory_streak = 0

        current_workers = len(self.employees)
        planned_hires = 0
        planned_layoffs: List[int] = []
        expected_skill_premium = self._expected_skill_premium()
        effective_wage_cost = self.wage_offer * (1.0 + expected_skill_premium)

        # Feature 1: Emergency Restructuring (Anti-Zombie Firm)
        # Check survival condition
        wage_bill = self._current_wage_bill()
        runway_weeks = firm_config.survival_mode_runway_weeks
        rolling_revenue = max(self.revenue_ema, max(self.last_revenue, 0.0))

        if current_workers > 0 and health_snapshot.cash_runway_ticks < runway_weeks:
            self.survival_mode = True
        elif health_snapshot.cash_runway_ticks >= runway_weeks * 2.0:
            # Exit survival mode once cash reserves are healthy again
            self.survival_mode = False

        if self.survival_mode and not self.is_baseline and current_workers > 0:
            self.recent_staff_targets.clear()  # What it needed before the crisis says little about what comes after
            turnaround_allowed, turnaround_payload = self._survival_turnaround_gate(
                health_snapshot,
                in_warmup=in_warmup,
            )
            if turnaround_allowed:
                turnaround_target = max(
                    current_workers,
                    self._workers_for_sales(min(expected_baseline, self.production_capacity_units)),
                )
                raw_hires = max(0, turnaround_target - current_workers)
                planned_hires = min(
                    raw_hires,
                    int(firm_config.survival_turnaround_hire_abs_cap),
                    int(getattr(self, "working_capital_hire_budget_workers", 0) or 0),
                )
                if planned_hires > 0:
                    target_workers = current_workers + planned_hires
                    planned_production_units = min(
                        self._capacity_for_workers(target_workers),
                        self.production_capacity_units,
                    )
                    plan = self._stamp_labor_plan(planned_production_units, planned_hires, [])
                    self.decision_diagnostics["survival_turnaround_hiring"] = True
                    self.decision_diagnostics["survival_turnaround_target_workers"] = int(turnaround_target)
                    self._record_hiring_block("")
                    return plan

            # Bypass normal firing caps. Lay off enough workers to bring
            # operating costs below current rolling revenue.
            if rolling_revenue <= 0:
                # No revenue: lay off down to skeleton crew
                target_workers = max(firm_config.min_skeleton_workers, 1)
            else:
                # Find workforce that brings wage bill below revenue
                avg_wage = wage_bill / current_workers if current_workers > 0 else self.wage_offer
                target_workers = max(
                    firm_config.min_skeleton_workers,
                    int(rolling_revenue / max(avg_wage, 1.0))
                )
            target_workers = min(target_workers, current_workers)
            layoff_count = current_workers - target_workers
            if layoff_count > 0:
                planned_layoffs = self.employees[:layoff_count]
            # Minimal production during survival mode
            planned_production_units = min(
                self._capacity_for_workers(target_workers),
                self.production_capacity_units * 0.1
            )
            plan = self._stamp_labor_plan(planned_production_units, 0, planned_layoffs)
            self._record_hiring_block(
                "survival_pressure_no_credit_backed_turnaround",
                **turnaround_payload,
            )
            return plan

        healthy_stockout_expansion = (
            current_workers > 0
            and not self.is_baseline
            and self.good_category.lower() != "healthcare"
            and not in_warmup
            and not self.burn_mode
            and not self.survival_mode
            and self.loan_required_headcount <= 0
            and health_snapshot.sell_through_rate >= 0.98
            and health_snapshot.inventory_weeks <= max(0.1, self.target_inventory_weeks * 0.15)
            and self.stockout_cooldown == 0
            and health_snapshot.smoothed_profit_margin >= 0.0
            and health_snapshot.cash_runway_ticks >= max(
                self._expansion_runway_gate_ticks(),
                firm_config.survival_mode_runway_weeks * 2.0,
            )
        )
        if healthy_stockout_expansion:
            if sustained_stockout:
                stockout_step_cap = self.expected_sales_units * float(
                    firm_config.expected_sales_sustained_stockout_growth_cap_per_tick
                )
            else:
                stockout_step_cap = self.expected_sales_units * float(
                    firm_config.expected_sales_stockout_growth_cap_per_tick
                )
            validated_demand_floor = max(
                float(firm_config.min_expected_sales),
                float(self.last_tick_observed_demand_units),
                float(self.sales_velocity_ema),
            )
            self.expected_sales_units = min(
                float(self.last_tick_expected_sales_market_cap),
                max(
                    self.expected_sales_units,
                    min(validated_demand_floor, stockout_step_cap),
                ),
            )
            self.decision_diagnostics["stockout_expected_sales_step_cap"] = stockout_step_cap
            expected_baseline = max(firm_config.min_expected_sales, self.expected_sales_units)
            demand_workers = max(
                firm_config.min_target_workers,
                self._workers_for_sales(min(expected_baseline, self.production_capacity_units))
            )
            self.stockout_cooldown = 4

        minimum_private_staff = firm_config.min_target_workers
        if self.is_baseline:
            skeleton_min = max(firm_config.min_skeleton_workers, firm_config.min_target_workers)
        else:
            skeleton_min = (
                0
                if current_workers == 0
                else max(
                    firm_config.min_target_workers,
                    min(current_workers, firm_config.min_skeleton_workers)
                )
            )
        if self.loan_required_headcount > 0 and not self.owner_picks_staff:
            # An owner who picks staff keeps this promise further down, so that
            # it is not mistaken for work that needs doing.
            minimum_private_staff = max(minimum_private_staff, self.loan_required_headcount)
            skeleton_min = max(skeleton_min, min(self.loan_required_headcount, minimum_private_staff))

        # Hire/fire limits per tick.
        # Personality is the hard ceiling: conservative=1, moderate=2, aggressive=3.
        # The old 25%/20% growth-rate override is removed — it caused firms to hire
        # 25–40 workers in a single tick during stockouts (boom-bust oscillation).
        # Validated stockouts may expand the cap below through adaptive hiring.
        if self.is_baseline:
            hire_limit = 5
            fire_limit = 5
        elif current_workers <= 0:
            hire_limit = 2
            fire_limit = 0
        else:
            hire_limit = self.max_hires_per_tick
            fire_limit = self.max_fires_per_tick

        validated_lost_sales = float(getattr(self, "last_tick_lost_sales_used_units", 0.0) or 0.0) > 0.0
        cash_can_expand = (
            float(health_snapshot.cash_runway_ticks) >= float(firm_config.adaptive_hiring_min_cash_runway_ticks)
        )
        profit_can_expand = (
            float(health_snapshot.smoothed_profit_margin) >= 0.0
        )
        adaptive_hiring_allowed = (
            bool(firm_config.adaptive_hiring_enabled)
            and not self.is_baseline
            and not in_warmup
            and not self.burn_mode
            and not self.survival_mode
            and self.loan_required_headcount <= 0
            and current_workers > 0
            and validated_lost_sales
            and cash_can_expand
            and profit_can_expand
        )

        if adaptive_hiring_allowed:
            if sustained_stockout or healthy_stockout_expansion:
                fraction = float(firm_config.adaptive_stockout_hire_growth_fraction)
                minimum = int(firm_config.adaptive_stockout_min_hires)
            else:
                fraction = float(firm_config.adaptive_hire_growth_fraction)
                minimum = int(self.max_hires_per_tick)

            adaptive_limit = max(
                int(self.max_hires_per_tick),
                minimum,
                int(math.ceil(current_workers * fraction)),
            )
            hire_limit = min(int(firm_config.adaptive_hire_abs_cap), adaptive_limit)

        self.decision_diagnostics["hire_limit_effective"] = int(hire_limit)
        self.decision_diagnostics["adaptive_hiring_allowed"] = bool(adaptive_hiring_allowed)
        self.burn_mode_active = self.burn_mode

        target_workers = max(current_workers, firm_config.min_target_workers)
        financially_stressed = False
        liquidation_tier = "normal"  # set by the baseline Food inventory tiers below

        # The branches below choose target_workers (and hires) only: housing,
        # healthcare and generic services returned above, so every firm that
        # reaches this point gets its planned production from the inventory
        # governor further down.
        bootstrap_target = max(
            firm_config.min_target_workers,
            min(demand_workers, 2),
        )
        bootstrap_cash_needed = effective_wage_cost * bootstrap_target * max(
            1.0, firm_config.survival_mode_runway_weeks
        )
        needs_bootstrap = (
            (not self.is_baseline)
            and current_workers == 0
            and not self.burn_mode
            and self.cash_balance >= bootstrap_cash_needed
            and self.expected_sales_units >= firm_config.min_expected_sales
        )
        if self.public_grocer is not None and not in_warmup:
            target_workers, hire_limit, fire_limit = plan_staff(self, total_households)
            liquidation_tier = "orders"
        elif needs_bootstrap:
            target_workers = bootstrap_target
            planned_hires = min(target_workers - current_workers, hire_limit)
        elif self.burn_mode:
            reduction_factor = firm_config.burn_mode_staff_reduction_factor
            reduced_workers = int(math.ceil(max(1, current_workers) * reduction_factor))
            target_workers = max(skeleton_min, reduced_workers)
        elif housing_market_saturated:
            target_workers = max(skeleton_min, int(current_workers * 0.5))
        elif self.is_baseline:
            if in_warmup:
                # Food and Services are the only baseline firms that hire
                # during warmup (Housing is rental-only, Healthcare is
                # demand-driven).  Each requests half the labor force so
                # labor matching distributes workers evenly between them.
                estimated_pop = max(100, int(self.baseline_production_quota / 3.0))
                # Cap to half so the first firm in matching order doesn't
                # grab everyone, leaving nothing for the second firm.
                planned_hires = int(estimated_pop * 0.50)
                if self.good_category.lower() == "food":
                    self.wage_offer = self._minimum_wage()
                else:
                    revenue_per_worker = self.price * self.productivity_per_worker
                    self.wage_offer = min(revenue_per_worker * 0.95, 40.0)
                self._invalidate_wage_bill_cache()
            else:
                support_ratio = 1.0 if post_warmup_cooldown else 0.8
                support_output = self.baseline_production_quota * support_ratio
                target_output = min(
                    self.production_capacity_units,
                    max(support_output, expected_baseline * 0.8)
                )
                target_workers = self._workers_for_sales(target_output)

                # Baseline Food post-warmup shrinkage: as a public fallback
                # provider, baseline Food must not maintain a large workforce
                # while losing money or sitting on heavy inventory. Without the
                # transition layoff and inventory-tier shrinkage, the firm
                # would carry warmup-sized headcount on collapsing demand,
                # running deep negative cash and distorting the wage/price
                # signal across the rest of the economy.
                if self.good_category.lower() == "food":
                    # One-time transition layoff: warmup hires ~90 workers to
                    # bootstrap; private firms enter at warmup end. Fire half
                    # immediately, then proceed with normal shrinkage logic.
                    if not self.baseline_food_post_warmup_transition_done:
                        self.baseline_food_post_warmup_transition_done = True
                        if current_workers > 0:
                            transition_layoff_count = current_workers // 2
                            if transition_layoff_count > 0:
                                planned_layoffs = list(self.employees[:transition_layoff_count])
                                target_workers = current_workers - transition_layoff_count
                                planned_production_units = min(
                                    self._capacity_for_workers(max(target_workers, firm_config.min_target_workers)),
                                    self.baseline_production_quota * 0.5,
                                )
                                return self._stamp_labor_plan(planned_production_units, 0, planned_layoffs)

                    # Tiered inventory response. Production scales down with
                    # surplus inventory; workforce shrinks alongside so the
                    # firm does not bleed cash while the pile drains via the
                    # tiered pricing path in plan_pricing.
                    quota = max(1.0, float(self.baseline_production_quota))
                    inv = float(self.inventory_units)
                    losing_money = (
                        float(getattr(self, "last_profit", 0.0)) < 0.0
                        or float(getattr(self, "profit_ema", 0.0)) < 0.0
                    )

                    if inv > quota * 6.0:
                        liquidation_tier = "liquidation"
                        shrink_fraction = 0.50
                    elif inv > quota * 3.0:
                        liquidation_tier = "heavy"
                        shrink_fraction = 0.30
                    elif inv > quota * 1.5:
                        liquidation_tier = "mild"
                        shrink_fraction = 0.15
                    elif losing_money:
                        liquidation_tier = "loss_shrink"
                        # Trim headcount modestly to stem cash bleed.
                        shrink_fraction = 0.10
                    else:
                        liquidation_tier = "normal"
                        shrink_fraction = 0.0

                    self.decision_diagnostics["baseline_food_liquidation_tier"] = liquidation_tier
                    self.decision_diagnostics["baseline_food_inventory_units"] = inv
                    self.decision_diagnostics["baseline_food_quota"] = quota

                    if shrink_fraction > 0.0:
                        target_workers = max(
                            firm_config.min_target_workers,
                            int(math.floor(current_workers * (1.0 - shrink_fraction))),
                        )

                delta = target_workers - current_workers
                if delta > 0:
                    planned_hires = min(delta, hire_limit)
                elif delta < 0:
                    layoff_count = min(-delta, fire_limit)
                    if layoff_count > 0:
                        planned_layoffs = self.employees[:layoff_count]
        else:
            additional_output = (
                    self._capacity_for_workers(current_workers + 1) -
                    self._capacity_for_workers(current_workers)
                )
            delta_profit = additional_output * self.price - effective_wage_cost
            demand_target = self._workers_for_sales(min(expected_baseline, self.production_capacity_units))
            profit_target = self._profit_optimal_workers(
                max(current_workers, firm_config.min_target_workers),
                expected_baseline,
                effective_wage_cost
            )
            wage_cost_per_worker = (
                wage_bill / current_workers
                if current_workers > 0 and wage_bill > 0.0
                else effective_wage_cost
            )
            demand_is_tight = health_snapshot.inventory_weeks <= max(0.5, self.target_inventory_weeks * 0.5)
            backlog_signal = (
                health_snapshot.sell_through_rate >= 0.95
                and health_snapshot.inventory_weeks <= max(0.25, self.target_inventory_weeks * 0.5)
            )
            lost_sales_signal = max(0.0, float(last_tick_unmet_units or 0.0)) > 0.0
            demand_supports_hiring = (
                health_snapshot.sell_through_rate >= 0.65  # was 0.85 — too strict, blocked hiring at moderate inventory
                or demand_is_tight
                or backlog_signal
                or lost_sales_signal
            )
            self.decision_diagnostics["lost_sales_signal"] = lost_sales_signal
            self.decision_diagnostics["demand_supports_hiring"] = demand_supports_hiring
            # expansion_blocked: only freeze headcount when truly cash-critical (near survival mode),
            # not at the wider 4-8 tick expansion gate. The old gate was firing before firms were
            # in real danger, preventing growth-to-profitability even when cash was adequate.
            expansion_blocked = (
                current_workers > 0
                and (not self.is_baseline)
                and self.good_category.lower() != "healthcare"
                and (not in_warmup)
                and health_snapshot.smoothed_profit_margin < 0.0
                and health_snapshot.cash_runway_ticks < firm_config.survival_mode_runway_weeks
            )

            if current_workers == 0:
                if delta_profit > 0 and demand_supports_hiring:
                    target_workers = min(demand_target, bootstrap_target)
                else:
                    target_workers = 0
            else:
                financially_stressed = (
                    health_snapshot.smoothed_profit_margin < 0.0
                    or health_snapshot.cash_runway_ticks < (firm_config.survival_mode_runway_weeks * 2.0)
                )
                if financially_stressed and self._worth_keeping_everyone(
                        health_snapshot, turned_customers_away=validated_lost_sales):
                    target_workers = current_workers  # letting staff go would lose more than it saves
                elif financially_stressed:
                    supported_workers = skeleton_min
                    if rolling_revenue > 0.0:
                        supported_workers = max(
                            skeleton_min,
                            int(rolling_revenue / max(wage_cost_per_worker, 1.0))
                        )
                    target_workers = min(
                        current_workers,
                        max(skeleton_min, min(profit_target, supported_workers))
                    )
                elif healthy_stockout_expansion and delta_profit > 0 and demand_supports_hiring:
                    target_workers = max(
                        minimum_private_staff,
                        demand_target,
                    )
                elif delta_profit > 0 and demand_supports_hiring:
                    target_workers = max(
                        minimum_private_staff,
                        min(demand_target, profit_target)
                    )
                else:
                    target_workers = min(
                        current_workers,
                        max(minimum_private_staff, profit_target)
                    )

                if expansion_blocked:
                    target_workers = min(target_workers, current_workers)

        if self.is_baseline and liquidation_tier == "normal":
            # A baseline Food firm shrinking through an inventory tier keeps the
            # smaller headcount; the demand-based floor applies otherwise.
            target_workers = max(target_workers, demand_workers)

        # Feature 3, Stage 1: Volume Cut — reduce labor to slow production when
        # inventory exceeds the moderate threshold, BEFORE resorting to price cuts.
        if not self.burn_mode and not self.is_baseline:
            # Inventory feedback loop: scale production based on excess inventory
            expected_sales = max(1.0, self.expected_sales_units)
            target_inventory = expected_sales * 2.0  # Maintain 2x expected sales as buffer
            inventory_overhang = max(0.0, self.inventory_units - target_inventory)
            correction_speed = 0.5  # Clear 50% of excess per tick
            adjusted_production = max(0.0, expected_sales - (inventory_overhang * correction_speed))
            target_production = max(1.0, adjusted_production)
            if self.inventory_units > firm_config.inventory_stage1_threshold * target_production:
                labor_cut = firm_config.inventory_stage1_labor_cut
                target_workers = max(
                    skeleton_min if current_workers > 0 else 0,
                    int(target_workers * (1.0 - labor_cut))
                )

        if self.owner_picks_staff:
            needed = target_workers
            in_trouble = self.burn_mode or financially_stressed
            self.sees_job_changers = needed >= current_workers and not in_trouble
            target_workers = self._steady_staff_target(
                needed, current_workers,
                hire_now=validated_lost_sales or healthy_stockout_expansion,
                cut_now=in_trouble,
            )
            self.decision_diagnostics["staff_needed_this_week"] = int(needed)

        if self.loan_required_headcount > 0:
            target_workers = max(target_workers, self.loan_required_headcount)

        if not (self.is_baseline and in_warmup):
            delta = target_workers - current_workers
            if delta > 0:
                planned_hires = min(delta, hire_limit)
            elif delta < 0:
                layoff_count = min(-delta, fire_limit)
                if layoff_count > 0:
                    planned_layoffs = self.employees[:layoff_count]

        # Inventory governor: sets planned production for every firm that
        # reaches this point.
        sales_velocity = production_governor_sales_velocity
        buffer = self.target_inventory_multiplier if self.target_inventory_multiplier > 0 else 2.0
        target_inventory = sales_velocity * buffer
        inventory_deficit = target_inventory - self.inventory_units
        effective_workers = max(0, current_workers + planned_hires - len(planned_layoffs))
        max_possible_production = min(
            self._capacity_for_workers(effective_workers),
            self.production_capacity_units
        )

        if inventory_deficit <= 0:
            planned_production_units = 0.0
        else:
            planned_production_units = min(inventory_deficit, max_possible_production)

        # Extreme-only safety cap: only fires when warehouse is truly absurd
        # relative to ACTUAL demand (5x+ target_inventory_weeks of real sales
        # velocity). Below this threshold the firm runs on its expected
        # demand signal as it always did. This keeps the runaway-glut
        # protection but does not constrain normal operating overshoot.
        actual_velocity = max(0.0, float(self.sales_velocity_ema), float(self.last_units_sold))
        if actual_velocity > 0.0:
            extreme_cap_threshold = actual_velocity * float(self.target_inventory_weeks) * 5.0
            if self.inventory_units > extreme_cap_threshold:
                relief_target = actual_velocity * float(self.target_inventory_weeks) * 2.0
                extreme_production_cap = max(0.0, relief_target - float(self.inventory_units))
                planned_production_units = min(planned_production_units, extreme_production_cap)
                self.decision_diagnostics["production_governor_extreme_cap_fired"] = True
            else:
                self.decision_diagnostics["production_governor_extreme_cap_fired"] = False
        else:
            self.decision_diagnostics["production_governor_extreme_cap_fired"] = False

        self.decision_diagnostics["production_governor_sales_velocity"] = sales_velocity
        self.decision_diagnostics["production_governor_target_inventory"] = target_inventory
        self.decision_diagnostics["production_governor_inventory_deficit"] = inventory_deficit
        self.decision_diagnostics["production_governor_max_possible_production"] = max_possible_production
        self.decision_diagnostics["production_governor_planned_production"] = planned_production_units
        self.decision_diagnostics["production_governor_active"] = True

        if planned_hires > 0:
            self.last_hiring_block_reason = ""
            self.last_hiring_block_flags = {}
            self.decision_diagnostics["hiring_block_reason"] = ""
        elif self.survival_mode or self.burn_mode:
            self._record_hiring_block(
                "cash_survival_or_burn",
                cash_runway=float(health_snapshot.cash_runway_ticks),
                profit_margin=float(health_snapshot.smoothed_profit_margin),
                burn_mode=bool(self.burn_mode),
                survival_mode=bool(self.survival_mode),
            )
        elif float(health_snapshot.cash_runway_ticks) < firm_config.survival_mode_runway_weeks * 2.0:
            self._record_hiring_block(
                "cash_runway",
                cash_runway=float(health_snapshot.cash_runway_ticks),
                threshold=float(firm_config.survival_mode_runway_weeks * 2.0),
            )
        elif float(health_snapshot.smoothed_profit_margin) < 0.0:
            self._record_hiring_block(
                "profit_margin",
                profit_margin=float(health_snapshot.smoothed_profit_margin),
            )
        elif demand_workers <= current_workers:
            self._record_hiring_block(
                "demand_target_not_above_current",
                demand_workers=int(demand_workers),
                current_workers=int(current_workers),
            )
        elif target_workers <= current_workers:
            self._record_hiring_block(
                "target_not_above_current",
                target_workers=int(target_workers),
                current_workers=int(current_workers),
            )
        else:
            self._record_hiring_block(
                "hire_limit_or_other",
                hire_limit=int(hire_limit),
                target_workers=int(target_workers),
                current_workers=int(current_workers),
            )

        return self._stamp_labor_plan(planned_production_units, planned_hires, planned_layoffs)

    # -------------------------------------------------------------------------
    # Section: FirmAgent investment, pricing, and wage planning
    # -------------------------------------------------------------------------
    def plan_capital_investment(self, bank: Optional["BankAgent"] = None) -> None:
        """Decide whether to invest in capital this tick.

        Sets capital_stock and cash_balance for self-financed cases, or sets
        needs_investment_loan/investment_loan_amount flags for Phase 1.5
        loan processing. Resets capital_investment_this_tick to 0 first.
        """
        config = self._firm_config()
        if CONFIG.payment_sequence == "legacy":
            self.capital_investment_this_tick = 0.0
        self.needs_investment_loan = False
        self.investment_loan_amount = 0.0

        # Healthcare visit capacity is doctors x visits; capital adds none.
        if self.good_category.lower() == "healthcare" and config.fix_healthcare_price_covers_payroll:
            return

        if CONFIG.payment_sequence != "legacy" and self.payment_wage_arrears > 1e-6:
            self.decision_diagnostics["capital_denial_reason"] = "worker_arrears"
            return

        # Only invest from a position of strength
        if self.survival_mode or self.burn_mode:
            return
        if self.smoothed_profit_margin < 0.10:
            return

        N = max(len(self.employees), 1)
        K = max(self.capital_stock, 0.01)
        units = max(self.units_per_worker, config.min_base_productivity) * self.staff_output_multiplier

        # MPK = TFP * alpha_k * K^(alpha_k-1) * N^alpha_n
        mpk = units * config.alpha_k * (K ** (config.alpha_k - 1.0)) * (N ** config.alpha_n)
        vmpk = mpk * self.price  # value of marginal product of capital

        # Weekly cost of capital: depreciation rate + annualised lending rate / 52
        lending_rate = self.current_loan_rate
        if bank is not None:
            lending_rate = bank.base_interest_rate
        cost_of_capital_weekly = (
            config.capital_depreciation_rate + lending_rate / 52.0
        ) * config.capital_cost_per_unit

        if vmpk <= cost_of_capital_weekly:
            return

        if CONFIG.payment_sequence != "legacy":
            workers = max(0, int(self.planned_headcount or len(self.employees)))
            usable_inventory = max(0.0, self.inventory_units) if not self._is_generic_services_firm() else 0.0
            existing_output = self._capacity_for_workers(workers)
            expected_demand = max(0.0, float(self.expected_sales_units))
            sellable_gap = max(0.0, expected_demand - usable_inventory - existing_output)
            if self._is_generic_services_firm():
                # Services throughput follows staffed slots rather than capital
                # stock.  A physical capital purchase cannot expand its slots.
                sellable_gap = 0.0
            next_capacity = (units * ((K + 1.0) ** config.alpha_k) * (workers ** config.alpha_n)
                             if workers > 0 else 0.0)
            incremental_units = min(sellable_gap, max(0.0, next_capacity - existing_output))
            contribution = max(0.0, float(self.price) - max(0.0, float(self.pricing_operating_unit_cost)))
            self.decision_diagnostics["capital_sellable_gap"] = sellable_gap
            self.decision_diagnostics["capital_incremental_sellable_units"] = incremental_units
            if workers <= 0:
                self.decision_diagnostics["capital_denial_reason"] = "labor_bound"
                return
            if incremental_units <= 1e-6 or incremental_units * contribution <= cost_of_capital_weekly:
                self.decision_diagnostics["capital_denial_reason"] = "no_expected_buyer"
                return

        # Invest 1 unit at a time (conservative)
        investment_cost = config.capital_cost_per_unit
        weekly_wage_bill = self._current_wage_bill()

        if self.cash_balance > investment_cost + weekly_wage_bill * 8:
            # Self-finance: pay immediately
            self.capital_stock += 1.0
            self.cash_balance -= investment_cost
            if CONFIG.payment_sequence == "legacy":
                self.capital_investment_this_tick = 1.0
            else:
                self.capital_investment_this_tick += 1.0
        else:
            # Request investment loan — processed in Phase 1.5
            self.needs_investment_loan = True
            self.investment_loan_amount = investment_cost

    def _markup_for_price(self, price: float) -> float:
        """Quote-implied markup on the sector's pricing cost, never a target."""
        unit_cost = self.unit_cost
        if self._is_generic_services_firm():
            capacity, wages, debt = self._service_pricing_costs()
            unit_cost = (wages + debt) / capacity
        return (price / unit_cost - 1.0) if unit_cost > 0 else self.markup

    def _price_toward_goal(self, start: float) -> float:
        """Next price of a Food shop whose sales are steady, from how its profit compares with its owner's goal.

        Making more than they want with cash to spare, an owner charges a little
        less to win customers, but never so little that the goal is out of reach.
        Making clearly less, they try a little more. ``start`` is the price they
        have in mind; the profit was made at the price on the shelf.
        """
        slack = self._firm_config().owner_profit_slack
        if self.owner_margin < self.profit_goal - slack:
            return start * (1.0 + 0.25 * self.price_adjustment_rate)
        if self.owner_margin > self.profit_goal + slack and self.spare_cash() > 0.0:
            enough = self.price * (1.0 - self.owner_margin) / (1.0 - self.profit_goal)  # the price that just makes the goal
            return max(self.min_price, enough, start * (1.0 - 0.5 * self.price_adjustment_rate))
        return start

    def plan_pricing(
        self,
        sell_through_rate: float,
        unemployment_rate: float,
        in_warmup: bool = False,
        health_snapshot: Optional[FirmHealthSnapshot] = None,
        profit_tax_rate: float = 0.0,
    ) -> Dict[str, float]:
        """
        AGGRESSIVE INVENTORY CLEARANCE PRICING

        NEW PHILOSOPHY:
        1. Goal: Sell ALL inventory, not maintain margins
        2. If inventory isn't selling → lower price aggressively
        3. Keep lowering until everything sells (even down to $0.01)
        4. Only constraint: Must still afford to pay workers
        5. Price floor: wage_bill / total_production (break-even on labor)

        FIRM THINKING:
        - "I have 1000 units sitting unsold"
        - "Lower price 10% → if still unsold → lower 10% more"
        - "Keep going until it all sells"
        - "Better to sell at low margin than not sell at all"
        """
        firm_config = self._firm_config()
        if self._is_generic_services_firm() and self.service_target_markup_after_tax is None:
            # Capture intent before any early-return quote/stabilization writer.
            self.service_target_markup_after_tax = max(0.0, float(self.markup))
        if health_snapshot is None:
            health_snapshot = self.refresh_health_snapshot(
                sell_through_rate=sell_through_rate,
                category_wage_anchor_p75=self.wage_offer,
            )
        # Healthcare prices visits in its own branch below; productivity_per_worker
        # counts goods units, so this branch set a 36/week doctor's visit at 3.21.
        healthcare_price_fix = (
            self.good_category.lower() == "healthcare"
            and firm_config.fix_healthcare_price_covers_payroll
        )
        if self.is_baseline and in_warmup and not healthcare_price_fix:
            labor_cost_per_unit = self.wage_offer / max(self.productivity_per_worker, 1.0)
            # Inflate the 5% markup so the after-tax margin still clears 5%.
            gross_markup = 0.05 / max(1.0 - self._gross_up_profit_tax_rate(profit_tax_rate), 0.10)
            target_price = labor_cost_per_unit * (1.0 + gross_markup)
            return {
                "price_next": target_price,
                "markup_next": self._markup_for_price(target_price),
            }

        # Baseline Food post-warmup: tiered liquidation pricing aligned with
        # the production-side liquidation tiers. A public food agency CAN sell
        # below labor cost — taxpayers absorb the loss in service of clearing
        # surplus stock. Old code floored at labor break-even, which trapped
        # 10k+ units of inventory at a price the market wouldn't take.
        if self.is_baseline and self.good_category.lower() == "food":
            quota = max(1.0, float(self.baseline_production_quota))
            inv = float(self.inventory_units)
            labor_cost_per_unit = self.wage_offer / max(self.productivity_per_worker, 1.0)

            if inv > quota * 6.0:
                # Liquidation tier: sell BELOW labor cost (50% of cost floor).
                # Public sector can absorb loss; the priority is moving stock.
                target_price = max(self.min_price, labor_cost_per_unit * 0.50)
                reason = "baseline_food_liquidation"
            elif inv > quota * 3.0:
                # Heavy tier: drop to labor break-even.
                target_price = max(self.min_price, labor_cost_per_unit)
                reason = "baseline_food_heavy_clearance"
            elif inv > quota * 1.5:
                # Mild tier: 10% discount from current price, floor at labor cost.
                target_price = max(self.min_price, labor_cost_per_unit, self.price * 0.90)
                reason = "baseline_food_mild_clearance"
            else:
                target_price = None  # fall through to default pricing below
                reason = ""

            if target_price is not None:
                self.decision_diagnostics["baseline_food_pricing_tier"] = reason
                return {
                    "price_next": target_price,
                    "markup_next": self._markup_for_price(target_price),
                    "pricing_reason": reason,
                }

        if self.stabilization_disabled:
            price_next = max(self.min_price, self.price)
            # With the inflation model on, this branch holds its price; the
            # fixed 2%/week escalator is kept only for CONFIG.inflation.enabled=False.
            if not self.is_baseline and not CONFIG.inflation.enabled:
                price_next = max(self.min_price * 0.5, price_next * 1.02)
            markup_next = self._markup_for_price(price_next)
            return {"price_next": price_next, "markup_next": markup_next}

        # Housing pricing: monopoly landlord scales rent to cover wage bill +
        # debt service rather than perpetually skipping loan payments. Old
        # behavior left baseline housing accumulating cash but defaulting on
        # mortgage debt because rent never moved. Real-economy rule: a sole
        # provider raises rent until obligations are covered, bounded by what
        # tenants can pay and a per-tick ratchet to prevent rent shock.
        if self.good_category.lower() == "housing":
            occupied = len(self.current_tenants)
            capacity = max(1, int(self.max_rental_units) if self.max_rental_units else 1)
            wage_bill = self._current_wage_bill()
            debt_service = self._debt_service_per_tick()  # mortgages are in the bank mirror
            obligations = max(0.0, wage_bill + debt_service + self.land_tax_due())

            if obligations > 0.0:
                # Spread obligations across full capacity, not just occupied units.
                # Dividing by occupied creates a death spiral: fewer tenants → higher
                # rent → more evictions → fewer tenants. Use max(occupied, capacity)
                # so a landlord with vacancies prices to attract tenants, not to
                # recover full costs from whoever remains.
                denominator = max(occupied, capacity)
                required_per_unit = obligations / denominator
                target_rent = required_per_unit * 1.10
            else:
                target_rent = float(self.price)

            # Allow faster decreases when vacancy is high (>50% vacant → up to 15% down/tick)
            occupancy_rate = occupied / capacity if capacity > 0 else 1.0
            max_decrease_rate = 0.95 if occupancy_rate >= 0.5 else max(0.80, occupancy_rate + 0.30)
            max_increase = self.price * 1.15
            max_decrease = self.price * max_decrease_rate
            bounded_target = max(max_decrease, min(max_increase, target_rent))
            price_next = max(self.min_price, bounded_target)

            self.decision_diagnostics["housing_obligations_per_tick"] = obligations
            self.decision_diagnostics["housing_target_rent"] = target_rent
            self.decision_diagnostics["housing_occupied_units"] = occupied
            self.decision_diagnostics["housing_capacity_units"] = capacity
            self.decision_diagnostics["housing_occupancy_rate"] = occupancy_rate
            self.decision_diagnostics["housing_rent_next"] = price_next

            return {
                "price_next": price_next,
                "markup_next": self._markup_for_price(price_next),
                "pricing_reason": "housing_obligation_coverage",
            }

        if self.good_category.lower() == "healthcare":
            price_targets = self._healthcare_labor_price_targets(
                profit_tax_rate=profit_tax_rate, in_warmup=in_warmup
            )
            break_even_price = price_targets["break_even_price"]
            target_price = max(self.min_price, price_targets["target_price"])

            # Surge pricing: when queue dwarfs current capacity, raise price to
            # ration demand, clear backlog, and widen margins so the firm signals
            # for more doctors. Multiplier scales with overload severity.
            firm_capacity = max(
                1.0,
                len(self.employees) * max(self.healthcare_capacity_per_worker, 0.1),
            )
            queue_len = len(self.healthcare_queue)
            overload_ratio = queue_len / firm_capacity
            surge_multiplier = 1.0
            if overload_ratio > 3.0:
                surge_multiplier = min(2.5, 1.5 + 0.25 * (overload_ratio - 3.0))
                target_price = max(self.min_price, target_price * surge_multiplier)

            self.decision_diagnostics["healthcare_break_even_price"] = break_even_price
            self.decision_diagnostics["healthcare_expected_visits"] = price_targets["expected_visits"]
            self.decision_diagnostics["healthcare_target_margin"] = firm_config.healthcare_target_profit_margin
            self.decision_diagnostics["healthcare_target_price"] = target_price
            self.decision_diagnostics["healthcare_current_profit_margin"] = price_targets["current_margin"]
            self.decision_diagnostics["healthcare_queue_overload_ratio"] = overload_ratio
            self.decision_diagnostics["healthcare_surge_multiplier"] = surge_multiplier
            self.decision_diagnostics["pricing_reason"] = (
                "healthcare_surge_pricing" if surge_multiplier > 1.0
                else "healthcare_labor_margin_target"
            )

            # Move at most 15% a week toward the target, as housing rent does.
            # Expected visits start at zero, so the first weeks' target is high.
            price_next = target_price
            if healthcare_price_fix:
                price_next = max(
                    self.min_price,
                    min(self.price * 1.15, max(self.price * 0.85, target_price)),
                )
            markup_next = self._markup_for_price(price_next)
            return {
                "price_next": price_next,
                "markup_next": markup_next,
                "pricing_reason": self.decision_diagnostics["pricing_reason"],
            }

        if self._is_generic_services_firm():
            capacity, wage_bill, service_debt_service = self._service_pricing_costs()

            # Fluid microeconomic pricing: interpolate between marginal (variable)
            # cost and full cost based on utilization. Boom markets surge above
            # full cost; downturns drop toward variable cost so firms keep selling
            # rather than pricing themselves out of demand.
            variable_cost_per_unit = wage_bill / capacity
            total_cost_per_unit = (wage_bill + service_debt_service) / capacity
            break_even_price = total_cost_per_unit  # retain key for downstream readers

            utilization = max(0.0, min(1.5, float(sell_through_rate)))

            if utilization >= 0.85:
                # Boom market: full cost recovery + markup + surge premium.
                # Inflate gross margin so after-tax margin matches the targeted markup + surge.
                surge = (utilization - 0.85) * 0.5
                gross_margin = (self.service_target_markup_after_tax + surge) / max(1.0 - self._gross_up_profit_tax_rate(profit_tax_rate), 0.10)
                target_price = total_cost_per_unit * (1.0 + gross_margin)
            else:
                # Downturn: smooth interpolation between variable and total cost.
                # 0% utilization -> variable cost only; 85% -> total cost.
                weight = utilization / 0.85
                target_price = (
                    variable_cost_per_unit * (1.0 - weight)
                    + total_cost_per_unit * weight
                )

            # EMA smoothing to dampen oscillation.
            price_next = (self.price * 0.8) + (target_price * 0.2)
            price_next = min(price_next, max(highest_price(self), total_cost_per_unit))
            price_next = max(self.min_price, price_next)

            if total_cost_per_unit > 0:
                markup_next = max(0.0, (price_next / total_cost_per_unit) - 1.0)
            else:
                markup_next = float(self.markup)

            self.decision_diagnostics["service_variable_cost_per_unit"] = variable_cost_per_unit
            self.decision_diagnostics["service_total_cost_per_unit"] = total_cost_per_unit
            self.decision_diagnostics["service_break_even_price"] = break_even_price
            self.decision_diagnostics["service_capacity_for_pricing"] = capacity
            self.decision_diagnostics["service_wage_bill_for_pricing"] = wage_bill
            self.decision_diagnostics["service_debt_service_for_pricing"] = service_debt_service
            self.decision_diagnostics["service_utilization"] = utilization
            self.decision_diagnostics["service_markup_next"] = markup_next
            self.decision_diagnostics["service_target_markup_after_tax"] = self.service_target_markup_after_tax
            self.decision_diagnostics["pricing_reason"] = "marginal_cost_interpolation"
            return {
                "price_next": price_next,
                "markup_next": markup_next,
                "service_pricing_cost_basis": total_cost_per_unit,
                "pricing_reason": "marginal_cost_interpolation",
            }

        if not self.is_baseline:
            holding = holds_price(self, firm_config)
            start = price_next = price_in_mind(self) if holding else self.price
            target_weeks = max(0.5, self.target_inventory_weeks)
            inventory_weeks = health_snapshot.inventory_weeks
            clearing = inventory_weeks >= target_weeks * 1.5

            if clearing:
                excess_ratio = inventory_weeks / max(target_weeks, 1e-6)
                severity = min(max(0.0, excess_ratio - 1.0), 2.0)
                price_next = max(self.min_price, start * (1.0 - self.price_adjustment_rate * severity))
            elif sell_through_rate >= 0.95 and inventory_weeks < target_weeks * 0.5:
                if not self._would_rather_hire(health_snapshot):
                    price_next = max(self.min_price, start * (1.0 + self.price_adjustment_rate * 0.5))
                elif holding:
                    price_next = min(start, self.price)  # no longer thinking of charging more
            elif self.last_units_produced > 0 and self.last_units_sold < self.last_units_produced:
                price_next = max(self.min_price, start * (1.0 - min(0.5, self.price_adjustment_rate)))
            elif self.owner is not None:
                price_next = self._price_toward_goal(start)
            price_next = min(price_next, highest_price(self))

            # Split cost floor: variable (labor, always) vs full (+ depreciation, demand-gated).
            if self.last_units_produced > 0.0:
                config = self._firm_config()
                fixed_depreciation_cost = (
                    self.capital_stock * config.capital_depreciation_rate * config.capital_cost_per_unit
                )
                stable_throughput = max(
                    self.expected_sales_units,
                    self.last_units_sold,
                    self.last_units_produced,
                    1.0,
                )
                unit_depreciation = fixed_depreciation_cost / stable_throughput
                # Inflate the 5% margin floor so after-tax cushion still clears 5%.
                cost_floor_gross_margin = 0.05 / max(1.0 - self._gross_up_profit_tax_rate(profit_tax_rate), 0.10)
                variable_cost_floor = self.pricing_operating_unit_cost * (1.0 + cost_floor_gross_margin)
                unit_land_tax = self.land_tax_due() / stable_throughput
                full_cost_floor = (
                    self.pricing_operating_unit_cost + unit_depreciation + unit_land_tax
                ) * (1.0 + cost_floor_gross_margin)

                # Demand validation signals
                expected_sales = max(self.expected_sales_units, 1.0)
                sales_ratio = self.last_units_sold / expected_sales
                revenue_baseline = max(self.revenue_ema, 1.0)
                revenue_ratio = self.last_revenue / revenue_baseline
                inventory_available = self.inventory_units > max(1.0, expected_sales * 0.25)

                market_rejected = (
                    sales_ratio < 0.35
                    and revenue_ratio < 0.95
                    and inventory_available
                )

                # Update rejection streak (caps at 8, decays by 1 each non-rejected tick)
                if market_rejected:
                    self.pricing_rejection_streak = min(self.pricing_rejection_streak + 1, 8)
                else:
                    self.pricing_rejection_streak = max(self.pricing_rejection_streak - 1, 0)

                full_cost_floor_allowed = (
                    not market_rejected
                    and self.pricing_rejection_streak == 0
                    and (
                        sales_ratio >= 0.50
                        or revenue_ratio >= 1.00
                        or (sell_through_rate >= 0.80 and inventory_weeks <= target_weeks)
                    )
                )

                # Variable floor: always apply
                price_next = max(price_next, variable_cost_floor)

                # Full floor: only when demand is validated
                if full_cost_floor_allowed:
                    cost_floor_applied = full_cost_floor > price_next
                    price_next = max(price_next, full_cost_floor)
                else:
                    cost_floor_applied = False
                    # Cap price at current price when rejection streak is active and revenue weak
                    if self.pricing_rejection_streak > 0 and revenue_ratio < 1.0:
                        price_next = min(price_next, max(self.price, variable_cost_floor))

                self.decision_diagnostics["pricing_depreciation_denominator"] = stable_throughput
                self.decision_diagnostics["pricing_cost_floor"] = full_cost_floor
                self.decision_diagnostics["pricing_cost_floor_applied"] = cost_floor_applied
                self.decision_diagnostics["pricing_variable_cost_floor"] = variable_cost_floor
                self.decision_diagnostics["pricing_full_cost_floor"] = full_cost_floor
                self.decision_diagnostics["pricing_full_cost_floor_allowed"] = full_cost_floor_allowed
                self.decision_diagnostics["pricing_market_rejected"] = market_rejected
                self.decision_diagnostics["pricing_rejection_streak"] = self.pricing_rejection_streak
                self.decision_diagnostics["pricing_sales_ratio"] = sales_ratio
                self.decision_diagnostics["pricing_revenue_ratio"] = revenue_ratio
                self.decision_diagnostics["pricing_operating_unit_cost"] = self.pricing_operating_unit_cost
                self.decision_diagnostics["pricing_stable_cost_throughput"] = stable_throughput
                self.decision_diagnostics["pricing_accounting_unit_cost"] = self.unit_cost

            if holding:
                price_next = tag_price(self, price_next, clearing, firm_config)
            markup_next = self._markup_for_price(price_next)
            return {
                "price_next": price_next,
                "markup_next": markup_next,
            }

        capacity = self._capacity_for_workers(max(len(self.employees), 1))
        sold_ratio = (self.last_units_sold / capacity) if capacity > 0 else 0.0
        inv_ratio = self.inventory_units / max(1.0, self.expected_sales_units)
        up_factor = max(0.2, 1.0 - unemployment_rate)
        down_factor = 1.0 + unemployment_rate
        price_change = 1.0

        if sold_ratio < 0.3:
            price_change *= (1.0 - 0.03 * down_factor)
        elif sold_ratio > 0.8 and inv_ratio < 0.5:
            price_change *= (1.0 + 0.02 * up_factor)

        price_change = max(0.5, min(1.1, price_change))
        price_next = max(self.min_price, self.price * price_change)

        # Calculate markup
        markup_next = self._markup_for_price(price_next)

        return {
            "price_next": price_next,
            "markup_next": markup_next,
        }

    def plan_wage(
        self,
        unemployment_rate: float = 0.0,
        unemployment_benefit: float = 0.0,
        in_warmup: bool = False,
        health_snapshot: Optional[FirmHealthSnapshot] = None,
        unemployment_short_ma: float = 0.0,
        minimum_wage_floor: Optional[float] = None,
    ) -> Dict[str, float]:
        """Determine the wage offer for the next tick.

        Wage-setting follows a revenue-share model: the firm targets a
        ``target_labor_share`` of realised revenue-per-worker, dampened by
        the current unemployment rate (higher unemployment → less upward
        wage pressure).  The final offer is clamped between ±15 % of the
        current wage and bounded by ``[min_labor_share, max_labor_share]``
        of revenue so the firm never pays more than it earns.

        Special cases:
        - **Baseline (government) firms** cap wages at 150 % of the
          minimum-wage floor — they model stable public-sector employment.
        - **Healthcare firms** respond to queue backlog pressure: wages
          rise faster when patient demand exceeds staff capacity.
        - **Zero-revenue or negative-margin firms** trend wages downward
          toward the fundamental level without sudden drops.

        Args:
            unemployment_rate: Economy-wide unemployment fraction (0-1).
            unemployment_benefit: Current government benefit level, used to
                set the wage floor at 1.5× benefits so employment always
                dominates unemployment income.

        Returns:
            Dict with ``wage_offer_next`` — the wage the firm will post.
        """
        firm_config = self._firm_config()
        if health_snapshot is None:
            health_snapshot = self.refresh_health_snapshot(
                sell_through_rate=self.last_sell_through_rate,
                category_wage_anchor_p75=self.wage_offer,
            )
        if self.is_baseline and self.last_tick_planned_hires >= 1_000_000:
            return {"wage_offer_next": self.wage_offer}

        # Baseline (government) firms pay at most 250% of minimum wage floor (increased from 150%).
        # They act like public-sector jobs: competitive pay to attract workers and resolve gridlock.
        # The cap must exceed the highest household living-cost floor
        # (0.3*housing + max_food*food ≈ $28) so warmup hiring can clear.
        # With deflationary minimum wage ($15), baseline cap is now: $15 × 2.5 = $37.50
        # This allows baseline firms to offer $35-37 wages, beating the $25 typical entry level
        remembers = (CONFIG.payment_sequence == "income_first" and firm_config.shops_remember_refusals
                     and not in_warmup)
        if self.is_baseline:
            if remembers and self.good_category.lower() != "healthcare":
                asked = self._pay_asked_by_refusers()
                if asked > self.wage_offer or self.last_tick_actual_hires > 0:
                    minimum = max(firm_config.minimum_wage_floor, self._minimum_wage())
                    gap = max(0.0, asked - self.wage_offer)
                    offer = min(self.wage_offer + firm_config.reservation_gap_raise_pass_through * gap,
                                self.wage_offer * firm_config.reservation_gap_max_wage_increase_per_tick,
                                firm_config.minimum_wage_floor * 2.50)
                    return {"wage_offer_next": max(minimum, offer)}
            # Baseline Food acts as a public fallback provider — pin wage to
            # the minimum wage floor exactly (do not compete with private firms).
            if self.good_category.lower() == "food":
                return {"wage_offer_next": firm_config.minimum_wage_floor}
            baseline_cap = firm_config.minimum_wage_floor * 2.50
            capped = max(firm_config.minimum_wage_floor, min(self.wage_offer, baseline_cap))
            return {"wage_offer_next": capped}

        if self.stabilization_disabled:
            return {"wage_offer_next": self.wage_offer}

        policy_minimum_wage = (
            float(minimum_wage_floor)
            if minimum_wage_floor is not None
            else float(firm_config.minimum_wage_floor)
        )
        policy_minimum_wage = max(policy_minimum_wage, float(firm_config.minimum_wage_floor))
        benefit_multiplier = self._benefit_wage_floor_multiplier()
        floor_wage = max(policy_minimum_wage, unemployment_benefit * benefit_multiplier)

        hire_failed = (
            int(getattr(self, "last_tick_planned_hires", 0) or 0) > 0
            and int(getattr(self, "last_tick_actual_hires", 0) or 0)
            < int(getattr(self, "last_tick_planned_hires", 0) or 0)
        )
        reservation_blocked = (
            str(getattr(self, "last_tick_failed_match_reason", "")) == "reservation_above_wage_offer"
            and int(getattr(self, "last_tick_reservation_reject_count", 0) or 0)
            >= int(firm_config.reservation_gap_min_reject_count)
            and float(getattr(self, "last_tick_median_rejected_reservation_wage", 0.0) or 0.0)
            > float(self.wage_offer)
        )
        demand_supported = (
            float(getattr(self, "last_tick_lost_sales_used_units", 0.0) or 0.0) > 0.0
            or float(getattr(self, "last_sell_through_rate", 0.0) or 0.0)
            >= float(firm_config.reservation_gap_demand_sellthrough_floor)
            or float(self.inventory_weeks)
            <= float(firm_config.reservation_gap_inventory_weeks_ceiling)
        )

        if (
            not self.is_baseline
            and (self.good_category or "").lower() not in {"healthcare", "housing"}
            and not in_warmup
            and hire_failed
            and reservation_blocked
            and demand_supported
        ):
            rejected_reservation = float(self.last_tick_median_rejected_reservation_wage)
            next_worker_count = max(1, len(self.employees) + 1)
            productivity = max(1e-6, self._productivity_per_worker(next_worker_count))
            max_affordable_base_wage = (
                max(0.0, float(self.price))
                * productivity
                * float(firm_config.max_labor_share)
                / max(1.0, 1.0 + self._expected_skill_premium())
            )
            target_wage = min(rejected_reservation, max_affordable_base_wage)

            if target_wage > self.wage_offer:
                gap = target_wage - self.wage_offer
                wage_offer_next = self.wage_offer + float(firm_config.reservation_gap_raise_pass_through) * gap
                wage_offer_next = min(
                    wage_offer_next,
                    self.wage_offer * float(firm_config.reservation_gap_max_wage_increase_per_tick),
                    max_affordable_base_wage,
                )
                wage_offer_next = max(floor_wage, wage_offer_next)

                self.decision_diagnostics["wage_raise_reason"] = "reservation_blocked_vacancies"
                self.decision_diagnostics["median_rejected_reservation_wage"] = rejected_reservation
                self.decision_diagnostics["max_affordable_base_wage"] = max_affordable_base_wage
                self.decision_diagnostics["reservation_gap_wage_offer_next"] = wage_offer_next

                return {"wage_offer_next": wage_offer_next}

        if self._is_generic_services_firm() and not self.is_baseline:
            self._refresh_service_weak_demand_streak()
            minimum_wage = (
                float(minimum_wage_floor)
                if minimum_wage_floor is not None
                else firm_config.minimum_wage_floor
            )
            wage_offer_next = self.wage_offer
            if (
                not in_warmup
                and self.service_weak_demand_streak >= 2
                and self.wage_offer > minimum_wage
            ):
                wage_offer_next = max(minimum_wage, self.wage_offer - 3.0)
                self.decision_diagnostics["service_wage_recovery_cut"] = 3.0
            return {"wage_offer_next": wage_offer_next}

        if self.good_category.lower() != "healthcare" and not self.is_baseline and not in_warmup:
            # Revenue ceiling: wages can't exceed max_labor_share of debt-adjusted revenue per
            # worker. Mirrors the revenue-share path below. Without this the Phillips tight-labor
            # path has no affordability anchor and wages spiral unconstrained at low unemployment.
            _debt_service = self._debt_service_per_tick()
            _n_workers = max(1, len(self.employees))
            if self.last_revenue > 1e-3:
                _rev_after_debt = max(0.0, float(self.last_revenue) - _debt_service)
                _rev_per_worker = _rev_after_debt / _n_workers
            else:
                _pot_rev = self.price * self._productivity_per_worker(_n_workers) * _n_workers
                _rev_per_worker = max(0.0, _pot_rev - _debt_service) / _n_workers
            _revenue_ceiling = max(floor_wage, firm_config.max_labor_share * _rev_per_worker)

            # Phillips Curve: labor market tightness controls wage direction
            nairu = firm_config.nairu_threshold
            if unemployment_short_ma > nairu:
                # Labor surplus: do not escalate; fall toward the floor no faster
                # than max_wage_decrease_per_tick, under the same revenue ceiling
                # as the path below (audit B20).
                decayed = self.wage_offer * firm_config.max_wage_decrease_per_tick
                if remembers and (self._pay_asked_by_refusers() > 0.0 or self.last_tick_actual_hires > 0):
                    decayed = self.wage_offer  # last week showed that less would not do
                return {"wage_offer_next": max(floor_wage, min(decayed, _revenue_ceiling))}
            else:
                # Labor shortage: bump 5% on hire failure if affordable
                hire_failed = (
                    self.last_tick_planned_hires > 0
                    and self.last_tick_actual_hires < self.last_tick_planned_hires
                )
                if hire_failed:
                    productivity = max(1.0, self._productivity_per_worker(max(1, len(self.employees))))
                    bumped = min(self.wage_offer * 1.05, _revenue_ceiling)
                    if bumped / productivity < self.price:
                        return {"wage_offer_next": bumped}

            aggressiveness = self._aggressiveness()
            conservatism = self._conservatism()
            pressure = 0.0

            if health_snapshot.unfilled_positions_streak > self._vacancy_patience_ticks():
                pressure += 0.3 * aggressiveness
            if health_snapshot.worker_turnover_this_tick > 0:
                pressure += 0.2 * aggressiveness
            if health_snapshot.smoothed_profit_margin < 0.0:
                pressure -= 0.4 * conservatism
            if health_snapshot.cash_runway_ticks < self._expansion_runway_gate_ticks():
                pressure -= 0.3 * conservatism
            if (
                health_snapshot.sell_through_rate > 0.95
                and health_snapshot.inventory_weeks < max(0.5, self.target_inventory_weeks * 0.5)
            ):
                pressure += 0.1
            elif (
                health_snapshot.sell_through_rate < 0.5
                or health_snapshot.inventory_weeks > self.target_inventory_weeks * 1.5
            ):
                pressure -= 0.2

            hires_shortfall = max(0, int(self.last_tick_planned_hires) - int(self.last_tick_actual_hires))
            external_hiring_constraint = (
                health_snapshot.unfilled_positions_streak > self._vacancy_patience_ticks()
                and hires_shortfall > 0
                and self.wage_offer >= max(
                    floor_wage,
                    float(health_snapshot.category_wage_anchor_p75 or self.wage_offer),
                )
            )
            if external_hiring_constraint and pressure > 0.0:
                pressure = 0.0

            pressure = max(-1.0, min(1.0, pressure))
            target_wage = self.wage_offer * (1.0 + pressure * self.wage_adjustment_rate)
            max_increase = self.wage_offer * firm_config.max_wage_increase_per_tick
            max_decrease = self.wage_offer * firm_config.max_wage_decrease_per_tick
            target_wage = max(max_decrease, min(max_increase, target_wage))

            category_anchor = max(floor_wage, health_snapshot.category_wage_anchor_p75 or self.wage_offer)
            hard_max = max(floor_wage, category_anchor * self._wage_cap_multiplier())
            wage_offer_next = max(floor_wage, min(hard_max, target_wage, _revenue_ceiling))
            return {"wage_offer_next": wage_offer_next}

        expected_skill_premium = self._expected_skill_premium()
        current_workers = max(len(self.employees), firm_config.min_target_workers)

        # Subtract debt service before computing per-worker affordability so
        # firms cannot price wages above what cash flow supports after loan
        # payments. Real-economy: payroll comes out of operating margin, not
        # gross revenue. Without this, a leveraged firm raises wages, can't
        # service debt, defaults.
        debt_service_per_tick = self._debt_service_per_tick()

        if current_workers > 0 and self.last_revenue > 0:
            revenue_after_debt = max(0.0, float(self.last_revenue) - debt_service_per_tick)
            realized_rev_per_worker = revenue_after_debt / current_workers
        else:
            potential_revenue = self.price * self._productivity_per_worker(max(current_workers, 1)) * max(current_workers, 1)
            potential_after_debt = max(0.0, potential_revenue - debt_service_per_tick)
            realized_rev_per_worker = potential_after_debt / max(1, current_workers)

        margin = 0.0
        if self.last_revenue > 0:
            margin = self.last_profit / max(1.0, self.last_revenue)

        slack_factor = max(0.2, 1.0 - unemployment_rate)
        fundamental_wage = realized_rev_per_worker * firm_config.target_labor_share * slack_factor
        wage_offer_next = self.wage_offer
        raise_damp = max(0.2, 1.0 - 0.8 * unemployment_rate)
        floor_wage = max(self._minimum_wage(), unemployment_benefit * benefit_multiplier)

        if self.good_category.lower() == "healthcare":
            return {"wage_offer_next": self._minimum_wage()}

        if self.last_revenue <= 1e-3:
            wage_target = min(self.wage_offer, max(floor_wage, fundamental_wage))
            wage_offer_next = 0.9 * self.wage_offer + 0.1 * wage_target
        elif margin <= 0.0:
            wage_target = min(self.wage_offer, fundamental_wage)
            wage_offer_next = 0.9 * self.wage_offer + 0.1 * wage_target
        elif margin < firm_config.margin_low:
            wage_offer_next = 0.95 * self.wage_offer + 0.05 * fundamental_wage
        elif margin < firm_config.margin_high:
            wage_target = 0.9 * self.wage_offer + 0.1 * fundamental_wage
            wage_offer_next = self.wage_offer + (wage_target - self.wage_offer) * raise_damp
        else:
            wage_target = 0.8 * self.wage_offer + 0.2 * fundamental_wage
            wage_offer_next = self.wage_offer + (wage_target - self.wage_offer) * raise_damp

        # Turnover pressure: losing workers to competitors is a stronger signal
        # than merely failing to hire. Each worker lost adds an extra nudge upward.
        if self.worker_turnover_this_tick > 0 and not self.is_baseline:
            turnover_boost = min(0.10, 0.03 * self.worker_turnover_this_tick)
            wage_offer_next = max(wage_offer_next, self.wage_offer * (1.0 + turnover_boost))

        max_increase = self.wage_offer * 1.15
        max_decrease = self.wage_offer * 0.85
        wage_offer_next = max(max_decrease, min(max_increase, wage_offer_next))

        wage_offer_next = max(floor_wage, wage_offer_next)

        if realized_rev_per_worker > 0:
            max_wage = firm_config.max_labor_share * realized_rev_per_worker
            wage_offer_next = min(wage_offer_next, max_wage)

            min_wage = firm_config.min_labor_share * realized_rev_per_worker
            if wage_offer_next < min_wage and margin > firm_config.margin_low:
                wage_offer_next = min(max_wage, max(min_wage, wage_offer_next))

        if self.last_revenue <= 1e-3:
            wage_offer_next = min(wage_offer_next, self.wage_offer)

        if self.cash_balance <= 0.0:
            wage_offer_next = max(floor_wage, wage_offer_next * 0.95)

        if not self.is_baseline and len(self.employees) == 0:
            wage_offer_next = min(wage_offer_next, 40.0)

        return {"wage_offer_next": wage_offer_next}

    # -------------------------------------------------------------------------
    # Section: FirmAgent outcomes, expansion, and distributions
    # -------------------------------------------------------------------------
    def apply_labor_outcome(self, outcome: Dict[str, object]) -> None:
        """
        Update workforce based on labor market outcome.

        Applies the results of the labor market matching process to update
        the firm's employee list and actual wage mappings. Ensures all workers
        are paid at least the current wage_offer (enforcing minimum wage).

        Args:
            outcome: Dictionary containing:
                - ``hired_households_ids``: List of household IDs successfully hired
                - ``confirmed_layoffs_ids``: List of household IDs confirmed for layoff
                - ``actual_wages``: Dict mapping household_id -> actual wage paid
                  (may differ from wage_offer due to skill premiums)

        Side Effects:
            - Removes laid-off workers from self.employees and self.actual_wages
            - Adds newly hired workers to self.employees with their actual wages
            - Updates self.actual_wages for existing workers to meet wage_offer floor
            - Sets self.last_tick_actual_hires to count of successful hires
        """
        hired_households_ids = outcome.get("hired_households_ids", [])
        confirmed_layoffs_ids = outcome.get("confirmed_layoffs_ids", [])

        wage_map = outcome.get("actual_wages", {})

        # Remove laid-off workers
        for worker_id in confirmed_layoffs_ids:
            if worker_id in self.employees:
                self.employees.remove(worker_id)
            if worker_id in self.actual_wages:
                del self.actual_wages[worker_id]

        # Add new hires (avoid duplicates)
        for worker_id in hired_households_ids:
            if worker_id not in self.employees:
                self.employees.append(worker_id)
            self.actual_wages[worker_id] = wage_map.get(worker_id, self.wage_offer)

        # Ensure existing workers' wages meet minimum wage floor
        # This prevents grandfathering of old low wages
        # Minimum wage is set at firm level via wage_offer enforcement
        # But we also need to ensure actual_wages dict is updated
        wage_floor = self.wage_offer
        if self.distress_wage_cut_state == 2:
            # fix_distress_wage_cut_persists: last tick's distress cut stands;
            # only the minimum wage lifts a worker this tick.
            wage_floor = min(wage_floor, self._minimum_wage())
            self.distress_wage_cut_state = 0
        for worker_id in self.employees:
            if worker_id in self.actual_wages:
                # Ensure existing workers get at least the current wage_offer
                # (which has minimum wage floor already enforced)
                self.actual_wages[worker_id] = max(self.actual_wages[worker_id], wage_floor)
        self._invalidate_wage_bill_cache()

        # Track hiring for next planning cycle
        # Note: These should be set from the plan, but we update actual hires here
        self.last_tick_actual_hires = len(hired_households_ids)
        planned = int(getattr(self, "last_tick_planned_hires", 0) or 0)
        actual = int(len(hired_households_ids))
        self.last_tick_unfilled_vacancies = int(
            outcome.get("unfilled_vacancies", max(0, planned - actual)) or 0
        )
        self.last_tick_reservation_reject_count = int(
            outcome.get("reservation_reject_count", 0) or 0
        )
        self.last_tick_median_rejected_reservation_wage = float(
            outcome.get("median_rejected_reservation_wage", 0.0) or 0.0
        )
        self.last_tick_failed_match_reason = str(
            outcome.get("failed_match_reason", "") or ""
        )
        self.decision_diagnostics["last_tick_unfilled_vacancies"] = self.last_tick_unfilled_vacancies
        self.decision_diagnostics["last_tick_failed_match_reason"] = self.last_tick_failed_match_reason
        self.decision_diagnostics["last_tick_reservation_reject_count"] = self.last_tick_reservation_reject_count
        self.decision_diagnostics["last_tick_median_rejected_reservation_wage"] = (
            self.last_tick_median_rejected_reservation_wage
        )

    def apply_production_and_costs(self, result: Dict[str, float]) -> None:
        """
        Update inventory, cash, and costs based on production.

        Processes the results of the production phase, updating inventory levels,
        deducting labor and variable costs from cash, and recalculating unit costs.
        Handles special cases for healthcare (no inventory) and services (capacity-based).

        Args:
            result: Dictionary containing:
                - ``realized_production_units``: Actual units produced this tick
                - ``other_variable_costs``: Additional variable costs (optional, default 0.0)

        Side Effects:
            - Updates self.last_units_produced for pricing decisions
            - Updates self.inventory_units (adds production, or sets to 0 for services/healthcare)
            - Deducts wage bill and variable costs from self.cash_balance
            - Updates self.last_tick_total_costs for dividend calculations
            - Applies capital depreciation to self.capital_stock
            - Recalculates self.unit_cost (including depreciation) and self.pricing_operating_unit_cost
        """
        realized_production_units = result.get("realized_production_units", 0.0)
        other_variable_costs = result.get("other_variable_costs", 0.0)

        if self.good_category.lower() == "healthcare":
            # Healthcare is service throughput: no storable production/inventory.
            realized_production_units = 0.0
            self.inventory_units = 0.0
        elif self._is_generic_services_firm():
            service_worker_slots = max(0, int(self.production_capacity_units))
            active_service_workers = min(int(result.get("productive_worker_count", len(self.employees))), service_worker_slots)
            realized_production_units = min(
                max(0.0, realized_production_units),
                self._capacity_for_workers(active_service_workers)
            )

        # Track production for pricing decisions
        self.last_units_produced = realized_production_units

        # Update inventory
        if self._is_generic_services_firm():
            self.inventory_units = 0.0
        else:
            self.inventory_units += realized_production_units

        # Compute wage bill based on actual wages paid
        wage_bill = self._current_wage_bill()

        # Update cash (pay wages and costs — depreciation is non-cash)
        if not result.get("funded_payroll_book", False):
            self.cash_balance -= wage_bill
        self.cash_balance -= other_variable_costs
        self.last_tick_operating_cash_cost_nonwage = other_variable_costs

        # Capital depreciation: reduces capital stock; non-cash cost that enters unit cost
        cap_config = self._firm_config()
        depreciation_units = self.capital_stock * cap_config.capital_depreciation_rate
        self.capital_stock = max(0.0, self.capital_stock - depreciation_units)
        depreciation_cost = depreciation_units * cap_config.capital_cost_per_unit

        # Accounting unit cost (includes depreciation); pricing uses pricing_operating_unit_cost separately.
        total_production_cost = wage_bill + other_variable_costs + depreciation_cost

        # Track total costs for dividend calculation (wage + cash costs only, not depreciation)
        self.last_tick_total_costs = wage_bill + other_variable_costs

        if realized_production_units > 0:
            self.unit_cost = total_production_cost / realized_production_units
        elif self.good_category.lower() == "healthcare":
            service_capacity = max(1.0, len(self.employees) * max(self.healthcare_capacity_per_worker, 0.1))
            self.unit_cost = total_production_cost / service_capacity
        else:
            # No production - keep previous unit cost to avoid division by zero
            pass

        # Pricing cost basis: cash operating costs only, divided by stable throughput.
        # Floor at productive capacity so per-unit cost never explodes when sales/production
        # temporarily collapse (e.g. high unemployment). Without this, the denominator falls
        # to 1.0 → unit cost = full wage bill → variable_cost_floor forces prices upward
        # exactly when firms should be lowering prices to attract buyers.
        operating_cash_cost = wage_bill + other_variable_costs
        productive_capacity = self._capacity_for_workers(max(1, len(self.employees)))
        pricing_stable_throughput = max(
            realized_production_units,
            self.expected_sales_units,
            self.last_units_sold,
            productive_capacity,
        )
        self.pricing_operating_unit_cost = operating_cash_cost / pricing_stable_throughput

    def apply_sales_and_profit(self, result: Dict[str, float]) -> None:
        """
        Update inventory and cash based on sales.

        Processes the results of the goods market phase, updating inventory
        (deducting sold units), adding revenue to cash, and calculating
        net profit. Tracks zero-cash streaks and triggers wage adjustments
        if wages consume too high a fraction of revenue.

        Args:
            result: Dictionary containing:
                - ``units_sold``: Number of units sold this tick
                - ``revenue``: Total revenue from sales
                - ``profit_taxes_paid``: Taxes paid on profits (deducted from revenue)
                - ``revenue_already_in_cash`` (optional, default 0): the part of
                  ``revenue`` that reached ``cash_balance`` earlier in the tick
                  (legacy Housing rent). It counts toward revenue and profit
                  but is not credited to cash again.

        Side Effects:
            - Deducts sold units from self.inventory_units (sets to 0 for services)
            - Adds revenue to self.cash_balance
            - Deducts profit taxes from self.cash_balance
            - Updates self.last_units_sold, self.last_revenue, self.last_profit, self.net_profit
            - Updates self.zero_cash_streak (increments if cash <= 0, resets otherwise)
            - Triggers self.adjust_wages_to_revenue_ratio() if wage bill > 80% of revenue
        """
        units_sold = result.get("units_sold", 0.0)
        revenue = result.get("revenue", 0.0)
        profit_taxes_paid = result.get("profit_taxes_paid", 0.0)

        # Update inventory (clamp at zero)
        if not result.get("committed_sale_book", False):
            self.inventory_units = max(0.0, self.inventory_units - units_sold)
        if self._is_generic_services_firm():
            self.inventory_units = 0.0

        # Update cash
        if not result.get("committed_sale_book", False):
            self.cash_balance += revenue - result.get("revenue_already_in_cash", 0.0)
        self.cash_balance -= profit_taxes_paid

        self.last_units_sold = units_sold
        self.last_revenue = revenue
        # Before a manager's pay: whether one more worker is worth it does not depend on it.
        profit = revenue - profit_taxes_paid - self.last_tick_total_costs
        self.last_profit = profit
        # Track net profit for dividend policy. A hired manager is paid before the owner.
        self.net_profit = profit - self.hired_manager_pay

        if self.cash_balance <= 0.0:
            self.zero_cash_streak += 1
        else:
            self.zero_cash_streak = 0

        # Adjust wages if they exceed 80% of revenue
        self.adjust_wages_to_revenue_ratio(revenue)

    def adjust_wages_to_revenue_ratio(self, revenue: float) -> None:
        """
        Adjust wages if wage bill exceeds threshold of revenue.

        Firms target a specific labor share of revenue (configured via
        ``max_labor_share`` in CONFIG.firms). If the actual wage bill
        exceeds this threshold, all wages are cut by ``max_wage_decrease_per_tick``
        (floored at the higher of the config floor and the policy minimum).

        Special handling:
        - **Healthcare firms**: Reset all wages to the higher of the config
          floor and the policy minimum (``_minimum_wage``) and calculate a bonus pool from excess profits (distributed later via
          ``distribute_healthcare_worker_bonus``)
        - **Non-baseline firms**: Only cut wages if not in a healthy financial
          state (smoothed_profit_margin >= -0.25 and cash_runway >= threshold)

        Args:
            revenue: Revenue from this tick (used to calculate wage/revenue ratio)

        Side Effects:
            - For healthcare: Sets all wages to the higher of the config floor and the policy minimum,
              sets pending_healthcare_worker_bonus
            - For others: Cuts all wages and wage_offer by max_wage_decrease_per_tick (floored at the
              higher of the config floor and the policy minimum)
            - Updates self.actual_wages dict and self.wage_offer
        """
        if self.annual_wage_control:
            return  # Economy's annual/distress review owns these future contracts.
        if revenue <= 0 or not self.employees:
            return

        firm_config = self._firm_config()

        # Calculate current wage bill
        wage_bill = self._current_wage_bill()

        # Check if wages exceed configured threshold of revenue
        wage_ratio = wage_bill / max(revenue, 1e-9)
        if self.good_category.lower() == "healthcare":
            target_margin = max(0.0, float(firm_config.healthcare_target_profit_margin))
            current_margin = self.net_profit / max(revenue, 1e-9)
            target_retained_profit = revenue * target_margin
            bonus_pool = max(0.0, self.net_profit - target_retained_profit)
            bonus_pool = min(bonus_pool, max(0.0, self.cash_balance))
            minimum_wage = self._minimum_wage()

            self.wage_offer = minimum_wage
            for employee_id in self.employees:
                self.actual_wages[employee_id] = minimum_wage
            self._invalidate_wage_bill_cache()
            self.pending_healthcare_worker_bonus = bonus_pool
            self.decision_diagnostics["healthcare_current_profit_margin"] = current_margin
            self.decision_diagnostics["healthcare_target_margin"] = target_margin
            self.decision_diagnostics["healthcare_target_retained_profit"] = target_retained_profit
            self.decision_diagnostics["healthcare_worker_bonus_pool"] = bonus_pool
            self.decision_diagnostics["healthcare_base_wage_reset_to_minimum"] = True
            return

        if not self.is_baseline:
            if (
                wage_ratio <= firm_config.max_labor_share * 1.25
                or (
                    self.cash_runway_ticks >= max(2.0, self._expansion_runway_gate_ticks() * 0.5)
                    and self.smoothed_profit_margin >= -0.25
                )
            ):
                return

            minimum_wage = self._minimum_wage()
            wage_cut = 0.98
            for employee_id in self.employees:
                current_wage = self.actual_wages.get(employee_id, self.wage_offer)
                self.actual_wages[employee_id] = max(current_wage * wage_cut, minimum_wage)
            self._invalidate_wage_bill_cache()

            self.wage_offer = max(self.wage_offer * wage_cut, minimum_wage)
            if firm_config.fix_distress_wage_cut_persists:
                self.distress_wage_cut_state = 1
            return

        if wage_ratio > firm_config.max_labor_share:
            # Reduce all wages by 10%, floored at minimum wage
            minimum_wage = self._minimum_wage()
            wage_cut = firm_config.max_wage_decrease_per_tick
            for employee_id in self.employees:
                current_wage = self.actual_wages.get(employee_id, self.wage_offer)
                reduced_wage = current_wage * wage_cut
                new_wage = max(reduced_wage, minimum_wage)
                self.actual_wages[employee_id] = new_wage
            self._invalidate_wage_bill_cache()

            # Also reduce wage_offer for new hires
            self.wage_offer = max(self.wage_offer * wage_cut, minimum_wage)
            if firm_config.fix_distress_wage_cut_persists:
                self.distress_wage_cut_state = 1

    def apply_price_and_wage_updates(
        self,
        price_plan: Dict[str, float],
        wage_plan: Dict[str, float],
        *,
        legal_food_price: Optional[float] = None,
    ) -> None:
        """
        Update price, markup, and wage offer from plans.

        Applies the decisions from the planning phases (``plan_pricing`` and
        ``plan_wage``) to the firm's state. For healthcare firms, wages
        are always pinned to the higher of the config floor and the policy
        minimum (``_minimum_wage``) regardless of the plan.

        Args:
            price_plan: Dictionary with:
                - ``price_next``: The new price to set (clamped to self.min_price)
                - ``markup_next``: The new markup over unit_cost
            wage_plan: Dictionary with:
                - ``wage_offer_next``: The new wage offer to post

        Side Effects:
            - Updates self.price (clamped to self.min_price)
            - Updates self.markup
            - Updates self.wage_offer
            - For healthcare firms: Overrides wage_offer and all actual_wages to the higher of the
              config floor and the policy minimum
        """
        # Update price and markup
        old_price = self.price
        intended = max(price_plan["price_next"], self.min_price)
        self.price = intended if legal_food_price is None else legal_food_price
        note_tag(self, old_price, price_plan.get("price_meant", intended))
        self.markup = max(0.0, price_plan["markup_next"])

        # Update wage offer
        if self.distress_wage_cut_state == 1:
            # fix_distress_wage_cut_persists: the plan predates this tick's
            # distress cut, so it may not raise the offer above the cut level.
            self.wage_offer = min(wage_plan["wage_offer_next"], self.wage_offer)
            self.distress_wage_cut_state = 2
        else:
            self.wage_offer = wage_plan["wage_offer_next"]
            self.distress_wage_cut_state = 0
        if self.good_category.lower() == "healthcare":
            minimum_wage = self._minimum_wage()
            self.wage_offer = minimum_wage
            for worker_id in self.employees:
                self.actual_wages[worker_id] = minimum_wage
            self._invalidate_wage_bill_cache()

    def apply_updated_expectations(self, updated_expected_sales: float) -> None:
        """
        Update sales expectations from production planning.

        Mutates state.

        Args:
            updated_expected_sales: New expected sales value
        """
        self.expected_sales_units = updated_expected_sales

    @staticmethod
    def housing_unit_cost(units: float) -> float:
        """Construction cost of one more rental unit at a stock of ``units`` (diminishing returns)."""
        return 15000.0 * 1.2 ** (units / 10.0)

    def invest_in_unit_expansion(
        self, economy: Optional["Economy"] = None, homeless_count: Optional[int] = None
    ) -> bool:
        """
        Housing firms can invest in adding more rental units.

        INVESTMENT RULES:
        - Only housing firms can do this
        - Cost increases with each additional unit (diminishing returns)
        - Base cost: $15,000 per unit
        - Cost multiplier: 1.2 ^ (current_units / 10)
        - Self-finance if: cash >= 2x cost
        - Otherwise: request bank expansion loan (will be processed in Phase 6.6b)

        CRISIS TRIGGER:
        - Allow expansion at ANY occupancy if homeless_household_count > 30
        - This resolves the deadlock where zero-unit firms can never reach 85%

        Args:
            economy: Optional reference to Economy for homeless count and bank access
            homeless_count: Households with no rental, if the caller already counted
                them this tick; otherwise counted from ``economy.households``.

        Returns:
            True if investment was made or loan requested, False otherwise

        Mutates state.
        """
        if self.good_category.lower() != "housing":
            return False

        # Check if we should expand (high occupancy rate OR housing crisis)
        occupancy_rate = len(self.current_tenants) / max(self.max_rental_units, 1)

        # Get homeless count if economy reference available
        if homeless_count is None:
            homeless_count = (
                sum(1 for h in economy.households if h.renting_from_firm_id is None)
                if economy else 0
            )

        # Expansion gates: expand if (1) high occupancy OR (2) housing crisis
        should_consider_expansion = (occupancy_rate >= 0.85) or (homeless_count > 30)

        if not should_consider_expansion:
            return False

        # Calculate cost with diminishing returns
        total_cost = self.housing_unit_cost(self.max_rental_units)

        # Scenario 1: Self-finance if firm has sufficient cash
        if self.cash_balance >= total_cost * 2.0:
            self.cash_balance -= total_cost
            # Route construction cost into economy (paid via economy.step caller)
            self._pending_construction_cost = total_cost
            self.max_rental_units += 1
            self.production_capacity_units += 1.0
            self.expected_sales_units += 1.0
            # Constant rate once the firm builds; the new unit grows the taxed base (B29).
            self.property_tax_rate = max(self.property_tax_rate, self._firm_config().housing_property_tax_rate)
            return True

        # Scenario 2: Request bank loan (will be processed in Phase 6.6b)
        if economy is not None:
            self.needs_housing_expansion_loan = True
            self.housing_expansion_loan_amount = total_cost
            return True

        # Cannot expand without cash or bank
        return False

    def consider_service_infrastructure_upgrade(
        self, economy=None, current_units_sold=None, *,
        current_paid_inbound_units: Optional[float] = None,
        current_net_goods_revenue: Optional[float] = None,
        current_checkout_price: Optional[float] = None,
        current_outbound_matches: Optional[float] = None,
    ) -> bool:
        """Flag a bank-financed Services slot upgrade after sustained full utilization.

        Services firms operating at >=95% utilization for 5+ ticks with 2+ ticks
        of firm-specific unmet demand become eligible for an infrastructure loan
        to add worker slots (capacity). The loan is processed in Phase 6.6b.

        Gates (all must be true):
        - Firm is a generic services firm (not healthcare or goods)
        - Utilization >= 0.95 for 5+ consecutive ticks
        - Firm-specific unmet demand in 2+ of the last 5 ticks
        - No pending infrastructure loan request
        - No active infrastructure loan debt
        - Not in severe cash distress (survival_mode, zero_cash_streak, low runway)
        - Not in housing crisis (unmet demand gate)

        Args:
            economy: Economy providing funded own lost orders and the checkout tick.
            current_units_sold: Settled units sold at checkout, if available.
            current_paid_inbound_units: Receiver units sold through rerouting at a positive price.
            current_net_goods_revenue: Checkout goods revenue less the price-ceiling levy.
            current_checkout_price: Gross price per unit used by the checkout book.
            current_outbound_matches: Own orders served elsewhere, in this seller's units.

        Returns:
            True if an infrastructure loan request was flagged, False otherwise

        Side Effects:
            - Sets self.needs_service_infrastructure_loan = True if approved
            - Sets self.service_infrastructure_loan_amount = 7000.0 if approved
            - Updates self.decision_diagnostics with upgrade decision details
        """
        if not self._is_generic_services_firm():
            return False

        unmet_map = getattr(economy, "services_unmet_demand_by_firm", None)
        firm_unmet_this_tick = float(unmet_map.get(self.firm_id, 0.0)) if isinstance(unmet_map, dict) else 0.0
        units_sold = self.last_units_sold if current_units_sold is None else current_units_sold
        utilization = max(0.0, float(units_sold)) / max(float(self.last_units_produced), 1e-6)
        slots = max(0, int(self.production_capacity_units))
        fully_staffed = slots > 0 and len(self.employees) >= slots
        qualifying_week = fully_staffed and self.last_units_produced > 0.0 and utilization >= 0.95
        if self.service_capacity_observation_tick != self.age_in_ticks:
            self.service_capacity_observation_tick = self.age_in_ticks
            if fully_staffed:
                self.service_unmet_demand_window.append(firm_unmet_this_tick)
                self.service_unmet_demand_window[:] = self.service_unmet_demand_window[-5:]
            else:
                self.service_unmet_demand_window.clear()
            if qualifying_week:
                self.service_full_utilization_streak = min(5, self.service_full_utilization_streak + 1)
            else:
                self.service_full_utilization_streak = 0
            history = getattr(self, "service_space_history", None)
            observation = None
            if (
                qualifying_week
                and isinstance(unmet_map, dict) and current_units_sold is not None
                and current_paid_inbound_units is not None and current_net_goods_revenue is not None
                and current_checkout_price is not None and current_outbound_matches is not None
            ):
                observation = ServiceSpaceObservation(
                    economy.current_tick, slots, float(self.last_units_produced), float(units_sold),
                    current_paid_inbound_units, firm_unmet_this_tick,
                    current_net_goods_revenue / float(units_sold),
                    self.last_tick_operating_cash_cost_nonwage / self.last_units_produced,
                    g=current_checkout_price, O=current_outbound_matches,
                )
            if observation is not None and observation.is_valid():
                if (
                    not isinstance(history, list) or not history
                    or not isinstance(history[-1], ServiceSpaceObservation)
                    or not history[-1].is_valid()
                    or history[-1].tick != observation.tick - 1
                    or history[-1].installed_places != slots
                ):
                    history = self.service_space_history = []
                history.append(observation)
                del history[:-5]
            elif history:
                self.service_space_history = []
        # Re-check physical eligibility even if this observation was already read.
        if not fully_staffed:
            self.service_full_utilization_streak = 0
            self.service_unmet_demand_window.clear()
            if getattr(self, "service_space_history", None):
                self.service_space_history = []

        ticks_with_unmet = sum(1 for v in self.service_unmet_demand_window if v > 1e-9)
        firm_unmet_demand_recent = sum(self.service_unmet_demand_window)

        self.decision_diagnostics["service_full_utilization_streak"] = self.service_full_utilization_streak
        self.decision_diagnostics["service_upgrade_utilization"] = utilization
        self.decision_diagnostics["service_unmet_demand_recent"] = firm_unmet_demand_recent
        self.decision_diagnostics["service_unmet_demand_streak"] = ticks_with_unmet

        has_pending_request = (
            self.needs_service_infrastructure_loan
            or self.service_infrastructure_loan_amount > 0.0
        )
        has_active_upgrade_debt = self.service_infrastructure_loan_remaining > 1e-6
        severe_cash_distress = (
            self.survival_mode
            or self.zero_cash_streak > 0
            or self.cash_runway_ticks < self._firm_config().survival_mode_runway_weeks * 2.0
        )
        if (
            not self._service_space_expansion_supported()
            or has_pending_request
            or has_active_upgrade_debt
            or severe_cash_distress
        ):
            return False

        self.needs_service_infrastructure_loan = True
        self.service_infrastructure_loan_amount = 7_000.0
        self.decision_diagnostics["service_upgrade_requested"] = True
        return True

    def advance_research(
        self, *, tick: int, operating_cash_generation: float,
        operating_costs: Optional[float] = None, available_cash: Optional[float] = None,
        blocked: bool = False,
    ) -> float:
        """Fund one complete research installment and commit any completed gain."""
        variant = self._firm_config().quality_research_model
        if (variant not in PROJECT_MODELS or self.good_category.lower() not in RESEARCH_CATEGORIES
                or self.is_baseline):
            return 0.0
        debt_values = (self.bank_loan_payment_per_tick, self.bank_loan_remaining,
                       self.loan_payment_per_tick, self.government_loan_remaining)
        if any(not math.isfinite(value) or value < 0.0 for value in debt_values):
            raise ValueError("research debt schedules must be finite and nonnegative")
        if not math.isfinite(self.accumulated_rd_investment) or self.accumulated_rd_investment < 0.0:
            raise ValueError("research accumulated spending must be finite and nonnegative")
        if not math.isfinite(self.payment_wage_arrears) or self.payment_wage_arrears < 0.0:
            raise ValueError("research wage arrears must be finite and nonnegative")
        budget = ResearchBudget(
            generation=operating_cash_generation,
            cash=self.cash_balance,
            available_cash=self.cash_balance if available_cash is None else available_cash,
            operating_costs=self.last_tick_total_costs if operating_costs is None else operating_costs,
            debt_reserve=(min(6.0 * self.bank_loan_payment_per_tick, self.bank_loan_remaining)
                          + min(6.0 * self.loan_payment_per_tick, self.government_loan_remaining)),
            risk_tolerance=self.risk_tolerance,
        )
        state = self.research_state or ResearchState(CONFIG.random_seed, f"initial:{self.firm_id}")
        funding_variant = state.project.variant if state.project is not None else variant
        result = state.advance(
            tick=tick, quality=self.quality_level, variant=variant, budget=budget,
            blocked=(blocked or self.payment_wage_arrears > 1e-6
                     or (funding_variant != "project_cash" and self.survival_mode)),
        )
        self.research_state = state
        self.cash_balance -= result.spending
        self.accumulated_rd_investment += result.spending
        self.quality_level += result.gain
        return result.spending

    def apply_rd_and_quality_update(
        self, revenue: float, available_cash: Optional[float] = None
    ) -> float:
        """
        Invest in R&D and update quality level.

        Mutates state.

        Args:
            revenue: Revenue from this tick (used to compute R&D spending)
            available_cash: Optional nonnegative spending budget after prior
                obligations. Omit to retain the legacy overdraft convention.

        Returns:
            Amount spent on R&D (to be redirected to Misc firm)
        """
        firm_config = self._firm_config()

        if (firm_config.quality_research_model != "instant"
                and self.good_category.lower() in RESEARCH_CATEGORIES):
            return 0.0

        # Feature 1: No R&D spending during survival mode (preserve cash)
        if self.survival_mode:
            return 0.0

        # Healthcare does no R&D: no care decision reads quality (care is not
        # in the shopping snapshots, provider choice reads queue and price, and
        # healing reads the patient's missing health). Owner decision 2026-10-20.
        if self.good_category.lower() == "healthcare":
            return 0.0

        # Feature 4: Pro-Cyclical R&D — tied to net profit margin
        # Unprofitable firms spend nothing on R&D, and neither does an owner who
        # has less than about a month of pay left. Profitable firms scale up
        # R&D with margin, capped at a reasonable maximum.
        short_of_cash = (
            self.owner is not None
            and self.cash_runway_ticks < firm_config.survival_mode_runway_weeks * 2.0
        )
        if self.net_profit <= 0 or revenue <= 0 or short_of_cash:
            rd_rate = 0.0
        else:
            net_margin = self.net_profit / revenue
            rd_rate = firm_config.rd_base_rate + firm_config.rd_margin_scaling * net_margin
            rd_rate = min(rd_rate, firm_config.rd_max_rate)

        # Compute R&D spending
        rd_spending = revenue * rd_rate
        if self.owner is not None and self.quality_improvement_per_rd_dollar > 0.0:
            # An owner pays for no more quality than there is left to gain or to keep up.
            left_to_gain = 10.0 - self.quality_level + self.quality_decay_rate
            rd_spending = min(rd_spending, left_to_gain / self.quality_improvement_per_rd_dollar)
        if available_cash is not None:
            rd_spending = min(rd_spending, max(0.0, available_cash))
        self.accumulated_rd_investment += rd_spending

        # Deduct R&D spending from cash
        self.cash_balance -= rd_spending

        # Improve quality based on R&D investment
        quality_gain = rd_spending * self.quality_improvement_per_rd_dollar

        # Apply quality decay (degradation over time)
        quality_loss = self.quality_decay_rate

        # Update quality (clamped to [0, 10])
        self.quality_level = max(
            0.0,
            min(10.0, self.quality_level + quality_gain - quality_loss)
        )

        return rd_spending

    @property
    def has_hired_manager(self) -> bool:
        """Whether someone else runs this second shop, because its owner already runs one."""
        return self.second_shop and self.ceo_household_id not in self.owners

    def _share_taken_home(self) -> float:
        """Part of a payout owners really take. The keenest leave all of it in while saving for more space."""
        return 1.0 - self.owner.ambition if self.saving_for_space else 1.0

    def distribute_profits(self, household_lookup: Dict[int, 'HouseholdAgent'], bank_money: float = 0.0) -> float:
        """
        Distribute excess cash to firm owners as dividends.

        This prevents wealth from accumulating in firms and ensures
        profits flow back to households who own the firms.

        Args:
            household_lookup: Dict mapping household_id -> HouseholdAgent
            bank_money: Cash that is the bank's and not the owners' (``founders.bank_money``)

        Returns:
            Total dividends distributed

        Mutates state:
            - Reduces firm cash_balance
            - Increases owner household cash_balance
        """
        if not self.owners or len(self.owners) == 0:
            return 0.0  # No owners, no dividends

        # Feature 1: No dividends during survival mode (preserve cash)
        if self.survival_mode:
            return 0.0

        if self.net_profit <= 0:
            return 0.0

        target_dividend = self.net_profit * self.payout_ratio

        # Keep six weeks of operating costs as reserve
        safety_buffer = (self.last_tick_total_costs + self.hired_manager_pay) * 6.0
        available_cash = self.cash_balance - safety_buffer - bank_money
        actual_dividend = min(target_dividend, max(0.0, available_cash)) * self._share_taken_home()

        if actual_dividend <= 0:
            return 0.0

        dividend_per_owner = actual_dividend / len(self.owners)

        total_distributed = self._credit_dividend_income(self.owners, household_lookup, dividend_per_owner)

        self.cash_balance -= total_distributed

        return total_distributed

    def spare_cash(self) -> float:
        """Cash beyond the cushion this business wants, which grows with its owners' caution."""
        config = self._firm_config()
        boldest, most_cautious = config.owner_cushion_weeks_range
        weeks = most_cautious - (most_cautious - boldest) * self.risk_tolerance
        cushion = max(weeks * (self.usual_costs + self._debt_service_per_tick()), config.owner_cushion_min)
        project = self.research_state.project if self.research_state is not None else None
        return max(0.0, self.cash_balance - cushion - (project.unpaid if project is not None else 0.0))

    def pay_out_spare_cash(
        self,
        household_lookup: Dict[int, 'HouseholdAgent'],
        short_of_savings: Callable[['HouseholdAgent'], bool],
        manager_pay: float = 0.0,
        bank_money: float = 0.0,
    ) -> float:
        """Let each owner take home part of their share of the spare cash (``owners_take_spare_cash``).

        Money left in the business earns its owners nothing once the business is
        safe and this week's investments are paid. An owner with less saved than
        they want takes it faster. Clinics follow their own rules and keep theirs.
        Also brings ``usual_costs`` up to this week, where ``manager_pay`` is what
        the business paid its manager on top of its other costs and ``bank_money``
        is as in ``distribute_profits``. Returns the total paid.
        """
        config = self._firm_config()
        self.usual_costs = max(self.last_tick_total_costs + manager_pay, self.usual_costs * config.owner_cost_memory)
        if not self.owners or self.survival_mode or self.good_category.lower() == "healthcare":
            return 0.0
        share = max(0.0, self.spare_cash() - bank_money) / len(self.owners) * self._share_taken_home()
        if share <= 0.0:
            return 0.0
        paid = 0.0
        for owner_id in self.owners:
            owner = household_lookup.get(owner_id)
            if owner is not None:
                rate = config.owner_draw_rate_short if short_of_savings(owner) else config.owner_draw_rate
                paid += self._credit_dividend_income([owner_id], household_lookup, share * min(1.0, rate))
        self.cash_balance -= paid
        return paid

    def distribute_healthcare_worker_bonus(self, household_lookup: Dict[int, 'HouseholdAgent']) -> float:
        """Pay excess healthcare margin to current doctors as a per-tick bonus.

        Healthcare firms calculate a bonus pool from profits exceeding the
        target margin (``healthcare_target_profit_margin`` in CONFIG). This
        bonus is distributed equally among all current employees (doctors).

        The bonus is paid directly to household cash balances and tracked
        as dividend income for wealth accumulation.

        Args:
            household_lookup: Dict mapping household_id -> HouseholdAgent
                (used to credit the bonus to each doctor's cash_balance)

        Returns:
            Total bonus amount paid to workers (0.0 if no bonus or not healthcare)

        Side Effects:
            - Deducts bonus from self.cash_balance
            - Credits bonus to each employee's household.cash_balance
            - Credits bonus to each employee's household.last_dividend_income
            - Adds "dividends" flow to each employee's ledger via add_ledger_flow
            - Adds firm_id to each employee's household.last_dividend_firm_ids
            - Resets self.pending_healthcare_worker_bonus to 0.0
            - Updates self.decision_diagnostics["healthcare_worker_bonus_paid"]
        """
        if self.good_category.lower() != "healthcare":
            return 0.0
        if not self.employees or self.pending_healthcare_worker_bonus <= 0.0:
            self.pending_healthcare_worker_bonus = 0.0
            return 0.0

        total_bonus = min(float(self.pending_healthcare_worker_bonus), max(0.0, float(self.cash_balance)))
        if total_bonus <= 0.0:
            self.pending_healthcare_worker_bonus = 0.0
            return 0.0

        bonus_per_worker = total_bonus / len(self.employees)
        paid = self._credit_dividend_income(self.employees, household_lookup, bonus_per_worker)

        self.cash_balance -= paid
        self.pending_healthcare_worker_bonus = 0.0
        self.decision_diagnostics["healthcare_worker_bonus_paid"] = paid
        return paid

    def _credit_dividend_income(
        self,
        household_ids: List[int],
        household_lookup: Dict[int, 'HouseholdAgent'],
        amount_each: float,
    ) -> float:
        """Credit ``amount_each`` as dividend income to each listed household.

        Households missing from ``household_lookup`` are skipped. Each credit
        raises cash and ``last_dividend_income``, records a ``dividends`` ledger
        flow and notes this firm in ``last_dividend_firm_ids``. Returns the total
        credited; the caller deducts it from firm cash.
        """
        paid = 0.0
        for household_id in household_ids:
            household = household_lookup.get(household_id)
            if household is None:
                continue
            household.cash_balance += amount_each
            household.last_dividend_income += amount_each
            household.add_ledger_flow("dividends", amount_each)
            if self.firm_id not in household.last_dividend_firm_ids:
                household.last_dividend_firm_ids.append(self.firm_id)
            paid += amount_each
        return paid


# -----------------------------------------------------------------------------
# Section: BankAgent credit, deposits, and telemetry
# -----------------------------------------------------------------------------
@dataclass(slots=True)
class BankAgent:
    """Central bank agent that provides the economy's credit channel.

    Handles all lending (firm emergency, seed, liquidation, household medical),
    deposit accounts, credit scoring, and interest rate mechanics. Designed as
    an optional add-on: the simulation works without it (all loan paths fall
    back to government direct lending when ``bank is None``).

    Credit scoring uses a [0, 1] scale with slow buildup (+0.01 per on-time
    tick) and meaningful penalties for missed payments and defaults. A circuit
    breaker halts new lending when reserves drop below the reserve ratio, but
    the government can still inject liquidity through
    ``issue_government_backed_loan``.
    """

    bank_id: int = 0
    payment_current_tick: Optional[int] = None
    cash_reserves: float = 500_000.0
    total_deposits: float = 0.0
    total_loans_outstanding: float = 0.0
    # Public debt principal the treasury owes the bank ($, G1). A bank asset
    # kept apart from total_loans_outstanding, which the payment arm checks
    # against its registered household/firm claims.
    public_debt_held: float = 0.0
    # Housing mortgage principal on the payment sequences ($). A bank asset kept
    # apart for the same reason: mortgages live on the housing firm's contracts.
    mortgages_held: float = 0.0

    # Rate policy
    base_interest_rate: float = 0.03                    # 3% annual
    savings_rate_share_of_lending_rate: float = 0.063   # depositors earn 6.3% of lending rate
    deposit_rate: float = 0.00189                        # = base_interest_rate * savings_rate_share
    reserve_ratio: float = 0.10                          # Fraction of deposits held as reserves

    # Loss tracking
    loan_loss_provision: float = 0.0       # Bank-funded contractual balances written off
    government_loan_writeoffs: float = 0.0  # Treasury-funded balances written off (serviced here)

    # Per-tick telemetry
    last_tick_interest_income: float = 0.0
    last_tick_deposit_interest_paid: float = 0.0
    last_tick_new_loans: float = 0.0
    last_tick_defaults: float = 0.0
    last_tick_repayments: float = 0.0
    last_tick_government_repayments: float = 0.0
    last_tick_government_interest_income: float = 0.0
    last_tick_government_defaults: float = 0.0

    # Minimum per-tick profit margin retained out of loan interest income before
    # any deposit interest is paid. Bank funds depositor interest only from
    # earned lending income above this margin (no money created from nowhere).
    min_profit_margin_per_tick: float = 10.0

    # Private ownership (owned_bank.py). No owners means fixed rates and no payouts.
    owner_household_ids: list = field(default_factory=list)
    firm_debt_cap_weeks: float = 3.0       # most a firm may owe, in weeks of revenue
    guarantee_share: float = 0.0           # share of a guaranteed loan's lost principal the treasury pays
    guarantee_owed: float = 0.0            # guarantee payments the treasury still owes ($)
    profit_since_close: float = 0.0        # before savers' interest, since the last weekly close
    undistributed_profit: float = 0.0      # after savers' interest; negative while losses are earned back
    weekly_profits: deque = field(default_factory=deque)
    last_tick_guarantee_received: float = 0.0
    last_tick_owner_payout: float = 0.0

    # Credit scores: agent_id -> float [0.0, 1.0]
    firm_credit_scores: Dict[int, float] = field(default_factory=dict)
    household_credit_scores: Dict[int, float] = field(default_factory=dict)

    # Active loan ledger: list of dicts tracking each loan
    # Each entry: {borrower_type, borrower_id, principal, remaining, payment_per_tick,
    #              rate, term_remaining, govt_backed}
    active_loans: list = field(default_factory=list)
    # Lookup index over active_loans: {(borrower_type, borrower_id): [loan, ...]}
    # in list order, valid while (list object, length) matches the stamp.
    # Appends through _index_appended_loan keep it current; any other change
    # to the list's identity or length forces a rebuild in loans_for; code that
    # removes a loan in place calls _drop_loan_index.
    _loan_index: Optional[dict] = field(default=None, init=False, repr=False, compare=False)
    _loan_index_stamp: Optional[tuple] = field(default=None, init=False, repr=False, compare=False)

    # ── helpers ──────────────────────────────────────────────────────

    def loans_for(self, borrower_type: str, borrower_id: int) -> list:
        """One borrower's loan records (settled ones included), in active_loans order."""
        loans = self.active_loans
        stamp = self._loan_index_stamp
        if self._loan_index is None or stamp[0] is not loans or stamp[1] != len(loans):
            index: dict = {}
            for loan in loans:
                index.setdefault((loan["borrower_type"], loan["borrower_id"]), []).append(loan)
            self._loan_index = index
            self._loan_index_stamp = (loans, len(loans))
        return self._loan_index.get((borrower_type, borrower_id), [])

    def _index_appended_loan(self, loan: dict) -> None:
        """Add a loan just appended to active_loans to a current index."""
        loans = self.active_loans
        stamp = self._loan_index_stamp
        if self._loan_index is not None and stamp[0] is loans and stamp[1] == len(loans) - 1:
            self._loan_index.setdefault((loan["borrower_type"], loan["borrower_id"]), []).append(loan)
            self._loan_index_stamp = (loans, len(loans))
        else:
            self._drop_loan_index()

    def _drop_loan_index(self) -> None:
        """Forget the index after an in-place removal from active_loans."""
        self._loan_index = None
        self._loan_index_stamp = None

    @property
    def required_reserves(self) -> float:
        """Minimum cash the bank must hold against deposits."""
        return self.total_deposits * self.reserve_ratio

    @property
    def loan_book(self) -> float:
        """$ owed to the bank: household and firm loans, mortgages and public debt."""
        return self.total_loans_outstanding + self.mortgages_held + self.public_debt_held

    @property
    def total_assets(self) -> float:
        """Reserves plus everything owed to the bank, in $."""
        return self.cash_reserves + self.loan_book

    @property
    def equity(self) -> float:
        """Assets minus deposits, in $. Negative means the bank is insolvent on its books."""
        return self.total_assets - self.total_deposits

    @property
    def lendable_cash(self) -> float:
        """Cash available for new loans (reserves minus requirement)."""
        return max(0.0, self.cash_reserves - self.required_reserves)

    def can_lend(self) -> bool:
        """Return True if the bank has reserves above the circuit-breaker floor."""
        return self.cash_reserves > self.required_reserves

    @property
    def current_annual_rate(self) -> float:
        """Current lending rate (annual) used for new housing mortgages."""
        return self.base_interest_rate

    def book_profit(self, amount: float) -> None:
        """Record income (+) or a loss or cost (-) towards the owners' payout."""
        if self.owner_household_ids:
            self.profit_since_close += amount
            self.undistributed_profit += amount

    # ── credit scoring ───────────────────────────────────────────────

    def get_firm_credit_score(self, firm_id: int) -> float:
        """Return a firm's credit score, initializing to 0.5 if unknown.

        Credit scores are in the range [0.0, 1.0] where higher values
        indicate lower risk. New firms start at 0.5 (neutral risk).

        Args:
            firm_id: The unique identifier of the firm.

        Returns:
            The firm's credit score (0.0 to 1.0). Returns 0.5 if the
            firm has no recorded score yet.
        """
        return self.firm_credit_scores.get(firm_id, 0.5)

    def get_household_credit_score(self, household_id: int) -> float:
        """Return a household's credit score, initializing to 0.5 if unknown.

        Credit scores are in the range [0.0, 1.0] where higher values
        indicate lower risk. New households start at 0.5 (neutral risk).

        Args:
            household_id: The unique identifier of the household.

        Returns:
            The household's credit score (0.0 to 1.0). Returns 0.5 if the
            household has no recorded score yet.
        """
        return self.household_credit_scores.get(household_id, 0.5)

    def update_firm_credit_score(self, firm_id: int, delta: float) -> None:
        """Adjust a firm's credit score by *delta*, clamped to [0, 1].

        Positive delta improves the credit score (reward for on-time payments),
        negative delta degrades it (penalty for missed payments/defaults).

        Args:
            firm_id: The unique identifier of the firm.
            delta: The amount to adjust the score by. Can be positive or negative.

        Side Effects:
            - Updates self.firm_credit_scores[firm_id] in-place
            - New firms (no existing score) start at 0.5 before applying delta
        """
        current = self.firm_credit_scores.get(firm_id, 0.5)
        self.firm_credit_scores[firm_id] = max(0.0, min(1.0, current + delta))

    def update_household_credit_score(self, household_id: int, delta: float) -> None:
        """Adjust a household's credit score by *delta*, clamped to [0, 1].

        Positive delta improves the credit score (reward for on-time payments),
        negative delta degrades it (penalty for missed payments/defaults).

        Args:
            household_id: The unique identifier of the household.
            delta: The amount to adjust the score by. Can be positive or negative.

        Side Effects:
            - Updates self.household_credit_scores[household_id] in-place
            - New households (no existing score) start at 0.5 before applying delta
        """
        current = self.household_credit_scores.get(household_id, 0.5)
        self.household_credit_scores[household_id] = max(0.0, min(1.0, current + delta))

    # ── lending ──────────────────────────────────────────────────────

    def _risk_adjusted_rate(self, credit_score: float, spread: float = 0.05,
                            guarantee_share: float = 0.0) -> float:
        """Annual interest rate for a borrower, adding a risk premium to base rate.

        ``spread`` is the maximum additional rate for a score of 0.0. An owned bank
        ignores it and charges the loss it expects to carry after any guarantee.
        """
        if self.owner_household_ids:
            return lending_rate(self.base_interest_rate, credit_score, guarantee_share)
        return self.base_interest_rate + (1.0 - credit_score) * spread

    def _firm_existing_debt(self, firm_id: int) -> float:
        """Total outstanding debt for a firm, summed in active_loans order."""
        return sum(loan["remaining"] for loan in self.loans_for("firm", firm_id))

    def _can_firm_borrow(self, firm_id: int, amount: float, trailing_revenue: float) -> bool:
        """Check leverage ceiling: total debt + new amount must stay under the cap on weekly revenue.

        Returns False if the firm would breach the ceiling, preventing debt stacking.
        """
        return (self._firm_existing_debt(firm_id) + amount) < self.firm_debt_cap_weeks * max(trailing_revenue, 1.0)

    def _max_firm_borrowable(self, firm_id: int, trailing_revenue: float) -> float:
        """Maximum additional debt a firm can take before hitting the leverage ceiling."""
        return max(0.0, self.firm_debt_cap_weeks * max(trailing_revenue, 1.0) - self._firm_existing_debt(firm_id))

    def originate_loan(
        self,
        borrower_type: str,
        borrower_id: int,
        principal: float,
        annual_rate: float,
        term_ticks: int,
        govt_backed: bool = False,
    ) -> dict:
        """Create a new loan record and disburse funds from bank reserves.

        If *govt_backed*, the loan is tracked but funds were already drawn
        from government cash (used during circuit-breaker emergencies).

        Returns the loan record dict. The installment is the payment arm's
        amortized ``v2_payment`` over ``term_ticks``; the total owed is
        ``payment_per_tick * term_ticks``. Borrower mirrors must read
        ``remaining`` and ``payment_per_tick`` from this record.
        """
        from payment_loans import v2_payment

        term = max(1, int(term_ticks))
        payment_per_tick = v2_payment(principal, annual_rate, term, int(CONFIG.time.ticks_per_year))
        total_repayment = payment_per_tick * term

        # Interest share of each installment, averaged over the term
        interest_income_per_tick = (total_repayment - principal) / term

        loan = {
            "borrower_type": borrower_type,
            "borrower_id": borrower_id,
            "principal": principal,
            "remaining": total_repayment,
            "payment_per_tick": payment_per_tick,
            "rate": annual_rate,
            "term_remaining": term_ticks,
            "govt_backed": govt_backed,
            "missed_payments": 0,
            "interest_income_per_tick": interest_income_per_tick,
        }
        if self.payment_current_tick is not None:
            loan["first_due_tick"] = self.payment_current_tick + 1
        self.active_loans.append(loan)
        self._index_appended_loan(loan)
        self.total_loans_outstanding += total_repayment

        if not govt_backed:
            self.cash_reserves -= principal

        self.last_tick_new_loans += principal
        return loan

    def collect_repayment(
        self, loan: dict, payment: float, govt: Optional["GovernmentAgent"] = None,
    ) -> float:
        """Credit the funder and reduce the serviced claim; return cash collected.

        ``govt_backed`` means treasury-funded in this model, not a guarantee.
        The funder receives principal and interest; the bank charges no fee.
        Keep the loan's amortized total and allocate each actual payment
        proportionally between principal and interest (including partials).
        Portfolio repayments/outstanding include both funders, while the bank's
        own interest income excludes treasury loans.
        """
        if not math.isfinite(payment) or payment < 0:
            raise ValueError("Loan payment must be finite and nonnegative")
        payment = min(payment, max(0.0, loan["remaining"]))
        if payment == 0:
            return 0.0
        if loan["govt_backed"] and govt is None:
            raise ValueError("Treasury-funded repayment requires its government recipient")
        loan["remaining"] = max(0.0, loan["remaining"] - payment)
        loan["term_remaining"] = max(0, loan["term_remaining"] - 1)
        loan["missed_payments"] = 0  # Reset miss streak on successful payment
        self.total_loans_outstanding = max(0.0, self.total_loans_outstanding - payment)

        interest = payment * loan.get("interest_income_per_tick", 0.0) / max(loan["payment_per_tick"], 1e-12)
        if loan["govt_backed"]:
            govt.receive_loan_repayment(payment)
            self.last_tick_government_repayments += payment
            self.last_tick_government_interest_income += interest
        else:
            self.cash_reserves += payment
            self.last_tick_interest_income += interest
        self.last_tick_repayments += payment
        return payment

    def write_off_loan(self, loan: dict) -> None:
        """Remove a defaulted contractual claim; allocate loss to its funder.

        This is a non-cash write-off of the remaining principal-plus-interest
        balance, not an additional payment or a principal-only capital measure.
        """
        remaining = loan["remaining"]
        if loan["govt_backed"]:
            self.government_loan_writeoffs += remaining
            self.last_tick_government_defaults += remaining
        else:
            self.loan_loss_provision += remaining
        self.total_loans_outstanding = max(0.0, self.total_loans_outstanding - remaining)
        self.last_tick_defaults += remaining
        loan["remaining"] = 0.0
        loan["term_remaining"] = 0

    def issue_government_backed_loan(
        self,
        borrower_type: str,
        borrower_id: int,
        principal: float,
        annual_rate: float,
        term_ticks: int,
        govt: "GovernmentAgent",
    ) -> Optional[dict]:
        """Issue a loan funded by government cash when bank reserves are insufficient.

        Used during circuit-breaker situations so emergency lending can continue.
        Returns the loan record, or None if government also can't fund it.
        """
        if govt.cash_balance - govt.payment_reserved_cash < principal:
            return None

        govt.lend(principal)
        return self.originate_loan(
            borrower_type=borrower_type,
            borrower_id=borrower_id,
            principal=principal,
            annual_rate=annual_rate,
            term_ticks=term_ticks,
            govt_backed=True,
        )

    # ── deposits ─────────────────────────────────────────────────────

    def accept_deposit(self, household_id: int, amount: float) -> None:
        """Accept a deposit from a household into the bank.

        Increases both the bank's cash reserves and total deposit liabilities.
        The household_id is tracked for accounting purposes but the bank
        does not maintain per-household deposit balances (households track
        their own deposit amounts).

        Args:
            household_id: The unique identifier of the household making the deposit.
            amount: The amount of money being deposited.

        Side Effects:
            - Increases self.cash_reserves by amount
            - Increases self.total_deposits by amount
        """
        self.cash_reserves += amount
        self.total_deposits += amount

    def withdraw(self, household_id: int, amount: float) -> float:
        """Withdraw from a household's deposit. Returns actual amount withdrawn.

        IMPORTANT: All deposit withdrawals MUST route through this method to
        maintain correct total_deposits accounting. Never directly mutate
        self.cash_reserves without calling this method.

        The actual withdrawal may be less than requested if the bank has
        insufficient cash reserves (constrained by available liquidity).

        Args:
            household_id: The unique identifier of the household withdrawing.
            amount: The requested withdrawal amount.

        Returns:
            The actual amount withdrawn (may be less than requested if
            cash_reserves are insufficient).

        Side Effects:
            - Decreases self.cash_reserves by actual amount
            - Decreases self.total_deposits by actual amount
        """
        actual = min(amount, self.cash_reserves)
        self.cash_reserves -= actual
        self.total_deposits = max(0.0, self.total_deposits - actual)
        return actual

    def update_deposit_rate(self) -> None:
        """Set deposit rate as a floating spread off the lending rate.

        deposit_rate = base_interest_rate * savings_rate_share_of_lending_rate,
        with two adjustments:
          - Spread cap: deposit_rate <= base_interest_rate * savings_rate_share * 1.25
          - Thin loan book: if loan_to_deposit < 0.05, multiply by 0.25
          - Safety valve: rate can't exceed what lending income can sustain

        An owned bank instead pays savers a share of its recent profit.
        """
        if self.owner_household_ids:
            self.deposit_rate = savings_rate(self)
            return

        new_rate = self.base_interest_rate * self.savings_rate_share_of_lending_rate

        # Spread cap: deposit rate never exceeds 1.25× the nominal share of lending rate
        new_rate = min(new_rate, self.base_interest_rate * self.savings_rate_share_of_lending_rate * 1.25)

        # Thin loan book adjustment (public debt is part of the loan book)
        if self.total_deposits > 0:
            loan_to_deposit = self.loan_book / self.total_deposits
            if loan_to_deposit < 0.05:
                new_rate *= 0.25

        # Safety valve: deposit rate can't exceed what lending income can sustain
        if self.last_tick_interest_income > 0 and self.total_deposits > 0:
            max_sustainable = (self.last_tick_interest_income * 52.0) / self.total_deposits
            new_rate = min(new_rate, max_sustainable)

        self.deposit_rate = new_rate

    # ── tick reset ───────────────────────────────────────────────────

    def reset_tick_telemetry(self) -> None:
        """Zero out per-tick tracking fields at the start of each tick.

        This method should be called at the beginning of each simulation
        tick to reset the telemetry fields that track the bank's activity
        during that tick. This ensures each tick's metrics are independent.

        Side Effects:
            - Resets self.last_tick_interest_income to 0.0
            - Resets self.last_tick_deposit_interest_paid to 0.0
            - Resets self.last_tick_new_loans to 0.0
            - Resets self.last_tick_defaults to 0.0
            - Resets self.last_tick_repayments to 0.0
        """
        self.last_tick_interest_income = 0.0
        self.last_tick_deposit_interest_paid = 0.0
        self.last_tick_new_loans = 0.0
        self.last_tick_defaults = 0.0
        self.last_tick_repayments = 0.0
        self.last_tick_government_repayments = 0.0
        self.last_tick_government_interest_income = 0.0
        self.last_tick_government_defaults = 0.0
        self.last_tick_guarantee_received = 0.0
        self.last_tick_owner_payout = 0.0

    def cleanup_settled_loans(self) -> None:
        """Remove fully repaid or written-off loans from the active ledger.

        Loans with remaining balance <= 1e-6 are considered settled
        (either fully repaid or written off) and are removed from the
        active_loans list. This should be called periodically to prevent
        the active_loans list from growing indefinitely.

        Side Effects:
            - Filters self.active_loans in-place, keeping only loans
              with remaining balance > 1e-6
        """
        self.active_loans = [l for l in self.active_loans if l["remaining"] > 1e-6]


# -----------------------------------------------------------------------------
# Section: GovernmentAgent policy levers and fiscal planning
# -----------------------------------------------------------------------------
def _public_debt_param(name: str) -> float:
    """Read a public-debt config value, rejecting NaN, inf and negatives.

    ``SimulationConfig`` validates these at construction; this also catches
    values set on ``CONFIG`` at runtime, which bypass that check.
    """
    value = float(getattr(CONFIG.government, name))
    if not (math.isfinite(value) and value >= 0.0):
        raise ValueError(f"government.{name} must be finite and >= 0, got {value!r}")
    return value


@dataclass(slots=True)
class GovernmentAgent(AgentMixin):
    """Represents the government in the economic simulation.

    The government is a policy actor that controls policy levers:
    wage_tax_rate, profit_tax_rate, investment_tax_rate, benefit_level,
    public_works, minimum_wage_policy, sector_subsidy_target,
    sector_subsidy_level, infrastructure_spending, technology_spending,
    social_spending, bailout_policy, bailout_target, and bailout_budget.

    Each lever translates to concrete numeric parameters that affect
    the economy.  A future LLM agent will choose lever settings each
    tick; until then, all levers use defaults that replicate the
    current automatic stabiliser behaviour.

    Mechanical operations (tax collection, benefit disbursement,
    fiscal accounting) remain automatic — they execute whatever the
    current lever settings dictate.
    """

    # ── Financial state ──────────────────────────────────────────────
    cash_balance: float = 0.0
    payment_reserved_cash: float = 0.0

    # ── Policy lever settings (v1 action space) ──────────────────────
    # Each lever is a string key into a fixed option set.
    # Defaults replicate current automatic behaviour.
    # Tax rates — continuous levers set directly by LLM or UI
    wage_tax_rate: float = 0.15               # [0.0, 0.50] — fraction of wages taxed
    profit_tax_rate: float = 0.20             # [0.0, 0.50] — fraction of firm profits taxed
    investment_tax_rate: float = 0.10         # [0.0, 0.30] — fraction of R&D/investment taxed
    land_tax: float = LAND_TAX_DEFAULT        # [0.0, 5.0] — dollars per business space a week
    supports_land_tax: bool = field(default=False, init=False)
    benefit_level: str = "neutral"            # {low, neutral, high, crisis}
    public_works_toggle: str = "off"          # {off, on}
    surplus_distribution: str = "off"        # {off, on}
    food_credit_policy: str = field(default="off", init=False)
    supports_food_credit: bool = field(default=False, init=False)
    food_credit_weekly_budget: float = field(default=0.0, init=False)
    food_price_ceiling: Optional[float] = field(default=None, init=False)
    public_grocer: Optional[Dict[str, Any]] = field(default=None, init=False)
    minimum_wage_policy: str = "neutral"      # {low, neutral, high}
    sector_subsidy_target: str = "none"       # {none, food, housing, services, healthcare}
    sector_subsidy_level: int = 0             # {0, 10, 25, 50} — percent of price govt pays
    infrastructure_spending: str = "none"     # {none, low, medium, high}
    technology_spending: str = "none"         # {none, low, medium, high}
    social_spending: str = "medium"
    price_stabilization_target: str = "none"  # {none, food, services, healthcare}
    price_stabilization_level: str = "off"    # {off, monitor, soft, strict}
    rent_stabilization_level: str = "off"     # {off, monitor, soft, strict}
    bailout_policy: str = "off"               # {off, sector, all}
    bailout_target: str = "none"              # {none, food, housing, services, healthcare}
    bailout_budget: int = 0                   # {0, 5000, 10000, 25000, 50000} per decision cycle

    # ── Derived numeric parameters (set by apply_policy_levers) ──────
    unemployment_benefit_level: float = 30.0  # per-tick payment to unemployed
    min_cash_threshold: float = 100.0         # safety net threshold
    transfer_budget: float = 10000.0          # max total transfers per tick
    _minimum_wage_floor: float = 36.0         # set by minimum_wage_policy lever
    _sector_subsidy_rate: float = 0.0         # set by sector_subsidy_level lever
    _transfer_budget_buffer: float = 1.5      # multiplier for sizing transfer_budget

    # ── Budget tracking (soft constraint) ────────────────────────────
    fiscal_pressure: float = 0.0              # EMA of (spending - revenue) / GDP, with a small surplus floor
    spending_efficiency: float = 1.0          # 0.0-1.0, penalty from sustained deficits
    last_tick_revenue: float = 0.0            # total tax revenue last tick
    last_tick_spending: float = 0.0           # total govt spending last tick
    last_tick_loans_issued: float = 0.0       # treasury cash lent last tick (bailouts are in spending)
    last_tick_loan_repayments: float = 0.0    # treasury loan receipts last tick, interest included

    # ── Public debt (round 1 G1) ─────────────────────────────────────
    # Principal owed to the bank ($). Negative treasury cash the bank could
    # not lend stays in cash_balance, as before G1.
    public_debt: float = 0.0
    last_tick_debt_rate: float = 0.0        # annual rate charged this tick
    last_tick_debt_interest: float = 0.0    # $ interest paid this tick
    last_tick_debt_borrowed: float = 0.0    # $ lent by the bank this tick
    last_tick_debt_repaid: float = 0.0      # $ principal repaid this tick
    last_tick_debt_unfunded: float = 0.0    # $ shortfall the bank could not lend this tick

    # ── Legacy fields (kept for compatibility) ───────────────────────
    ubi_amount: float = 0.0
    wealth_tax_threshold: float = 1_000_000.0
    wealth_tax_rate: float = 0.0
    target_inflation_rate: float = 0.02  # Inactive legacy target; no engine response
    birth_rate: float = 0.0

    # Government baseline firm tracking (category -> firm_id)
    baseline_firm_ids: Dict[str, int] = field(default_factory=dict)

    # Government investment capabilities
    infrastructure_investment_budget: float = 0.0   # Set by infrastructure_spending lever
    technology_investment_budget: float = 0.0        # Set by technology_spending lever
    social_investment_budget: float = 750.0          # Set by social_spending lever
    stabilization_disabled: bool = False

    # Bailout cycle accounting
    bailout_budget_remaining: float = 0.0
    bailout_cycle_authorized: float = 0.0
    bailout_cycle_disbursed: float = 0.0
    bailout_cycle_firms_assisted: int = 0
    bailout_cycle_sector_spend: Dict[str, float] = field(default_factory=dict)
    bailout_cycle_assisted_firms: Dict[int, float] = field(default_factory=dict)
    bailout_cycle_ticks: int = 0  # ticks run in this cycle (Economy counts them)
    last_cycle_bailout_authorized: float = 0.0
    last_cycle_bailout_disbursed: float = 0.0
    last_cycle_bailout_remaining: float = 0.0
    last_cycle_bailout_firms_assisted: int = 0
    last_cycle_bailout_sector_spend: Dict[str, float] = field(default_factory=dict)
    last_tick_bailout_disbursed: float = 0.0
    last_tick_bailout_firms_assisted: int = 0
    last_tick_bailout_sector_spend: Dict[str, float] = field(default_factory=dict)

    # Economic multipliers from government investment
    infrastructure_productivity_multiplier: float = 1.0  # Affects all worker productivity
    technology_quality_multiplier: float = 1.0            # Affects all firm quality
    social_happiness_multiplier: float = 1.0              # Affects worker happiness/performance
    wage_bracket_scalers: Dict[str, float] = field(default_factory=dict)
    # Fixed-seed profit-tax bracket extras, drawn once at construction (B23).
    # Read only by the legacy_cash_rank path.
    profit_bracket_extras: Dict[str, float] = field(default_factory=dict)
    # Trailing 13 weeks of (firm ids, positive finite profits) for the
    # progressive anchor. Not read by legacy_cash_rank.
    profit_tax_profit_window: deque = field(default_factory=lambda: deque(maxlen=13))
    last_profit_tax_nonfinite_excluded: int = 0
    last_taxable_profit_by_firm: Dict[int, float] = field(default_factory=dict)
    last_profit_tax_anchor: float = 0.0
    last_profit_tax_upper: float = 0.0

    # ── Valid options / ranges for each lever (class-level constants) ─
    VALID_TAX_RATE_RANGE = TAX_LIMITS["wage_tax_rate"]       # min, max for wage/profit tax
    VALID_INVESTMENT_TAX_RANGE = TAX_LIMITS["investment_tax_rate"] # min, max for investment tax
    VALID_BENEFIT_LEVELS = set(POLICY_ORDERED_LEVERS["benefit_level"])
    VALID_PUBLIC_WORKS = set(SIMPLE_ENUM_LEVERS["public_works"])
    VALID_SURPLUS_DISTRIBUTION = set(SIMPLE_ENUM_LEVERS["surplus_distribution"])
    VALID_MIN_WAGE_POLICIES = set(POLICY_ORDERED_LEVERS["minimum_wage_policy"])
    VALID_SUBSIDY_TARGETS = set(SIMPLE_ENUM_LEVERS["sector_subsidy_target"])
    VALID_SUBSIDY_LEVELS = set(POLICY_ORDERED_LEVERS["sector_subsidy_level"])
    VALID_INFRA_SPENDING = set(POLICY_ORDERED_LEVERS["infrastructure_spending"])
    VALID_TECH_SPENDING = set(POLICY_ORDERED_LEVERS["technology_spending"])
    VALID_SOCIAL_SPENDING = set(POLICY_ORDERED_LEVERS["social_spending"])
    VALID_PRICE_STABILIZATION_TARGETS = set(SIMPLE_ENUM_LEVERS["price_stabilization_target"])
    VALID_PRICE_STABILIZATION_LEVELS = set(POLICY_ORDERED_LEVERS["price_stabilization_level"])
    VALID_RENT_STABILIZATION_LEVELS = set(POLICY_ORDERED_LEVERS["rent_stabilization_level"])
    VALID_BAILOUT_POLICIES = set(POLICY_ORDERED_LEVERS["bailout_policy"])
    VALID_BAILOUT_TARGETS = set(SIMPLE_ENUM_LEVERS["bailout_target"])
    VALID_BAILOUT_BUDGETS = set(POLICY_ORDERED_LEVERS["bailout_budget"])

    def __post_init__(self):
        """Validate invariants and apply initial lever settings."""
        if not (0.0 <= self.wage_tax_rate <= 0.50):
            raise ValueError(f"wage_tax_rate must be in [0,0.50], got {self.wage_tax_rate}")
        if not (0.0 <= self.profit_tax_rate <= 0.50):
            raise ValueError(f"profit_tax_rate must be in [0,0.50], got {self.profit_tax_rate}")
        if not (0.0 <= self.investment_tax_rate <= 0.30):
            raise ValueError(f"investment_tax_rate must be in [0,0.30], got {self.investment_tax_rate}")
        land_low, land_high = TAX_LIMITS["land_tax"]
        if not (land_low <= self.land_tax <= land_high):
            raise ValueError(f"land_tax must be in [{land_low}, {land_high}], got {self.land_tax}")
        if self.surplus_distribution not in self.VALID_SURPLUS_DISTRIBUTION:
            raise ValueError(f"Invalid surplus_distribution: {self.surplus_distribution}")
        if self.unemployment_benefit_level < 0:
            raise ValueError(
                f"unemployment_benefit_level cannot be negative, got {self.unemployment_benefit_level}"
            )
        if self.min_cash_threshold < 0:
            raise ValueError(
                f"min_cash_threshold cannot be negative, got {self.min_cash_threshold}"
            )
        if self.transfer_budget < 0:
            raise ValueError(f"transfer_budget cannot be negative, got {self.transfer_budget}")
        if not self.wage_bracket_scalers:
            rng = random.Random(12345)
            drawn = [
                rng.uniform(0.5, 0.9),
                1.0,
                rng.uniform(1.05, 1.15),
                rng.uniform(1.10, 1.20),
                rng.uniform(1.15, 1.25),
            ]
            # Higher bands never get a lower multiplier (B23): the overlapping
            # ranges can draw p70 above p90, so the same draws are sorted.
            self.wage_bracket_scalers = dict(zip(("low", "median", "p60", "p70", "p90"), sorted(drawn)))
        if not self.profit_bracket_extras:
            rng = random.Random(54321)  # fixed seed, same draws the old per-call generator made
            top_1_extra = rng.uniform(0.20, 0.35)
            very_rich_extra = rng.uniform(0.10, 0.20)
            self.profit_bracket_extras = {
                "top_1": top_1_extra,
                "very_rich": very_rich_extra,
                "rich": rng.uniform(0.05, max(0.06, very_rich_extra - 0.01)),
                "poor_discount": rng.uniform(0.0, 0.05),
            }
        # Apply lever defaults so derived fields are consistent
        self.apply_policy_levers()
        self.begin_decision_cycle(initial=True)

    # ── Lever → numeric parameter translation ────────────────────────

    def apply_policy_levers(self) -> None:
        """Translate all lever settings into concrete numeric parameters.

        Called once at init and again whenever a lever is changed (by the
        future LLM agent, by the UI, or by ``set_lever``).  This is the
        single source of truth for how lever options map to numbers.
        """
        # Tax rates are now set directly — no translation needed
        self._apply_benefit_level()
        self._apply_minimum_wage_policy()
        self._apply_sector_subsidy()
        self._apply_infrastructure_spending()
        self._apply_technology_spending()
        self._apply_social_spending()
        # public_works_toggle is read directly by Economy — no derived field needed

    def set_lever(self, lever: str, value) -> None:
        """Set a single policy lever and re-derive numeric parameters.

        Args:
            lever: Lever name (e.g. ``"wage_tax_rate"``, ``"benefit_level"``).
            value: Option value or numeric rate.

        Raises:
            ValueError: If *lever* is unknown or *value* is out of range/invalid.
        """
        # Continuous levers (numeric ranges)
        continuous_map = {
            "wage_tax_rate": ("wage_tax_rate", self.VALID_TAX_RATE_RANGE),
            "profit_tax_rate": ("profit_tax_rate", self.VALID_TAX_RATE_RANGE),
            "investment_tax_rate": ("investment_tax_rate", self.VALID_INVESTMENT_TAX_RANGE),
            "land_tax": ("land_tax", TAX_LIMITS["land_tax"]),
        }
        # Discrete levers (fixed option sets)
        discrete_map = {
            "benefit_level": ("benefit_level", self.VALID_BENEFIT_LEVELS),
            "public_works": ("public_works_toggle", self.VALID_PUBLIC_WORKS),
            "surplus_distribution": ("surplus_distribution", self.VALID_SURPLUS_DISTRIBUTION),
            "food_credit_policy": ("food_credit_policy", SIMPLE_ENUM_LEVERS["food_credit_policy"]),
            "minimum_wage_policy": ("minimum_wage_policy", self.VALID_MIN_WAGE_POLICIES),
            "sector_subsidy_target": ("sector_subsidy_target", self.VALID_SUBSIDY_TARGETS),
            "sector_subsidy_level": ("sector_subsidy_level", self.VALID_SUBSIDY_LEVELS),
            "infrastructure_spending": ("infrastructure_spending", self.VALID_INFRA_SPENDING),
            "technology_spending": ("technology_spending", self.VALID_TECH_SPENDING),
            "social_spending": ("social_spending", self.VALID_SOCIAL_SPENDING),
            "price_stabilization_target": ("price_stabilization_target", self.VALID_PRICE_STABILIZATION_TARGETS),
            "price_stabilization_level": ("price_stabilization_level", self.VALID_PRICE_STABILIZATION_LEVELS),
            "rent_stabilization_level": ("rent_stabilization_level", self.VALID_RENT_STABILIZATION_LEVELS),
            "bailout_policy": ("bailout_policy", self.VALID_BAILOUT_POLICIES),
            "bailout_target": ("bailout_target", self.VALID_BAILOUT_TARGETS),
            "bailout_budget": ("bailout_budget", self.VALID_BAILOUT_BUDGETS),
        }

        if lever in FOOD_POLICY_LEVERS:
            normalized = normalize_food_policy(lever, value)
            if normalized is not None and not self.supports_food_credit:
                raise ValueError(f"{lever} requires income_first")
            setattr(self, lever, normalized)
        elif lever == "food_credit_weekly_budget":
            budget = normalize_food_credit_budget(value)
            if budget and not self.supports_food_credit:
                raise ValueError("Grocery credit requires income_first")
            self.food_credit_weekly_budget = budget
        elif lever in continuous_map:
            field_name, (lo, hi) = continuous_map[lever]
            try:
                numeric_value = round(float(value), 4)
            except (TypeError, ValueError):
                raise ValueError(f"Lever '{lever}' requires a number, got '{value}'")
            if not (lo <= numeric_value <= hi):
                raise ValueError(
                    f"Value {numeric_value} for lever '{lever}' out of range [{lo}, {hi}]"
                )
            if lever == "land_tax" and not self.supports_land_tax and numeric_value != self.land_tax:
                raise ValueError("The land tax requires income_first")
            setattr(self, field_name, numeric_value)
            self.apply_policy_levers()
        elif lever in discrete_map:
            if lever == "food_credit_policy" and value == "on" and not self.supports_food_credit:
                raise ValueError("Grocery credit requires income_first")
            field_name, valid_options = discrete_map[lever]
            if value not in valid_options:
                raise ValueError(f"Invalid value '{value}' for lever '{lever}'. Valid: {valid_options}")
            setattr(self, field_name, value)
            if lever != "food_credit_policy":
                self.apply_policy_levers()
            if lever in {"bailout_policy", "bailout_target", "bailout_budget"}:
                self.sync_bailout_cycle_budget()
        else:
            raise ValueError(f"Unknown lever '{lever}'. Valid: {sorted(VALID_LEVERS)}")

    def _apply_benefit_level(self) -> None:
        """Set unemployment benefit and transfer parameters from ``benefit_level`` lever.

        ``neutral`` matches current defaults ($30 benefit, $100 threshold).
        Transfer budget is recalculated each tick by Economy based on
        actual unemployment count × benefit × buffer multiplier.
        """
        table = {
            "low":     (15.0, 50.0,  1.3),
            "neutral": (30.0, 100.0, 1.5),
            "high":    (45.0, 150.0, 1.5),
            "crisis":  (60.0, 200.0, 2.0),
        }
        benefit, threshold, _buffer = table.get(self.benefit_level, table["neutral"])
        self.unemployment_benefit_level = benefit
        self.min_cash_threshold = threshold
        # _transfer_budget_buffer is used by Economy when sizing transfer_budget
        self._transfer_budget_buffer = _buffer

    def _apply_minimum_wage_policy(self) -> None:
        """Set minimum wage floor from ``minimum_wage_policy`` lever.

        Decoupled from benefit_level so the two can be set independently.
        ``neutral`` ($36) matches current behaviour (benefit $30 × 1.2).
        """
        table = {
            "low":     25.0,
            "neutral": 36.0,
            "high":    50.0,
        }
        self._minimum_wage_floor = table.get(self.minimum_wage_policy, 36.0)

    def _apply_sector_subsidy(self) -> None:
        """Set subsidy rate from ``sector_subsidy_level`` lever."""
        self._sector_subsidy_rate = self.sector_subsidy_level / 100.0

    def _apply_infrastructure_spending(self) -> None:
        """Set infrastructure budget from ``infrastructure_spending`` lever.

        Budget is per-tick spending.  Actual productivity gain is applied
        by ``invest_in_infrastructure()`` and scaled by
        ``spending_efficiency`` (budget pressure).
        """
        table = {
            "none":   0.0,
            "low":    500.0,
            "medium": 1000.0,
            "high":   2000.0,
        }
        self.infrastructure_investment_budget = table.get(
            self.infrastructure_spending, 0.0
        )

    def _apply_technology_spending(self) -> None:
        """Set technology budget from ``technology_spending`` lever.

        Budget is per-tick spending.  Quality gain is applied by
        ``invest_in_technology()`` and scaled by ``spending_efficiency``.
        """
        table = {
            "none":   0.0,
            "low":    250.0,
            "medium": 500.0,
            "high":   1000.0,
        }
        self.technology_investment_budget = table.get(
            self.technology_spending, 0.0
        )

    def _apply_social_spending(self) -> None:
        """Set social program budget from ``social_spending`` lever.

        Social spending funds a decaying public-good multiplier used by
        household happiness. ``medium`` preserves the historical $750/tick
        automatic social program budget.
        """
        table = {
            "none": 0.0,
            "low": 250.0,
            "medium": 750.0,
            "high": 1500.0,
        }
        self.social_investment_budget = table.get(self.social_spending, 750.0)

    def begin_decision_cycle(self, initial: bool = False) -> None:
        """Roll bailout accounting forward and reset the cycle budget.

        The archive describes the ending cycle: its authorization as the cycle
        started, and what that authorization had left. A lever change made just
        before the roll (the LLM flow) is carried in ``bailout_budget`` and
        becomes the new cycle's authorization.
        """
        if not initial:
            self.last_cycle_bailout_authorized = float(self.bailout_cycle_authorized)
            self.last_cycle_bailout_disbursed = float(self.bailout_cycle_disbursed)
            self.last_cycle_bailout_remaining = max(
                0.0, float(self.bailout_cycle_authorized) - float(self.bailout_cycle_disbursed))
            self.last_cycle_bailout_firms_assisted = int(self.bailout_cycle_firms_assisted)
            self.last_cycle_bailout_sector_spend = dict(self.bailout_cycle_sector_spend)
        else:
            self.last_cycle_bailout_authorized = float(self.bailout_budget)
            self.last_cycle_bailout_disbursed = 0.0
            self.last_cycle_bailout_remaining = float(self.bailout_budget)
            self.last_cycle_bailout_firms_assisted = 0
            self.last_cycle_bailout_sector_spend = {}

        self.bailout_cycle_authorized = float(self.bailout_budget)
        self.bailout_budget_remaining = float(self.bailout_budget)
        self.bailout_cycle_disbursed = 0.0
        self.bailout_cycle_firms_assisted = 0
        self.bailout_cycle_sector_spend = {}
        self.bailout_cycle_assisted_firms = {}
        self.bailout_cycle_ticks = 0
        self.reset_tick_bailout_telemetry()

    def reset_tick_bailout_telemetry(self) -> None:
        """Reset per-tick bailout telemetry before a new tick."""
        self.last_tick_bailout_disbursed = 0.0
        self.last_tick_bailout_firms_assisted = 0
        self.last_tick_bailout_sector_spend = {}

    def sync_bailout_cycle_budget(self) -> None:
        """Apply a bailout lever change to the active cycle.

        Bailouts from now on are gated by the new budget less what this cycle
        has already disbursed. Once the cycle has run a tick, the new budget
        stays pending in ``bailout_budget`` until begin_decision_cycle makes it
        the next cycle's authorization, and this cycle's authorization and
        spending counters are left for the archive. Before the first tick the
        change is still setting up this cycle, so it becomes its authorization.
        """
        if self.bailout_cycle_ticks == 0:
            self.bailout_cycle_authorized = float(self.bailout_budget)
        self.bailout_budget_remaining = max(0.0, float(self.bailout_budget) - self.bailout_cycle_disbursed)

    def record_bailout(self, category: str, firm_id: int, amount: float) -> None:
        """Record one bailout disbursement against the active decision cycle.

        Tracks bailout spending by sector and firm, updating both the
        current cycle totals and per-tick telemetry. Ensures the same
        firm is only counted once in ``bailout_cycle_firms_assisted``.

        Args:
            category: The firm's sector (e.g., "food", "housing", "services", "healthcare")
            firm_id: The unique identifier of the firm receiving the bailout
            amount: The bailout amount being disbursed

        Side Effects:
            - Decreases self.bailout_budget_remaining by amount
            - Increases self.bailout_cycle_disbursed by amount
            - Increments self.bailout_cycle_firms_assisted (once per firm)
            - Updates self.bailout_cycle_assisted_firms[firm_id] with cumulative amount
            - Updates self.bailout_cycle_sector_spend[category] with cumulative amount
            - Updates self.last_tick_bailout_disbursed telemetry
            - Updates self.last_tick_bailout_sector_spend[category] telemetry
            - Updates self.last_tick_bailout_firms_assisted count
        """
        normalized_category = (category or "unknown").lower()
        amount = float(max(0.0, amount))
        if amount <= 0.0:
            return

        self.bailout_budget_remaining = max(0.0, self.bailout_budget_remaining - amount)
        self.bailout_cycle_disbursed += amount
        if firm_id not in self.bailout_cycle_assisted_firms:
            self.bailout_cycle_assisted_firms[firm_id] = 0.0
            self.bailout_cycle_firms_assisted += 1
        self.bailout_cycle_assisted_firms[firm_id] += amount
        self.bailout_cycle_sector_spend[normalized_category] = (
            self.bailout_cycle_sector_spend.get(normalized_category, 0.0) + amount
        )

        self.last_tick_bailout_disbursed += amount
        self.last_tick_bailout_sector_spend[normalized_category] = (
            self.last_tick_bailout_sector_spend.get(normalized_category, 0.0) + amount
        )
        self.last_tick_bailout_firms_assisted = len(self.bailout_cycle_assisted_firms)

    def to_dict(self) -> Dict[str, object]:
        """Serialize government state to a flat dictionary.

        Includes both policy lever settings (what the LLM chose) and
        derived numeric parameters (what those choices produce), plus
        budget-pressure diagnostics.

        Returns:
            Dictionary suitable for JSON serialisation and LLM observation.
        """
        return {
            # Lever settings (action space)
            "wage_tax_rate": self.wage_tax_rate,
            "profit_tax_rate": self.profit_tax_rate,
            "investment_tax_rate": self.investment_tax_rate,
            "land_tax": self.land_tax,
            "benefit_level": self.benefit_level,
            "public_works": self.public_works_toggle,
            "surplus_distribution": self.surplus_distribution,
            "food_credit_policy": self.food_credit_policy,
            "food_credit_weekly_budget": self.food_credit_weekly_budget,
            **({
                "food_price_ceiling": self.food_price_ceiling,
                "public_grocer": dict(self.public_grocer) if self.public_grocer is not None else None,
            } if self.supports_food_credit else {}),
            "minimum_wage_policy": self.minimum_wage_policy,
            "sector_subsidy_target": self.sector_subsidy_target,
            "sector_subsidy_level": self.sector_subsidy_level,
            "price_stabilization_target": self.price_stabilization_target,
            "price_stabilization_level": self.price_stabilization_level,
            "rent_stabilization_level": self.rent_stabilization_level,
            "infrastructure_spending": self.infrastructure_spending,
            "technology_spending": self.technology_spending,
            "social_spending": self.social_spending,
            "bailout_policy": self.bailout_policy,
            "bailout_target": self.bailout_target,
            "bailout_budget": self.bailout_budget,
            # Derived numeric parameters
            "cash_balance": self.cash_balance,
            "unemployment_benefit_level": self.unemployment_benefit_level,
            "min_cash_threshold": self.min_cash_threshold,
            "transfer_budget": self.transfer_budget,
            "minimum_wage_floor": self._minimum_wage_floor,
            "sector_subsidy_rate": self._sector_subsidy_rate,
            "infrastructure_investment_budget": self.infrastructure_investment_budget,
            "technology_investment_budget": self.technology_investment_budget,
            "social_investment_budget": self.social_investment_budget,
            "bailout_budget_remaining": self.bailout_budget_remaining,
            "bailout_cycle_authorized": self.bailout_cycle_authorized,
            "bailout_cycle_disbursed": self.bailout_cycle_disbursed,
            "bailout_cycle_firms_assisted": self.bailout_cycle_firms_assisted,
            "bailout_cycle_sector_spend": dict(self.bailout_cycle_sector_spend),
            "last_cycle_bailout_authorized": self.last_cycle_bailout_authorized,
            "last_cycle_bailout_disbursed": self.last_cycle_bailout_disbursed,
            "last_cycle_bailout_remaining": self.last_cycle_bailout_remaining,
            "last_cycle_bailout_firms_assisted": self.last_cycle_bailout_firms_assisted,
            "last_cycle_bailout_sector_spend": dict(self.last_cycle_bailout_sector_spend),
            "last_tick_bailout_disbursed": self.last_tick_bailout_disbursed,
            "last_tick_bailout_firms_assisted": self.last_tick_bailout_firms_assisted,
            "last_tick_bailout_sector_spend": dict(self.last_tick_bailout_sector_spend),
            # Budget pressure
            "fiscal_pressure": self.fiscal_pressure,
            "spending_efficiency": self.spending_efficiency,
            "last_tick_revenue": self.last_tick_revenue,
            "last_tick_spending": self.last_tick_spending,
            "public_debt": self.public_debt,
            # Multipliers
            "infrastructure_productivity_multiplier": self.infrastructure_productivity_multiplier,
            "technology_quality_multiplier": self.technology_quality_multiplier,
            "social_happiness_multiplier": self.social_happiness_multiplier,
            # Legacy
            "baseline_firm_ids": dict(self.baseline_firm_ids),
        }

    def register_baseline_firm(self, category: str, firm_id: int) -> None:
        """Record the firm ID for a government baseline firm.

        Baseline firms are government-owned entities that provide essential
        services (food, healthcare, services) at stable prices. They serve
        as a price anchor and social safety net during economic shocks.

        Args:
            category: The sector category (e.g., "food", "housing", "services", "healthcare")
            firm_id: The unique identifier of the baseline firm

        Side Effects:
            - Sets self.baseline_firm_ids[category.lower()] = firm_id
        """
        self.baseline_firm_ids[category.lower()] = firm_id

    def is_baseline_firm(self, firm_id: int) -> bool:
        """Check if a firm belongs to the government baseline set.

        Baseline firms are government-owned entities that provide essential
        services. This check is used to apply special rules (e.g.,
        wage caps, dividend restrictions, different pricing logic).

        Args:
            firm_id: The unique identifier of the firm to check

        Returns:
            True if the firm is a registered baseline firm, False otherwise
        """
        return firm_id in self.baseline_firm_ids.values()

    def healthcare_visit_subsidy_share(self) -> float:
        """Share of a healthcare visit's price the treasury is asked to pay (0..1).

        The ``sector_subsidy`` lever when it targets healthcare at a positive
        rate; otherwise ``CONFIG.government.healthcare_visit_subsidy_share``
        (default 0). This is the requested share, before the per-tick
        subsidy cap; ``Economy.apply_sector_subsidy_payment`` applies the cap.
        """
        if self.sector_subsidy_target == "healthcare" and self._sector_subsidy_rate > 0:
            return self._sector_subsidy_rate
        return max(0.0, min(1.0, CONFIG.government.healthcare_visit_subsidy_share))

    def expected_healthcare_household_share(
        self, visit_price: float, *, subsidy_budget_left: float
    ) -> float:
        """Share (0..1) of one visit at ``visit_price`` the household pays, given a subsidy budget.

        The legacy visit rule in ``Economy._process_healthcare_services``:
        the treasury is asked for ``visit_price * healthcare_visit_subsidy_share()``
        and pays at most ``subsidy_budget_left``; the household pays the rest.
        The cap is in dollars, so once it binds the share rises with the price.
        Pure: reads state, charges and reserves nothing.

        This prices one visit against one budget. Several queued visits draw
        on the same budget, so in the simulation use
        ``Economy.expected_healthcare_household_shares()``, which walks the
        queues in service order and passes each visit the budget left after
        the visits served before it.

        Args:
            visit_price: the provider's visit price in $. Must be finite and
                non-negative (the charge path cannot price a NaN or infinite
                visit either); otherwise ``ValueError``.
            subsidy_budget_left: $ the treasury can still pay toward this
                visit. Required, so a caller cannot get an uncapped share by
                leaving it out. ``math.inf`` means explicitly uncapped; a
                negative value reads as 0; NaN raises ``ValueError``.

        Returns:
            ``(price - min(price * share, budget)) / price``, clamped to
            [0, 1]. At price 0 no dollars are needed, so the cap cannot bind
            and the result is ``1 - healthcare_visit_subsidy_share()``.
        """
        price = float(visit_price)
        if not math.isfinite(price) or price < 0.0:
            raise ValueError(f"visit_price must be finite and non-negative, got {visit_price!r}")
        budget = float(subsidy_budget_left)
        if math.isnan(budget):
            raise ValueError("subsidy_budget_left must not be NaN")
        share = self.healthcare_visit_subsidy_share()
        if price == 0.0:
            return max(0.0, min(1.0, 1.0 - share))
        paid = min(price * share, max(0.0, budget))
        return max(0.0, min(1.0, (price - paid) / price))

    def get_unemployment_benefit_level(self) -> float:
        """
        Get the current unemployment benefit level.

        This is used by households to anchor their reservation wage.

        Returns:
            Unemployment benefit amount per tick
        """
        return self.unemployment_benefit_level

    def get_minimum_wage(self) -> float:
        """Return the minimum wage floor set by the ``minimum_wage_policy`` lever.

        Decoupled from ``benefit_level`` so the two can be tuned
        independently.  The floor is set in ``_apply_minimum_wage_policy``.

        Returns:
            Minimum wage that firms must pay per tick.
        """
        return self._minimum_wage_floor

    def plan_transfers(self, households: List[Dict[str, object]]) -> Dict[int, float]:
        """
        Plan transfers to unemployed households and those below cash threshold.

        REALISTIC GOVERNMENT BEHAVIOR:
        - Governments can run deficits (borrow money) to fund transfers during recessions
        - Transfer budget is dynamic, not a hard cap
        - During high unemployment, governments increase spending (counter-cyclical policy)

        Does not mutate state; returns a plan dict.

        Args:
            households: List of dicts with household_id, is_employed, cash_balance

        Returns:
            Dict mapping household_id -> transfer_amount
        """
        # Explicitly disable unemployment transfers when benefit policy is zeroed out.
        if self.unemployment_benefit_level <= 0.0:
            return {}

        transfers = {}

        # First pass: baseline unemployment benefits
        unemployed_households = [
            h for h in households
            if not h.get("is_employed", False)
        ]

        # REALISTIC: Governments pay full unemployment benefits even if it creates deficits
        # The transfer_budget is more of a soft constraint than a hard cap
        # In real life, governments borrow during recessions to fund unemployment insurance
        baseline_transfers_total = 0.0
        for household in unemployed_households:
            household_id = household["household_id"]
            baseline_transfer = self.unemployment_benefit_level
            transfers[household_id] = baseline_transfer
            baseline_transfers_total += baseline_transfer

        # Second pass: additional gap-filling for households below min_cash_threshold
        # Calculate gaps for all unemployed households
        gaps = {}
        total_gap = 0.0

        for household in unemployed_households:
            household_id = household["household_id"]
            cash_balance = household.get("cash_balance", 0.0)

            # Gap after receiving baseline transfer
            future_cash = cash_balance + transfers[household_id]
            gap = max(self.min_cash_threshold - future_cash, 0.0)

            if gap > 0:
                gaps[household_id] = gap
                total_gap += gap

        # Allocate additional transfers to close gaps, subject to budget
        remaining_budget = max(self.transfer_budget - baseline_transfers_total, 0.0)

        if total_gap > 0 and remaining_budget > 0:
            # Determine how much we can afford to close gaps
            if total_gap <= remaining_budget:
                # Can fully close all gaps
                scale_factor = 1.0
            else:
                # Must scale down gap-filling to fit budget
                scale_factor = remaining_budget / total_gap

            # Add gap-filling transfers
            for household_id, gap in gaps.items():
                additional_transfer = gap * scale_factor
                transfers[household_id] += additional_transfer

        return transfers

    # UK small-profits rate is 19/25 of the main rate. The anchor is the median
    # positive profit over this many weeks, and the main rate starts at 5x that
    # (the UK's £50k : £250k ratio).
    PROFIT_TAX_STYLES = ("progressive", "flat", "legacy_cash_rank")
    PROFIT_TAX_SMALL_SHARE = 0.76
    PROFIT_TAX_ANCHOR_WEEKS = 13
    PROFIT_TAX_UPPER_MULTIPLE = 5.0
    PROFIT_TAX_MIN_ANCHORED_FIRMS = 4

    def _profit_tax_style(self) -> str:
        style = CONFIG.government.profit_tax_style
        if style not in self.PROFIT_TAX_STYLES:
            raise ValueError(
                "government.profit_tax_style must be 'progressive', 'flat', or "
                f"'legacy_cash_rank', got {style!r}"
            )
        return style

    def _note_taxable_profits(
        self, firms: List[Dict[str, object]], *, weekly_profit_assessment: bool,
    ) -> Dict[int, float]:
        """Map firm id to positive finite profit, else 0.

        A NaN or infinite profit is excluded (stored as 0, so it owes nothing)
        and counted. Only the weekly assessment records settlement diagnostics;
        wage-only and exit assessments must not replace that weekly snapshot.
        """
        taxable: Dict[int, float] = {}
        nonfinite = 0
        for firm in firms:
            firm_id = firm["firm_id"]
            raw = firm.get("profit_before_tax", 0.0)
            try:
                profit = float(raw)
            except (TypeError, ValueError):
                nonfinite += 1
                taxable[firm_id] = 0.0
                continue
            if not math.isfinite(profit):
                nonfinite += 1
                taxable[firm_id] = 0.0
                continue
            taxable[firm_id] = profit if profit > 0.0 else 0.0
        if weekly_profit_assessment:
            self.last_profit_tax_nonfinite_excluded = nonfinite
            self.last_taxable_profit_by_firm = taxable
        return taxable

    def _marginal_relief_rate(
        self, profit: float, lower: float, upper: float, small: float, main: float,
    ) -> float:
        """UK marginal relief. Continuous at L and U, and clamped to [S, M]."""
        if not upper > lower or profit >= upper:
            rate = main
        elif profit <= lower:
            rate = small
        else:
            relief_fraction = (main - small) * lower / (upper - lower)
            rate = main - relief_fraction * (upper - profit) / profit
        if rate < small:
            return small
        if rate > main:
            return main
        return rate

    def _progressive_anchor(
        self, firms: List[Dict[str, object]], taxable: Dict[int, float],
        *, weekly_profit_assessment: bool,
    ) -> tuple:
        """Return (anchored, L, U, S, M), advancing only for a weekly assessment.

        The weekly window includes this tick, even if no firm made a profit.
        Other assessments use the existing window. No anchor (empty window, L <= 0, or
        fewer than four distinct profitable firms in the window) means every
        profitable firm pays the main rate.
        """
        if weekly_profit_assessment:
            ids = []
            profits = []
            for firm in firms:
                profit = taxable.get(firm["firm_id"], 0.0)
                if profit > 0.0:
                    ids.append(firm["firm_id"])
                    profits.append(profit)
            self.profit_tax_profit_window.append((tuple(ids), tuple(profits)))
        window_ids: set = set()
        window_profits: List[float] = []
        for tick_ids, tick_profits in self.profit_tax_profit_window:
            window_ids.update(tick_ids)
            window_profits.extend(tick_profits)
        main = float(self.profit_tax_rate)
        small = self.PROFIT_TAX_SMALL_SHARE * main
        if len(window_ids) < self.PROFIT_TAX_MIN_ANCHORED_FIRMS or not window_profits:
            self.last_profit_tax_anchor = 0.0
            self.last_profit_tax_upper = 0.0
            return False, 0.0, 0.0, small, main
        lower = float(statistics.median(window_profits))
        if not math.isfinite(lower) or lower <= 0.0:
            self.last_profit_tax_anchor = 0.0
            self.last_profit_tax_upper = 0.0
            return False, 0.0, 0.0, small, main
        upper = self.PROFIT_TAX_UPPER_MULTIPLE * lower
        self.last_profit_tax_anchor = lower
        self.last_profit_tax_upper = upper
        return True, lower, upper, small, main

    def _progressive_profit_taxes(
        self, firms: List[Dict[str, object]], taxable: Dict[int, float],
        *, weekly_profit_assessment: bool,
    ) -> Dict[int, float]:
        anchored, lower, upper, small, main = self._progressive_anchor(
            firms, taxable, weekly_profit_assessment=weekly_profit_assessment,
        )
        taxes: Dict[int, float] = {}
        for firm in firms:
            firm_id = firm["firm_id"]
            profit = taxable.get(firm_id, 0.0)
            if profit <= 0.0:
                taxes[firm_id] = 0.0
                continue
            rate = (
                self._marginal_relief_rate(profit, lower, upper, small, main)
                if anchored else main
            )
            taxes[firm_id] = profit * rate if profit * rate > 0.0 else 0.0
        return taxes

    def _flat_profit_taxes(
        self, firms: List[Dict[str, object]], taxable: Dict[int, float],
    ) -> Dict[int, float]:
        """Every positive profit pays the lever. Losses and non-finite profits owe 0."""
        main = float(self.profit_tax_rate)
        return {
            firm["firm_id"]: (taxable.get(firm["firm_id"], 0.0) * main
                              if taxable.get(firm["firm_id"], 0.0) > 0.0 else 0.0)
            for firm in firms
        }

    def _legacy_cash_rank_profit_taxes(self, firms: List[Dict[str, object]]) -> Dict[int, float]:
        """Main's cash-ranked profit tax (B23), unchanged.

        Quartiles of firm ``cash_balance``. On the legacy payment sequence the
        tax snapshot omits cash, so every firm reads 0 and lands in the bottom
        bracket, which is main's result. This path stays byte-for-byte that
        calculation so ``legacy_cash_rank`` with headline pricing matches main.
        """
        profit_taxes: Dict[int, float] = {}
        firm_cash = [f.get("cash_balance", 0.0) for f in firms]

        if firm_cash and len(firm_cash) >= 4:
            # Calculate percentile thresholds
            q1, q2, q3, p90, p99 = np.percentile(firm_cash, [25, 50, 75, 90, 99])  # poor / average / rich / very rich / ultra rich

            # Fixed-seed bracket extras, drawn once in __post_init__ (B23).
            extras = self.profit_bracket_extras
            cap = 0.60  # every bracket shares the top bracket's cap (B23)

            # Base profit tax rate (for average firms in Q2-Q3 range)
            base_rate = self.profit_tax_rate

            # Top 1%: base + (20-35% extra) - MASSIVE wealth tax on ultra-rich
            top_1_rate = min(cap, base_rate + extras["top_1"])

            # Very rich (top 10%): base + (10-20% extra)
            very_rich_rate = min(cap, base_rate + extras["very_rich"])

            # Rich (top 25%): base + (5% to very_rich_extra - 1%)
            rich_rate = min(cap, base_rate + extras["rich"])

            # Average: base rate (Q2-Q3)
            average_rate = min(cap, base_rate)

            # Poor: base - (0-5%)
            poor_rate = min(cap, max(0.01, base_rate - extras["poor_discount"]))
        else:
            # Not enough firms for quartiles, use base rate
            q1 = q2 = q3 = p90 = p99 = 0.0
            poor_rate = average_rate = rich_rate = very_rich_rate = top_1_rate = self.profit_tax_rate

        # Apply wealth-based tax rates to each firm
        for firm in firms:
            firm_id = firm["firm_id"]
            profit_before_tax = firm.get("profit_before_tax", 0.0)
            cash_balance = firm.get("cash_balance", 0.0)

            # Determine tax rate based on wealth percentile
            if cash_balance <= q1:
                # Poor firms (bottom 25%)
                rate = poor_rate
            elif cash_balance <= q2:
                # Below average firms (25-50%)
                rate = average_rate * 0.9  # Slight discount
            elif cash_balance <= q3:
                # Above average firms (50-75%)
                rate = average_rate
            elif cash_balance <= p90:
                # Rich firms (75-90%)
                rate = rich_rate
            elif cash_balance <= p99:
                # Very rich firms (90-99%)
                rate = very_rich_rate
            else:
                # TOP 1% - Ultra rich firms get hit with massive wealth tax
                rate = top_1_rate

            # Calculate total profit tax
            profit_taxes[firm_id] = max(profit_before_tax * rate, 0.0)
        return profit_taxes

    def plan_taxes(
        self,
        households: List[Dict[str, object]],
        firms: List[Dict[str, object]],
        *,
        weekly_profit_assessment: bool = False,
    ) -> Dict[str, Dict[int, float]]:
        """
        Plan taxes on wages and profits.

        Does not move money. The phase-7 weekly profit assessment owns the
        rolling anchor window and settlement diagnostics. Other calls assess
        tax without advancing the window or replacing the weekly snapshot.
        The legacy cash-rank tax calculation is unchanged.

        Args:
            households: List of dicts with household_id and wage_income
            firms: List of dicts with firm_id and profit_before_tax
            weekly_profit_assessment: True only for the weekly phase-7 call,
                including weeks with no positive profit; False for wages and exits.

        Returns:
            Dict with "wage_taxes" and "profit_taxes", each mapping ID -> tax amount
        """
        wage_taxes: Dict[int, float] = {}
        profit_taxes: Dict[int, float] = {}

        # Band cut-points over households with a positive wage (B23): unemployed
        # zero-wage households pay no wage tax and do not set the bands.
        wages = []
        for h in households:
            w = h["wage_income"] if "wage_income" in h else 0.0
            if w > 0.0:
                wages.append(w)
        if wages:
            p25, p50, p60, p70, p90 = np.percentile(wages, [25, 50, 60, 70, 90])
        else:
            p25 = p50 = p60 = p70 = p90 = 0.0

        base_rate = self.wage_tax_rate
        scalers = self.wage_bracket_scalers
        r_low = base_rate * scalers.get("low", 0.8)
        r_med = base_rate * scalers.get("median", 1.0)
        r_60 = base_rate * scalers.get("p60", 1.1)
        r_70 = base_rate * scalers.get("p70", 1.15)
        s_90 = scalers.get("p90", 1.2)
        r_90 = base_rate * s_90
        r_top = base_rate * (s_90 + 0.03)

        for household in households:
            household_id = household["household_id"]
            wage_income = household["wage_income"] if "wage_income" in household else 0.0
            if wage_income <= 0.0:
                wage_taxes[household_id] = 0.0
                continue
            if wage_income <= p25:
                rate = r_low
            elif wage_income <= p50:
                rate = r_med
            elif wage_income <= p60:
                rate = r_60
            elif wage_income <= p70:
                rate = r_70
            elif wage_income <= p90:
                rate = r_90
            else:
                rate = r_top
            tax = wage_income * rate
            wage_taxes[household_id] = tax if tax > 0.0 else 0.0

        # Profit tax. progressive (default) is the UK-style schedule;
        # flat charges the lever; legacy_cash_rank is main's cash bands.
        style = self._profit_tax_style()
        taxable = self._note_taxable_profits(
            firms, weekly_profit_assessment=weekly_profit_assessment,
        )
        if style == "legacy_cash_rank":
            profit_taxes = self._legacy_cash_rank_profit_taxes(firms)
        elif style == "flat":
            profit_taxes = self._flat_profit_taxes(firms, taxable)
        else:
            profit_taxes = self._progressive_profit_taxes(
                firms, taxable, weekly_profit_assessment=weekly_profit_assessment,
            )

        # Land tax on every business, or the older property tax on housing firms
        property_taxes = {}
        for firm in firms:
            firm_id = firm["firm_id"]
            if "land_tax" in firm:
                if firm["land_tax"] > 0.0:
                    property_taxes[firm_id] = firm["land_tax"]
            elif firm.get("good_category") == "Housing" and firm.get("property_tax_rate", 0.0) > 0:
                # Property tax based on assessed property value (rent × units), not cash balance.
                # Annual rate divided by 52 for weekly payment.
                rental_units = firm.get("max_rental_units", 0)
                rent_per_unit = firm.get("price", 0.0)
                assessed_property_value = rental_units * rent_per_unit * 52.0  # annualized rental income as proxy
                weekly_property_tax = firm["property_tax_rate"] * assessed_property_value / 52.0
                property_taxes[firm_id] = max(weekly_property_tax, 0.0)

        return {
            "wage_taxes": wage_taxes,
            "profit_taxes": profit_taxes,
            "property_taxes": property_taxes,
        }

    def apply_fiscal_results(
        self,
        total_wage_taxes: float,
        total_profit_taxes: float,
        total_transfers: float,
        total_property_taxes: float = 0.0
    ) -> None:
        """
        Update government cash based on fiscal operations.

        Applies the results of the fiscal phase: tax revenue is added
        to the treasury, and transfer payments (benefits) are deducted.
        Also updates the last_tick_revenue and last_tick_spending telemetry.

        Args:
            total_wage_taxes: Sum of all wage taxes collected
            total_profit_taxes: Sum of all profit taxes collected
            total_transfers: Sum of all transfers paid out (unemployment benefits, etc.)
            total_property_taxes: Sum of all property taxes or land taxes collected

        Side Effects:
            - Increases self.cash_balance by (total_wage_taxes + total_profit_taxes + total_property_taxes)
            - Decreases self.cash_balance by total_transfers
            - Updates self.last_tick_revenue = total_wage_taxes + total_profit_taxes + total_property_taxes
            - Updates self.last_tick_spending = total_transfers
            - Updates self.fiscal_pressure (EMA of spending/revenue ratio)
            - Updates self.spending_efficiency based on deficit/surplus streaks
        """
        # Collect taxes
        self.cash_balance += total_wage_taxes
        self.cash_balance += total_profit_taxes
        self.cash_balance += total_property_taxes

        # Pay transfers
        self.cash_balance -= total_transfers

    def adjust_policies(self, num_unemployed: int = 0) -> None:
        """Perform mechanical per-tick policy housekeeping.

        This method no longer contains counter-cyclical auto-stabilisers.
        Tax rates and benefit levels are now set by the 7 policy levers
        (via ``apply_policy_levers``).  The only remaining automatic
        operation is sizing the transfer budget to match actual
        unemployment counts — this is execution, not decision-making.

        Args:
            num_unemployed: Actual count of unemployed households.
        """
        if self.stabilization_disabled:
            return

        # Mechanical: size transfer_budget to cover actual unemployment
        # using the buffer multiplier from the benefit_level lever.
        if num_unemployed > 0:
            expected_baseline = num_unemployed * self.unemployment_benefit_level
            self.transfer_budget = expected_baseline * self._transfer_budget_buffer
        else:
            self.transfer_budget = max(0.0, self.transfer_budget)

    def invest_in_infrastructure(self) -> float:
        """Spend the infrastructure budget to boost economy-wide productivity.

        The actual productivity gain is scaled by ``spending_efficiency``
        so that sustained deficits reduce the effectiveness of spending
        (crowding-out / bureaucratic drag).

        Only spends if the lever is not ``"none"`` (budget > 0) and the
        treasury can cover the outlay. Like the technology multiplier the gain
        is capped at 1.15; each tick the excess over 1.0 first decays by the
        social-programs rate (5%), so the benefit fades when funding stops.

        Returns:
            Amount actually invested (0.0 if skipped).
        """
        self.infrastructure_productivity_multiplier = max(
            1.0, 1.0 + (self.infrastructure_productivity_multiplier - 1.0) * 0.95
        )
        if self.infrastructure_investment_budget <= 0.0:
            return 0.0

        if self.cash_balance - self.payment_reserved_cash >= self.infrastructure_investment_budget:
            investment = self.infrastructure_investment_budget
            self.cash_balance -= investment

            # Each $1000 invested → +0.5% productivity, scaled by efficiency
            base_gain = (investment / 1000.0) * 0.005
            effective_gain = base_gain * self.spending_efficiency
            self.infrastructure_productivity_multiplier = min(
                1.15, self.infrastructure_productivity_multiplier + effective_gain
            )

            return investment
        return 0.0

    def invest_in_technology(self) -> float:
        """Spend the technology budget to boost economy-wide product quality.

        Gain is scaled by ``spending_efficiency``.  Capped at 1.15
        (15 % max quality improvement) so the lever has meaningful
        differentiation between ``low`` and ``medium`` over longer runs.

        Returns:
            Amount actually invested (0.0 if skipped).
        """
        if self.technology_investment_budget <= 0.0:
            return 0.0

        if self.cash_balance - self.payment_reserved_cash >= self.technology_investment_budget:
            investment = self.technology_investment_budget
            self.cash_balance -= investment

            # Each $500 invested → +0.5% quality, scaled by efficiency
            base_gain = (investment / 500.0) * 0.005
            effective_gain = base_gain * self.spending_efficiency

            self.technology_quality_multiplier = min(
                1.15,
                self.technology_quality_multiplier + effective_gain
            )

            return investment
        return 0.0

    def invest_in_social_programs(self) -> float:
        """
        Government invests in social programs to improve happiness.

        Social investment increases amenities and other quality-of-life factors
        that boost worker happiness and performance.

        The multiplier accumulates over time and decays slowly when underfunded
        (half-life ~14 ticks at 5%/tick decay rate), rather than resetting to
        1.0 the moment spending stops. Capped at 1.15.

        Mutates state.

        Returns:
            Amount invested in social programs
        """
        if self.stabilization_disabled:
            self.social_happiness_multiplier = 1.0
            return 0.0

        # Decay first each tick — benefit erodes gradually without funding
        decay_rate = 0.95
        self.social_happiness_multiplier = max(
            1.0, self.social_happiness_multiplier * decay_rate
        )

        investment = min(max(0.0, self.cash_balance - self.payment_reserved_cash), self.social_investment_budget)
        if investment <= 0:
            return 0.0

        self.cash_balance -= investment
        divisor = max(CONFIG.government.social_gain_divisor, 1.0)
        gain = investment / divisor
        self.social_happiness_multiplier = min(
            1.15, self.social_happiness_multiplier + gain
        )
        return investment

    def public_debt_annual_rate(self, bank: "BankAgent", debt_to_gdp: float) -> float:
        """Annual interest rate on public debt (fraction per year).

        The bank's current lending rate plus ``public_debt_risk_premium`` per
        unit of annualized debt/GDP. Nothing moves the bank's rate during a
        run yet, so today the rate changes only through debt/GDP.

        Args:
            bank: the lender.
            debt_to_gdp: public debt / annualized GDP (unitless, >= 0).
        """
        premium = _public_debt_param("public_debt_risk_premium") * max(0.0, float(debt_to_gdp))
        return max(0.0, float(bank.current_annual_rate)) + premium

    def pay_public_debt_interest(self, bank: Optional["BankAgent"], recent_gdp: float) -> float:
        """Pay one week of interest on public debt to the bank (G1).

        Runs at the start of the institutional-close phase, before the bank
        pays deposit interest, so the payment counts in the bank's interest
        income for the tick: depositors are paid from it at the bank's deposit
        rate, and the rest stays in bank reserves. Paid from treasury cash; if
        that leaves cash negative, ``settle_public_debt`` borrows the gap later
        in the tick, if the bank can lend.

        Args:
            bank: the lender, or None (no interest without a lender).
            recent_gdp: trailing weekly GDP in $/tick, for debt/GDP.

        Returns:
            Interest paid in $.
        """
        self.last_tick_debt_interest = 0.0
        self.last_tick_debt_rate = 0.0
        # Runs whenever debt is owed, even with public_debt_enabled turned off
        # mid-run: interest on existing debt is owed regardless of the flag.
        # The reported rate is 0 with no debt.
        if bank is None or self.public_debt <= 0.0:
            return 0.0
        ticks_per_year = max(1, int(CONFIG.time.ticks_per_year))
        annual_gdp = max(0.0, float(recent_gdp or 0.0)) * ticks_per_year
        debt_to_gdp = self.public_debt / annual_gdp if annual_gdp > 0.0 else 0.0
        self.last_tick_debt_rate = self.public_debt_annual_rate(bank, debt_to_gdp)
        interest = self.public_debt * self.last_tick_debt_rate / ticks_per_year
        self.cash_balance -= interest
        bank.cash_reserves += interest
        bank.last_tick_interest_income += interest
        self.last_tick_debt_interest = interest
        return interest

    def lend(self, amount: float) -> None:
        """Pay out a treasury loan. Financing, not spending."""
        self.cash_balance -= amount
        self.last_tick_loans_issued += amount

    def receive_loan_repayment(self, amount: float) -> None:
        """Take in cash on any treasury loan. Financing, not revenue."""
        self.cash_balance += amount
        self.last_tick_loan_repayments += amount

    def reset_tick_loan_flows(self) -> None:
        """Clear the weekly treasury-loan totals at the start of a tick."""
        self.last_tick_loans_issued = 0.0
        self.last_tick_loan_repayments = 0.0

    @property
    def last_tick_financing(self) -> float:
        """Net cash from public debt and treasury loans last tick, in $.

        Change in treasury cash = ``last_tick_revenue`` - ``last_tick_spending`` + this.
        """
        return (self.last_tick_debt_borrowed - self.last_tick_debt_repaid
                + self.last_tick_loan_repayments - self.last_tick_loans_issued)

    def public_debt_cash_buffer(self) -> float:
        """Treasury working balance in $ kept before any debt is repaid.

        ``public_debt_cash_buffer_weeks`` weeks of last tick's government
        spending (``last_tick_spending``), so it scales with what the treasury
        actually pays out.
        """
        weeks = _public_debt_param("public_debt_cash_buffer_weeks")
        return weeks * max(0.0, float(self.last_tick_spending))

    def settle_public_debt(self, bank: Optional["BankAgent"]) -> Dict[str, float]:
        """Borrow this tick's shortfall from the bank, or repay debt from surplus (G1).

        Call once per tick after discretionary spending and before
        ``make_investments``.

        1. Borrow (only with ``public_debt_enabled``): if cash is negative,
           the bank lends up to the borrow target, at most
           ``bank.lendable_cash`` and only when ``bank.can_lend()``. The
           target is $0 of cash (``public_debt_borrow_target="zero"``) or
           ``public_debt_cash_buffer()`` (``"buffer"``; while debt is owed,
           cash below the buffer is also topped up). Lending moves bank
           reserves to the treasury, so money is conserved. Any part the bank
           cannot lend stays as negative cash, as on main.
        2. Repay (whenever debt is owed, flag on or off): free cash above
           ``public_debt_cash_buffer()`` and ``payment_reserved_cash`` repays
           principal, back into bank reserves.

        Runs with ``stabilization_disabled`` too: financing is not a
        stabilizer, and switching it off with the stabilizers would mix two
        changes in one comparison (owner question Q4).

        Args:
            bank: the lender, or None (then nothing is borrowed, as on main).

        Returns:
            Dict of $ this tick: ``borrowed``, ``repaid``, ``unfunded``
            (shortfall left as negative cash).
        """
        self.last_tick_debt_borrowed = 0.0
        self.last_tick_debt_repaid = 0.0
        self.last_tick_debt_unfunded = 0.0
        result = {"borrowed": 0.0, "repaid": 0.0, "unfunded": 0.0}

        # New borrowing needs the flag. Repayment of debt already owed does
        # not: with the flag turned off mid-run, existing debt keeps being
        # repaid from surplus (and pays interest), never frozen.
        borrowed = 0.0
        if CONFIG.government.public_debt_enabled and bank is not None:
            target = 0.0
            if CONFIG.government.public_debt_borrow_target == "buffer":
                target = self.public_debt_cash_buffer()
            short = self.cash_balance < 0.0 or (self.public_debt > 0.0 and self.cash_balance < target)
            need = max(0.0, target - self.cash_balance) if short else 0.0
            if need > 0.0 and bank.can_lend():
                borrowed = min(need, bank.lendable_cash)
                self.public_debt += borrowed
                self.cash_balance += borrowed
                bank.cash_reserves -= borrowed
                bank.public_debt_held += borrowed
        unfunded = max(0.0, -self.cash_balance)

        repaid = 0.0
        if self.public_debt > 0.0 and bank is not None:
            free_cash = self.cash_balance - self.payment_reserved_cash - self.public_debt_cash_buffer()
            repaid = min(self.public_debt, max(0.0, free_cash))
            if repaid > 0.0:
                self.public_debt -= repaid
                self.cash_balance -= repaid
                bank.cash_reserves += repaid
                bank.public_debt_held = max(0.0, bank.public_debt_held - repaid)

        self.last_tick_debt_borrowed = result["borrowed"] = borrowed
        self.last_tick_debt_repaid = result["repaid"] = repaid
        self.last_tick_debt_unfunded = result["unfunded"] = unfunded
        return result

    def make_investments(self) -> Dict[str, float]:
        """
        Distribute surplus through the existing Misc pool when the policy is on.

        The historical "bonds" return key is retained for compatibility; this
        transfer creates no bond asset. The Misc pool distributes net receipts
        to its existing household beneficiaries.

        The purchase amount is 12% of the surplus (cash_balance - baseline_reserve),
        capped at the available surplus.

        Nothing is bought while public debt is owed: ``settle_public_debt``
        runs first and has already used surplus cash to repay it. A later
        payout change (K06-1, pro rata) must keep this guard ahead of the
        surplus calculation.

        Returns:
            Dict with "bonds" key containing amount spent on bond purchases

        Side Effects:
            - Decreases self.cash_balance by bond_spend (if surplus exists)
            - Returns bond_spend for Economy to route to Misc firm for distribution
        """
        investments = {"bonds": 0.0}

        if self.surplus_distribution != "on" or self.stabilization_disabled:
            return investments

        # G1: while the treasury owes the bank, settle_public_debt has already
        # used the surplus to repay principal, so there is no bond buy.
        if self.public_debt > 0.0:
            return investments

        # Define surplus threshold as percentage of cash balance
        surplus_threshold_pct = 0.20  # Consider 20%+ above baseline as surplus
        baseline_reserve = 50000.0  # Minimum reserve to maintain

        # Calculate surplus (scaled, not fixed)
        if self.cash_balance - self.payment_reserved_cash < baseline_reserve:
            return investments

        surplus = max(0.0, self.cash_balance - self.payment_reserved_cash - baseline_reserve)

        # Spend 10-15% of surplus on bonds each tick (scaled)
        if surplus > baseline_reserve * surplus_threshold_pct:
            bond_purchase_rate = 0.12  # 12% of surplus per tick
            bond_spend = surplus * bond_purchase_rate

            self.cash_balance -= bond_spend
            investments["bonds"] = bond_spend

        return investments
