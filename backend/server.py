"""FastAPI application for EcoSim's local research dashboard.

Each ``/ws`` connection owns an isolated simulation manager, configuration
snapshot, economy, and random-number state. The server coordinates setup,
pause/resume/reset lifecycle commands, streams per-tick metrics to the
connection that owns the run, and optionally batches research data to the
configured warehouse.

The WebSocket protocol uses JSON objects with an uppercase ``type`` field.
Clients send ``SETUP``, ``START``, ``STOP``, ``RESET``, ``CONFIG``, and
``STABILIZERS``. The server begins with ``SESSION``, emits lifecycle
acknowledgements, and sends metric frames while the simulation is running.
"""

import asyncio
import copy
import json
import logging
import logging.handlers
import math
import sys
import os
import random
import time
import uuid
from collections import deque
from contextlib import contextmanager
from contextvars import ContextVar
from types import SimpleNamespace

# Add current directory to path so we can import backend modules
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from typing import List, Dict, Any, Optional, Literal
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
import numpy as np

from config import clone_config, use_config
from governance.protocol import ComparisonChannel, SetupProblem, contains_private_fields
from governance.session import GovernmentSession
from policy_schema import ORDERED_LEVERS, POLICY_GROUPS, VALID_LEVERS, normalize_current_policy
from policy_vectors import PolicyVectorError, policy_group_errors, validate_lever_value, validate_policy_vector
from experiments import ExperimentError, ExperimentRegistry  # noqa: F401
from frame_events import TickEventCollector
from frame_projection import build_curated_metrics, build_firm_list
from utils.category_utils import get_good_category_capitalized
from household_banking import everyday_banking, money_in_reach, savings_held
from people_stream import PeopleStream
from sim_setup import build_economy_from_setup
from tools.runners.run_large_simulation import (
    create_large_economy,
    compute_firm_snapshot_rows,
    compute_firm_stats,
    compute_household_stats,
    compute_household_snapshot_rows,
    compute_sector_tick_rollups,
    compute_tracked_household_history_rows,
)
from data.versions import DECISION_FEATURE_VERSION, DIAGNOSTICS_VERSION, WAREHOUSE_SCHEMA_VERSION

_WAREHOUSE_IMPORT_ERROR = None
try:
    from data.models import (
        DecisionFeature,
        FirmSnapshot,
        HealthcareEvent,
        HouseholdSnapshot,
        LaborEvent,
        LLMGovernmentDecision,
        PolicyAction,
        PolicyConfig,
        RegimeEvent,
        SectorShortageDiagnostic,
        SectorTickMetrics,
        SimulationRun,
        TickDiagnostic,
        TrackedHouseholdHistory,
        TickMetrics,
    )
    from data.warehouse_factory import create_warehouse_manager
except Exception as exc:  # pragma: no cover - best-effort optional dependency
    _WAREHOUSE_IMPORT_ERROR = exc
    SimulationRun = None
    TickMetrics = None
    SectorTickMetrics = None
    DecisionFeature = None
    FirmSnapshot = None
    LaborEvent = None
    LLMGovernmentDecision = None
    HealthcareEvent = None
    HouseholdSnapshot = None
    PolicyAction = None
    PolicyConfig = None
    RegimeEvent = None
    SectorShortageDiagnostic = None
    TrackedHouseholdHistory = None
    TickDiagnostic = None
    create_warehouse_manager = None

_LLM_IMPORT_ERROR = None
try:
    from tools.llm.llm_government import LLMGovernmentAdvisor
    from tools.llm.llm_provider import create_provider
except Exception as exc:  # pragma: no cover - optional dependency path
    _LLM_IMPORT_ERROR = exc
    LLMGovernmentAdvisor = None
    create_provider = None

# Setup logging with rotation
log_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")
os.makedirs(log_dir, exist_ok=True)

# The session whose task is logging. websocket_endpoint sets it for its connection,
# and the tick loop and LLM tasks it starts inherit it, so lines from concurrent
# runs can be told apart. Records from outside a session show "-".
_log_session_id: ContextVar[str] = ContextVar("ecosim_log_session_id", default="-")


class SessionLogFilter(logging.Filter):
    """Stamp ``record.session`` with the current session id for the log format."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.session = _log_session_id.get()
        return True


_log_handlers = [
    logging.handlers.RotatingFileHandler(
        os.path.join(log_dir, "ecosim.log"),
        maxBytes=10_485_760,  # 10 MB
        backupCount=5,
    ),
    logging.StreamHandler(),
]
for _handler in _log_handlers:
    _handler.addFilter(SessionLogFilter())

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s - %(name)s - %(levelname)s - session=%(session)s - %(message)s",
    handlers=_log_handlers,
)
logger = logging.getLogger(__name__)

app = FastAPI(title="EcoSim", version="2.0.0")

# CORS: restrict to known development origins; override via CORS_ORIGINS env var
_allowed_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://localhost:3000,http://localhost:8080,http://127.0.0.1:5173",
).split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


# CONFIG and STABILIZERS change nothing while a run is finished: after FINISH, until SETUP, RESET, EXTEND, or a
# START before the horizon (START at the horizon only repeats HORIZON_REACHED).
FINISHED_RUN_MESSAGE = "the run is finished; send EXTEND to continue, or START if it finished before its horizon"

# Commands the WebSocket endpoint accepts; anything else gets an "Unknown command" reply.
VALID_COMMANDS = frozenset({
    "SETUP", "START", "STOP", "RESET", "CONFIG", "STABILIZERS", "FINISH", "EXTEND", "TRACK", "GOVERNMENT_HANDOFF",
})

# Unexpected exceptions are logged with their traceback; the client gets this text and
# ``code: "internal_error"`` instead of the exception message.
INTERNAL_ERROR_TEXT = "internal server error; details are in the server log"


def client_error(prefix: str, exc: Exception) -> Dict[str, str]:
    """Build the error reply for a failed command.

    Validation failures (``ValueError`` and its subclasses, including Pydantic's
    ``ValidationError``) carry a message written for the user, so it is sent as is.
    Any other exception is an internal fault: its text stays in the server log.
    """
    if isinstance(exc, ValueError):
        return {"error": f"{prefix}: {exc}"}
    return {"error": f"{prefix}: {INTERNAL_ERROR_TEXT}", "code": "internal_error"}


# --- Input validation models ---

class SetupConfig(BaseModel):
    """Validated setup configuration from WebSocket."""
    model_config = ConfigDict(allow_inf_nan=False)
    num_households: int = Field(default=1000, ge=3, le=100_000)
    num_firms: int = Field(default=5, ge=1, le=1_000)
    seed: Optional[int] = Field(default=None, ge=0, le=2_147_483_647)
    enable_llm_government: Optional[bool] = False
    disable_stabilizers: bool = False
    disabled_agents: List[str] = Field(default_factory=list)
    experiment_id: Optional[str] = Field(default=None, min_length=1, max_length=64)
    arm_label: Optional[str] = Field(default=None, min_length=1, max_length=40)
    arm_count: int = Field(default=1, ge=1, le=4)
    experiment_owner: Optional[str] = Field(default=None, min_length=1, max_length=64)
    initial_policy: Dict[str, Any] = Field(default_factory=dict)
    # None means the profile default: lean 260 ticks and 40 households, legacy no horizon and 12 households.
    horizon_ticks: Optional[int] = Field(default=None, ge=1, le=5_200)
    tracked_households: Optional[int] = Field(default=None, ge=1, le=200)
    # Weeks between PEOPLE messages, which carry every household. None or 0 sends none.
    people_every: Optional[int] = Field(default=None, ge=0, le=52, strict=True)
    # Not part of world_key. Selects the frame shape: "legacy" keeps every old frame key for the current
    # dashboard; "lean" drops per-frame subject detail (except pinned), trackedFirms and firm_stats. It also
    # selects runtime group-rule enforcement for CONFIG: lean enforces the lever group rules, legacy does not.
    frame_profile: Literal["legacy", "lean"] = "legacy"
    # The town Run screen (frontend-react/src/next/live/plan.js) and the classic dashboard both send
    # "income_first". This "legacy" default applies only to clients that send no payment_sequence.
    payment_sequence: Literal["legacy", "income_first", "income_late"] = "legacy"
    payment_care_mode: Literal["patient_pay", "covered"] = "patient_pay"
    payment_assistance: Literal["reserve", "care", "rent", "mixed"] = "reserve"
    payment_care_request_slope: float = Field(default=0.5, ge=0.0, le=1.0)
    payment_lease_term_ticks: int = Field(default=52, ge=1)
    payment_renewal_soft_cap: float = Field(default=0.05, ge=0.0)
    payment_renewal_strict_cap: float = Field(default=0.02, ge=0.0)
    payment_construction_unit_cost: float = Field(default=1000.0, gt=0.0)
    payment_construction_project_cap: int = Field(default=4, ge=1)
    payment_construction_lag_ticks: int = Field(default=4, ge=0)
    payment_household_default_misses: Literal[4, 8, 12] = 8
    payment_firm_default_misses: Literal[4, 8, 12] = 8
    payment_default_cooldown_ticks: int = Field(default=26, ge=0)
    payment_annual_quote_shift: float = Field(default=0.0, ge=-0.05, le=0.05)
    payment_benefit_wage_floor_multiplier: Literal[0.0, 1.5] = 1.5
    payment_bank_startup_loans_enabled: bool = Field(default=True, strict=True)
    payment_owned_bank_enabled: bool = Field(default=True, strict=True)
    payment_loan_guarantee_share: float = Field(default=0.8, ge=0.0, le=1.0)
    payment_services_project_enabled: bool = False
    payment_food_credit_enabled: bool = Field(default=False, strict=True)
    payment_services_project_cost: float = Field(default=1000.0, gt=0.0)
    payment_services_project_lag_ticks: int = Field(default=1, ge=1)
    payment_debt_service_share: float = Field(default=0.35, gt=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_payment_caps(self):
        opens_food_credit = self.payment_food_credit_enabled or self.initial_policy.get("food_credit_policy") == "on"
        grocery_budget = self.initial_policy.get("food_credit_weekly_budget", 0)
        if self.payment_sequence != "income_first" and (opens_food_credit or grocery_budget):
            raise ValueError("grocery credit requires income_first")
        if self.payment_sequence != "income_first" and "land_tax" in self.initial_policy:
            raise ValueError("the land tax requires income_first")
        if self.payment_sequence != "income_first" and {"food_price_ceiling", "public_grocer"} & self.initial_policy.keys():
            raise ValueError("food prices and public grocery production require income_first")
        if self.payment_renewal_strict_cap > self.payment_renewal_soft_cap:
            raise ValueError("strict renewal cap cannot exceed soft cap")
        return self

    @field_validator("initial_policy", mode="after")
    @classmethod
    def validate_initial_policy(cls, v):
        return validate_policy_vector(v or {})

    @field_validator("disabled_agents", mode="before")
    @classmethod
    def validate_agent_names(cls, v):
        """Reject agent names not in the allowed set."""
        valid = {"households", "firms", "government", "all"}
        for name in v:
            if name not in valid:
                raise ValueError(f"Invalid agent name '{name}'. Must be one of {valid}")
        return v

    @model_validator(mode="after")
    def validate_experiment_fields(self):
        if (self.experiment_id is None) != (self.arm_label is None):
            raise ValueError("experiment_id and arm_label must be given together")
        return self

    def world_key(self, seed: int) -> str:
        """The part of the world every arm of an experiment must share."""
        payload = {name: getattr(self, name) for name in type(self).model_fields if name.startswith("payment_")}
        # This legacy SETUP flag now specifies an opening government policy. Matched towns may differ on it.
        payload.pop("payment_food_credit_enabled")
        payload.update({"seed": int(seed), "num_firms": self.num_firms, "disable_stabilizers": self.disable_stabilizers,
                        "disabled_agents": sorted(self.disabled_agents)})
        return json.dumps(payload, sort_keys=True, default=str)


@app.get("/health")
async def health_check():
    """Health check endpoint for monitoring."""
    return {"status": "ok", "version": "2.0.0"}


def _get_warehouse_reader():
    """Return a warehouse manager for read-only API calls."""
    if create_warehouse_manager is None:
        raise HTTPException(status_code=503, detail="Warehouse backend is not available in this environment.")

    try:
        return create_warehouse_manager(), True
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Warehouse reader initialization failed: {exc}") from exc


def _decode_json_payload(payload: Any) -> Any:
    """Return a JSON-safe decoded payload for warehouse reads."""
    if payload is None:
        return None
    if isinstance(payload, (dict, list, int, float, bool)):
        return payload
    if isinstance(payload, str):
        try:
            return json.loads(payload)
        except json.JSONDecodeError:
            return payload
    return payload


def _normalize_policy_key(action_type: Optional[str]) -> Optional[str]:
    """Map policy action types to canonical policy-state keys."""
    if not action_type:
        return None
    mapping = {
        "wage_tax_rate": "wage_tax",
        "wage_tax": "wage_tax",
        "profit_tax_rate": "profit_tax",
        "profit_tax": "profit_tax",
        "wealth_tax_rate": "wealth_tax_rate",
        "wealth_tax": "wealth_tax_rate",
        "wealth_tax_threshold": "wealth_tax_threshold",
        "unemployment_benefit_rate": "unemployment_benefit_rate",
        "unemployment_benefit_level": "unemployment_benefit_rate",
        "minimum_wage": "minimum_wage",
        "universal_basic_income": "universal_basic_income",
        "ubi_amount": "universal_basic_income",
        "inflation_rate": "inflation_rate",
        "target_inflation_rate": "inflation_rate",
        "birth_rate": "birth_rate",
        "agent_stabilizers_enabled": "agent_stabilizers_enabled",
        "stabilizers_enabled": "agent_stabilizers_enabled",
    }
    return mapping.get(action_type, action_type)


def _extract_policy_value(policy_key: str, payload: Any) -> Any:
    """Pull the most likely policy value from a stored payload."""
    if not isinstance(payload, dict):
        return payload
    if "value" in payload:
        return payload["value"]
    if policy_key in payload:
        return payload[policy_key]
    if policy_key == "agent_stabilizers_enabled" and "enabled" in payload:
        return payload["enabled"]
    if len(payload) == 1:
        return next(iter(payload.values()))
    return None


def _build_policy_state(policy_config: Optional[PolicyConfig], policy_actions: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Reconstruct the latest policy state from the initial config plus actions."""
    state = dict(vars(policy_config)) if policy_config is not None else {}
    for action in policy_actions:
        policy_key = _normalize_policy_key(action.get("action_type"))
        if not policy_key:
            continue
        payload = _decode_json_payload(action.get("payload_json"))
        value = _extract_policy_value(policy_key, payload)
        if value is not None:
            state[policy_key] = value
    return state


def _row_at_or_before(rows: List[Dict[str, Any]], target_tick: int) -> Optional[Dict[str, Any]]:
    """Return the latest row whose tick is <= target_tick."""
    for row in reversed(rows):
        row_tick = row.get("tick")
        if row_tick is not None and int(row_tick) <= target_tick:
            return row
    return None


def _delta_between_rows(
    rows: List[Dict[str, Any]],
    field: str,
    baseline_tick: int,
    evaluation_tick: int,
) -> Optional[float]:
    """Compute a scalar delta between the nearest rows at or before two ticks."""
    baseline_row = _row_at_or_before(rows, baseline_tick)
    evaluation_row = _row_at_or_before(rows, evaluation_tick)
    if baseline_row is None or evaluation_row is None:
        return None
    baseline_value = baseline_row.get(field)
    evaluation_value = evaluation_row.get(field)
    if baseline_value is None or evaluation_value is None:
        return None
    return round(float(evaluation_value) - float(baseline_value), 4)


def _compute_policy_impact_memory(
    policy_actions: List[Dict[str, Any]],
    tick_metrics: List[Dict[str, Any]],
    decision_features: List[Dict[str, Any]],
    tick_diagnostics: List[Dict[str, Any]],
    target_tick: int,
    impact_horizon: int,
) -> List[Dict[str, Any]]:
    """Attach compact observed post-action deltas to recent policy actions."""
    enriched_actions: List[Dict[str, Any]] = []
    for action in policy_actions:
        action_tick = int(action.get("tick", 0))
        baseline_tick = max(0, action_tick - 1)
        evaluation_tick = min(target_tick, action_tick + impact_horizon)
        payload = _decode_json_payload(action.get("payload_json"))
        enriched_actions.append(
            {
                "tick": action_tick,
                "actor": action.get("actor"),
                "actionType": action.get("action_type"),
                "policyKey": _normalize_policy_key(action.get("action_type")),
                "payload": payload,
                "reasonSummary": action.get("reason_summary"),
                "eventKey": action.get("event_key"),
                "impact": {
                    "baselineTick": baseline_tick,
                    "evaluationTick": evaluation_tick,
                    "ticksObserved": max(0, evaluation_tick - action_tick),
                    "unemploymentRateDelta": _delta_between_rows(
                        tick_metrics, "unemployment_rate", baseline_tick, evaluation_tick
                    ),
                    "gdpDelta": _delta_between_rows(tick_metrics, "gdp", baseline_tick, evaluation_tick),
                    "avgHealthDelta": _delta_between_rows(
                        tick_metrics, "avg_health", baseline_tick, evaluation_tick
                    ),
                    "consumerDistressDelta": _delta_between_rows(
                        decision_features, "consumer_distress_score", baseline_tick, evaluation_tick
                    ),
                    "healthcarePressureDelta": _delta_between_rows(
                        decision_features, "healthcare_pressure", baseline_tick, evaluation_tick
                    ),
                    "shortageBreadthDelta": _delta_between_rows(
                        tick_diagnostics, "shortage_active_sector_count", baseline_tick, evaluation_tick
                    ),
                },
            }
        )
    return enriched_actions

experiment_registry = ExperimentRegistry()


