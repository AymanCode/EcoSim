"""The merge gate against a small local repository and a stand-in for GitHub. No real pull request is touched."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
import merge_gate as gate  # noqa: E402

PASS = [sys.executable, "-c", "pass"]
FAIL = [sys.executable, "-c", "raise SystemExit(1)"]


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()


def commit(branch, name, text="x"):
    """Commit one file on a branch and push it, as the pull request if it is the feature branch."""
    git("checkout", "-q", branch)
    Path(name).write_text(text)
    git("add", name)
    git("commit", "-q", "-m", name)
    git("push", "-q", "--force", "origin", "main" if branch == "main" else f"{branch}:refs/pull/1/head")
    return git("rev-parse", "HEAD")


class Pull:
    """Pull request 1 as GitHub would show it."""

    def __init__(self):
        self.info = {"state": "OPEN", "isDraft": False, "baseRefName": "main"}
        self.merged = None
        self.before_merge = lambda: None

    def gh(self, *args):
        if args[1] == "view":
            head = git("ls-remote", "origin", "refs/pull/1/head").split()[0]
            return json.dumps({**self.info, "headRefOid": head})
        assert args[:3] == ("pr", "merge", "1") and args[3:5] == ("--merge", "--match-head-commit")
        self.before_merge()
        git("checkout", "-q", "main")
        git("merge", "-q", "--no-ff", "-m", "merge", args[5])
        git("push", "-q", "origin", "main")
        self.merged = git("rev-parse", "HEAD")
        return ""


@pytest.fixture(scope="module")
def project(tmp_path_factory):
    folder = tmp_path_factory.mktemp("project")
    with pytest.MonkeyPatch.context() as patch:
        git("init", "-q", "--bare", "-b", "main", str(folder / "origin.git"))
        git("init", "-q", "-b", "main", str(folder / "work"))
        patch.chdir(folder / "work")
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.com")
        git("remote", "add", "origin", "../origin.git")
        git("commit", "-q", "--allow-empty", "-m", "start")
        git("branch", "feature")
        commit("main", "on_main.txt")
        commit("feature", "on_feature.txt")
    return folder


@pytest.fixture
def pull(project, tmp_path, monkeypatch):
    shutil.copytree(project, tmp_path / "copy")
    monkeypatch.chdir(tmp_path / "copy" / "work")
    pull = Pull()
    monkeypatch.setattr(gate, "gh", pull.gh)
    monkeypatch.setattr(gate, "steps", lambda tree: {"tests": PASS})
    return pull


def refused(capsys, *args):
    assert gate.cli([*args]) == 1
    return capsys.readouterr().err


def test_a_checked_pull_request_is_merged(pull):
    assert gate.cli(["check", "1"]) == 0
    assert gate.cli(["merge", "1"]) == 0
    assert pull.merged == git("rev-parse", "origin/main")


def test_the_branch_can_be_checked_before_it_is_pushed(pull):
    assert gate.cli(["check"]) == 0
    assert gate.cli(["merge", "1"]) == 0


def test_the_check_runs_on_the_branch_and_main_together(pull, monkeypatch):
    both = "import os; raise SystemExit(not (os.path.exists('on_main.txt') and os.path.exists('on_feature.txt')))"
    monkeypatch.setattr(gate, "steps", lambda tree: {"tests": [sys.executable, "-c", both]})
    assert gate.cli(["check"]) == 0
    assert len(git("worktree", "list").splitlines()) == 1  # the temporary one is gone


def test_no_merge_without_a_check(pull, capsys):
    assert "has not passed the check" in refused(capsys, "merge", "1")
    assert pull.merged is None


def test_no_merge_after_a_new_commit(pull, capsys):
    assert gate.cli(["check", "1"]) == 0
    commit("feature", "later.txt")
    assert "has not passed the check" in refused(capsys, "merge", "1")
    assert pull.merged is None


def test_no_merge_after_main_changed(pull, capsys):
    assert gate.cli(["check", "1"]) == 0
    commit("main", "later.txt")
    assert "main has changed" in refused(capsys, "merge", "1")
    assert pull.merged is None


@pytest.mark.parametrize("broken", ["lint", "backend tests", "forecasting tests"])
def test_one_failed_step_cancels_an_older_pass(pull, monkeypatch, capsys, broken):
    assert gate.cli(["check", "1"]) == 0
    names = ("lint", "backend tests", "forecasting tests")
    monkeypatch.setattr(gate, "steps", lambda tree: {name: FAIL if name == broken else PASS for name in names})
    assert broken in refused(capsys, "check", "1")
    refused(capsys, "merge", "1")
    assert pull.merged is None


def test_a_suite_that_finds_no_tests_fails(pull, monkeypatch, capsys):
    monkeypatch.setattr(gate, "steps", lambda tree: {"tests": [sys.executable, "-m", "pytest"]})
    assert "Failed: tests" in refused(capsys, "check", "1")


def test_uncommitted_changes_are_refused(pull, capsys):
    Path("forgotten.txt").write_text("x")
    assert "uncommitted" in refused(capsys, "check")


def test_a_conflict_with_main_is_refused(pull, capsys):
    commit("main", "same.txt", "main")
    commit("feature", "same.txt", "feature")
    assert "does not merge cleanly" in refused(capsys, "check")


@pytest.mark.parametrize("change", [{"isDraft": True}, {"state": "CLOSED"}, {"baseRefName": "other"}])
def test_only_an_open_ready_pull_request_to_main_is_merged(pull, capsys, change):
    assert gate.cli(["check", "1"]) == 0
    pull.info.update(change)
    assert "must be open" in refused(capsys, "merge", "1")
    assert pull.merged is None


def test_main_moving_during_the_merge_is_reported(pull, capsys):
    assert gate.cli(["check", "1"]) == 0
    pull.before_merge = lambda: commit("main", "slipped_in.txt")
    assert "WAS merged, but" in refused(capsys, "merge", "1")


def test_the_real_check_runs_lint_the_full_suite_and_forecasting(monkeypatch):
    monkeypatch.setattr(gate, "python_with", lambda requirements, tree: requirements[0].split("/")[0])
    assert gate.steps(None) == {
        "lint": ["backend", "-m", "ruff", "check", "."],
        "backend tests": ["backend", "-m", "pytest"],
        "forecasting tests": ["policy_forecasting", "-m", "pytest", "policy_forecasting/tests"],
    }
