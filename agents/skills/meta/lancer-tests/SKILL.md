---
name: lancer-tests
description: >-
  Run the test suites under role test-roots (agents/roles.yml): `/t` runs only
  the tests tied to the changed files (no full-suite fallback), `/t -a` every
  root's full suite. Detect the runner in each root (pytest+venv, else npm
  test, else cargo test); pytest runs on a few xdist workers, in the
  background, with progress, pause and resume when the root offers them. Use
  when the user types `/t` or `/t -a`, says « lance les tests », asks where the
  tests are, to pause or resume them, or when another skill tells you to run
  lancer-tests. Do not commit. Do not close issues.
---

# Run package tests

`/` = this skill’s trigger. `-` = options. Treat `/t` and `-a` as whole tokens.

If role **`agent-adapter`** has a Tests section, apply those extra rules. Do not invent a different test style.

**Two modes, chosen by the caller, never by this skill:**

- **`/t` — targeted.** The tests of what changed. While a version is being built (`/implement`, `encadrer-implement`, `/cci -t`, `/vf`). Nothing tied to the change → that root runs **nothing**: say so. The full suite runs in the PR's CI on every push, and `finaliser-la-version` does not tag until it is green (required checks).
- **`/t -a` — full.** Every root, whole suite. Only when the human types it, or when `finaliser-la-version` merges the base into the branch (its step 0).

Paths: **`agents/roles.yml`**. Role **`test-roots`** must resolve; else **stop** (do not invent roots).

## 0. Option `-a`

If **`-a`** is present: skip scoping. Run **every** test-root with its **full** suite (step 3 with no path args for pytest; `npm test` and `cargo test --workspace` as usual). Go to step 2.

## 1. Which files, then which packages

**Changed files** (hybrid):

1. If `git status --short` is **non-empty** → paths from the working tree and index (parse status; include modified, added, deleted, renames — use the new path for renames).
2. Else → `git diff --name-only origin/main...HEAD`.
3. If that list is empty → treat as “no scoped files” (step below falls through to every root).

**Select test-roots:**

- Any changed path that lies under a `test-roots` entry → that root is selected.
- If **no** selected root → **nothing to run**. Say which files changed and that none lies under a test-root; the CI and `/t -a` cover them. Done (success).

Done when the set of roots to run is known. Report whether the file list came from the working tree or from `origin/main...HEAD`.

## 2. Detect the runner

In **each** selected root, inspect only files in that root. First match wins:

1. **pytest-venv** — `pytest` appears in `pyproject.toml`, `pytest.ini`, or `setup.cfg`, **and** `.venv/bin/python` or `.venv/Scripts/python.exe` exists.
2. **npm-test** — `package.json` has `scripts.test`.
3. **cargo-test** — `Cargo.toml` exists at the root and `cargo` is on `PATH` (or `~/.cargo/bin/cargo`).

`pytest` declared but the venv interpreter is missing → **stop**. Do not invent another interpreter.

`Cargo.toml` present but no `cargo` → **stop**. Tell the user to install Rust (rustup).

No match → **stop**. Report the root and that the test model is unknown. Do not invent a runner.

## 3. Scope pytest paths (skipped when `-a`)

For each **pytest-venv** root, build the pytest argument list from changed files under that root:

1. Collect changed paths under this root (relative to the root when passing to pytest).
2. **Already a test file** — include it if its name matches `test_*.py` or `*_test.py`, **or** it lives under a `tests/` or `test/` directory segment. File must still exist on disk (deleted → skip that path).
3. **Source → tests** — for other `*.py` files (not `__init__.py`), let `stem` = filename without `.py`. Search **under this root only** for existing files:
   - any path matching `**/test_<stem>.py` or `**/<stem>_test.py`
   - mirror under `tests/` or `test/`: e.g. `src/pkg/foo.py` → `tests/pkg/test_foo.py`, `tests/test_foo.py`, `test/pkg/test_foo.py` (check what exists; do not invent)
4. Deduplicate. Only paths that **exist** count.

**Run mode for this root:**

- At least one existing test path → `.venv/.../python -m pytest <those paths>`
- Zero matches (including: only non-Python / docs / config touched, or no test file found) → run **nothing** in this root. Say so, and that `/t -a` (or the CI) runs its full suite. Never fall back to the full suite here.

For **npm-test** roots: `npm test` (no path filter), only when the root was selected in step 1.

For **cargo-test** roots: always `cargo test --workspace` (no path filter).

## 4. Run

From that root:

- pytest-venv: `.venv/bin/python -m pytest` … (Windows: `.venv/Scripts/python.exe -m pytest`) with the args from step 3 (or none with `-a`), plus the workers below.
- npm-test: `npm test`
- cargo-test: `cargo test --workspace`

**Workers (pytest).** When `pytest-xdist` is declared in the root's `pyproject.toml`, add `-n <W>`: `W` = `$TESTS_WORKERS` if set, else **3**; with paths from step 3, never more than the number of test files passed (one file → no `-n`); with `-a`, always `-n <W>`. Never `-n auto`: each worker may start its own database container, several clones of the repo run tests at the same time, and `auto` fills the memory of the machine (Docker's VM on a Mac).

**Progress, pause, resume (pytest).** When the root has `tests/avancement.py` (opt-in, project-owned), run pytest in the **background** (Bash `run_in_background`), and tell the human in one line they can ask where it is, pause it, or resume it. Then, from that root:

- **Where it is** (the human asks, or you check before reporting): `.venv/bin/python -m tests.avancement` — done / total, green, failures so far, tests per minute, time left. Quote it; do not poll in a loop.
- **Pause**: `.venv/bin/python -m tests.avancement pause`. Each worker finishes the test it is running, then waits: no test is cut, none turns red from the pause. **Resume**: `.venv/bin/python -m tests.avancement reprise`.
- **Stopped on the way** (session closed, process killed, machine asleep; the summary says « arrêtée en route »): rerun the **same** command with `--reprendre`. Tests already green in that run are skipped; failures and the test that was cut run again.

Without `tests/avancement.py`, run pytest in the foreground as before.

Any non-zero exit → **fail**. Report the failures. Do not continue a caller’s later steps.

Done when every selected suite exited 0 (or had nothing to run), or as soon as one failed. Say which runner each root used, whether pytest was **targeted** or **full**, and its worker count.

## Not this skill

- Quality gate: `quality-gate` (`/qg`)
- Tests then gate: `verifier-la-fiabilite` (`/vf`)
- Close a child issue: `fermer-ticket-enfant` (`/cci`).
- Commit: `commit` (`/c`).