class SimulationManager:
    """Owns the ``Economy`` instance and drives the tick loop.

    Lifecycle: ``initialize()`` creates the economy and selects tracked
    subjects → the WebSocket handler calls ``run_tick()`` in a loop →
    each tick computes stats, appends to history arrays, and emits a
    JSON frame.  ``update_stabilizers()`` and config-update handlers
    mutate economy state between ticks.

    All mutable simulation state lives here so that a single
    ``SimulationManager`` instance can be reset and re-initialised
    without restarting the server process.
    """

    # Constants for tracked subjects. SETUP values win; otherwise the frame profile picks the default.
    LEAN_TRACKED_HOUSEHOLDS = 40
    LEGACY_TRACKED_HOUSEHOLDS = 12
    LEAN_HORIZON_TICKS = 260
    MAX_PINNED_HOUSEHOLDS = 8
    SAMPLE_RNG_SALT = 0x5A17
    TRACKED_FIRMS_PRIVATE = 5
    TRACKED_FIRMS_BASELINE = 2
    TRACKED_FIRMS_TOTAL = 7

    def __init__(self, session_id: Optional[str] = None):
        self.session_id = session_id or uuid.uuid4().hex
        self.config = clone_config()
        self.economy = None
        self.is_running = False
        self.run_task: Optional[asyncio.Task] = None
        self.tick = 0
        self.logs = []
        self.active_websocket = None
        self.governance: Optional[GovernmentSession] = None
        self.tracked_household_ids: List[int] = []
        self.tracked_firm_ids: List[int] = []
        self.subject_histories: Dict[int, Dict[str, List[Dict[str, float]]]] = {}
        self.firm_histories: Dict[int, Dict[str, List[Dict[str, float]]]] = {}
        self.stabilizer_state = {
            "households": True,
            "firms": True,
            "government": True
        }
        self.pending_config_updates: List[tuple[str, Dict[str, Any]]] = []
        self.setup_config: Dict[str, Any] = {}
        self.experiment_registry: ExperimentRegistry = experiment_registry
        self.experiment_id: Optional[str] = None
        self.arm_label: Optional[str] = None
        self.arm_count: int = 1
        self.horizon_tick: Optional[int] = None
        self.horizon_notified: bool = False
        self.run_finalized: bool = False  # warehouse only: FINISH finalized the warehouse run
        self.run_finished: bool = False  # FINISH happened, warehouse or not; CONFIG and STABILIZERS are refused
        self.frame_profile: str = "legacy"
        self.people: Optional[PeopleStream] = None
        self.tracked_household_count: int = self.LEGACY_TRACKED_HOUSEHOLDS
        self.pinned_household_ids: List[int] = []
        self._sample_rng = random.Random(self.config.random_seed ^ self.SAMPLE_RNG_SALT)
        self.event_collector = TickEventCollector()
        self.last_events: List[Dict[str, Any]] = []
        self.last_event_counts: Dict[str, int] = {}
        self.cached_econ_tick: int = 0
        self.last_frame_bytes: int = 0
        self.last_serialize_ms: float = 0.0
        self.metrics_stride = 5
        self.policy_changes = []
        # Every policy record since the last tick's event collection; policy_changes keeps only five.
        self.pending_policy_events: List[Dict[str, Any]] = []
        self.cached_stats = None
        self.cached_firm_stats = None
        self.cached_econ_metrics = None
        self.cached_mean_prices = None
        self.cached_supplies = None
        self.cached_total_net_worth = None
        # Treasury net position (cash minus public debt) at the last frame;
        # the dashboard fiscal balance is its change, so borrowing and
        # repayment are financing, not revenue or spending.
        self.prev_gov_net_position: float = 0.0
        self.enable_warehouse = os.getenv("ECOSIM_ENABLE_WAREHOUSE", "0").strip().lower() in {"1", "true", "yes", "on"}
        self.warehouse_backend = os.getenv("ECOSIM_WAREHOUSE_BACKEND", "sqlite").strip().lower()
        self.warehouse_manager = None
        self.warehouse_run_id: Optional[str] = None
        self.tick_metrics_batch: List[Any] = []
        self.sector_tick_metrics_batch: List[Any] = []
        self.decision_features_batch: List[Any] = []
        self.tick_diagnostics_batch: List[Any] = []
        self.sector_shortage_diagnostics_batch: List[Any] = []
        self.firm_snapshots_batch: List[Any] = []
        self.household_snapshots_batch: List[Any] = []
        self.tracked_household_history_batch: List[Any] = []
        self.labor_events_batch: List[Any] = []
        self.healthcare_events_batch: List[Any] = []
        self.policy_actions_batch: List[Any] = []
        self.regime_events_batch: List[Any] = []
        self.tick_metrics_batch_size = max(1, int(os.getenv("ECOSIM_TICK_BATCH_SIZE", "50")))
        # Snapshot rows are much denser than aggregate rows, so use a separate
        # threshold to avoid flushing on every tick once firm snapshots exist.
        self.snapshot_batch_size = max(1, int(os.getenv("ECOSIM_SNAPSHOT_BATCH_SIZE", "5000")))
        self.household_snapshot_stride = max(1, int(os.getenv("ECOSIM_HOUSEHOLD_SNAPSHOT_STRIDE", "5")))
        self.decision_feature_windows = {
            "unemployment_rate": deque(maxlen=20),
            "price_basket": deque(maxlen=20),
            "inflation_rate": deque(maxlen=20),
            "hires_rate": deque(maxlen=20),
            "layoffs_rate": deque(maxlen=20),
        }
        self.decision_context_window_size = max(5, int(os.getenv("ECOSIM_DECISION_CONTEXT_WINDOW", "40")))
        self.live_decision_context_history: deque[Dict[str, Any]] = deque(maxlen=self.decision_context_window_size)
        self.latest_decision_context: Optional[Dict[str, Any]] = None
        self._warehouse_exact_household_stats: Dict[str, float] | None = None
        self.last_fully_persisted_tick = 0
        self._previous_unemployment_rate = 0.0
        self._previous_avg_health = 0.0
        self.llm_provider = None
        self.llm_government = None
        self.latest_government_decision: Optional[Dict[str, Any]] = None
        self.llm_decisions_batch: List[Any] = []
        self.llm_task: Optional[asyncio.Task] = None
        self.pending_llm_decision: Optional[Dict[str, Any]] = None
        self.llm_status = "disabled"
        self.llm_snapshot_tick: Optional[int] = None
        self.llm_applied_tick: Optional[int] = None
        self.llm_last_error: Optional[str] = None
        self.llm_task_started_at: Optional[float] = None
        self.llm_provider_name: Optional[str] = None
        self.llm_model_name: Optional[str] = None
        self._python_random_state = random.Random(self.config.random_seed).getstate()
        self._numpy_random_state = np.random.RandomState(self.config.random_seed).get_state()

    def _reset_random_state(self, seed: int) -> None:
        """Reset this session's legacy module-level RNG state."""
        self._python_random_state = random.Random(seed).getstate()
        self._numpy_random_state = np.random.RandomState(seed).get_state()

    @contextmanager
    def _random_scope(self):
        """Temporarily activate this session's Python and NumPy RNG streams.

        ``Economy.step()`` is synchronous, so restoring the process state around
        it prevents interleaved WebSocket sessions from consuming each other's
        random streams without changing the simulator's established mechanics.
        """
        outer_python_state = random.getstate()
        outer_numpy_state = np.random.get_state()
        random.setstate(self._python_random_state)
        np.random.set_state(self._numpy_random_state)
        try:
            yield
        finally:
            self._python_random_state = random.getstate()
            self._numpy_random_state = np.random.get_state()
            random.setstate(outer_python_state)
            np.random.set_state(outer_numpy_state)

    def start_background_loop(self) -> bool:
        """Start or resume the tick loop without creating duplicate loop tasks.

        Returns ``True`` when a new background task was created and ``False``
        when an existing task is still active. The latter case is common when
        a user pauses and quickly resumes while the previous tick is finishing.
        """
        self.is_running = True
        if self.governance:
            self.governance.resume()
        if self.run_task is not None and not self.run_task.done():
            return False
        self.run_task = asyncio.create_task(self.run_loop())
        return True

    def stop_background_loop(self, *, cancel: bool = False) -> None:
        """Request the tick loop to stop and optionally cancel an active task."""
        self.is_running = False
        if self.governance:
            self.governance.pause()
        if cancel and self.run_task is not None and not self.run_task.done():
            self.run_task.cancel()

    async def wait_loop_stopped(self, timeout: float = 5.0) -> bool:
        """Wait for a stopping tick loop to exit; return whether it has finished.

        The task is shielded so a timeout leaves it to exit at its next ``is_running``
        check instead of cancelling it mid-iteration.
        """
        task = self.run_task
        if task is None or task.done():
            return True
        try:
            await asyncio.wait_for(asyncio.shield(task), timeout)
        except asyncio.TimeoutError:
            logger.warning("Tick loop did not stop within %.1fs session=%s", timeout, self.session_id)
        except asyncio.CancelledError:
            # The loop task's own cancellation is expected; a cancellation aimed at the caller is not swallowed.
            current = asyncio.current_task()
            if current is not None and current.cancelling():
                raise
        return task.done()

    async def halt_background_loop(self) -> bool:
        """Stop the tick loop and wait for it to exit, cancelling it if the wait times out.

        Returns ``False`` only when the loop task is still alive after the cancel, in which
        case FINISH and STOP must fail rather than drain, flush or finalize behind it.
        """
        self.stop_background_loop()
        if await self.wait_loop_stopped():
            return True
        logger.warning("Cancelling a tick loop that did not stop in time session=%s", self.session_id)
        self.stop_background_loop(cancel=True)
        return await self.wait_loop_stopped()

    @staticmethod
    def _infer_sector_from_good(good_name: str) -> str:
        """Infer sector category from good name."""
        return get_good_category_capitalized(good_name)

    def _calculate_healthcare_queue_depth(self) -> int:
        """Sum healthcare queue depth across all healthcare firms."""
        if not self.economy:
            return 0
        return int(
            sum(
                len(getattr(firm, "healthcare_queue", []))
                for firm in self.economy.firms
                if (firm.good_category or "").lower() == "healthcare"
            )
        )

    def _build_stabilizer_state_dict(self, households: bool, firms: bool, government: bool) -> Dict[str, bool]:
        """Build stabilizer state dictionary."""
        return {
            "households": households,
            "firms": firms,
            "government": government
        }

    def _open_warehouse_run(self, config: Dict[str, Any], num_households: int, num_firms: int):
        """Initialize persistence backend and create a new run record."""
        if not self.enable_warehouse:
            return

        if create_warehouse_manager is None or SimulationRun is None:
            logger.warning(
                "Warehouse disabled: import failed (%s).",
                _WAREHOUSE_IMPORT_ERROR,
            )
            self.enable_warehouse = False
            return

        if self.warehouse_manager is None:
            try:
                self.warehouse_manager = create_warehouse_manager()
                logger.info("Warehouse backend initialized (%s).", self.warehouse_backend)
            except Exception as exc:
                logger.exception("Warehouse initialization failed session=%s: %s", self.session_id, exc)
                self.enable_warehouse = False
                return

        # Close any previous active run before opening a new one.
        self._close_warehouse_run("stopped")

        self.warehouse_run_id = f"run_{int(time.time())}_{uuid.uuid4().hex[:8]}"
        self.tick_metrics_batch = []
        self.sector_tick_metrics_batch = []
        self.decision_features_batch = []
        self.tick_diagnostics_batch = []
        self.sector_shortage_diagnostics_batch = []
        self.firm_snapshots_batch = []
        self.household_snapshots_batch = []
        self.tracked_household_history_batch = []
        self.labor_events_batch = []
        self.healthcare_events_batch = []
        self.policy_actions_batch = []
        self.regime_events_batch = []
        self.last_fully_persisted_tick = 0
        self._previous_unemployment_rate = 0.0
        self._previous_avg_health = 0.0

        effective_config = dict(self.setup_config)
        effective_config.update(config)
        effective_config["num_households"] = int(num_households)
        effective_config["num_firms"] = int(num_firms)
        effective_config["seed"] = int(getattr(self.config, "random_seed", 0))
        effective_config["stabilizers"] = dict(self.stabilizer_state)
        effective_config["experiment_id"] = self.experiment_id
        effective_config["arm_label"] = self.arm_label
        effective_config["arm_count"] = self.arm_count

        try:
            run = SimulationRun(
                run_id=self.warehouse_run_id,
                status="running",
                seed=int(getattr(self.config, "random_seed", 0)),
                num_households=num_households,
                num_firms=num_firms,
                config_json=json.dumps(effective_config, sort_keys=True),
                code_version=os.getenv("ECOSIM_CODE_VERSION", "working-tree"),
                schema_version=WAREHOUSE_SCHEMA_VERSION,
                decision_feature_version=DECISION_FEATURE_VERSION,
                diagnostics_version=DIAGNOSTICS_VERSION,
                last_fully_persisted_tick=0,
                analysis_ready=False,
                description="Live websocket simulation run",
                tags=",".join(
                    part for part in (
                        f"backend={self.warehouse_backend}",
                        f"experiment={self.experiment_id}" if self.experiment_id else "",
                        f"arm={self.arm_label}" if self.arm_label else "",
                    ) if part
                ),
            )
            self.warehouse_manager.create_run(run)

            gov = self.economy.government if self.economy else None
            policy = PolicyConfig(
                run_id=self.warehouse_run_id,
                wage_tax=float(getattr(gov, "wage_tax_rate", 0.0)),
                profit_tax=float(getattr(gov, "profit_tax_rate", 0.0)),
                wealth_tax_rate=float(config.get("wealthTaxRate", getattr(gov, "wealth_tax_rate", 0.0))),
                wealth_tax_threshold=float(config.get("wealthTaxThreshold", getattr(gov, "wealth_tax_threshold", 0.0))),
                universal_basic_income=float(config.get("universalBasicIncome", getattr(gov, "ubi_amount", 0.0))),
                unemployment_benefit_rate=float(config.get("unemploymentBenefitRate", 0.0)),
                minimum_wage=float(config.get("minimumWage", getattr(self.economy.config.labor_market, "minimum_wage_floor", 0.0))),
                inflation_rate=float(config.get("inflationRate", getattr(gov, "target_inflation_rate", 0.0))),
                birth_rate=float(config.get("birthRate", getattr(gov, "birth_rate", 0.0))),
                agent_stabilizers_enabled=all(self.stabilizer_state.values()),
            )
            self.warehouse_manager.insert_policy_config(policy)
            # PolicyConfig has no discrete-lever columns; record the initial choice
            # through the same action stream used for later changes.
            self._buffer_policy_action(
                actor="setup", action_type="surplus_distribution",
                payload={"value": gov.surplus_distribution},
                reason_summary="Initial surplus distribution policy",
            )
            logger.info("Opened warehouse run %s", self.warehouse_run_id)
        except Exception as exc:
            logger.exception("Failed to create warehouse run metadata session=%s: %s", self.session_id, exc)
            if self.warehouse_run_id and self.warehouse_manager is not None:
                try:
                    self.warehouse_manager.update_run_status(
                        self.warehouse_run_id,
                        status="failed",
                        total_ticks=0,
                        analysis_ready=False,
                        termination_reason="run_open_failed",
                    )
                except Exception:
                    logger.exception("Failed to mark warehouse run open failure")
            self.warehouse_run_id = None
            self.tick_metrics_batch = []
            self.sector_tick_metrics_batch = []
            self.decision_features_batch = []
            self.tick_diagnostics_batch = []
            self.sector_shortage_diagnostics_batch = []
            self.firm_snapshots_batch = []
            self.household_snapshots_batch = []
            self.tracked_household_history_batch = []
            self.labor_events_batch = []
            self.healthcare_events_batch = []
            self.policy_actions_batch = []
            self.llm_decisions_batch = []
            self.regime_events_batch = []
            self.last_fully_persisted_tick = 0

    def _max_buffered_tick(self) -> int:
        """Return the highest tick currently buffered across all warehouse batches."""
        max_tick = self.last_fully_persisted_tick
        for collection in (
            self.tick_metrics_batch,
            self.sector_tick_metrics_batch,
            self.decision_features_batch,
            self.tick_diagnostics_batch,
            self.sector_shortage_diagnostics_batch,
            self.firm_snapshots_batch,
            self.household_snapshots_batch,
            self.tracked_household_history_batch,
            self.labor_events_batch,
            self.healthcare_events_batch,
            self.policy_actions_batch,
            self.llm_decisions_batch,
            self.regime_events_batch,
        ):
            if collection:
                max_tick = max(max_tick, max(int(getattr(row, "tick", 0) or 0) for row in collection))
        return max_tick

    def _flush_warehouse_batches(self):
        """Persist buffered aggregate, decision, snapshot, and event rows."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
            or (
                not self.tick_metrics_batch
                and not self.sector_tick_metrics_batch
                and not self.decision_features_batch
                and not self.tick_diagnostics_batch
                and not self.sector_shortage_diagnostics_batch
                and not self.firm_snapshots_batch
                and not self.household_snapshots_batch
                and not self.tracked_household_history_batch
                and not self.labor_events_batch
                and not self.healthcare_events_batch
                and not self.policy_actions_batch
                and not self.llm_decisions_batch
                and not self.regime_events_batch
            )
        ):
            return True

        persisted_tick = self._max_buffered_tick()
        try:
            self.warehouse_manager.persist_flush_bundle(
                run_id=self.warehouse_run_id,
                last_fully_persisted_tick=persisted_tick,
                tick_metrics=self.tick_metrics_batch,
                sector_tick_metrics=self.sector_tick_metrics_batch,
                decision_features=self.decision_features_batch,
                tick_diagnostics=self.tick_diagnostics_batch,
                sector_shortage_diagnostics=self.sector_shortage_diagnostics_batch,
                firm_snapshots=self.firm_snapshots_batch,
                household_snapshots=self.household_snapshots_batch,
                tracked_household_history=self.tracked_household_history_batch,
                labor_events=self.labor_events_batch,
                healthcare_events=self.healthcare_events_batch,
                policy_actions=self.policy_actions_batch,
                llm_government_decisions=self.llm_decisions_batch,
                regime_events=self.regime_events_batch,
            )
            self.tick_metrics_batch = []
            self.sector_tick_metrics_batch = []
            self.decision_features_batch = []
            self.tick_diagnostics_batch = []
            self.sector_shortage_diagnostics_batch = []
            self.firm_snapshots_batch = []
            self.household_snapshots_batch = []
            self.tracked_household_history_batch = []
            self.labor_events_batch = []
            self.healthcare_events_batch = []
            self.policy_actions_batch = []
            self.llm_decisions_batch = []
            self.regime_events_batch = []
            self.last_fully_persisted_tick = max(self.last_fully_persisted_tick, persisted_tick)
            return True
        except Exception as exc:
            logger.exception("Warehouse batch flush failed session=%s tick=%s: %s", self.session_id, self.tick, exc)
            return False

    def _build_exact_warehouse_aggregates(
        self,
        tick_duration_ms: float,
        gdp: float,
        current_gov_cash: float,
        fiscal_balance: float,
        *,
        precomputed_household_stats: Optional[Dict[str, float]] = None,
    ) -> tuple[Optional[Any], List[Any]]:
        """Build exact per-tick warehouse rows.

        The websocket path intentionally caches some frontend metrics every few
        ticks to keep the UI lightweight. The warehouse should not reuse that
        cached payload because it would record repeated stale values. This
        helper rebuilds only the aggregate facts needed for persistence:

        - one exact ``tick_metrics`` row
        - one exact ``sector_tick_metrics`` row per sector

        When the caller already computed exact ``household_stats`` for this
        same tick, pass ``precomputed_household_stats`` to avoid scanning all
        households twice on the same tick.
        """
        if not self.economy or TickMetrics is None:
            return None, []

        sector_rollups = compute_sector_tick_rollups(self.economy.firms)
        price_by_sector = {row["sector"]: row["mean_price"] for row in sector_rollups}
        household_stats = (
            precomputed_household_stats
            if precomputed_household_stats is not None
            else compute_household_stats(self.economy.households)
        )
        self._warehouse_exact_household_stats = household_stats

        everyday = everyday_banking()
        infer_sector = self._infer_sector_from_good
        total_net_worth = 0.0
        for household in self.economy.households:
            if everyday:
                dep = household.bank_deposit
                total_net_worth += household.cash_balance + (dep if dep > 0.0 else 0.0)
            else:
                total_net_worth += household.cash_balance
            inv = household.goods_inventory
            if inv:
                for good, qty in inv.items():
                    sector = infer_sector(good)
                    total_net_worth += float(qty) * float(price_by_sector.get(sector, 0.0))

        labor_diag = getattr(self.economy, "last_labor_diagnostics", {}) or {}
        total_households = max(1, int(household_stats.get("total_households", 0)))
        employed_count = float(household_stats.get("employed_count", 0))
        seeker_count = float(labor_diag.get("labor_seekers_total", 0.0))
        labor_force_participation = min(
            100.0,
            max(0.0, ((employed_count + seeker_count) / total_households) * 100.0),
        )

        open_vacancies = int(sum(max(0, row["vacancies"]) for row in sector_rollups))
        total_hires = int(sum(max(0, int(getattr(firm, "last_tick_actual_hires", 0))) for firm in self.economy.firms))
        total_layoffs = int(sum(len(getattr(firm, "planned_layoffs_ids", [])) for firm in self.economy.firms))
        healthcare_queue_depth = self._calculate_healthcare_queue_depth()
        struggling_firms = int(sum(1 for firm in self.economy.firms if firm.cash_balance <= 0))

        tick_metric = TickMetrics(
            run_id=self.warehouse_run_id,
            tick=self.tick,
            gdp=float(gdp),
            unemployment_rate=float(household_stats.get("unemployment_rate", 0.0) * 100.0),
            mean_wage=float(household_stats.get("mean_wage", 0.0)),
            median_wage=float(household_stats.get("median_wage", 0.0)),
            avg_happiness=float(household_stats.get("mean_happiness", 0.0) * 100.0),
            avg_health=float(household_stats.get("mean_health", 0.0) * 100.0),
            avg_morale=float(household_stats.get("mean_morale", 0.0) * 100.0),
            total_net_worth=float(total_net_worth),
            gini_coefficient=float(household_stats.get("gini_coefficient", 0.0)),
            top10_wealth_share=float(household_stats.get("top10_wealth_share", 0.0) * 100.0),
            bottom50_wealth_share=float(household_stats.get("bottom50_wealth_share", 0.0) * 100.0),
            gov_cash_balance=float(current_gov_cash),
            gov_profit=float(fiscal_balance),
            total_firms=int(len(self.economy.firms)),
            struggling_firms=struggling_firms,
            tick_duration_ms=float(tick_duration_ms),
            labor_force_participation=float(labor_force_participation),
            open_vacancies=open_vacancies,
            total_hires=total_hires,
            total_layoffs=total_layoffs,
            healthcare_queue_depth=healthcare_queue_depth,
            avg_food_price=float(price_by_sector.get("Food", 0.0)),
            avg_housing_price=float(price_by_sector.get("Housing", 0.0)),
            avg_services_price=float(price_by_sector.get("Services", 0.0)),
        )

        sector_metric_rows: List[Any] = []
        if SectorTickMetrics is not None:
            for row in sector_rollups:
                sector_metric_rows.append(
                    SectorTickMetrics(
                        run_id=self.warehouse_run_id,
                        tick=self.tick,
                        sector=str(row["sector"]),
                        firm_count=int(row["firm_count"]),
                        employees=int(row["employees"]),
                        vacancies=int(row["vacancies"]),
                        mean_wage_offer=float(row["mean_wage_offer"]),
                        mean_price=float(row["mean_price"]),
                        mean_inventory=float(row["mean_inventory"]),
                        total_output=float(row["total_output"]),
                        total_revenue=float(row["total_revenue"]),
                        total_profit=float(row["total_profit"]),
                    )
                )

        return tick_metric, sector_metric_rows

    @staticmethod
    def _rolling_mean(values: deque[float], window: int) -> float:
        """Return the mean of the most recent ``window`` observations."""
        if not values:
            return 0.0
        if len(values) <= window:
            return float(sum(values) / len(values))
        recent = list(values)[-window:]
        return float(sum(recent) / len(recent))

    @staticmethod
    def _safe_pct_change(current: float, previous: float) -> float:
        """Return percentage change while guarding against zero baselines."""
        if abs(previous) <= 1e-9:
            return 0.0
        return float(((current - previous) / previous) * 100.0)

    @staticmethod
    def _clamp_feature(value: float, lower: float = 0.0, upper: float = 100.0) -> float:
        """Bound a derived decision score to a stable range."""
        return float(max(lower, min(upper, value)))

    def _build_live_decision_metric(
        self,
        stats: Dict[str, float],
        gdp: float,
        current_gov_cash: float,
        fiscal_balance: float,
        mean_prices: Dict[str, float],
    ) -> Any:
        """Build a narrow tick-metric-like object for live decision context.

        This path is used when the warehouse is disabled. It reuses the
        already-computed server metrics and only adds a small firm scan for the
        labor and healthcare pressure fields that the decision layer needs.
        """
        open_vacancies = 0
        total_hires = 0
        total_layoffs = 0
        for firm in self.economy.firms:
            open_vacancies += max(0, int(getattr(firm, "planned_hires_count", 0)))
            total_hires += max(0, int(getattr(firm, "last_tick_actual_hires", 0)))
            total_layoffs += len(getattr(firm, "planned_layoffs_ids", []))
        healthcare_queue_depth = self._calculate_healthcare_queue_depth()

        return SimpleNamespace(
            tick=self.tick,
            gdp=float(gdp),
            unemployment_rate=float(stats.get("unemployment_rate", 0.0) * 100.0),
            mean_wage=float(stats.get("mean_wage", 0.0)),
            top10_wealth_share=float(stats.get("top10_wealth_share", 0.0) * 100.0),
            bottom50_wealth_share=float(stats.get("bottom50_wealth_share", 0.0) * 100.0),
            gini_coefficient=float(stats.get("gini_coefficient", 0.0)),
            gov_cash_balance=float(current_gov_cash),
            gov_profit=float(fiscal_balance),
            open_vacancies=int(open_vacancies),
            total_hires=int(total_hires),
            total_layoffs=int(total_layoffs),
            healthcare_queue_depth=int(healthcare_queue_depth),
            avg_food_price=float(mean_prices.get("Food", 0.0)),
            avg_housing_price=float(mean_prices.get("Housing", 0.0)),
            avg_services_price=float(mean_prices.get("Services", 0.0)),
        )

    def _record_live_decision_context(
        self,
        decision_feature: DecisionFeature,
        metric_like: Any,
        source: str,
    ) -> None:
        """Append a compact rolling decision-context row for future agents."""
        household_stats = self._warehouse_exact_household_stats or {}
        row = {
            "tick": int(self.tick),
            "source": str(source),
            "unemploymentRate": float(getattr(metric_like, "unemployment_rate", 0.0) or 0.0),
            "meanWage": float(getattr(metric_like, "mean_wage", 0.0) or 0.0),
            "meanUnemployedExpectedWage": float(household_stats.get("mean_unemployed_expected_wage", 0.0)),
            "gdp": float(getattr(metric_like, "gdp", 0.0) or 0.0),
            "govCashBalance": float(getattr(metric_like, "gov_cash_balance", 0.0) or 0.0),
            "govProfit": float(getattr(metric_like, "gov_profit", 0.0) or 0.0),
            "openVacancies": int(getattr(metric_like, "open_vacancies", 0) or 0),
            "totalHires": int(getattr(metric_like, "total_hires", 0) or 0),
            "totalLayoffs": int(getattr(metric_like, "total_layoffs", 0) or 0),
            "healthcareQueueDepth": int(getattr(metric_like, "healthcare_queue_depth", 0) or 0),
            "avgFoodPrice": float(getattr(metric_like, "avg_food_price", 0.0) or 0.0),
            "avgHousingPrice": float(getattr(metric_like, "avg_housing_price", 0.0) or 0.0),
            "avgServicesPrice": float(getattr(metric_like, "avg_services_price", 0.0) or 0.0),
            "unemploymentShortMa": float(decision_feature.unemployment_short_ma),
            "unemploymentLongMa": float(decision_feature.unemployment_long_ma),
            "inflationShortMa": float(decision_feature.inflation_short_ma),
            "hiringMomentum": float(decision_feature.hiring_momentum),
            "layoffMomentum": float(decision_feature.layoff_momentum),
            "vacancyFillRatio": float(decision_feature.vacancy_fill_ratio),
            "wagePressure": float(decision_feature.wage_pressure),
            "healthcarePressure": float(decision_feature.healthcare_pressure),
            "consumerDistressScore": float(decision_feature.consumer_distress_score),
            "fiscalStressScore": float(decision_feature.fiscal_stress_score),
            "inequalityPressureScore": float(decision_feature.inequality_pressure_score),
        }
        self.live_decision_context_history.append(row)
        self.latest_decision_context = row

    def get_live_decision_context(self, window: int = 20) -> Dict[str, Any]:
        """Return the most recent rolling decision context for live agents."""
        effective_window = max(1, min(int(window), self.decision_context_window_size))
        history = list(self.live_decision_context_history)[-effective_window:]
        latest = history[-1] if history else self.latest_decision_context
        return {
            "tick": int(self.tick),
            "windowSize": effective_window,
            "historyCount": len(history),
            "latest": latest,
            "history": history,
            "recentPolicyChanges": self.policy_changes[-5:],
        }

    def _build_decision_feature_row(self, tick_metric: Any) -> Optional[Any]:
        """Build one compact decision-context row for the current tick.

        The warehouse already stores raw facts. This helper converts those
        facts into a small, trend-aware feature set that a future policy agent
        or local LLM can consume without scanning raw tables. The features are
        computed from:

        - current exact tick aggregates
        - a tiny in-memory rolling window kept on the server
        - current labor and healthcare pressure state

        The live simulation does not query the warehouse back to compute these.
        """
        if (
            not self.economy
            or DecisionFeature is None
            or self.warehouse_run_id is None
            or tick_metric is None
        ):
            return None

        household_stats = self._warehouse_exact_household_stats or {}
        total_households = max(1.0, float(household_stats.get("total_households", 0.0)))

        basket_components = [
            float(getattr(tick_metric, "avg_food_price", 0.0) or 0.0),
            float(getattr(tick_metric, "avg_housing_price", 0.0) or 0.0),
            float(getattr(tick_metric, "avg_services_price", 0.0) or 0.0),
        ]
        nonzero_components = [value for value in basket_components if value > 0.0]
        price_basket = float(sum(nonzero_components) / len(nonzero_components)) if nonzero_components else 0.0

        hires_rate = float(getattr(tick_metric, "total_hires", 0) or 0) / total_households * 100.0
        layoffs_rate = float(getattr(tick_metric, "total_layoffs", 0) or 0) / total_households * 100.0

        windows = self.decision_feature_windows
        previous_price_basket = windows["price_basket"][-1] if windows["price_basket"] else price_basket
        inflation_point = self._safe_pct_change(price_basket, previous_price_basket)

        windows["unemployment_rate"].append(float(getattr(tick_metric, "unemployment_rate", 0.0) or 0.0))
        windows["price_basket"].append(price_basket)
        windows["inflation_rate"].append(inflation_point)
        windows["hires_rate"].append(hires_rate)
        windows["layoffs_rate"].append(layoffs_rate)

        unemployment_short_ma = self._rolling_mean(windows["unemployment_rate"], 5)
        unemployment_long_ma = self._rolling_mean(windows["unemployment_rate"], 20)
        inflation_short_ma = self._rolling_mean(windows["inflation_rate"], 5)

        hiring_short = self._rolling_mean(windows["hires_rate"], 5)
        hiring_long = self._rolling_mean(windows["hires_rate"], 20)
        layoff_short = self._rolling_mean(windows["layoffs_rate"], 5)
        layoff_long = self._rolling_mean(windows["layoffs_rate"], 20)

        vacancy_fill_ratio = 1.0
        open_vacancies = float(getattr(tick_metric, "open_vacancies", 0) or 0)
        if open_vacancies > 0.0:
            vacancy_fill_ratio = self._clamp_feature(
                float(getattr(tick_metric, "total_hires", 0) or 0) / open_vacancies,
                lower=0.0,
                upper=1.0,
            )

        min_wage_floor = float(getattr(self.economy.config.labor_market, "minimum_wage_floor", 1.0))
        mean_wage = float(getattr(tick_metric, "mean_wage", 0.0) or 0.0)
        mean_unemployed_expected_wage = float(household_stats.get("mean_unemployed_expected_wage", 0.0))
        wage_pressure_denominator = max(1.0, mean_wage, min_wage_floor)
        wage_pressure = ((mean_unemployed_expected_wage - mean_wage) / wage_pressure_denominator) * 100.0

        healthcare_staff = 0
        healthcare_queue_depth = int(getattr(tick_metric, "healthcare_queue_depth", 0) or 0)
        for firm in self.economy.firms:
            if (firm.good_category or "").lower() == "healthcare":
                healthcare_staff += max(0, int(getattr(firm, "medical_staff_count", len(getattr(firm, "employees", [])))))
        healthcare_pressure = float(healthcare_queue_depth / max(1, healthcare_staff))

        consumer_distress_score = self._clamp_feature(
            float(getattr(tick_metric, "unemployment_rate", 0.0) or 0.0) * 0.35
            + float(household_stats.get("cash_below_100_share", 0.0)) * 100.0 * 0.25
            + float(household_stats.get("health_below_50_share", 0.0)) * 100.0 * 0.20
            + float(household_stats.get("happiness_below_50_share", 0.0)) * 100.0 * 0.20
        )

        gdp = max(1.0, float(getattr(tick_metric, "gdp", 0.0) or 0.0))
        # Net of public debt (G1): with debt the bank lends the shortfall and cash sits near zero.
        public_debt = max(0.0, float(getattr(self.economy.government, "public_debt", 0.0) or 0.0))
        net_position = float(getattr(tick_metric, "gov_cash_balance", 0.0) or 0.0) - public_debt
        negative_cash_pct_gdp = max(0.0, -net_position) / gdp * 100.0
        negative_flow_pct_gdp = max(0.0, -float(getattr(tick_metric, "gov_profit", 0.0) or 0.0)) / gdp * 100.0
        fiscal_stress_score = self._clamp_feature(
            negative_cash_pct_gdp * 0.6 + negative_flow_pct_gdp * 0.4
        )

        top10_share = float(getattr(tick_metric, "top10_wealth_share", 0.0) or 0.0)
        bottom50_share = float(getattr(tick_metric, "bottom50_wealth_share", 0.0) or 0.0)
        inequality_pressure_score = self._clamp_feature(
            float(getattr(tick_metric, "gini_coefficient", 0.0) or 0.0) * 100.0 * 0.6
            + max(0.0, top10_share - bottom50_share) * 0.4
        )

        return DecisionFeature(
            run_id=self.warehouse_run_id,
            tick=self.tick,
            unemployment_short_ma=float(unemployment_short_ma),
            unemployment_long_ma=float(unemployment_long_ma),
            inflation_short_ma=float(inflation_short_ma),
            hiring_momentum=float(hiring_short - hiring_long),
            layoff_momentum=float(layoff_short - layoff_long),
            vacancy_fill_ratio=float(vacancy_fill_ratio),
            wage_pressure=float(wage_pressure),
            healthcare_pressure=float(healthcare_pressure),
            consumer_distress_score=float(consumer_distress_score),
            fiscal_stress_score=float(fiscal_stress_score),
            inequality_pressure_score=float(inequality_pressure_score),
        )

    @staticmethod
    def _dominant_driver(components: Dict[str, float], stable_label: str = "stable") -> str:
        """Return the highest-pressure label, falling back to a stable code."""
        if not components:
            return stable_label
        best_key = max(components, key=components.get)
        if components[best_key] <= 1e-9:
            return stable_label
        return str(best_key)

    def _build_tick_diagnostic_row(self, tick_metric: Any) -> Optional[Any]:
        """Build one compact per-tick diagnostics row for policy/debug use."""
        if (
            not self.economy
            or TickDiagnostic is None
            or self.warehouse_run_id is None
            or tick_metric is None
        ):
            return None

        household_stats = self._warehouse_exact_household_stats or {}
        labor_diag = getattr(self.economy, "last_labor_diagnostics", {}) or {}
        health_diag = getattr(self.economy, "last_health_diagnostics", {}) or {}
        firm_diag = getattr(self.economy, "last_firm_distress_diagnostics", {}) or {}
        housing_diag = getattr(self.economy, "last_housing_diagnostics", {}) or {}
        sector_shortages = getattr(self.economy, "last_sector_shortage_diagnostics", []) or []

        unemployment_rate = float(getattr(tick_metric, "unemployment_rate", 0.0) or 0.0)
        avg_health = float(getattr(tick_metric, "avg_health", 0.0) or 0.0)
        unemployment_change_pp = float(unemployment_rate - self._previous_unemployment_rate)
        avg_health_change_pp = float(avg_health - self._previous_avg_health)

        layoffs_count = int(getattr(tick_metric, "total_layoffs", 0) or 0)
        hires_count = int(getattr(tick_metric, "total_hires", 0) or 0)
        failed_hiring_firm_count = int(firm_diag.get("failed_hiring_firm_count", 0.0))
        failed_hiring_roles_count = int(firm_diag.get("failed_hiring_roles_count", 0.0))
        wage_mismatch_seeker_count = int(labor_diag.get("labor_seekers_wage_ineligible", 0.0))
        health_blocked_worker_count = int(labor_diag.get("labor_cannot_work", 0.0))
        inactive_work_capable_count = int(labor_diag.get("labor_unemployed_not_searching", 0.0))
        low_health_share = float(household_stats.get("health_below_50_share", 0.0) * 100.0)
        food_insecure_share = float(household_stats.get("food_insecure_share", 0.0) * 100.0)
        cash_stressed_share = float(household_stats.get("cash_below_100_share", 0.0) * 100.0)
        pending_healthcare_visits_total = int(household_stats.get("pending_healthcare_visits_total", 0))
        healthcare_queue_depth = int(getattr(tick_metric, "healthcare_queue_depth", 0) or 0)
        healthcare_completed_count = int(health_diag.get("healthcare_completed_count", 0.0))
        healthcare_denied_count = int(health_diag.get("healthcare_denied_count", 0.0))
        burn_mode_firm_count = int(firm_diag.get("burn_mode_firm_count", 0.0))
        survival_mode_firm_count = int(firm_diag.get("survival_mode_firm_count", 0.0))
        zero_cash_firm_count = int(firm_diag.get("zero_cash_firm_count", 0.0))
        weak_demand_firm_count = int(firm_diag.get("weak_demand_firm_count", 0.0))
        inventory_pressure_firm_count = int(firm_diag.get("inventory_pressure_firm_count", 0.0))
        bankruptcy_count = int(firm_diag.get("bankruptcy_count", 0.0))
        eviction_count = int(housing_diag.get("eviction_count", 0.0))
        housing_failure_count = int(housing_diag.get("housing_failure_count", 0.0))
        housing_unaffordable_count = int(housing_diag.get("housing_unaffordable_count", 0.0))
        housing_no_supply_count = int(housing_diag.get("housing_no_supply_count", 0.0))
        homeless_household_count = int(housing_diag.get("homeless_household_count", 0.0))
        shortage_active_sector_count = int(sum(1 for row in sector_shortages if bool(row.get("shortage_active", False))))

        unemployment_primary_driver = self._dominant_driver({
            "layoffs": float(layoffs_count),
            "failed_hiring": float(failed_hiring_roles_count),
            "wage_mismatch": float(wage_mismatch_seeker_count),
            "health_block": float(health_blocked_worker_count),
            "inactive_supply": float(inactive_work_capable_count),
        })
        health_primary_driver = self._dominant_driver({
            "food_shortfall": float(food_insecure_share),
            "healthcare_denial": float(healthcare_denied_count),
            "healthcare_queue": float(healthcare_queue_depth),
            "broad_distress": float(cash_stressed_share),
        })
        firm_distress_primary_driver = self._dominant_driver({
            "burn_mode": float(burn_mode_firm_count),
            "survival_mode": float(survival_mode_firm_count),
            "failed_hiring": float(failed_hiring_firm_count),
            "weak_demand": float(weak_demand_firm_count),
            "inventory_pressure": float(inventory_pressure_firm_count),
        })
        housing_primary_driver = self._dominant_driver({
            "unaffordable": float(housing_unaffordable_count),
            "no_supply": float(housing_no_supply_count),
            "eviction": float(eviction_count),
        })

        self._previous_unemployment_rate = unemployment_rate
        self._previous_avg_health = avg_health

        return TickDiagnostic(
            run_id=self.warehouse_run_id,
            tick=self.tick,
            unemployment_change_pp=float(unemployment_change_pp),
            unemployment_primary_driver=unemployment_primary_driver,
            layoffs_count=layoffs_count,
            hires_count=hires_count,
            failed_hiring_firm_count=failed_hiring_firm_count,
            failed_hiring_roles_count=failed_hiring_roles_count,
            wage_mismatch_seeker_count=wage_mismatch_seeker_count,
            health_blocked_worker_count=health_blocked_worker_count,
            inactive_work_capable_count=inactive_work_capable_count,
            avg_health_change_pp=float(avg_health_change_pp),
            health_primary_driver=health_primary_driver,
            low_health_share=float(low_health_share),
            food_insecure_share=float(food_insecure_share),
            cash_stressed_share=float(cash_stressed_share),
            pending_healthcare_visits_total=pending_healthcare_visits_total,
            healthcare_queue_depth=healthcare_queue_depth,
            healthcare_completed_count=healthcare_completed_count,
            healthcare_denied_count=healthcare_denied_count,
            firm_distress_primary_driver=firm_distress_primary_driver,
            burn_mode_firm_count=burn_mode_firm_count,
            survival_mode_firm_count=survival_mode_firm_count,
            zero_cash_firm_count=zero_cash_firm_count,
            weak_demand_firm_count=weak_demand_firm_count,
            inventory_pressure_firm_count=inventory_pressure_firm_count,
            bankruptcy_count=bankruptcy_count,
            housing_primary_driver=housing_primary_driver,
            eviction_count=eviction_count,
            housing_failure_count=housing_failure_count,
            housing_unaffordable_count=housing_unaffordable_count,
            housing_no_supply_count=housing_no_supply_count,
            homeless_household_count=homeless_household_count,
            shortage_active_sector_count=shortage_active_sector_count,
        )

    def _build_sector_shortage_diagnostic_rows(self) -> List[Any]:
        """Build compact per-sector shortage rows for the current tick."""
        if (
            not self.economy
            or SectorShortageDiagnostic is None
            or self.warehouse_run_id is None
        ):
            return []

        rows = getattr(self.economy, "last_sector_shortage_diagnostics", []) or []
        return [
            SectorShortageDiagnostic(
                run_id=self.warehouse_run_id,
                tick=self.tick,
                sector=str(row.get("sector", "Other")),
                shortage_active=bool(row.get("shortage_active", False)),
                shortage_severity=float(row.get("shortage_severity", 0.0) or 0.0),
                primary_driver=str(row.get("primary_driver", "stable")),
                mean_sell_through_rate=float(row.get("mean_sell_through_rate", 0.0) or 0.0),
                vacancy_pressure=float(row.get("vacancy_pressure", 0.0) or 0.0),
                inventory_pressure=float(row.get("inventory_pressure", 0.0) or 0.0),
                price_pressure=float(row.get("price_pressure", 0.0) or 0.0),
                queue_pressure=float(row.get("queue_pressure", 0.0) or 0.0),
                occupancy_pressure=float(row.get("occupancy_pressure", 0.0) or 0.0),
            )
            for row in rows
        ]

    def _buffer_regime_events(self) -> None:
        """Convert economy-emitted regime transition facts into warehouse rows."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
            or RegimeEvent is None
        ):
            return

        for idx, event in enumerate(getattr(self.economy, "last_regime_events", []) or []):
            payload = event.get("payload")
            self.regime_events_batch.append(
                RegimeEvent(
                    run_id=self.warehouse_run_id,
                    tick=int(event.get("tick", self.tick)),
                    event_type=str(event.get("event_type", "unknown")),
                    entity_type=str(event.get("entity_type", "unknown")),
                    entity_id=int(event["entity_id"]) if event.get("entity_id") is not None else None,
                    sector=str(event["sector"]) if event.get("sector") is not None else None,
                    reason_code=str(event["reason_code"]) if event.get("reason_code") is not None else None,
                    severity=float(event["severity"]) if event.get("severity") is not None else None,
                    metric_value=float(event["metric_value"]) if event.get("metric_value") is not None else None,
                    payload_json=json.dumps(payload, sort_keys=True) if payload is not None else None,
                    event_key=(
                        f"regime:{self.warehouse_run_id}:{int(event.get('tick', self.tick))}:"
                        f"{idx}:{event.get('event_type', 'unknown')}:{event.get('entity_type', 'unknown')}:"
                        f"{event.get('entity_id', 'none')}:{event.get('sector', 'none')}"
                    ),
                )
            )

    def _build_firm_snapshot_rows(self) -> List[Any]:
        """Build exact per-firm warehouse rows for the current tick.

        Firm snapshots are intentionally separate from aggregate metrics so the
        warehouse can store one analytical firm row per tick without coupling
        the schema to any frontend card or leaderboard shape.
        """
        if not self.economy or FirmSnapshot is None or self.warehouse_run_id is None:
            return []

        snapshot_rows = compute_firm_snapshot_rows(
            self.economy.firms,
            household_lookup=getattr(self.economy, "household_lookup", None),
        )
        return [
            FirmSnapshot(
                run_id=self.warehouse_run_id,
                tick=self.tick,
                firm_id=int(row["firm_id"]),
                firm_name=str(row["firm_name"]),
                sector=str(row["sector"]),
                is_baseline=bool(row["is_baseline"]),
                employee_count=int(row["employee_count"]),
                doctor_employee_count=int(row["doctor_employee_count"]),
                medical_employee_count=int(row["medical_employee_count"]),
                planned_hires_count=int(row["planned_hires_count"]),
                planned_layoffs_count=int(row["planned_layoffs_count"]),
                actual_hires_count=int(row["actual_hires_count"]),
                wage_offer=float(row["wage_offer"]),
                price=float(row["price"]),
                inventory_units=float(row["inventory_units"]),
                output_units=float(row["output_units"]),
                cash_balance=float(row["cash_balance"]),
                revenue=float(row["revenue"]),
                profit=float(row["profit"]),
                quality_level=float(row["quality_level"]),
                queue_depth=int(row["queue_depth"]),
                visits_completed=float(row["visits_completed"]),
                burn_mode=bool(row["burn_mode"]),
                zero_cash_streak=int(row["zero_cash_streak"]),
            )
            for row in snapshot_rows
        ]

    def _build_household_snapshot_rows(self) -> List[Any]:
        """Build sampled full-population household snapshot rows.

        This is the expensive household-state table, so the caller controls the
        cadence and should avoid invoking it every tick for large runs.
        """
        if not self.economy or HouseholdSnapshot is None or self.warehouse_run_id is None:
            return []

        snapshot_rows = compute_household_snapshot_rows(self.economy.households)
        return [
            HouseholdSnapshot(
                run_id=self.warehouse_run_id,
                tick=self.tick,
                household_id=int(row["household_id"]),
                state=str(row["state"]),
                medical_status=str(row["medical_status"]),
                employer_id=int(row["employer_id"]) if row["employer_id"] is not None else None,
                is_employed=bool(row["is_employed"]),
                can_work=bool(row["can_work"]),
                cash_balance=float(row["cash_balance"]),
                wage=float(row["wage"]),
                last_wage_income=float(row["last_wage_income"]),
                last_transfer_income=float(row["last_transfer_income"]),
                last_dividend_income=float(row["last_dividend_income"]),
                reservation_wage=float(row["reservation_wage"]),
                expected_wage=float(row["expected_wage"]),
                skill_level=float(row["skill_level"]),
                health=float(row["health"]),
                happiness=float(row["happiness"]),
                morale=float(row["morale"]),
                food_security=float(row["food_security"]),
                housing_security=bool(row["housing_security"]),
                unemployment_duration=int(row["unemployment_duration"]),
                pending_healthcare_visits=int(row["pending_healthcare_visits"]),
            )
            for row in snapshot_rows
        ]

    def _build_tracked_household_history_rows(self) -> List[Any]:
        """Build every-tick history rows for the small tracked-household subset."""
        if (
            not self.economy
            or TrackedHouseholdHistory is None
            or self.warehouse_run_id is None
            or not self.tracked_household_ids
        ):
            return []

        history_rows = compute_tracked_household_history_rows(
            self.economy.household_lookup,
            self.tracked_household_ids,
        )
        return [
            TrackedHouseholdHistory(
                run_id=self.warehouse_run_id,
                tick=self.tick,
                household_id=int(row["household_id"]),
                state=str(row["state"]),
                medical_status=str(row["medical_status"]),
                employer_id=int(row["employer_id"]) if row["employer_id"] is not None else None,
                is_employed=bool(row["is_employed"]),
                can_work=bool(row["can_work"]),
                cash_balance=float(row["cash_balance"]),
                wage=float(row["wage"]),
                expected_wage=float(row["expected_wage"]),
                reservation_wage=float(row["reservation_wage"]),
                health=float(row["health"]),
                happiness=float(row["happiness"]),
                morale=float(row["morale"]),
                skill_level=float(row["skill_level"]),
                unemployment_duration=int(row["unemployment_duration"]),
                pending_healthcare_visits=int(row["pending_healthcare_visits"]),
            )
            for row in history_rows
        ]

    def _snapshot_government_policy(self) -> Dict[str, float]:
        """Capture the current government policy surface for change detection."""
        if not self.economy:
            return {}

        gov = self.economy.government
        return {
            "wage_tax_rate": float(getattr(gov, "wage_tax_rate", 0.0)),
            "profit_tax_rate": float(getattr(gov, "profit_tax_rate", 0.0)),
            "unemployment_benefit_level": float(getattr(gov, "unemployment_benefit_level", 0.0)),
            "ubi_amount": float(getattr(gov, "ubi_amount", 0.0)),
            "wealth_tax_threshold": float(getattr(gov, "wealth_tax_threshold", 0.0)),
            "wealth_tax_rate": float(getattr(gov, "wealth_tax_rate", 0.0)),
            "target_inflation_rate": float(getattr(gov, "target_inflation_rate", 0.0)),
            "birth_rate": float(getattr(gov, "birth_rate", 0.0)),
        }

    def _treasury_flow_this_tick(self) -> Dict[str, float]:
        """Treasury figures for the dashboard frame, in $ (G1 public debt).

        ``fiscal_balance`` is the change in the treasury net position (cash
        minus public debt) since the last frame. Bank loans to the treasury
        raise cash and debt by the same amount and repayments lower both, so
        neither counts as revenue or spending; interest on the debt does count
        (it lowers cash). With no public debt this is the change in cash, as
        before. ``debt`` is public debt plus any negative cash the bank did
        not lend. Updates the stored net position. Financing flows remain in
        the economic metrics and LLM observations; there are no separate
        financing fields for the frozen classic dashboard.
        """
        gov = self.economy.government
        cash = float(gov.cash_balance)
        public_debt = max(0.0, float(getattr(gov, "public_debt", 0.0) or 0.0))
        net_position = cash - public_debt
        fiscal_balance = net_position - self.prev_gov_net_position
        self.prev_gov_net_position = net_position
        return {
            "fiscal_balance": fiscal_balance,
            "net_position": net_position,
            "debt": public_debt + max(0.0, -cash),
        }

    def _snapshot_government_levers(self) -> Dict[str, Any]:
        """Capture the discrete government lever surface for LLM policy changes."""
        if not self.economy:
            return {}

        gov = self.economy.government
        return {
            "wage_tax_rate": getattr(gov, "wage_tax_rate", 0.15),
            "profit_tax_rate": getattr(gov, "profit_tax_rate", 0.20),
            "investment_tax_rate": getattr(gov, "investment_tax_rate", 0.10),
            # Named only where it is charged; elsewhere the landlord pays the older property tax.
            **({"land_tax": gov.land_tax} if getattr(gov, "supports_land_tax", False) else {}),
            "benefit_level": getattr(gov, "benefit_level", "neutral"),
            "public_works": getattr(gov, "public_works_toggle", "off"),
            "surplus_distribution": getattr(gov, "surplus_distribution", "off"),
            "food_credit_policy": getattr(gov, "food_credit_policy", "off"),
            "food_credit_weekly_budget": getattr(gov, "food_credit_weekly_budget", 0.0),
            **({
                "food_price_ceiling": gov.food_price_ceiling,
                "public_grocer": copy.deepcopy(gov.public_grocer),
            } if getattr(self.economy, "payment_sequence", None) == "income_first" else {}),
            "minimum_wage_policy": getattr(gov, "minimum_wage_policy", "neutral"),
            "sector_subsidy_target": getattr(gov, "sector_subsidy_target", "none"),
            "sector_subsidy_level": int(getattr(gov, "sector_subsidy_level", 0)),
            "infrastructure_spending": getattr(gov, "infrastructure_spending", "none"),
            "technology_spending": getattr(gov, "technology_spending", "none"),
            "social_spending": getattr(gov, "social_spending", "medium"),
            "price_stabilization_target": getattr(gov, "price_stabilization_target", "none"),
            "price_stabilization_level": getattr(gov, "price_stabilization_level", "off"),
            "rent_stabilization_level": getattr(gov, "rent_stabilization_level", "off"),
            "bailout_policy": getattr(gov, "bailout_policy", "off"),
            "bailout_target": getattr(gov, "bailout_target", "none"),
            "bailout_budget": int(getattr(gov, "bailout_budget", 0)),
        }

    def _append_policy_change_ui_record(self, policy: str, value: Any, reason: str, action_id: Optional[str] = None) -> None:
        """Maintain the small recent-policy list used by the frontend and queue the record for the next tick's events."""
        change_record = {"tick": self.tick, "policy": policy, "value": value, "reason": reason, "actionId": action_id}
        self.pending_policy_events.append(change_record)
        self.policy_changes.insert(0, change_record)
        if len(self.policy_changes) > 5:
            self.policy_changes.pop()

    def record_government_change(self, name: str, value: Any, reason: str) -> None:
        """Only an enacted choice reaches the ordinary policy and event streams."""
        self._append_policy_change_ui_record(name, value, reason)
        self._buffer_policy_action(
            actor="government", action_type=name, payload={"value": value, "effective_week": self.tick + 1},
            reason_summary=reason,
        )

    async def close_government(self) -> None:
        government, self.governance = self.governance, None
        if government:
            await government.close()

    def _llm_status_payload(self) -> Dict[str, Any]:
        """Build the live LLM-government status block for the websocket payload."""
        latest = self.latest_government_decision or {}
        accepted = latest.get("decisions", latest.get("applied_changes", {})) or {}
        rejected = latest.get("rejected_changes", []) or []
        status = self.llm_status
        if not self.config.llm.enable_llm_government and status != "provider_unavailable":
            status = "disabled"
        elif self.llm_task is not None and not self.llm_task.done():
            status = "thinking"
        elif self.pending_llm_decision is not None:
            status = "ready"
        return {
            "enabled": bool(getattr(self.config.llm, "enable_llm_government", False)),
            "status": status,
            "provider": self.llm_provider_name,
            "model": self.llm_model_name or getattr(self.config.llm, "government_model", ""),
            "snapshotTick": self.llm_snapshot_tick,
            "appliedTick": self.llm_applied_tick,
            "latestDecision": latest,
            "lastError": self.llm_last_error,
            "acceptedChangeCount": len(accepted),
            "rejectedChangeCount": len(rejected),
        }

    async def _ensure_llm_government(self) -> bool:
        """Lazily initialize the provider and government agent."""
        if not self.config.llm.enable_llm_government:
            self.llm_status = "disabled"
            return False
        if self.llm_government is not None:
            if self.llm_status not in {"thinking", "ready", "applying"}:
                self.llm_status = "ready"
            return True
        if create_provider is None or LLMGovernmentAdvisor is None:
            self.llm_status = "provider_unavailable"
            self.llm_last_error = f"LLM government unavailable: {_LLM_IMPORT_ERROR}"
            self.config.llm.enable_llm_government = False
            logger.warning(self.llm_last_error)
            return False

        try:
            self.llm_provider = await create_provider(self.config.llm)
            self.llm_government = LLMGovernmentAdvisor(self.llm_provider, self.config.llm)
            if self.economy is not None:
                self.economy.llm_government = self.llm_government
            self.llm_provider_name = str(getattr(self.llm_provider, "name", "unknown"))
            self.llm_model_name = str(getattr(self.config.llm, "government_model", ""))
            self.llm_status = "ready"
            self.llm_last_error = None
            logger.info("Initialized LLM government (%s).", self.llm_provider_name)
            return True
        except Exception as exc:
            # Usually an unreachable provider, which is expected; one line, no traceback.
            logger.error("Failed to initialize LLM government session=%s: %s", self.session_id, exc)
            self.llm_provider = None
            self.llm_government = None
            self.llm_status = "provider_unavailable"
            self.llm_last_error = str(exc)
            self.config.llm.enable_llm_government = False
            if self.economy is not None:
                self.economy.llm_government = None
            return False

    def _copy_economy_for_llm(self):
        """Return a frozen economy snapshot for background LLM reasoning."""
        if self.economy is None:
            return None
        live_advisor = getattr(self.economy, "llm_government", None)
        self.economy.llm_government = None
        try:
            snapshot = copy.deepcopy(self.economy)
        finally:
            self.economy.llm_government = live_advisor
        snapshot.llm_government = None
        return snapshot

    async def _run_llm_government_snapshot(self, economy_snapshot: Any, snapshot_tick: int) -> Dict[str, Any]:
        """Run one LLM policy decision against an isolated economy snapshot."""
        if self.llm_government is None:
            raise RuntimeError("LLM government is not initialized")
        result = await self.llm_government.decide(economy_snapshot)
        result["snapshotTick"] = int(snapshot_tick)
        result["model"] = getattr(self.config.llm, "government_model", "")
        result["philosophy"] = getattr(self.config.llm, "government_philosophy", "")
        result["provider"] = result.get("provider") or getattr(self.llm_provider, "name", "unknown")
        return result

    async def _schedule_llm_government_if_due(self) -> None:
        """Start a background LLM government call at due ticks without blocking the tick loop."""
        if not self.economy or not self.economy.should_run_llm_government():
            return
        if self.llm_task is not None and not self.llm_task.done():
            return
        if self.pending_llm_decision is not None:
            return
        if not await self._ensure_llm_government():
            return

        snapshot_tick = int(self.economy.current_tick)
        economy_snapshot = self._copy_economy_for_llm()
        if economy_snapshot is None:
            return

        self.llm_snapshot_tick = snapshot_tick
        self.llm_task_started_at = time.perf_counter()
        self.llm_status = "thinking"
        self.llm_task = asyncio.create_task(
            self._run_llm_government_snapshot(economy_snapshot, snapshot_tick)
        )

    def _collect_llm_task_result(self) -> None:
        """Move a completed background LLM result into the pending apply slot."""
        if self.llm_task is None or not self.llm_task.done():
            return
        task = self.llm_task
        self.llm_task = None
        try:
            self.pending_llm_decision = task.result()
            self.llm_status = "ready"
            self.llm_last_error = None
        except asyncio.CancelledError:
            self.llm_status = "disabled" if not self.config.llm.enable_llm_government else "ready"
        except Exception as exc:
            logger.exception("LLM government task failed session=%s tick=%s", self.session_id, self.tick)
            self.llm_status = "error"
            self.llm_last_error = str(exc)
            self.pending_llm_decision = {
                "snapshotTick": self.llm_snapshot_tick,
                "appliedTick": None,
                "status": "error",
                "provider": self.llm_provider_name or "unknown",
                "model": self.llm_model_name or getattr(self.config.llm, "government_model", ""),
                "decisions": {},
                "accepted_llm_changes": {},
                "rejected_changes": [],
                "rationale": f"LLM government task failed: {exc}",
                "reasoning": f"LLM government task failed: {exc}",
                "decision_summary": f"LLM government task failed: {exc}",
                "parse_ok": False,
                "elapsed_ms": (
                    (time.perf_counter() - self.llm_task_started_at) * 1000.0
                    if self.llm_task_started_at is not None
                    else 0.0
                ),
                "error": str(exc),
            }

    def _apply_llm_decision_at_boundary(self) -> None:
        """Apply one completed LLM decision before the next economy step."""
        if not self.economy or self.pending_llm_decision is None:
            return

        result = dict(self.pending_llm_decision)
        self.pending_llm_decision = None
        if not self.config.llm.enable_llm_government:
            self.llm_status = "disabled"
            return

        self.llm_status = "applying"
        lever_before = self._snapshot_government_levers()
        requested_decisions = dict(result.get("decisions", {}) or {})
        applied_decisions: Dict[str, Any] = {}
        live_rejections = list(result.get("rejected_changes", []) or [])

        for lever, value in requested_decisions.items():
            try:
                self.economy.government.set_lever(lever, value)
                applied_decisions[lever] = value
            except Exception as exc:
                live_rejections.append(
                    {
                        "lever": lever,
                        "value": value,
                        "reason": f"live_apply_failed: {exc}",
                    }
                )

        try:
            self.economy.government.begin_decision_cycle()
        except Exception as exc:
            live_rejections.append({"lever": "decision_cycle", "value": None, "reason": str(exc)})

        lever_after = self._snapshot_government_levers()
        applied_tick = int(self.tick)
        result["tick"] = applied_tick
        result["appliedTick"] = applied_tick
        result["status"] = "applied" if applied_decisions else ("error" if result.get("error") else "no_change")
        result["decisions"] = applied_decisions
        result["applied_changes"] = applied_decisions
        result["rejected_changes"] = live_rejections
        result["current_policy_after"] = lever_after
        result["accepted_count"] = len(applied_decisions)
        result["rejected_count"] = len(live_rejections)

        self.latest_government_decision = result
        self.economy.record_llm_government_decision(result)
        self._buffer_llm_government_decision(result)

        rationale = str(result.get("rationale") or result.get("reasoning", ""))
        evidence = list(result.get("evidence", []) or [])
        evidence_audit = list(result.get("evidence_audit", []) or [])
        decision_summary = str(result.get("decision_summary", ""))
        provider_name = str(result.get("provider", "unknown"))
        elapsed_ms = float(result.get("elapsed_ms", 0.0) or 0.0)
        for lever, after_value in applied_decisions.items():
            before_value = lever_before.get(lever)
            reason = f"LLM government set {lever} from {before_value} to {after_value}. {rationale}"
            self._append_policy_change_ui_record(lever, after_value, reason)
            self._buffer_policy_action(
                actor="government_llm",
                action_type=str(lever),
                payload={
                    "value": after_value,
                    "before": before_value,
                    "after": lever_after.get(lever, after_value),
                    "model": getattr(self.config.llm, "government_model", ""),
                    "provider": provider_name,
                    "elapsed_ms": elapsed_ms,
                    "parse_ok": bool(result.get("parse_ok", False)),
                    "snapshot_tick": result.get("snapshotTick"),
                    "applied_tick": applied_tick,
                    "rationale": rationale,
                    "reasoning": rationale,
                    "evidence": evidence,
                    "evidence_audit": evidence_audit,
                    "decision_summary": decision_summary,
                },
                reason_summary=rationale,
            )
        self.llm_applied_tick = applied_tick
        self.llm_status = "ready"

    async def _run_llm_government_if_due(self) -> Optional[Dict[str, Any]]:
        """Compatibility wrapper that schedules, collects, and applies without blocking."""
        await self._schedule_llm_government_if_due()
        self._collect_llm_task_result()
        self._apply_llm_decision_at_boundary()
        return self.latest_government_decision

    def _buffer_policy_action(self, actor: str, action_type: str, payload: Dict[str, Any], reason_summary: str) -> None:
        """Append one policy action to the warehouse batch."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
            or PolicyAction is None
        ):
            return

        self.policy_actions_batch.append(
            PolicyAction(
                run_id=self.warehouse_run_id,
                tick=int(self.tick),
                actor=str(actor),
                action_type=str(action_type),
                payload_json=json.dumps(payload, sort_keys=True),
                reason_summary=str(reason_summary),
                event_key=(
                    f"policy:{self.warehouse_run_id}:{int(self.tick)}:"
                    f"{len(self.policy_actions_batch)}:{actor}:{action_type}"
                ),
            )
        )

    def _buffer_llm_government_decision(self, decision: Dict[str, Any]) -> None:
        """Append one full LLM government decision to the warehouse batch."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
            or LLMGovernmentDecision is None
        ):
            return

        snapshot_tick = int(decision.get("snapshotTick", decision.get("tick", self.tick)) or self.tick)
        applied_tick_raw = decision.get("appliedTick", decision.get("tick"))
        applied_tick = int(applied_tick_raw) if applied_tick_raw is not None else None
        raw_response = decision.get("llm_response")
        raw_response_json = json.dumps({"response": raw_response}, sort_keys=True, default=str)
        normalized_response_json = json.dumps(decision, sort_keys=True, default=str)
        accepted = dict(decision.get("decisions", decision.get("applied_changes", {})) or {})
        rejected = list(decision.get("rejected_changes", []) or [])
        event_key = (
            f"llm-gov:{self.warehouse_run_id}:{snapshot_tick}:"
            f"{applied_tick if applied_tick is not None else 'pending'}:{len(self.llm_decisions_batch)}"
        )
        self.llm_decisions_batch.append(
            LLMGovernmentDecision(
                run_id=self.warehouse_run_id,
                snapshot_tick=snapshot_tick,
                applied_tick=applied_tick,
                status=str(decision.get("status", "applied" if accepted else "no_change")),
                provider=str(decision.get("provider", self.llm_provider_name or "unknown")),
                model=str(decision.get("model", self.llm_model_name or getattr(self.config.llm, "government_model", ""))),
                raw_response_json=raw_response_json,
                normalized_response_json=normalized_response_json,
                accepted_changes_json=json.dumps(accepted, sort_keys=True, default=str),
                rejected_changes_json=json.dumps(rejected, sort_keys=True, default=str),
                rationale=str(decision.get("rationale", decision.get("reasoning", ""))),
                evidence_audit_json=json.dumps(decision.get("evidence_audit", []), sort_keys=True, default=str),
                elapsed_ms=float(decision.get("elapsed_ms", 0.0) or 0.0),
                error_message=str(decision.get("error", "")) or None,
                event_key=event_key,
            )
        )

    def _record_automatic_policy_changes(
        self,
        policy_before: Dict[str, float],
        policy_after: Dict[str, float],
    ) -> None:
        """Persist government auto-adjustments when policy values change."""
        tolerance = 1e-9
        for field_name, before_value in policy_before.items():
            after_value = float(policy_after.get(field_name, before_value))
            if abs(after_value - before_value) <= tolerance:
                continue

            reason = (
                f"Automatic government adjustment changed {field_name} "
                f"from {before_value:.6f} to {after_value:.6f}"
            )
            self._append_policy_change_ui_record(field_name, after_value, reason)
            self._buffer_policy_action(
                actor="government_auto",
                action_type=field_name,
                payload={"before": before_value, "after": after_value},
                reason_summary=reason,
            )

    def _buffer_simulation_events(self) -> None:
        """Convert economy-emitted event facts into warehouse rows."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
        ):
            return

        if LaborEvent is not None:
            for idx, event in enumerate(getattr(self.economy, "last_labor_events", []) or []):
                self.labor_events_batch.append(
                    LaborEvent(
                        run_id=self.warehouse_run_id,
                        tick=int(event.get("tick", self.tick)),
                        household_id=int(event["household_id"]),
                        firm_id=int(event["firm_id"]),
                        event_type=str(event["event_type"]),
                        actual_wage=float(event["actual_wage"]) if event.get("actual_wage") is not None else None,
                        wage_offer=float(event["wage_offer"]) if event.get("wage_offer") is not None else None,
                        reservation_wage=float(event["reservation_wage"]) if event.get("reservation_wage") is not None else None,
                        skill_level=float(event["skill_level"]) if event.get("skill_level") is not None else None,
                        event_key=(
                            f"labor:{self.warehouse_run_id}:{int(event.get('tick', self.tick))}:"
                            f"{idx}:{event['household_id']}:{event['firm_id']}:{event['event_type']}"
                        ),
                    )
                )

        if HealthcareEvent is not None:
            for idx, event in enumerate(getattr(self.economy, "last_healthcare_events", []) or []):
                self.healthcare_events_batch.append(
                    HealthcareEvent(
                        run_id=self.warehouse_run_id,
                        tick=int(event.get("tick", self.tick)),
                        household_id=int(event["household_id"]),
                        firm_id=int(event["firm_id"]),
                        event_type=str(event["event_type"]),
                        queue_wait_ticks=int(event["queue_wait_ticks"]) if event.get("queue_wait_ticks") is not None else None,
                        visit_price=float(event["visit_price"]) if event.get("visit_price") is not None else None,
                        household_cost=float(event["household_cost"]) if event.get("household_cost") is not None else None,
                        government_cost=float(event["government_cost"]) if event.get("government_cost") is not None else None,
                        health_before=float(event["health_before"]) if event.get("health_before") is not None else None,
                        health_after=float(event["health_after"]) if event.get("health_after") is not None else None,
                        event_key=(
                            f"healthcare:{self.warehouse_run_id}:{int(event.get('tick', self.tick))}:"
                            f"{idx}:{event['household_id']}:{event['firm_id']}:{event['event_type']}"
                        ),
                    )
                )

        self._buffer_regime_events()

    def _collect_final_metrics(self) -> Dict[str, float]:
        """Collect final aggregate values for run status update."""
        if not self.economy:
            return {}

        with use_config(self.config):  # called outside the run loop, which holds the session's settings
            econ_metrics = self.economy.get_economic_metrics()
            stats = compute_household_stats(self.economy.households)
        final_gdp = sum(self.economy.last_tick_revenue.values())
        return {
            "gdp": float(final_gdp),
            "unemployment_rate": float(stats.get("unemployment_rate", 0.0) * 100.0),
            "gini_coefficient": float(econ_metrics.get("gini_coefficient", 0.0)),
            "avg_happiness": float(stats.get("mean_happiness", 0.0) * 100.0),
            "avg_health": float(stats.get("mean_health", 0.0) * 100.0),
            "gov_cash_balance": float(self.economy.government.cash_balance),
        }

    def _close_warehouse_run(self, status: str):
        """Finalize active run and clear in-memory buffering state."""
        if (
            not self.enable_warehouse
            or self.warehouse_manager is None
            or self.warehouse_run_id is None
        ):
            return
        if self.run_finalized and status in {"stopped", "failed"}:
            status = "completed"  # FINISH already happened; a later disconnect or crash must not downgrade the run

        flush_ok = self._flush_warehouse_batches()
        effective_status = status if flush_ok else "failed"
        analysis_ready = bool(flush_ok and status == "completed")
        termination_reason = status if flush_ok else "warehouse_flush_failed"

        try:
            self.warehouse_manager.update_run_status(
                self.warehouse_run_id,
                status=effective_status,
                total_ticks=self.tick,
                final_metrics=self._collect_final_metrics(),
                last_fully_persisted_tick=self.last_fully_persisted_tick,
                analysis_ready=analysis_ready,
                termination_reason=termination_reason,
            )
            logger.info("Closed warehouse run %s (%s)", self.warehouse_run_id, effective_status)
        except Exception as exc:
            logger.exception("Failed to close warehouse run %s: %s", self.warehouse_run_id, exc)
        finally:
            self.warehouse_run_id = None
            self.tick_metrics_batch = []
            self.sector_tick_metrics_batch = []
            self.decision_features_batch = []
            self.tick_diagnostics_batch = []
            self.sector_shortage_diagnostics_batch = []
            self.firm_snapshots_batch = []
            self.household_snapshots_batch = []
            self.tracked_household_history_batch = []
            self.labor_events_batch = []
            self.healthcare_events_batch = []
            self.policy_actions_batch = []
            self.regime_events_batch = []
            self.last_fully_persisted_tick = 0
            self._previous_unemployment_rate = 0.0
            self._previous_avg_health = 0.0

    def _finalize_warehouse_run(self) -> bool:
        """Mark the active run completed and analysis-ready, keeping warehouse_run_id for EXTEND."""
        if not self.enable_warehouse or self.warehouse_manager is None or self.warehouse_run_id is None:
            return False
        flush_ok = self._flush_warehouse_batches()
        try:
            self.warehouse_manager.update_run_status(
                self.warehouse_run_id,
                status="completed" if flush_ok else "failed",
                total_ticks=self.tick,
                final_metrics=self._collect_final_metrics(),
                last_fully_persisted_tick=self.last_fully_persisted_tick,
                analysis_ready=bool(flush_ok),
                termination_reason="completed" if flush_ok else "warehouse_flush_failed",
            )
        except Exception as exc:
            logger.exception("Failed to finalize warehouse run %s: %s", self.warehouse_run_id, exc)
            return False
        self.run_finalized = bool(flush_ok)
        return bool(flush_ok)

    def _reopen_warehouse_run(self) -> bool:
        """Return a finalized run to running before the loop resumes; False if it stays finished."""
        if not self.run_finalized:
            return True
        if self.warehouse_manager is None or self.warehouse_run_id is None:
            self.run_finalized = False
            return True
        reopen_run = getattr(self.warehouse_manager, "reopen_run", None)
        if reopen_run is None:
            logger.error("Warehouse backend %s cannot reopen runs", type(self.warehouse_manager).__name__)
            return False
        try:
            reopen_run(self.warehouse_run_id)
        except Exception as exc:
            logger.exception("Failed to reopen warehouse run %s: %s", self.warehouse_run_id, exc)
            return False
        self.run_finalized = False
        return True

    async def finish(self) -> tuple[List[Dict[str, Any]], Dict[str, Any]]:
        """Stop the loop, apply queued CONFIG, finalize the warehouse run, keep the session alive for reading.

        Returns the drained CONFIG_APPLIED receipts (to send first) and the FINISHED message.
        Raises ``RuntimeError`` without draining or finalizing if the loop cannot be stopped.
        """
        if not self.economy:
            raise ValueError("no active simulation; send SETUP first")
        if not await self.halt_background_loop():
            raise RuntimeError("simulation loop did not stop within the timeout")
        if self.governance:
            with use_config(self.config):
                await self.governance.finish(self.tick)
            # A later extension starts at the acknowledged stop, including
            # an early finish. Never silently restore unused paid reviews.
            self.horizon_tick = self.tick
        receipts = await self.drain_pending_config_updates()
        self.run_finished = True  # whatever the warehouse outcome below
        analysis_ready = self._finalize_warehouse_run()
        finished = {
            "type": "FINISHED",
            "tick": self.tick,
            **({"horizonTick": self.horizon_tick} if self.governance else {}),
            "analysisReady": analysis_ready,
            "runId": self.warehouse_run_id,
            "drained": len(receipts),
        }
        return receipts, finished

    def extend(self, ticks: int) -> Dict[str, Any]:
        """Raise the horizon by *ticks*, reopen a finalized run, and resume the loop."""
        if not self.economy:
            raise ValueError("no active simulation; send SETUP first")
        if isinstance(ticks, bool) or not isinstance(ticks, int) or ticks < 1 or ticks > 5_200:
            raise ValueError("EXTEND ticks must be between 1 and 5200")
        if self.governance and self.tick < self.horizon_tick:
            raise ValueError("finish this comparison before adding more time")
        if not self._reopen_warehouse_run():
            raise ValueError("could not reopen the finished warehouse run")
        self.run_finished = False
        base = self.horizon_tick if self.horizon_tick is not None else self.tick
        self.horizon_tick = base + ticks
        self.horizon_notified = False
        resumed = False
        if self.active_websocket is not None:
            self.start_background_loop()
            resumed = True
        return {"type": "EXTENDED", "horizonTick": self.horizon_tick, "tick": self.tick, "resumed": resumed}

    @staticmethod
    def _household_id(value: Any) -> int:
        """Accept an int, or a finite float with no fractional part; reject bools, strings and the rest."""
        try:
            if isinstance(value, bool):
                raise ValueError
            if isinstance(value, int):
                return value
            if isinstance(value, float) and math.isfinite(value) and value.is_integer():
                return int(value)
            raise ValueError
        except (OverflowError, ValueError):
            raise ValueError("householdId must be an integer") from None

    def track(self, action: str, household_id: Optional[int]) -> Dict[str, Any]:
        """Pin, unpin, follow or reshuffle the household sample. Never touches the session RNG."""
        if not self.economy:
            raise ValueError("no active simulation; send SETUP first")
        action = str(action or "").lower()
        tracked = list(self.tracked_household_ids)
        previous = set(tracked)
        if action in {"pin", "unpin", "follow"}:
            if household_id is None:
                raise ValueError(f"TRACK {action} needs householdId")
            household_id = self._household_id(household_id)
            if household_id not in self.economy.household_lookup:
                raise ValueError(f"household {household_id} does not exist")
        if action == "pin":
            if household_id not in tracked:
                raise ValueError(f"household {household_id} is not in the sample; follow it first")
            if household_id not in self.pinned_household_ids:
                if len(self.pinned_household_ids) >= self.MAX_PINNED_HOUSEHOLDS:
                    raise ValueError(f"at most {self.MAX_PINNED_HOUSEHOLDS} households can be pinned")
                self.pinned_household_ids.append(household_id)
        elif action == "unpin":
            if household_id in self.pinned_household_ids:
                self.pinned_household_ids.remove(household_id)
        elif action == "follow":
            if household_id not in tracked:
                if len(tracked) >= self.tracked_household_count:
                    evictable = [hid for hid in tracked if hid not in self.pinned_household_ids]
                    if not evictable:
                        raise ValueError("every tracked household is pinned; unpin one first")
                    evicted = evictable[0]
                    tracked.remove(evicted)
                    self.subject_histories.pop(evicted, None)
                tracked.append(household_id)
                self.subject_histories[household_id] = self._new_subject_history()
        elif action == "reshuffle":
            keep = [hid for hid in tracked if hid in self.pinned_household_ids]
            candidates = [h for h in self.economy.households if h.household_id not in keep]
            need = max(0, min(self.tracked_household_count, len(self.economy.households)) - len(keep))
            fresh = [h.household_id for h in self._sample_rng.sample(candidates, min(need, len(candidates)))]
            for hid in tracked:
                if hid not in keep:
                    self.subject_histories.pop(hid, None)
            tracked = keep + fresh
            for hid in fresh:
                self.subject_histories[hid] = self._new_subject_history()
        else:
            raise ValueError(f"unknown TRACK action {action!r}")
        self.tracked_household_ids = tracked
        # Traits of households new to the sample; pin and unpin add none, so theirs is {}.
        profiles = self._tracked_profiles([hid for hid in tracked if hid not in previous])
        return {"type": "TRACKED", "tracked": list(tracked), "pinned": list(self.pinned_household_ids), "tick": self.tick,
                "profiles": profiles}

    def initialize(self, config: Dict[str, Any] = None):
        """Initialize this session under its owned config and RNG context."""
        with use_config(self.config), self._random_scope():
            return self._initialize_scoped(config)

    def _initialize_scoped(self, config: Dict[str, Any] = None):
        """Create a fresh economy and prepare all tracking state.

        Validates *config* through the ``SetupConfig`` Pydantic model,
        builds the economy via ``create_large_economy``, applies any
        stabiliser or tax-rate overrides, selects random households and
        one firm per category for frontend tracking, and opens an
        optional warehouse run for persistence.

        Args:
            config: Raw setup dict from the WebSocket ``setup`` message.
                    Validated keys: ``num_households``, ``num_firms``,
                    ``disable_stabilizers``, ``disabled_agents``,
                    ``wage_tax``, ``profit_tax``.
        """
        if config is None:
            config = {}

        self.stop_background_loop(cancel=True)

        # SETUP replaces the run. A SETUP that fails at any point leaves nothing
        # runnable behind, so START cannot resume an unreserved economy. The old
        # warehouse run is finalized first, while its economy still exists.
        self._close_warehouse_run("stopped")
        self.economy = None
        self.experiment_registry.release(self.session_id)
        self.experiment_id = None
        self.arm_label = None

        config = dict(config)
        legacy_taxes = {}
        if "wage_tax" in config:
            legacy_taxes["wage_tax_rate"] = config["wage_tax"]
        if "profit_tax" in config:
            legacy_taxes["profit_tax_rate"] = config["profit_tax"]
        config["initial_policy"] = {**legacy_taxes, **dict(config.get("initial_policy") or {})}
        validated = SetupConfig(**config)
        num_households = validated.num_households
        num_firms = validated.num_firms
        seed = int(validated.seed if validated.seed is not None else getattr(self.config, "random_seed", 0))
        self.arm_count = int(validated.arm_count)
        if validated.experiment_id is not None:
            self.experiment_registry.reserve(
                experiment_id=validated.experiment_id,
                arm_label=validated.arm_label,
                arm_count=self.arm_count,
                households=num_households,
                session_id=self.session_id,
                owner=validated.experiment_owner,
                world_key=validated.world_key(seed),
            )
            self.experiment_id = validated.experiment_id
            self.arm_label = validated.arm_label
        try:
            self._initialize_economy(validated, config, num_households, num_firms, seed)
        except Exception:
            self.experiment_registry.release(self.session_id)
            self.experiment_id = None
            self.arm_label = None
            self.economy = None
            raise

    @classmethod
    def _profile_defaults(cls, validated: "SetupConfig") -> tuple[Optional[int], int]:
        """Return the horizon and sample size for a SETUP: explicit values win, else the profile's defaults.

        Lean defaults to a 260-tick horizon and 40 households; legacy keeps the pre-frame-2 behaviour,
        no horizon (the loop runs until STOP) and 12 households.
        """
        lean = validated.frame_profile == "lean"
        horizon = validated.horizon_ticks
        if horizon is None and lean:
            horizon = cls.LEAN_HORIZON_TICKS
        tracked = validated.tracked_households
        if tracked is None:
            tracked = cls.LEAN_TRACKED_HOUSEHOLDS if lean else cls.LEGACY_TRACKED_HOUSEHOLDS
        return (int(horizon) if horizon is not None else None), int(tracked)

    def _initialize_economy(self, validated: "SetupConfig", config: Dict[str, Any], num_households: int, num_firms: int, seed: int):
        """Build the economy and tracking state for a validated SETUP."""
        # Session-owned settings must be in scope before the factory constructs
        # Economy; omitted API setup keeps the library's legacy default.
        for payment_field in (name for name in SetupConfig.model_fields if name.startswith("payment_")):
            setattr(self.config, payment_field, getattr(validated, payment_field))
        self.frame_profile = validated.frame_profile
        horizon_ticks, tracked_households = self._profile_defaults(validated)
        self.setup_config = validated.model_dump()
        self.setup_config["seed"] = seed
        if not validated.people_every:
            del self.setup_config["people_every"]  # off: SETUP_COMPLETE keeps the keys it always had
        # Echo the values in force, so an omitted horizon or sample size reports the profile default.
        self.setup_config["horizon_ticks"] = horizon_ticks
        self.setup_config["tracked_households"] = tracked_households
        self.horizon_tick = horizon_ticks
        self.horizon_notified = False
        self.run_finalized = False
        self.run_finished = False
        self.setup_config["experiment"] = (
            {
                "id": validated.experiment_id,
                "armLabel": validated.arm_label,
                "armCount": self.arm_count,
                "householdCap": self.experiment_registry.per_arm_cap(self.arm_count),
            }
            if validated.experiment_id is not None
            else None
        )
        for opening_rate in ("wage_tax", "profit_tax"):
            if opening_rate in config:
                self.setup_config[opening_rate] = config[opening_rate]
        self.config.random_seed = seed
        if validated.enable_llm_government is not None:
            self.config.llm.enable_llm_government = bool(validated.enable_llm_government)
        self._reset_random_state(seed)
        random.setstate(self._python_random_state)
        np.random.set_state(self._numpy_random_state)

        logger.info(f"Initializing economy with {num_households} households and {num_firms} firms/cat...")
        # Same construction the evidence-panel worker uses. Seeding above is what
        # the session scope restores; the helper seeds again and then builds.
        self.economy, stabilizer_flags = build_economy_from_setup(validated, seed, factory=create_large_economy)
        self.stabilizer_state = self._build_stabilizer_state_dict(*stabilizer_flags)
        self.setup_config["applied_policy"] = self._snapshot_government_levers()
        self.pending_config_updates = []
        self.policy_changes = []
        self.pending_policy_events = []
            
        self.tick = 0
        self.logs = []
        self.gdp_history = [] 
        self.unemployment_history = []
        self.wage_history = []
        self.median_wage_history = []
        self.happiness_history = []
        self.health_history = []
        self.gov_debt_history = []
        self.gov_profit_history = []
        self.firm_count_history = []
        self.net_worth_history = []
        self.gini_history = []
        self.top10_share_history = []
        self.bottom50_share_history = []
        
        # Consolidated histories
        self.price_history = {"food": [], "housing": [], "services": [], "healthcare": []}
        self.supply_history = {"food": [], "housing": [], "services": [], "healthcare": []}
        self.cached_stats = None
        self.cached_firm_stats = None
        self.cached_econ_metrics = None
        self.cached_mean_prices = None
        self.cached_supplies = None
        self.cached_total_net_worth = None
        self.last_frame_bytes = 0
        self.last_serialize_ms = 0.0
        if self.llm_task is not None and not self.llm_task.done():
            self.llm_task.cancel()
        self.llm_task = None
        self.pending_llm_decision = None
        self.llm_status = "ready" if bool(getattr(self.config.llm, "enable_llm_government", False)) else "disabled"
        self.llm_snapshot_tick = None
        self.llm_applied_tick = None
        self.llm_last_error = None
        self.llm_task_started_at = None
        self.llm_provider_name = None
        self.llm_model_name = None
        if self.llm_provider is not None and hasattr(self.llm_provider, "close"):
            try:
                asyncio.get_running_loop().create_task(self.llm_provider.close())
            except RuntimeError:
                pass
        self.llm_provider = None
        self.llm_government = None
        self.latest_government_decision = None
        for window in self.decision_feature_windows.values():
            window.clear()
        self.live_decision_context_history.clear()
        self.latest_decision_context = None
        self._warehouse_exact_household_stats = None
        self.last_fully_persisted_tick = 0
        if self.economy is not None:
            self.economy.llm_government = None
            self.economy.last_llm_government_decision = None

        self.people = (
            PeopleStream(validated.people_every, self.economy.households, self.economy.warmup_ticks)
            if validated.people_every else None
        )

        # Household sample: its own RNG so browsing never touches the simulation stream.
        self.tracked_household_count = tracked_households
        self.pinned_household_ids = []
        self._sample_rng = random.Random(seed ^ self.SAMPLE_RNG_SALT)
        if self.economy.households:
            count = min(self.tracked_household_count, len(self.economy.households))
            self.tracked_household_ids = [h.household_id for h in self._sample_rng.sample(self.economy.households, count)]
        else:
            self.tracked_household_ids = []
        self.subject_histories = {hid: self._new_subject_history() for hid in self.tracked_household_ids}

        # Initialize tracked firms (filled below)
        self.tracked_firm_ids = []
        self.firm_histories = {}
        self._select_tracked_firms()
        self.event_collector.reset(self.economy)
        self.last_events = []
        self.last_event_counts = {}
        self._open_warehouse_run(config=config, num_households=num_households, num_firms=num_firms)
            
        logger.info("Economy initialized")

    def update_stabilizers(self, disable_flag: bool, disabled_agents: List[str]):
        """Toggle economy stabilisers on or off mid-run.

        When *disable_flag* is ``False`` all stabilisers are re-enabled.
        Otherwise, the agents listed in *disabled_agents* (subset of
        ``{"households", "firms", "government", "all"}``) have their
        stabilisation logic bypassed.

        Args:
            disable_flag: ``True`` to disable, ``False`` to re-enable all.
            disabled_agents: Which agent groups to disable.
        """
        if not self.economy:
            return

        if not disable_flag:
            self.economy.configure_stabilizers(True, True, True)
            self.stabilizer_state = self._build_stabilizer_state_dict(True, True, True)
            return

        disabled = {agent.lower() for agent in disabled_agents}
        if not disabled:
            disabled = {"all"}
        disable_all = "all" in disabled
        households_enabled = not (disable_all or "households" in disabled)
        firms_enabled = not (disable_all or "firms" in disabled)
        government_enabled = not (disable_all or "government" in disabled)
        self.economy.configure_stabilizers(
            households=households_enabled,
            firms=firms_enabled,
            government=government_enabled
        )
        self.stabilizer_state = self._build_stabilizer_state_dict(households_enabled, firms_enabled, government_enabled)

    @staticmethod
    def _new_subject_history() -> Dict[str, List[Dict[str, Any]]]:
        return {"cash": [], "wage": [], "happiness": [], "health": [], "netWorth": [], "events": []}

    @staticmethod
    def _subject_traits(h: Any) -> Dict[str, float]:
        """A household's fixed traits: one builder for tick frames, SETUP_COMPLETE and TRACKED, so keys cannot drift."""
        return {
            "spendingTendency": float(h.spending_tendency),
            "frugality": float(h.frugality),
            "savingTendency": float(h.saving_tendency),
            "qualityLavishness": float(h.quality_lavishness),
            "priceSensitivity": float(h.price_sensitivity),
            "skillGrowthRate": float(h.skill_growth_rate),
            "healthDecayPerYear": float(h.health_decay_per_year),
            "healthcareSeekBasePct": float(h.healthcare_request_base_chance_pct),
            "minFoodPerTick": float(h.min_food_per_tick),
            "minServicesPerTick": float(h.min_services_per_tick),
        }

    def _tracked_profiles(self, household_ids: List[int]) -> Dict[str, Dict[str, float]]:
        """Traits of *household_ids*, keyed by the id as a string (JSON object keys are strings)."""
        lookup = self.economy.household_lookup if self.economy is not None else {}
        return {str(hid): self._subject_traits(lookup[hid]) for hid in household_ids if hid in lookup}

    def _expected_wage_reason(self, h: Any, state: str, medical_status: str, wage_anchors: tuple) -> Dict[str, Any]:
        """Explain a tracked household's expected-wage dynamics for UI transparency."""
        hh_cfg = self.config.households
        wage_anchor_low, wage_anchor_mid, wage_anchor_high = wage_anchors
        if h.skills_level < 0.4:
            market_anchor_estimate = wage_anchor_low
        elif h.skills_level > 0.7:
            market_anchor_estimate = wage_anchor_high
        else:
            market_anchor_estimate = wage_anchor_mid
        market_anchor_estimate_value = (
            float(market_anchor_estimate)
            if market_anchor_estimate is not None
            else None
        )

        duration_pressure = min(
            hh_cfg.duration_pressure_cap,
            h.unemployment_duration * hh_cfg.duration_pressure_rate,
        )
        cash_pressure = 0.0
        poverty_threshold = max(1.0, float(hh_cfg.poverty_threshold))
        money = money_in_reach(h)
        if money < poverty_threshold:
            cash_pressure = min(
                hh_cfg.happiness_pressure_cap,
                (poverty_threshold - money)
                / max(poverty_threshold, 1.0)
                * hh_cfg.happiness_pressure_cap,
            )
        health_pressure = 0.0
        if h.health < hh_cfg.happiness_threshold:
            health_pressure = min(
                0.2,
                (hh_cfg.happiness_threshold - h.health)
                * hh_cfg.happiness_pressure_rate,
            )
        decay_factor = max(
            hh_cfg.min_decay_factor,
            hh_cfg.base_wage_decay
            - duration_pressure
            - cash_pressure
            - health_pressure,
        )

        if h.has_work:
            expectation_mode = "EMPLOYED_ANCHOR"
        elif state == "MED_SCHOOL":
            expectation_mode = "TRAINING_TRACK"
        else:
            expectation_mode = "UNEMPLOYED_DECAY"

        expectation_tags: List[str] = []
        if h.has_work:
            expectation_tags.append("current_wage_anchor")
        if h.unemployment_duration > 0:
            expectation_tags.append("unemployment_duration_pressure")
        if cash_pressure > 0.0:
            expectation_tags.append("cash_stress_pressure")
        if health_pressure > 0.0:
            expectation_tags.append("health_stress_pressure")
        if medical_status in {"resident", "doctor"}:
            expectation_tags.append("medical_track_wage_anchor")
        if medical_status == "student":
            expectation_tags.append("in_training_not_searching")

        # Force JSON-safe primitives for frontend transport.
        return {
            "mode": str(expectation_mode),
            "gapToCurrentWage": float(h.expected_wage - h.weekly_earnings(0.0)),
            "wageExpectationAlpha": float(h.wage_expectation_alpha),
            "durationPressure": float(duration_pressure),
            "cashPressure": float(cash_pressure),
            "healthPressure": float(health_pressure),
            "decayFactor": float(decay_factor),
            "marketAnchorEstimate": market_anchor_estimate_value,
            "unemploymentDuration": int(h.unemployment_duration),
            "tags": [str(tag) for tag in expectation_tags],
        }

    def _select_tracked_firms(self):
        """Ensure tracked firm list highlights top private performers plus baselines."""
        firms = getattr(self.economy, "firms", [])
        if not firms:
            self.tracked_firm_ids = []
            self.firm_histories = {}
            return

        private_firms = [f for f in firms if not getattr(f, "is_baseline", False)]
        baseline_firms = [f for f in firms if getattr(f, "is_baseline", False)]

        private_firms.sort(key=lambda f: f.cash_balance, reverse=True)
        baseline_firms.sort(key=lambda f: f.cash_balance, reverse=True)

        selected = []
        for f in private_firms[:self.TRACKED_FIRMS_PRIVATE]:
            selected.append(f.firm_id)
        for f in baseline_firms[:self.TRACKED_FIRMS_BASELINE]:
            if f.firm_id not in selected:
                selected.append(f.firm_id)

        # Fallback to additional private firms if we still have slots
        if len(selected) < self.TRACKED_FIRMS_TOTAL:
            extra = [f.firm_id for f in private_firms[self.TRACKED_FIRMS_PRIVATE:]] + [f.firm_id for f in baseline_firms[self.TRACKED_FIRMS_BASELINE:]]
            for fid in extra:
                if fid not in selected:
                    selected.append(fid)
                if len(selected) >= self.TRACKED_FIRMS_TOTAL:
                    break

        selected = selected[:self.TRACKED_FIRMS_TOTAL]
        self.tracked_firm_ids = selected

        # Ensure histories exist for new selections
        for fid in selected:
            if fid not in self.firm_histories:
                self.firm_histories[fid] = {
                    "cash": [],
                    "price": [],
                    "wageOffer": [],
                    "inventory": [],
                    "employees": [],
                    "profit": [],
                    "revenue": [],
                    "events": []
                }

    async def run_loop(self):
        """Run this session with its context-local configuration active."""
        with use_config(self.config):
            await self._run_loop_scoped()

    async def _run_loop_scoped(self):
        """Run ticks, stream metrics, flush warehouse batches, and schedule LLM work.

        Runtime config and completed LLM decisions are applied only at loop
        boundaries before ``Economy.step()`` so the tick engine never sees
        mid-phase mutation.
        """
        if not self.economy:
            logger.warning("Attempted to run loop without economy. Waiting for SETUP.")
            return

        logger.info("Starting simulation loop")
        try:
            if self.config.llm.enable_llm_government:
                await self._ensure_llm_government()
            history_stride = 25
            while self.is_running and self.active_websocket:
                if self.governance:
                    await self.governance.boundary(self.tick)
                    if not self.is_running:
                        break
                if self.horizon_tick is not None and self.tick >= self.horizon_tick:
                    self.is_running = False
                    if self.governance:
                        self.governance.pause()
                        await self.governance.finish(self.tick)
                    # CONFIG queued during the final tick applies now, receipts before the notice; left queued,
                    # FINISH or START would apply it later, over any change made while paused.
                    for receipt in await self.drain_pending_config_updates():
                        if self.active_websocket:
                            await self.active_websocket.send_json(receipt)
                    # An EXTEND that arrived during a receipt send moved the horizon: no notice for the old one.
                    at_horizon = self.horizon_tick is not None and self.tick >= self.horizon_tick
                    if at_horizon and not self.horizon_notified and self.active_websocket:
                        self.horizon_notified = True
                        await self.active_websocket.send_json({"type": "HORIZON_REACHED", "tick": self.tick})
                    # Re-test the loop condition: an EXTEND that arrived during the send resumes the loop.
                    continue
                start_time = asyncio.get_event_loop().time()

                self._collect_llm_task_result()
                self._apply_llm_decision_at_boundary()

                # Apply any pending config updates from the client, one receipt each.
                for receipt in await self.drain_pending_config_updates():
                    if self.active_websocket:
                        await self.active_websocket.send_json(receipt)
                # STOP or FINISH handled during a receipt send ends the run here, before another tick.
                if not self.is_running:
                    break

                # Run one step
                policy_before = self._snapshot_government_policy()
                with self._random_scope():
                    self.economy.step()
                self.tick += 1
                if self.governance:
                    self.governance.observe(self.tick)
                if self.people is not None:
                    self.people.flows.add(self.economy)
                self._record_automatic_policy_changes(
                    policy_before=policy_before,
                    policy_after=self._snapshot_government_policy(),
                )
                self._buffer_simulation_events()
                projection_started = time.perf_counter()
                self.last_events, self.last_event_counts = self.event_collector.collect(
                    economy=self.economy,
                    tick=self.tick,
                    tracked_household_ids=set(self.tracked_household_ids),
                    policy_changes=self.pending_policy_events,
                )
                self.pending_policy_events = []
                for event in self.last_events:
                    hid = event.get("householdId")
                    if hid in self.subject_histories:
                        bucket = self.subject_histories[hid]["events"]
                        bucket.append({"tick": event["tick"], "type": event["type"], "firmName": event.get("firmName"),
                                       "value": event.get("value")})
                        del bucket[:-20]
                projection_ms = (time.perf_counter() - projection_started) * 1000.0
                sample_history = (self.tick == 1) or (self.tick % history_stride == 0)

                llm_decision_due = self.economy.should_run_llm_government()
                recompute_metrics = (
                    (self.tick % self.metrics_stride == 0)
                    or self.cached_stats is None
                    or llm_decision_due
                )
                if recompute_metrics:
                    econ_metrics = self.economy.get_economic_metrics()
                    stats = compute_household_stats(self.economy.households)
                    firm_stats = compute_firm_stats(
                        self.economy.firms,
                        household_lookup=self.economy.household_lookup
                    )
                    self.cached_econ_metrics = econ_metrics
                    self.cached_stats = stats
                    self.cached_firm_stats = firm_stats
                    self.cached_econ_tick = self.tick
                else:
                    econ_metrics = self.cached_econ_metrics or {}
                    stats = self.cached_stats or {}
                    firm_stats = self.cached_firm_stats or {}

                # Calculate GDP (sum of revenue)
                gdp = sum(self.economy.last_tick_revenue.values())
                
                # Calculate Fiscal Balance (Gov Profit), excluding public-debt financing
                current_gov_cash = self.economy.government.cash_balance
                treasury_flow = self._treasury_flow_this_tick()
                fiscal_balance = treasury_flow["fiscal_balance"]
                
                # Fetch detailed government budget from economy
                gov_revenue = self.economy.government.last_tick_revenue
                gov_transfers = self.economy.last_tick_gov_transfers
                # The screens add these two, so each dollar belongs to one of them:
                # infrastructure, technology and social spending, or the surplus payout.
                bond_purchases = self.economy.last_tick_gov_bond_purchases
                gov_investments = self.economy.last_tick_gov_investments - bond_purchases
                gov_spending = self.economy.government.last_tick_spending
                gov_owned_firms = sum(1 for f in self.economy.firms if f.is_baseline)
                active_loans = sum(1 for f in self.economy.firms if getattr(f, "government_loan_remaining", 0) > 0)

                llm_metrics_snapshot = dict(econ_metrics)
                llm_metrics_snapshot.update(
                    {
                        "current_tick": int(self.tick),
                        "government_cash": float(current_gov_cash),
                        "government_net_position": float(treasury_flow["net_position"]),
                        "gov_revenue_this_tick": float(gov_revenue),
                        "gov_spending_this_tick": float(gov_spending),
                        "gov_net_flow_this_tick": float(gov_revenue - gov_spending),
                        "gov_transfer_spend_this_tick": float(gov_transfers),
                        "gov_infrastructure_spend_this_tick": float(
                            getattr(self.economy, "last_tick_gov_infrastructure_spending", 0.0)
                        ),
                        "gov_technology_spend_this_tick": float(
                            getattr(self.economy, "last_tick_gov_technology_spending", 0.0)
                        ),
                        "gov_social_spend_this_tick": float(getattr(self.economy, "last_tick_gov_social_spending", 0.0)),
                        "gov_subsidy_spend_this_tick": float(getattr(self.economy, "last_tick_gov_subsidies", 0.0)),
                        "gov_bailout_spend_this_tick": float(getattr(self.economy, "last_tick_gov_bailouts", 0.0)),
                        "gov_public_works_capitalization_this_tick": float(
                            getattr(self.economy, "last_tick_gov_public_works_capitalization", 0.0)
                        ),
                        "gov_bond_purchases_this_tick": float(getattr(self.economy, "last_tick_gov_bond_purchases", 0.0)),
                        "gov_post_warmup_stimulus_this_tick": float(getattr(self.economy, "last_tick_gov_post_warmup_stimulus", 0.0)),
                        "gdp_this_tick": float(gdp),
                    }
                )
                self.economy.append_metrics_snapshot(llm_metrics_snapshot, tick=self.tick)
                
                if recompute_metrics:
                    # Market Metrics (Prices & Supply)
                    prices = {"Food": [], "Housing": [], "Services": [], "Healthcare": []}
                    supplies = {"Food": 0.0, "Housing": 0.0, "Services": 0.0, "Healthcare": 0.0}

                    for f in self.economy.firms:
                        if f.good_category in prices:
                            prices[f.good_category].append(f.price)
                            supplies[f.good_category] += f.inventory_units
                            # Add tenants to housing supply (occupied units)
                            if f.good_category == "Housing":
                                supplies["Housing"] += len(f.current_tenants)

                    # Add household owned housing to supply and calculate Total Net Worth in one pass
                    mean_prices = {
                        k: sum(v) / len(v) if v else 0.0 for k, v in prices.items()
                    }
                    everyday = everyday_banking()
                    infer_sector = self._infer_sector_from_good
                    total_net_worth = 0.0
                    for h in self.economy.households:
                        if everyday:
                            dep = h.bank_deposit
                            total_net_worth += h.cash_balance + (dep if dep > 0.0 else 0.0)
                        else:
                            total_net_worth += h.cash_balance
                        inv = h.goods_inventory
                        if inv:
                            for good, qty in inv.items():
                                if "housing" in good.lower():
                                    supplies["Housing"] += qty
                                cat = infer_sector(good)
                                total_net_worth += qty * mean_prices.get(cat, 0.0)

                    self.cached_mean_prices = mean_prices
                    self.cached_supplies = supplies
                    self.cached_total_net_worth = total_net_worth
                else:
                    mean_prices = self.cached_mean_prices or {"Food": 0.0, "Housing": 0.0, "Services": 0.0, "Healthcare": 0.0}
                    supplies = self.cached_supplies or {"Food": 0.0, "Housing": 0.0, "Services": 0.0, "Healthcare": 0.0}
                    total_net_worth = self.cached_total_net_worth or 0.0

                # Gather Tracked Subjects Data
                self._select_tracked_firms()

                tracked_subjects = []
                show_grocery_cards = (
                    self.economy.government.food_credit_policy == "on" or "food_credit" in self.economy.payment_state
                )
                lean_frame = self.frame_profile == "lean"
                pinned_ids = set(self.pinned_household_ids)
                wage_anchor_low, wage_anchor_mid, wage_anchor_high = getattr(
                    self.economy, "cached_wage_percentiles", (0.0, 0.0, 0.0)
                )
                # Fall back to mean wage if percentiles haven't been computed yet.
                if wage_anchor_mid is None or wage_anchor_mid == 0.0:
                    fallback_wage = stats.get("mean_wage", 0.0)
                    wage_anchor_low = wage_anchor_low or fallback_wage
                    wage_anchor_mid = wage_anchor_mid or fallback_wage
                    wage_anchor_high = wage_anchor_high or fallback_wage
                wage_anchors = (wage_anchor_low, wage_anchor_mid, wage_anchor_high)
                for hid in self.tracked_household_ids:
                    h = self.economy.household_lookup.get(hid)
                    if h:
                        medical_status = (h.medical_training_status or "none").lower()

                        # Infer State (explicitly separate unemployed vs medical training).
                        if medical_status == "student":
                            state = "MED_SCHOOL"
                        elif h.has_work:
                            state = "WORKING"
                        else:
                            state = "UNEMPLOYED"

                        # Get Employer Name & Category
                        employer_name = "Unemployed"
                        employer_category = None
                        if h.has_work:
                            employer = self.economy.firm_lookup.get(h.workplace_id)
                            if employer:
                                employer_name = employer.good_name
                                employer_category = employer.good_category
                        elif medical_status == "student":
                            employer_name = "Medical School"
                            employer_category = "Healthcare Training"

                        # Calculate Personal Net Worth
                        personal_net_worth = savings_held(h)
                        for good, qty in h.goods_inventory.items():
                            cat = self._infer_sector_from_good(good)
                            personal_net_worth += qty * mean_prices.get(cat, 0.0)

                        # Track history at startup and then every history_stride ticks, for every tracked
                        # household in both profiles, so a household pinned later in a lean session has it.
                        if sample_history:
                            if hid in self.subject_histories:
                                self.subject_histories[hid]["cash"].append({"tick": self.tick, "value": h.cash_balance})
                                self.subject_histories[hid]["wage"].append({"tick": self.tick, "value": h.weekly_earnings(0.0)})
                                self.subject_histories[hid]["happiness"].append({"tick": self.tick, "value": h.happiness * 100})
                                self.subject_histories[hid]["health"].append({"tick": self.tick, "value": h.health * 100})
                                self.subject_histories[hid]["netWorth"].append({"tick": self.tick, "value": personal_net_worth})

                        has_rental = h.renting_from_firm_id is not None
                        housing_security = bool(h.owns_housing or has_rental or h.met_housing_need)

                        subject = {
                            "id": h.household_id,
                            "name": f"Subject-{h.household_id}",
                            "age": h.age,
                            "state": state,
                            "medicalStatus": medical_status,
                            "employer": employer_name,
                            "employerCategory": employer_category,
                            "wage": h.weekly_earnings(0.0),
                            "expectedWage": h.expected_wage,
                            "reservationWage": h.reservation_wage,
                            "isEmployed": h.has_work,
                            "cash": h.cash_balance,
                            "savings": savings_held(h),
                            "netWorth": personal_net_worth,
                            "happiness": h.happiness,
                            "health": h.health,
                            "morale": h.morale,
                            "skills": h.skills_level,
                            "medicalDebt": h.medical_loan_remaining,
                            "unemploymentDuration": int(h.unemployment_duration),
                            "canWork": bool(h.can_work),
                            "ownsHousing": bool(h.owns_housing),
                            "hasRental": bool(has_rental),
                            "metHousingNeed": bool(h.met_housing_need),
                            "housingSecurity": bool(housing_security),
                            "monthlyRent": float(getattr(h, "monthly_rent", 0.0) or 0.0),
                            "rentArrears": float(getattr(h, "rent_arrears", 0.0) or 0.0),
                            # Evictions clear the rental but not the renewal tick, so only renters report one.
                            "leaseRenewalTick": int(h.lease_renewal_tick) if has_rental else -1,
                            "needs": {
                                # Check both cases due to potential case-sensitivity inconsistency in goods_inventory
                                "food": h.goods_inventory.get("Food", 0) + h.goods_inventory.get("food", 0),
                                "housing": 1 if housing_security else 0,
                                "healthcare": h.goods_inventory.get("Healthcare", 0) + h.goods_inventory.get("healthcare", 0),
                            },
                        }
                        # Lean frames carry this detail only for pinned households; for the others it is
                        # neither built nor sent, and traits travel in SETUP_COMPLETE and TRACKED instead.
                        if not lean_frame or hid in pinned_ids:
                            if show_grocery_cards:
                                book = self.economy.payment_book
                                subject["groceryCardBalance"] = self.economy.payment_state.get("food_credit", {}).get(hid, 0.0)
                                subject["groceryCardSpent"] = book.food_credit_spent_by_household.get(hid, 0.0)
                            histories = self.subject_histories.get(hid, {})
                            subject["expectedWageReason"] = self._expected_wage_reason(h, state, medical_status, wage_anchors)
                            subject["traits"] = self._subject_traits(h)
                            subject["history"] = {
                                "cash": histories.get("cash", []),
                                "wage": histories.get("wage", []),
                                "happiness": histories.get("happiness", []),
                                "health": histories.get("health", []),
                                "netWorth": histories.get("netWorth", []),
                            }
                            subject["recentEvents"] = histories.get("events", [])[-5:]
                        tracked_subjects.append(subject)

                tracked_firms = []
                for fid in self.tracked_firm_ids:
                    firm = self.economy.firm_lookup.get(fid)
                    if not firm:
                        continue

                    revenue = getattr(firm, "last_revenue", 0.0)
                    profit = getattr(firm, "net_profit", 0.0)
                    # Firm histories and the selection are kept in both profiles; lean frames skip only the rows.
                    if sample_history and fid in self.firm_histories:
                        history = self.firm_histories[fid]
                        history["cash"].append({"tick": self.tick, "value": firm.cash_balance})
                        history["price"].append({"tick": self.tick, "value": firm.price})
                        history["wageOffer"].append({"tick": self.tick, "value": firm.wage_offer})
                        history["inventory"].append({"tick": self.tick, "value": firm.inventory_units})
                        history["employees"].append({"tick": self.tick, "value": len(firm.employees)})
                        history["profit"].append({"tick": self.tick, "value": profit})
                        history["revenue"].append({"tick": self.tick, "value": revenue})
                    if lean_frame:
                        continue

                    if firm.cash_balance <= 0 or getattr(firm, "zero_cash_streak", 0) > 2:
                        firm_state = "DISTRESS"
                    elif getattr(firm, "burn_mode", False):
                        firm_state = "BURN"
                    elif firm.planned_hires_count > 0:
                        firm_state = "SCALING"
                    else:
                        firm_state = "STABLE"

                    is_healthcare_firm = (firm.good_category or "").lower() == "healthcare"
                    visits_completed = float(getattr(firm, "healthcare_completed_visits_last_tick", 0.0))
                    visit_revenue = float(revenue if is_healthcare_firm else 0.0)
                    doctor_employees = 0
                    medical_employees = 0
                    if is_healthcare_firm and firm.employees:
                        for employee_id in firm.employees:
                            worker = self.economy.household_lookup.get(employee_id)
                            if worker is None:
                                continue
                            if worker.medical_training_status == "doctor":
                                doctor_employees += 1
                                medical_employees += 1
                            elif worker.medical_training_status == "resident":
                                medical_employees += 1

                    tracked_firms.append({
                        "id": firm.firm_id,
                        "name": firm.good_name,
                        "category": firm.good_category,
                        "cash": firm.cash_balance,
                        "inventory": firm.inventory_units,
                        "employees": len(firm.employees),
                        "doctorEmployees": doctor_employees,
                        "medicalEmployees": medical_employees,
                        "visitsCompleted": visits_completed,
                        "visitRevenue": visit_revenue,
                        "price": firm.price,
                        "wageOffer": firm.wage_offer,
                        "quality": firm.quality_level,
                        "lastRevenue": revenue,
                        "lastProfit": profit,
                        "state": firm_state,
                        "history": self.firm_histories.get(fid, {})
                    })

                projection_resumed = time.perf_counter()
                # One payment snapshot per tick serves both metrics.payment and the curated
                # bank-default count; econ_metrics["payment"] is stride-cached.
                from payment_reporting import payment_snapshot
                payment_stats = payment_snapshot(self.economy)
                curated_metrics = build_curated_metrics(
                    economy=self.economy,
                    econ_metrics={**econ_metrics, "payment": payment_stats},
                    tick=self.tick,
                    wealth_as_of_tick=self.cached_econ_tick,
                )
                firm_rows = build_firm_list(self.economy)
                projection_ms += (time.perf_counter() - projection_resumed) * 1000.0

                # Update history at startup and then every history_stride ticks.
                if sample_history:
                    self.gdp_history.append({"tick": self.tick, "value": gdp / 1000000.0})
                    self.unemployment_history.append({"tick": self.tick, "value": stats["unemployment_rate"] * 100})
                    self.wage_history.append({"tick": self.tick, "value": stats["mean_wage"]})
                    self.median_wage_history.append({"tick": self.tick, "value": stats["median_wage"]})
                    self.happiness_history.append({"tick": self.tick, "value": stats["mean_happiness"] * 100})
                    self.health_history.append({"tick": self.tick, "value": stats["mean_health"] * 100})
                    self.gov_profit_history.append({"tick": self.tick, "value": fiscal_balance / 1000000.0})
                    self.gov_debt_history.append({"tick": self.tick, "value": treasury_flow["debt"] / 1000000.0})
                    self.firm_count_history.append({"tick": self.tick, "value": len(self.economy.firms)})
                    self.net_worth_history.append({"tick": self.tick, "value": total_net_worth / 1000000.0})

                    # Wealth inequality metrics
                    self.gini_history.append({"tick": self.tick, "value": econ_metrics.get("gini_coefficient", 0.0)})
                    self.top10_share_history.append({"tick": self.tick, "value": econ_metrics.get("top_10_percent_share", 0.0) * 100})
                    self.bottom50_share_history.append({"tick": self.tick, "value": econ_metrics.get("bottom_50_percent_share", 0.0) * 100})
                    
                    # Consolidated Histories
                    self.price_history["food"].append({"tick": self.tick, "value": mean_prices["Food"]})
                    self.price_history["housing"].append({"tick": self.tick, "value": mean_prices["Housing"]})
                    self.price_history["services"].append({"tick": self.tick, "value": mean_prices["Services"]})
                    self.price_history["healthcare"].append({"tick": self.tick, "value": mean_prices["Healthcare"]})

                    self.supply_history["food"].append({"tick": self.tick, "value": supplies["Food"]})
                    self.supply_history["housing"].append({"tick": self.tick, "value": supplies["Housing"]})
                    self.supply_history["services"].append({"tick": self.tick, "value": supplies["Services"]})
                    self.supply_history["healthcare"].append({"tick": self.tick, "value": supplies["Healthcare"]})
                
                # Generate per-tick timing logs for frontend observability.
                tick_compute_ms = (asyncio.get_event_loop().time() - start_time) * 1000.0
                live_decision_metric = None
                live_decision_feature = None
                live_decision_source = "approx"
                if (
                    self.enable_warehouse
                    and self.warehouse_manager is not None
                    and self.warehouse_run_id is not None
                    and TickMetrics is not None
                ):
                    tick_metric, sector_metrics = self._build_exact_warehouse_aggregates(
                        tick_duration_ms=tick_compute_ms,
                        gdp=float(gdp),
                        current_gov_cash=float(current_gov_cash),
                        fiscal_balance=float(fiscal_balance),
                        precomputed_household_stats=stats if recompute_metrics else None,
                    )
                    if tick_metric is not None:
                        self.tick_metrics_batch.append(tick_metric)
                        decision_feature = self._build_decision_feature_row(tick_metric)
                        if decision_feature is not None:
                            self.decision_features_batch.append(decision_feature)
                            live_decision_feature = decision_feature
                            live_decision_metric = tick_metric
                            live_decision_source = "exact"
                        tick_diagnostic = self._build_tick_diagnostic_row(tick_metric)
                        if tick_diagnostic is not None:
                            self.tick_diagnostics_batch.append(tick_diagnostic)
                    if sector_metrics:
                        self.sector_tick_metrics_batch.extend(sector_metrics)
                    if SectorShortageDiagnostic is not None:
                        self.sector_shortage_diagnostics_batch.extend(self._build_sector_shortage_diagnostic_rows())
                    if FirmSnapshot is not None:
                        self.firm_snapshots_batch.extend(self._build_firm_snapshot_rows())
                    if TrackedHouseholdHistory is not None:
                        self.tracked_household_history_batch.extend(self._build_tracked_household_history_rows())
                    # The full-population household table is sampled. Capture
                    # tick 1 for an early baseline, then every configured stride.
                    if HouseholdSnapshot is not None and (
                        self.tick == 1 or self.tick % self.household_snapshot_stride == 0
                    ):
                        self.household_snapshots_batch.extend(self._build_household_snapshot_rows())
                    if (
                        len(self.tick_metrics_batch) >= self.tick_metrics_batch_size
                        or len(self.decision_features_batch) >= self.tick_metrics_batch_size
                        or len(self.tick_diagnostics_batch) >= self.tick_metrics_batch_size
                        or len(self.sector_tick_metrics_batch) >= self.tick_metrics_batch_size
                        or len(self.sector_shortage_diagnostics_batch) >= self.tick_metrics_batch_size
                        or len(self.firm_snapshots_batch) >= self.snapshot_batch_size
                        or len(self.household_snapshots_batch) >= self.snapshot_batch_size
                        or len(self.tracked_household_history_batch) >= self.snapshot_batch_size
                        or len(self.labor_events_batch) >= self.snapshot_batch_size
                        or len(self.healthcare_events_batch) >= self.snapshot_batch_size
                        or len(self.policy_actions_batch) >= self.tick_metrics_batch_size
                        or len(self.llm_decisions_batch) >= self.tick_metrics_batch_size
                        or len(self.regime_events_batch) >= self.snapshot_batch_size
                    ):
                        self._flush_warehouse_batches()
                else:
                    self._warehouse_exact_household_stats = stats
                    live_decision_metric = self._build_live_decision_metric(
                        stats=stats,
                        gdp=float(gdp),
                        current_gov_cash=float(current_gov_cash),
                        fiscal_balance=float(fiscal_balance),
                        mean_prices=mean_prices,
                    )
                    live_decision_feature = self._build_decision_feature_row(live_decision_metric)

                if live_decision_feature is not None and live_decision_metric is not None:
                    self._record_live_decision_context(
                        decision_feature=live_decision_feature,
                        metric_like=live_decision_metric,
                        source=live_decision_source,
                    )

                if llm_decision_due:
                    await self._schedule_llm_government_if_due()

                new_logs = [{
                    "tick": self.tick,
                    "type": "SYS",
                    "txt": f"Tick {self.tick} completed in {tick_compute_ms / 1000.0:.2f}s ({tick_compute_ms:.0f} ms)."
                }]
                
                # Construct state update
                state = {
                    "tick": self.tick,
                    "metrics": {
                        "unemployment": stats["unemployment_rate"] * 100,
                        "gdp": gdp / 1000000.0,
                        "govDebt": treasury_flow["debt"] / 1000000.0,
                        "govProfit": fiscal_balance / 1000000.0,
                        "govRevenue": gov_revenue / 1000000.0,
                        "govTransfers": gov_transfers / 1000000.0,
                        "govInvestments": gov_investments / 1000000.0,
                        "govOwnedFirms": gov_owned_firms,
                        "activeLoans": active_loans,
                        "payment": payment_stats,
                        "bondPurchases": bond_purchases / 1000000.0,
                        "policyChanges": self.policy_changes,
                        "latestGovernmentDecision": self.latest_government_decision,
                        "llmGovernment": self._llm_status_payload(),
                        "governmentPolicy": self._snapshot_government_levers(),
                        "happiness": stats["mean_happiness"] * 100,
                        "avgWage": stats["mean_wage"],
                        "inflation": self.economy.consumer_prices.snapshot(),
                        "avgRealWage": stats["mean_wage"] * 100.0 / self.economy.consumer_prices.level,
                        "avgExpectedWage": stats.get("mean_expected_wage", 0.0),
                        "avgExpectedWageUnemployed": stats.get("mean_unemployed_expected_wage", 0.0),
                        "netWorth": total_net_worth / 1000000.0,
                        "giniCoefficient": econ_metrics.get("gini_coefficient", 0.0),
                        "top10Share": econ_metrics.get("top_10_percent_share", 0.0) * 100,
                        "bottom50Share": econ_metrics.get("bottom_50_percent_share", 0.0) * 100,
                        "tickComputeMs": tick_compute_ms,
                        "gdpHistory": self.gdp_history,
                        "unemploymentHistory": self.unemployment_history,
                        "wageHistory": self.wage_history,
                        "medianWageHistory": self.median_wage_history,
                        "happinessHistory": self.happiness_history,
                        "healthHistory": self.health_history,
                        "govProfitHistory": self.gov_profit_history,
                        "govDebtHistory": self.gov_debt_history,
                        "firmCountHistory": self.firm_count_history,
                        "netWorthHistory": self.net_worth_history,
                        "giniHistory": self.gini_history,
                        "top10ShareHistory": self.top10_share_history,
                        "bottom50ShareHistory": self.bottom50_share_history,
                        "priceHistory": self.price_history,
                        "supplyHistory": self.supply_history,
                        "trackedSubjects": tracked_subjects,
                        "trackedFirms": tracked_firms,
                        "pinnedHouseholdIds": list(self.pinned_household_ids),
                    },
                    "logs": new_logs,
                    "firm_stats": firm_stats,
                    "schemaVersion": "frame-2",
                    "frameProfile": self.frame_profile,
                    "arm": {"experimentId": self.experiment_id, "armLabel": self.arm_label, "armCount": self.arm_count},
                    "horizonTick": self.horizon_tick,
                    "events": self.last_events,
                    "eventCounts": self.last_event_counts,
                    "firmsClosed": self.event_collector.closed_archive(self.tick),
                    "projectionMs": projection_ms,
                    "curated": curated_metrics,
                    "firms": firm_rows,
                    "frameBytesPrev": self.last_frame_bytes,
                    "serializeMsPrev": self.last_serialize_ms,
                }
                if self.governance:
                    state["generation"] = self.governance.generation
                if lean_frame:
                    # Absent, not null: the lean client uses `firms`, `curated` and its own series instead.
                    del state["metrics"]["trackedFirms"]
                    del state["firm_stats"]
                
                # Send update
                serialize_started = time.perf_counter()
                # Same encoding as Starlette's send_json, so the wire content is unchanged.
                encoded = json.dumps(state, separators=(",", ":"), ensure_ascii=False)
                self.last_serialize_ms = (time.perf_counter() - serialize_started) * 1000.0
                self.last_frame_bytes = len(encoded.encode("utf-8"))
                # Packed before the frame goes out, so both describe the same moment.
                people = None
                if self.people is not None and self.people.due(self.tick):
                    people = self.people.message(self.tick, self.economy.household_lookup)
                await self.active_websocket.send_text(encoded)
                if people is not None and self.active_websocket:
                    await self.active_websocket.send_text(people)
                    self.people.flows.clear(self.tick)
                
                # Yield to the event loop between ticks; only sleep on fast tiny towns
                # so mid-run WebSocket commands (PAUSE/EXTEND/CONFIG) still interleave cleanly.
                elapsed = asyncio.get_event_loop().time() - start_time
                await asyncio.sleep(max(0.0, 0.02 - elapsed))
                
        except Exception:
            logger.exception("Simulation loop error session=%s tick=%s", self.session_id, self.tick)
            self.is_running = False
            self._close_warehouse_run("failed")
            if self.active_websocket:
                await self.active_websocket.send_json(
                    {"error": f"Simulation stopped: {INTERNAL_ERROR_TEXT}", "code": "internal_error"}
                )
        finally:
            if self.run_task is asyncio.current_task():
                self.run_task = None

    @staticmethod
    def _benefit_rate_to_level(value: Any) -> str:
        """Map the legacy benefit-rate slider into the schema benefit level."""
        try:
            rate = float(value)
        except (TypeError, ValueError, OverflowError):
            return "neutral"
        if rate <= 0.25:
            return "low"
        if rate <= 0.55:
            return "neutral"
        if rate <= 0.85:
            return "high"
        return "crisis"

    @staticmethod
    def _minimum_wage_to_policy(value: Any) -> str:
        """Map the legacy minimum-wage slider into the schema wage policy."""
        try:
            wage = float(value)
        except (TypeError, ValueError, OverflowError):
            return "neutral"
        if wage <= 30.0:
            return "low"
        if wage >= 45.0:
            return "high"
        return "neutral"

    @staticmethod
    def _normalize_runtime_policy_updates(config_data: Dict[str, Any]) -> tuple[Dict[str, Any], set]:
        """Convert frontend camelCase controls into policy-schema lever names.

        Returns the lever updates and the set of levers given by canonical name. Only the camelCase
        aliases get the old dashboard's coercion (snapped integer levers, bool ``publicWorks``, float
        taxes); canonical names pass through unchanged for strict validation, as at SETUP.
        """
        direct_map = {
            "wageTax": "wage_tax_rate",
            "profitTax": "profit_tax_rate",
            "investmentTax": "investment_tax_rate",
            "benefitLevel": "benefit_level",
            "publicWorks": "public_works",
            "surplusDistribution": "surplus_distribution",
            "foodCreditPolicy": "food_credit_policy",
            "foodCreditWeeklyBudget": "food_credit_weekly_budget",
            "minimumWagePolicy": "minimum_wage_policy",
            "sectorSubsidyTarget": "sector_subsidy_target",
            "sectorSubsidyLevel": "sector_subsidy_level",
            "infrastructureSpending": "infrastructure_spending",
            "technologySpending": "technology_spending",
            "socialSpending": "social_spending",
            "priceStabilizationTarget": "price_stabilization_target",
            "priceStabilizationLevel": "price_stabilization_level",
            "rentStabilizationLevel": "rent_stabilization_level",
            "bailoutPolicy": "bailout_policy",
            "bailoutTarget": "bailout_target",
            "bailoutBudget": "bailout_budget",
        }
        normalized: Dict[str, Any] = {}
        canonical: set = set()
        for key, value in config_data.items():
            if key in direct_map:
                lever = direct_map[key]
                normalized[lever] = value
                canonical.discard(lever)
            elif key == "unemploymentBenefitRate":
                normalized["benefit_level"] = SimulationManager._benefit_rate_to_level(value)
                canonical.discard("benefit_level")
            elif key == "minimumWage":
                normalized["minimum_wage_policy"] = SimulationManager._minimum_wage_to_policy(value)
                canonical.discard("minimum_wage_policy")
            elif key in VALID_LEVERS:
                normalized[key] = value
                canonical.add(key)

        def alias(lever: str) -> bool:
            return lever in normalized and lever not in canonical

        if alias("public_works") and isinstance(normalized["public_works"], bool):
            normalized["public_works"] = "on" if normalized["public_works"] else "off"
        for integer_lever in ("sector_subsidy_level", "bailout_budget"):
            if alias(integer_lever):
                try:
                    normalized[integer_lever] = int(float(normalized[integer_lever]))
                except (TypeError, ValueError, OverflowError):
                    pass
        for ordered_integer_lever in ("sector_subsidy_level", "bailout_budget"):
            if alias(ordered_integer_lever) and isinstance(normalized[ordered_integer_lever], int):
                allowed = ORDERED_LEVERS.get(ordered_integer_lever, [])
                if allowed:
                    value = normalized[ordered_integer_lever]
                    normalized[ordered_integer_lever] = min(allowed, key=lambda candidate: abs(candidate - value))
        for numeric_lever in ("wage_tax_rate", "profit_tax_rate", "investment_tax_rate"):
            if alias(numeric_lever):
                try:
                    normalized[numeric_lever] = float(normalized[numeric_lever])
                except (TypeError, ValueError, OverflowError):
                    pass
        return normalized, canonical

    async def _apply_config_updates(self, config_data: Dict[str, Any], action_id: Optional[str] = None) -> Dict[str, Any]:
        """Apply runtime-safe frontend config updates and return a receipt."""
        action_id = action_id or uuid.uuid4().hex[:12]
        receipt: Dict[str, Any] = {
            "type": "CONFIG_APPLIED",
            "actionId": action_id,
            "requested": {},
            "applied": {},
            "rejected": {},
            "effectiveTick": self.tick + 1,
        }
        if not self.economy or not config_data:
            return receipt

        applied_levers: Dict[str, Any] = {}
        # Every economy mutation below (legacy fields and canonical levers) runs synchronously
        # under this session's config and RNG; there is no await inside this block.
        with use_config(self.config), self._random_scope():
            if "enableLlmGovernment" in config_data:
                enabled = bool(config_data["enableLlmGovernment"])
                self.config.llm.enable_llm_government = enabled
                if not enabled:
                    if self.llm_task is not None and not self.llm_task.done():
                        self.llm_task.cancel()
                    self.pending_llm_decision = None
                    self.llm_status = "disabled"
                    self.economy.llm_government = None
                else:
                    self.llm_status = "ready"

            if "universalBasicIncome" in config_data:
                self.economy.government.ubi_amount = config_data["universalBasicIncome"]

            if "wealthTaxThreshold" in config_data:
                self.economy.government.wealth_tax_threshold = config_data["wealthTaxThreshold"]
            if "wealthTaxRate" in config_data:
                self.economy.government.wealth_tax_rate = config_data["wealthTaxRate"]

            if "inflationRate" in config_data:
                self.economy.government.target_inflation_rate = config_data["inflationRate"]
            if "birthRate" in config_data:
                self.economy.government.birth_rate = config_data["birthRate"]

            lever_updates, canonical_levers = self._normalize_runtime_policy_updates(config_data)
            receipt["requested"] = dict(lever_updates)
            # A bad value rejects only its own lever. Canonical names are held to SETUP's rules and apply
            # SETUP's canonical value; camelCase aliases were coerced above and apply that value.
            for lever, value in list(lever_updates.items()):
                try:
                    checked = validate_lever_value(lever, value)
                    if lever == "land_tax" and not self.economy.government.supports_land_tax:
                        raise PolicyVectorError("the land tax requires income_first")
                    if lever in {"food_price_ceiling", "public_grocer"} and self.economy.payment_sequence != "income_first":
                        raise PolicyVectorError("food prices and public grocery production require income_first")
                except PolicyVectorError as exc:
                    receipt["rejected"][lever] = str(exc)
                    del lever_updates[lever]
                    continue
                if lever in canonical_levers or lever == "food_credit_weekly_budget":
                    lever_updates[lever] = checked
            # Group rules (sector subsidy, bailout) bind only the lean profile, and reject only the requested
            # levers of the group that fails; legacy applies levers one by one, as the old dashboard expects.
            if lever_updates and self.frame_profile == "lean":
                current = {k: v for k, v in normalize_current_policy(self._snapshot_government_levers()).items() if k in VALID_LEVERS}
                for group, rule in policy_group_errors({**current, **lever_updates}).items():
                    for lever in POLICY_GROUPS[group]:
                        if lever in lever_updates:
                            receipt["rejected"][lever] = rule
                            del lever_updates[lever]
            for lever, value in lever_updates.items():
                try:
                    self.economy.government.set_lever(lever, value)
                except Exception as exc:
                    logger.warning("Rejected runtime government lever %s=%r: %s", lever, value, exc)
                    receipt["rejected"][lever] = str(exc)
                    continue
                applied_levers[lever] = value
                if lever == "minimum_wage_policy":
                    min_wage = float(self.economy.government.get_minimum_wage())
                    for firm in self.economy.firms:
                        if firm.wage_offer < min_wage:
                            firm.wage_offer = min_wage
        snapshot = self._snapshot_government_levers()
        receipt["applied"] = {lever: snapshot.get(lever, value) for lever, value in applied_levers.items()}

        # Log policy changes
        legacy_policy_keys = {
            "universalBasicIncome",
            "wealthTaxRate",
            "wealthTaxThreshold",
            "inflationRate",
            "birthRate",
        }
        legacy_policy_key_map = {
            "universalBasicIncome": "universal_basic_income",
            "wealthTaxRate": "wealth_tax_rate",
            "wealthTaxThreshold": "wealth_tax_threshold",
            "inflationRate": "inflation_rate",
            "birthRate": "birth_rate",
        }
        for key, value in config_data.items():
            if key in legacy_policy_keys:
                policy_name = legacy_policy_key_map.get(key, key)
                reason = f"User updated {policy_name} to {value}"
                self._append_policy_change_ui_record(policy_name, value, reason, action_id=action_id)
                self._buffer_policy_action(
                    actor="user",
                    action_type=policy_name,
                    payload={"value": value, "action_id": action_id},
                    reason_summary=reason,
                )
        for lever, value in receipt["applied"].items():
            reason = f"User updated {lever} to {value}"
            self._append_policy_change_ui_record(lever, value, reason, action_id=action_id)
            self._buffer_policy_action(
                actor="user",
                action_type=lever,
                payload={"value": value, "action_id": action_id},
                reason_summary=reason,
            )
        return receipt

    async def drain_pending_config_updates(self) -> List[Dict[str, Any]]:
        """Apply every queued runtime config action in arrival order and return their receipts."""
        receipts: List[Dict[str, Any]] = []
        while self.pending_config_updates:
            action_id, config_data = self.pending_config_updates.pop(0)
            receipts.append(await self._apply_config_updates(config_data, action_id))
        return receipts

    async def update_config(self, config_data) -> Dict[str, Any]:
        """Queue or apply websocket runtime configuration updates, returning a receipt.

        Paused: apply now and return CONFIG_APPLIED. Running: queue for the
        next tick boundary and return CONFIG_QUEUED with the same actionId the
        later CONFIG_APPLIED will carry.
        """
        if self.governance:
            raise ValueError("Comparison rules are fixed at setup or set by the selected government.")
        if not self.economy:
            raise ValueError("no active simulation; send SETUP first")
        if self.run_finished:
            raise ValueError(FINISHED_RUN_MESSAGE)

        locked = {name for name in SetupConfig.model_fields if name.startswith("payment_")}
        locked.update({"paymentSequence", "paymentCareMode", "paymentAssistance"})
        if locked.intersection(config_data):
            raise ValueError("Payment scenario is fixed at SETUP; start a new run to change it")

        action_id = uuid.uuid4().hex[:12]
        if not self.is_running:
            return await self._apply_config_updates(dict(config_data), action_id)
        self.pending_config_updates.append((action_id, dict(config_data)))
        return {"type": "CONFIG_QUEUED", "actionId": action_id, "tick": self.tick}


