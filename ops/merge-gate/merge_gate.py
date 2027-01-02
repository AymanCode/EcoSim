"""Test a branch as it will look on main, and merge a pull request only if that passed.

    python ops/merge-gate/merge_gate.py check        # the last commit of this branch
    python ops/merge-gate/merge_gate.py check 150    # pull request 150
    python ops/merge-gate/merge_gate.py merge 150    # merge 150 if its check still counts

``check`` puts the commit and the latest main together in a temporary worktree and runs lint,
the full backend suite and the policy_forecasting tests there. A pass is saved under the
repository's .git folder. ``merge`` refuses unless that pass is for the same commit, the same
main and the same merged files. Nothing runs by itself: it is not a git hook and it changes no
GitHub setting.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import venv
from pathlib import Path

MAIN_ENV = ("backend/requirements.lock", "backend/requirements-test.lock")
FORECAST_ENV = ("policy_forecasting/requirements.txt",)


class Refused(Exception):
    pass


def run(*command):
    done = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if done.returncode:
        raise Refused(f"`{' '.join(command)}` failed:\n{(done.stdout + done.stderr).strip()}")
    return done.stdout.strip()


def git(*args):
    return run("git", *args)


def gh(*args):
    return run("gh", *args)


def store():
    """Where passes, logs and test environments are kept: shared by all worktrees, never committed."""
    path = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir")) / "merge-gate"
    path.mkdir(exist_ok=True)
    return path


def fetch(ref):
    git("fetch", "--quiet", "origin", ref)
    return git("rev-parse", "FETCH_HEAD")


def merged_tree(main, head):
    """The files main would hold after the merge, worked out without touching any checkout."""
    try:
        return git("merge-tree", "--write-tree", main, head).splitlines()[0]
    except Refused as error:
        raise Refused(f"This commit does not merge cleanly with the latest main.\n{error}") from error


def python_with(requirements, tree):
    """A virtual environment with exactly these pinned packages, made the first time they are needed."""
    pins = b"".join((tree / name).read_bytes() for name in requirements)
    home = store() / f"env-{hashlib.sha256(sys.version.encode() + pins).hexdigest()[:12]}"
    python = home / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not (home / "ready").exists():
        print(f"Installing {', '.join(requirements)} (first time only)", flush=True)
        venv.create(home, with_pip=True, clear=True)
        files = [part for name in requirements for part in ("-r", str(tree / name))]
        run(str(python), "-m", "pip", "install", "--quiet", "--disable-pip-version-check", *files)
        (home / "ready").touch()
    return str(python)


def steps(tree):
    main, forecast = python_with(MAIN_ENV, tree), python_with(FORECAST_ENV, tree)
    return {
        "lint": [main, "-m", "ruff", "check", "."],
        "backend tests": [main, "-m", "pytest"],
        "forecasting tests": [forecast, "-m", "pytest", "policy_forecasting/tests"],
    }


def run_steps(commands, tree, log_prefix):
    """Run all steps side by side. Returns the steps that failed, including one that found no tests."""
    env = {name: value for name, value in os.environ.items() if name != "PYTHONPATH"}
    env["PYTHONUTF8"] = "1"
    running = {}
    try:
        for name, command in commands.items():
            log = Path(f"{log_prefix}-{name.replace(' ', '-')}.log")
            with log.open("w", encoding="utf-8") as out:
                running[name] = (subprocess.Popen(command, cwd=tree, env=env, stdout=out, stderr=subprocess.STDOUT), log)
        failed = []
        for name, (process, log) in running.items():
            code = process.wait()
            lines = log.read_text(encoding="utf-8", errors="replace").strip().splitlines()
            print(f"{'passed' if code == 0 else 'FAILED'}  {name} (exit {code}): {lines[-1] if lines else ''}", flush=True)
            if code:
                failed.append(name)
                print("\n".join(lines[-40:]), f"\nFull output: {log}", flush=True)
        return failed
    finally:
        for process, _ in running.values():
            if process.poll() is None:
                process.kill()
                process.wait()


def check(number=None):
    if number:
        head = fetch(f"refs/pull/{number}/head")
    else:
        if git("status", "--porcelain"):
            raise Refused("There are uncommitted changes, and the check only sees commits. Commit them first.")
        head = git("rev-parse", "HEAD")
    main = fetch("refs/heads/main")
    files = merged_tree(main, head)
    saved = store() / f"{head}.json"
    saved.unlink(missing_ok=True)  # an older pass must not outlive a new failure
    print(f"Checking {head[:8]} merged with main {main[:8]}", flush=True)
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="ecosim-gate-", ignore_cleanup_errors=True) as folder:
        tree = Path(folder) / "merged"
        commit = git("commit-tree", files, "-p", main, "-p", head, "-m", "Merge check")
        git("worktree", "add", "--quiet", "--detach", str(tree), commit)
        try:
            failed = run_steps(steps(tree), tree, store() / head[:12])
        finally:
            git("worktree", "remove", "--force", str(tree))
    print(f"Took {time.monotonic() - started:.0f} seconds", flush=True)
    if failed:
        raise Refused(f"Failed: {', '.join(failed)}.")
    saved.write_text(json.dumps({"head": head, "main": main, "files": files}), encoding="utf-8")
    print("Passed. This counts until the branch or main changes.")


def merge(number):
    pull = json.loads(gh("pr", "view", str(number), "--json", "headRefOid,baseRefName,state,isDraft"))
    if pull["state"] != "OPEN" or pull["isDraft"] or pull["baseRefName"] != "main":
        raise Refused(f"Pull request {number} must be open, ready for review and aimed at main.")
    head, main = pull["headRefOid"], fetch("refs/heads/main")
    if fetch(f"refs/pull/{number}/head") != head:
        raise Refused(f"Pull request {number} is changing right now. Try again.")
    saved = store() / f"{head}.json"
    passed = json.loads(saved.read_text(encoding="utf-8")) if saved.exists() else None
    if passed != {"head": head, "main": main, "files": merged_tree(main, head)}:
        why = "main has changed since its check" if passed else "its latest commit has not passed the check on this PC"
        raise Refused(f"Pull request {number} is not merged: {why}.\n"
                      f"Run: python ops/merge-gate/merge_gate.py check {number}")
    gh("pr", "merge", str(number), "--merge", "--match-head-commit", head)
    # GitHub can pin the branch but not main, so look at what was really merged.
    new = [line.split() for line in git("rev-list", "--parents", f"{main}..{fetch('refs/heads/main')}").splitlines()]
    commit = next((commit for commit, *parents in new if parents[-1:] == [head]), None)
    if not commit or git("rev-parse", f"{commit}^{{tree}}") != passed["files"]:
        raise Refused(f"Pull request {number} WAS merged, but main does not hold exactly the files that passed: it "
                      "probably moved in the last seconds. Check main now.")
    print(f"Merged pull request {number} as {commit[:8]}, with exactly the files that passed.")


def cli(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check").add_argument("number", nargs="?", type=int, help="pull request number")
    commands.add_parser("merge").add_argument("number", type=int, help="pull request number")
    args = parser.parse_args(argv)
    try:
        (check if args.command == "check" else merge)(args.number)
    except Refused as reason:
        print(reason, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(cli())
