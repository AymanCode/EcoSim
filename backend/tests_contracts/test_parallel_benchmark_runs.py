"""Benchmark tools give the same files whether worlds run one at a time or side by side."""

import csv
import json
import os

import pytest

from config import clone_config, use_config
from tools.benchmarks import run_newcomer_smoke, run_policy_sweep
from tools.benchmarks.common import default_jobs, run_in_order

TIMING = {
    "elapsed_seconds", "create_seconds", "ticks_per_second", "started_at", "finished_at", "timestamp_utc",
    "environment", "generated_at",
}


def _without_timing(value):
    if isinstance(value, dict):
        return {key: _without_timing(item) for key, item in value.items() if key not in TIMING}
    return [_without_timing(item) for item in value] if isinstance(value, list) else value


def test_policy_sweep_rows_and_evidence_do_not_depend_on_jobs(tmp_path):
    def sweep(jobs):
        with use_config(clone_config()):  # the sweep leaves its last seed in CONFIG
            result = run_policy_sweep.run_policy_sweep(
                policy_groups=["baseline", "wage_grid"], seeds=[42, 43], households=30, ticks=6,
                firms_per_category=1, output_root=tmp_path / str(jobs), verbose=False, jobs=jobs,
            )
        evidence = json.loads(result["artifacts"]["comparison_evidence"].read_text())
        return _without_timing(result["rows"]), _without_timing(evidence["runs"]), evidence["planned_runs"]

    one_at_a_time = sweep(1)
    assert len(one_at_a_time[0]) == 8 and not any(row["failed"] for row in one_at_a_time[0])
    assert sweep(2) == one_at_a_time


def test_newcomer_smoke_files_do_not_depend_on_jobs(tmp_path):
    def smoke(jobs):
        out = tmp_path / str(jobs)
        result = run_newcomer_smoke.run_smoke(
            arms=run_newcomer_smoke.resolve_arms(["baseline", "public_works_on"]), seeds=[7, 8], households=30,
            ticks=6, firms_per_category=1, payment_sequence="income_first", checkpoints=[6], output_dir=out,
            log=lambda _line: None, jobs=jobs,
        )
        assert not result["failed"]
        ticks = {path.name: path.read_bytes() for path in out.glob("*_seed*.csv")}
        with (out / "run_meta.csv").open(newline="", encoding="utf-8") as handle:
            runs = [_without_timing(row) for row in csv.DictReader(handle)]
        return [path.name for path in result["artifacts"]], ticks, runs

    one_at_a_time = smoke(1)
    assert len(one_at_a_time[1]) == 4
    assert smoke(2) == one_at_a_time


@pytest.mark.parametrize("runs,cores,memory_gb,households,expected", [
    (24, 10, 1_000, 1_000, 8),  # two cores stay free
    (3, 10, 1_000, 1_000, 3),
    (24, 10, 2, 1_000, 4),  # memory is the limit
    (24, 1, 16, 1_000, 1),
])
def test_default_jobs_leaves_cores_and_memory_free(monkeypatch, runs, cores, memory_gb, households, expected):
    pages = {"SC_PHYS_PAGES": memory_gb * 1024**3 // 4096, "SC_PAGE_SIZE": 4096}
    monkeypatch.setattr(os, "cpu_count", lambda: cores)
    monkeypatch.setattr(os, "sysconf", pages.__getitem__, raising=False)
    assert default_jobs(runs, households) == expected


def test_run_in_order_keeps_task_order():
    assert list(run_in_order(abs, [-3, 2, -1], jobs=2)) == [3, 2, 1]