class SessionRegistry:
    """Tracks isolated simulation managers for active websocket sessions."""

    def __init__(self, max_sessions: Optional[int] = None):
        self.max_sessions = max(1, int(max_sessions if max_sessions is not None else os.getenv("ECOSIM_MAX_SESSIONS", "8")))
        self.sessions: Dict[str, SimulationManager] = {}

    def _prune_closed_sessions(self) -> None:
        closed = [
            session_id
            for session_id, session_manager in self.sessions.items()
            if (
                session_manager.active_websocket is None
                and not session_manager.is_running
                and (session_manager.run_task is None or session_manager.run_task.done())
            )
        ]
        for session_id in closed:
            self.sessions.pop(session_id, None)

    def open_session(self) -> tuple[str, SimulationManager]:
        if len(self.sessions) >= self.max_sessions:
            raise RuntimeError(f"Maximum active simulation sessions reached ({self.max_sessions})")

        session_id = uuid.uuid4().hex
        session_manager = SimulationManager(session_id=session_id)
        self.sessions[session_id] = session_manager
        return session_id, session_manager

    def get(self, session_id: str) -> Optional[SimulationManager]:
        return self.sessions.get(session_id)

    def close_session(self, session_id: str) -> None:
        session_manager = self.sessions.pop(session_id, None)
        if session_manager is None:
            return
        session_manager.stop_background_loop(cancel=True)
        session_manager.active_websocket = None
        session_manager.experiment_registry.release(session_id)


session_registry = SessionRegistry()


@app.get("/decision-context/live")
async def get_live_decision_context(
    session_id: str = Query(..., min_length=1),
    window: int = Query(default=20, ge=1, le=200),
):
    """Return the rolling decision context for one active simulation session."""
    session_manager = session_registry.get(session_id)
    if session_manager is None:
        raise HTTPException(status_code=404, detail="Active simulation session not found.")
    return session_manager.get_live_decision_context(window=window)


@app.get("/warehouse/runs")
async def list_warehouse_runs(
    status: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    """List persisted simulation runs for warehouse-backed analysis."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        runs = warehouse.get_runs(status=status, limit=limit, offset=offset)
        return {"runs": [run.to_dict() for run in runs], "count": len(runs)}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/tick-metrics")
async def get_run_tick_metrics(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
):
    """Fetch ordered macro tick history for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        tick_metrics = warehouse.get_tick_metrics(run_id, tick_start=tick_start, tick_end=tick_end)
        return {"runId": run_id, "tickMetrics": tick_metrics, "count": len(tick_metrics)}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/summary")
async def get_run_summary(run_id: str):
    """Fetch one run's aggregate summary row."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        summary = warehouse.get_run_summary(run_id)
        return {"runId": run_id, "summary": summary}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/decision-features")
async def get_run_decision_features(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
):
    """Fetch ordered compact decision-context history for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        features = warehouse.get_decision_features(run_id, tick_start=tick_start, tick_end=tick_end)
        return {"runId": run_id, "decisionFeatures": features, "count": len(features)}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/llm-government-decisions")
async def get_run_llm_government_decisions(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
):
    """Fetch ordered full LLM government decisions for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        decisions = warehouse.get_llm_government_decisions(run_id, tick_start=tick_start, tick_end=tick_end)
        return {"runId": run_id, "llmGovernmentDecisions": decisions, "count": len(decisions)}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/tick-diagnostics")
async def get_run_tick_diagnostics(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
):
    """Fetch ordered per-tick explainability diagnostics for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        diagnostics = warehouse.get_tick_diagnostics(run_id, tick_start=tick_start, tick_end=tick_end)
        return {"runId": run_id, "tickDiagnostics": diagnostics, "count": len(diagnostics)}
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/sector-metrics")
async def get_run_sector_metrics(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
    sector: Optional[str] = Query(default=None),
):
    """Fetch sector history plus a compact sector summary for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        rows = warehouse.get_sector_tick_metrics(
            run_id,
            tick_start=tick_start,
            tick_end=tick_end,
            sector=sector,
        )
        summary = warehouse.get_sector_summary(
            run_id,
            tick_start=tick_start,
            tick_end=tick_end,
            sector=sector,
        )
        return {
            "runId": run_id,
            "sector": sector,
            "sectorMetrics": rows,
            "summary": summary,
            "count": len(rows),
        }
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/sector-shortages")
async def get_run_sector_shortages(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
    sector: Optional[str] = Query(default=None),
):
    """Fetch ordered sector shortage diagnostics for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        diagnostics = warehouse.get_sector_shortage_diagnostics(
            run_id,
            tick_start=tick_start,
            tick_end=tick_end,
            sector=sector,
        )
        return {
            "runId": run_id,
            "sector": sector,
            "sectorShortages": diagnostics,
            "count": len(diagnostics),
        }
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/regime-events")
async def get_run_regime_events(
    run_id: str,
    tick_start: int = Query(default=0, ge=0),
    tick_end: int = Query(default=999999, ge=0),
    event_type: Optional[str] = Query(default=None),
    entity_type: Optional[str] = Query(default=None),
):
    """Fetch ordered regime/state transition events for one run."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        events = warehouse.get_regime_events(
            run_id,
            tick_start=tick_start,
            tick_end=tick_end,
            event_type=event_type,
            entity_type=entity_type,
        )
        return {
            "runId": run_id,
            "eventType": event_type,
            "entityType": entity_type,
            "regimeEvents": events,
            "count": len(events),
        }
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/runs/{run_id}/policy-context")
async def get_run_policy_context(
    run_id: str,
    tick: Optional[int] = Query(default=None, ge=0),
    window: int = Query(default=20, ge=1, le=200),
    policy_lookback: int = Query(default=12, ge=1, le=100),
    impact_horizon: int = Query(default=12, ge=1, le=100),
):
    """Return a compact rolling policy context window for LLM/policy consumers."""
    warehouse, should_close = _get_warehouse_reader()
    try:
        run = warehouse.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"Run '{run_id}' was not found.")

        persisted_tick = int(getattr(run, "last_fully_persisted_tick", 0) or 0)
        run_total_ticks = int(getattr(run, "total_ticks", 0) or 0)
        target_tick = tick if tick is not None else max(persisted_tick, run_total_ticks, 0)
        window_start = max(0, target_tick - window + 1)

        all_policy_actions = warehouse.get_policy_actions(run_id, tick_start=0, tick_end=target_tick)
        recent_policy_actions = all_policy_actions[-policy_lookback:]
        earliest_policy_tick = min((int(action.get("tick", target_tick)) for action in recent_policy_actions), default=target_tick)
        fetch_start = max(0, min(window_start, earliest_policy_tick - 1))

        policy_config = warehouse.get_policy_config(run_id)
        tick_metrics = warehouse.get_tick_metrics(run_id, tick_start=fetch_start, tick_end=target_tick)
        decision_features = warehouse.get_decision_features(run_id, tick_start=fetch_start, tick_end=target_tick)
        tick_diagnostics = warehouse.get_tick_diagnostics(run_id, tick_start=fetch_start, tick_end=target_tick)
        sector_shortages = warehouse.get_sector_shortage_diagnostics(run_id, tick_start=window_start, tick_end=target_tick)
        regime_events = warehouse.get_regime_events(run_id, tick_start=window_start, tick_end=target_tick)

        policy_state = _build_policy_state(policy_config, all_policy_actions)
        enriched_policy_actions = _compute_policy_impact_memory(
            recent_policy_actions,
            tick_metrics,
            decision_features,
            tick_diagnostics,
            target_tick=target_tick,
            impact_horizon=impact_horizon,
        )

        window_tick_metrics = [row for row in tick_metrics if int(row.get("tick", -1)) >= window_start]
        window_decision_features = [row for row in decision_features if int(row.get("tick", -1)) >= window_start]
        window_tick_diagnostics = [row for row in tick_diagnostics if int(row.get("tick", -1)) >= window_start]

        current_tick_metrics = _row_at_or_before(window_tick_metrics or tick_metrics, target_tick)
        current_decision_features = _row_at_or_before(window_decision_features or decision_features, target_tick)
        current_tick_diagnostics = _row_at_or_before(window_tick_diagnostics or tick_diagnostics, target_tick)
        current_sector_shortages = [row for row in sector_shortages if int(row.get("tick", -1)) == target_tick]

        return {
            "runId": run_id,
            "tick": target_tick,
            "windowStart": window_start,
            "windowEnd": target_tick,
            "policyLookback": policy_lookback,
            "impactHorizon": impact_horizon,
            "totalPolicyActionsSeen": len(all_policy_actions),
            "policyConfig": dict(vars(policy_config)) if policy_config is not None else None,
            "policyState": policy_state,
            "current": {
                "tickMetrics": current_tick_metrics,
                "decisionFeatures": current_decision_features,
                "tickDiagnostics": current_tick_diagnostics,
                "sectorShortages": current_sector_shortages,
            },
            "windows": {
                "tickMetrics": window_tick_metrics,
                "decisionFeatures": window_decision_features,
                "tickDiagnostics": window_tick_diagnostics,
                "sectorShortages": sector_shortages,
            },
            "recentRegimeEvents": regime_events,
            "recentPolicyActions": enriched_policy_actions,
        }
    finally:
        if should_close:
            warehouse.close()


@app.get("/warehouse/compare")
async def compare_runs(run_ids: List[str] = Query(...)):
    """Fetch compact comparison rows for a small set of runs."""
    normalized_ids = []
    seen = set()
    for run_id in run_ids:
        if run_id and run_id not in seen:
            normalized_ids.append(run_id)
            seen.add(run_id)
    if not normalized_ids:
        raise HTTPException(status_code=400, detail="At least one run_id is required.")

    warehouse, should_close = _get_warehouse_reader()
    try:
        comparison = warehouse.get_run_comparison(normalized_ids)
        return {"runIds": normalized_ids, "comparison": comparison, "count": len(comparison)}
    finally:
        if should_close:
            warehouse.close()

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """Handle the dashboard websocket protocol for setup, control, and config."""
    await websocket.accept()
    try:
        session_id, session_manager = session_registry.open_session()
    except RuntimeError as exc:
        await websocket.send_json({"error": str(exc)})
        await websocket.close(code=1013)
        return

    channel = ComparisonChannel(websocket)
    session_manager.active_websocket = channel
    _log_session_id.set(session_id)
    logger.info("WebSocket connected session=%s", session_id)
    await channel.send_json({"type": "SESSION", "sessionId": session_id, **channel.capabilities()})

    try:
        while True:
            data = await channel.receive()
            command = data["command"]
            if channel.protected:
                if command == "SETUP":
                    data.clear()
                    await channel.send_json({"type": "GOVERNMENT_REJECTED", "message": "Reconnect to start a new comparison."})
                    continue
                if not session_manager.governance or data.get("generation") != channel.generation:
                    await channel.send_json({"type": "GOVERNMENT_REJECTED", "message": "Start a fresh comparison."})
                    continue
                if command in {"CONFIG", "STABILIZERS"}:
                    await channel.send_json({"error": f"{command} failed: comparison settings are locked."})
                    continue
            if command == "GOVERNMENT_HANDOFF":
                controller = session_manager.governance
                if not controller or not await controller.switch_to_fixed(data.get("week")):
                    await channel.send_json({"type": "GOVERNMENT_REJECTED", "message": "No matching rate wait."})
                continue
            if command not in VALID_COMMANDS:
                valid = sorted(VALID_COMMANDS)
                await channel.send_json({
                    "error": f"Unknown command: {command}. Valid: {', '.join(valid)}",
                    "validCommands": valid,
                })
                continue

            if command == "SETUP":
                protected = bool(
                    {"government_protocol", "generation", "government", "credential"} & data.keys()
                )
                try:
                    if session_manager.is_running:
                        await channel.send_json({"error": "SETUP failed: stop the active run before starting a new scenario"})
                        continue
                    if protected:
                        extra = channel.start(data, session_manager)
                    else:
                        session_manager.initialize(data.get("config", {}))
                        extra = {}
                    setup_complete = {
                        "type": "SETUP_COMPLETE",
                        **extra,
                        "config": session_manager.setup_config,
                        "trackedProfiles": session_manager._tracked_profiles(session_manager.tracked_household_ids),
                    }
                    if session_manager.people is not None:
                        setup_complete["people"] = session_manager.people.setup_payload()
                    await channel.send_json(setup_complete)
                except Exception as e:
                    if protected:
                        await session_manager.close_government()
                        session_manager._close_warehouse_run("stopped")
                        session_manager.experiment_registry.release(session_id)
                        session_manager.economy = None
                        reason = str(e) if isinstance(e, SetupProblem) else "Check the comparison settings."
                        await channel.send_json({"error": f"SETUP failed: {reason}"})
                    else:
                        logger.exception("SETUP failed session=%s", session_id)
                        await channel.send_json(client_error("SETUP failed", e))
                finally:
                    data.clear()
            elif command == "START":
                if not session_manager.economy:
                     # Auto-initialize if not done yet (fallback)
                     try:
                         session_manager.initialize()
                     except Exception as e:
                         logger.exception("Auto-initialize on START failed session=%s", session_id)
                         await channel.send_json(client_error("START failed", e))
                         continue

                at_horizon = session_manager.horizon_tick is not None and session_manager.tick >= session_manager.horizon_tick
                # A finished run reopens only if it can tick; at the horizon it stays finished.
                if session_manager.run_finalized and not at_horizon and not session_manager._reopen_warehouse_run():
                    await channel.send_json({"error": "START failed: could not reopen the finished warehouse run"})
                    continue
                if at_horizon:
                    session_manager.horizon_notified = False  # START at the horizon answers with HORIZON_REACHED again
                else:
                    session_manager.run_finished = False  # the run resumes, reopened above if it was finalized
                session_manager.start_background_loop()
                await channel.send_json({"type": "STARTED"})
            elif command == "STOP":
                if not await session_manager.halt_background_loop():
                    await channel.send_json({"error": "STOP failed: simulation loop did not stop within the timeout"})
                    continue
                # Queued actions apply now, in order, so a later paused CONFIG cannot be overwritten on START.
                for receipt in await session_manager.drain_pending_config_updates():
                    await channel.send_json(receipt)
                session_manager._flush_warehouse_batches()
                await channel.send_json({"type": "STOPPED"})
            elif command == "RESET":
                session_manager.stop_background_loop(cancel=True)
                if channel.protected:
                    await session_manager.close_government()
                    session_manager.experiment_registry.release(session_id)
                session_manager._close_warehouse_run("stopped")
                if channel.protected:
                    session_manager.economy = None
                session_manager.horizon_notified = False
                session_manager.run_finalized = False  # the close above already ended the finished run
                session_manager.run_finished = False
                dropped = len(session_manager.pending_config_updates)
                session_manager.pending_config_updates = []
                if dropped:
                    logger.warning("RESET discarded %d queued CONFIG action(s) session=%s", dropped, session_id)
                session_manager.tick = 0
                if session_manager.people is not None:
                    session_manager.people.flows.clear(0)
                # Cached metrics carry pre-RESET tick numbers; the first resumed tick recomputes them.
                session_manager.cached_stats = None
                session_manager.cached_econ_metrics = None
                session_manager.cached_firm_stats = None
                session_manager.cached_econ_tick = 0
                if session_manager.economy is not None:
                    session_manager.event_collector.reset(session_manager.economy)
                session_manager.last_events = []
                session_manager.last_event_counts = {}
                session_manager.pending_policy_events = []
                await channel.send_json({"type": "RESET", "tick": 0})
            elif command == "CONFIG":
                config_data = data.get("config", {})
                try:
                    receipt = await session_manager.update_config(config_data)
                    await channel.send_json(receipt)
                except ValueError as exc:
                    await channel.send_json({"error": f"CONFIG failed: {exc}"})
            elif command == "STABILIZERS":
                if session_manager.run_finished:
                    await channel.send_json({"error": f"STABILIZERS failed: {FINISHED_RUN_MESSAGE}"})
                    continue
                disable_flag = data.get("disable_stabilizers", False)
                disabled_agents = data.get("disabled_agents", [])
                session_manager.update_stabilizers(disable_flag, disabled_agents)
                await channel.send_json({
                    "type": "STABILIZERS_UPDATED",
                    "state": session_manager.stabilizer_state
                })
            elif command == "FINISH":
                try:
                    receipts, finished = await session_manager.finish()
                except (ValueError, RuntimeError) as exc:
                    await channel.send_json({"error": f"FINISH failed: {exc}"})
                else:
                    # Queued CONFIG applied by FINISH is reported before FINISHED, as STOP does before STOPPED.
                    for receipt in receipts:
                        await channel.send_json(receipt)
                    await channel.send_json(finished)
            elif command == "EXTEND":
                try:
                    await channel.send_json(session_manager.extend(data.get("ticks", 52)))
                except (TypeError, ValueError) as exc:
                    await channel.send_json({"error": f"EXTEND failed: {exc}"})
            elif command == "TRACK":
                try:
                    await channel.send_json(session_manager.track(data.get("action"), data.get("householdId")))
                except (TypeError, ValueError, OverflowError) as exc:
                    await channel.send_json({"error": f"TRACK failed: {exc}"})

    except WebSocketDisconnect:
        session_manager.stop_background_loop(cancel=True)
        session_manager._close_warehouse_run("stopped")
        session_registry.close_session(session_id)
        logger.info("Client disconnected session=%s", session_id)
    except Exception:
        session_manager.stop_background_loop(cancel=True)
        session_manager._close_warehouse_run("failed")
        session_registry.close_session(session_id)
        logger.exception("WebSocket loop crashed session=%s", session_id)
        try:
            await channel.send_json({"error": f"WebSocket error: {INTERNAL_ERROR_TEXT}", "code": "internal_error"})
        except Exception as send_error:
            logger.debug(f"Failed to send error message to client: {send_error}")
    finally:
        await session_manager.close_government()
