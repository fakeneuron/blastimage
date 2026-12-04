---
title: dev-audit-cross-spawn-ws
status: completed
tags: []
created: 2026-12-04
due:
related-tasks: [DEPLOY-015]
touches:
  - package-lock.json
---

# DEPLOY-016 | dev-audit-cross-spawn-ws

[← PLAN.md](../PLAN.md) · 🟢 In progress · 🔗 [[DEPLOY-015]]

## 🎯 Goal

Clear the two dev-only `npm audit` advisories (`cross-spawn` critical, `ws` high) with a targeted lockfile update, leaving the app's behavior unchanged.

## ✅ Acceptance

- [x] Plain `npm audit` (dev deps included) reports no `cross-spawn` or `ws` advisory — `npm audit` → exit 0, `found 0 vulnerabilities`
- [x] `cross-spawn` resolves to ≥ 7.0.7 and `ws` to ≥ 8.22.3 (past the advisory ranges) — `npm ls cross-spawn ws` → 7.1.2 and 8.23.1
- [x] The change is lockfile-only and touches only those two packages' entries — `git diff --name-only` → `package-lock.json` only (plus this task's own workflow files); `git diff package-lock.json` read in full
- [x] CI's gate stays green — `npm audit --omit=dev --audit-level=high` → exit 0
- [x] `npm run typecheck`, `npm run lint`, `npm test`, `npm run build:verify`, `npm run test:e2e` all exit 0 — `build:verify` stands in for `npm run build`: same compile, but writes `.next-verify/` so it cannot clobber a live dev server (README §"Project quick commands")

## 🧩 Subtasks

- [x] Record the baseline (`npm audit`, `npm ls cross-spawn ws`) — done in Discovery
- [x] `npm update cross-spawn ws` (targeted; no `npm audit fix`)
- [x] Read `git diff package-lock.json` in full; confirm only `cross-spawn`, `ws` (and any transitive entries they pull) moved, and `package.json` is untouched
- [x] Run the Acceptance verify commands and record the receipt in Testing Notes

## 🔗 Related

- [[DEPLOY-015]] — parent: the `next` 16.4.3 → 16.4.5 bump that surfaced these two dev-only advisories and deferred them

---

## 📝 Phase 1: Discovery

- [x] Reviewed the task entry in PLAN.md

- [x] **Relevance Assessment**

  **Verdict:** Proceed
  **Rationale:** The advisories are still live today (baseline `npm audit` below), so the task is neither done nor superseded.

- [x] Read relevant source files — `package.json`, `package-lock.json` (via `npm ls`), `.github/workflows/ci.yml` audit steps. No source files are in scope.

- [x] **Best Practices Review** — `N/A`: dependency lockfile change, no code or module boundaries.

- [x] **Archive skim** — `archive/deployment/` (area confirmed against the README table: `DEPLOY-*` → `archive/deployment/`). `DEPLOY-015` is the parent and the one load-bearing hit: it records that `npm install`'s trailing audit line covers dev deps and so disagrees with CI's `--omit=dev` gate, and that its verification set was typecheck, lint, test, build, e2e. Reusing that set here.

- [x] **Drift check** — The stub's claims match the baseline: `cross-spawn` 7.0.0–7.0.6 critical, `ws` 8.0.0–8.22.2 high, both "fix available". Installed versions are `cross-spawn@7.0.6` (under `eslint@10.15.0`) and `ws@8.22.0` (under `happy-dom@21.0.4`). `package.json` has no direct dependency or override on either, so the fix is a lockfile re-resolve within the existing semver ranges. The PLAN.md line matches the stub; no SPEC contract is touched.

- [x] Asked clarifying questions OR logged "No clarifications needed" with explicit assumptions — No clarifications needed. Assumptions: (1) `npm update cross-spawn ws` resolves to patched versions inside the existing ranges, as the stub says; (2) if it does not, the fallback is a scoped `overrides` entry, which would widen `touches:` to `package.json` and gets surfaced before it is written; (3) a clean tree and an existing `node_modules` mean no `npm ci` is needed first.

- [x] Subtasks above populated with ordered steps; YAML `touches:` declared (omit only with no file deliverable)

**Discovery Notes:**

Baseline (2026-12-04), before any change:

- `npm audit` → 2 vulnerabilities (1 high, 1 critical): `cross-spawn` 7.0.0–7.0.6 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh; Windows-only), `ws` 8.0.0–8.22.2 (GHSA-37g9-w4hg-h9qr, pong-flood memory DoS). Both "fix available via `npm audit fix`".
- `npm ls cross-spawn ws` → `eslint@10.15.0 → cross-spawn@7.0.6`; `happy-dom@21.0.4 → ws@8.22.0`. Both are devDependency paths, so neither ships in the app.
- CI gate: `npm audit --omit=dev --audit-level=high` (`.github/workflows/ci.yml`) is already clean, which is why CI never flagged these.

Carried from the retired sidequest stub:

> **Idea**
> Plain `npm audit` (dev deps included) still reports `cross-spawn` 7.0.0–7.0.6 (critical, Windows-only command injection) and `ws` 8.0.0–8.22.2 (high, pong-flood DoS), both "fix available". Outside CI's `--omit=dev` gate and pre-existing. Fix with a targeted lockfile update (`npm update cross-spawn ws`), not a blanket `npm audit fix`, then rerun typecheck, lint, test, build and e2e.
>
> **Resume anchor**
> Closing DEPLOY-015 (next 16.4.3 → 16.4.5): committed locally as 9400bdb, next move is the recap and next-task suggestion.

## 🛠️ Phase 2: Execution

- [x] **Pattern survey** — extended an existing pattern: DEPLOY-015 and the earlier `fix(deps)` commits (`9e9d80b`, `19d3730`) cleared advisories with a lockfile-only change, no code edits.

- [x] **Minimal refactor gate** — no refactor; nothing in source is touched.

- [x] Implemented the minimal solution

- [x] Updated/added tests for non-trivial behavior — `N/A`: a dev-dependency re-resolve with no behavior of its own; the existing suites are the check.

**Implementation Notes:**

`npm update cross-spawn ws` → "changed 2 packages", exit 0. The lockfile moved six lines: `cross-spawn` 7.0.6 → 7.1.2 and `ws` 8.22.0 → 8.23.1 (version, `resolved`, `integrity` each). `package.json` is unchanged, and no transitive entry moved. The fallback (a scoped `overrides` entry) was not needed.

## 🧪 Phase 3: Testing & Linting

- [x] Ran targeted test suite for changed code — a lockfile re-resolve reaches every toolchain run, so the full suite ran (`npm test`, `npm run test:e2e`).

- [x] Ran lint/type-check on changed code

- [x] **Verification receipt** — see Testing Notes; no code changed, so no duplication, dead code or stale docs (a grep of `README.md`, `AGENTS.md`, `CLAUDE.md`, `VISION.md` and `docs/` for `cross-spawn`, `ws@` and `8.22` finds nothing).

- [x] **External review** — `N/A`: the diff is six lines of lockfile (two `version`/`resolved`/`integrity` triples) with no hand-written code to grade, the shape `SPEC/tasknote-selection.md` would send to a direct edit. The diff was read in full.

- [x] (frontend) Asked the user for visual confirmation — `N/A`: no rendered surface changed; both packages are dev-only (`eslint`, `happy-dom`) and the e2e suite ran on chromium and webkit.

**Choosing a test strategy:** see SPEC.md §"🧪 Phase 3: Testing & Linting".

**Testing Notes:**

Verification receipt (2026-12-04):

- `npm audit` → 0, `found 0 vulnerabilities` (baseline: 2, 1 high and 1 critical)
- `npm audit --omit=dev --audit-level=high` → 0, `found 0 vulnerabilities`
- `npm ls cross-spawn ws` → `eslint@10.15.0 → cross-spawn@7.1.2`; `happy-dom@21.0.4 → ws@8.23.1`
- `npm run typecheck` → 0
- `npm run lint` → 0
- `npm test` → 0, 837 passed (35 files)
- `npm run build:verify` → 0
- `npm run test:e2e` → 0, 54 passed (chromium + webkit)
- `git diff --name-only` → `package-lock.json` (plus the sidequest stub deletion, this note and PLAN.md, all workflow files)

Run note: the first lint and test calls lost their exit codes to a zsh `PIPESTATUS` slip (their output showed no errors and 837 passing). Both were re-run unpiped to get the exit codes above, with the same result. They had not failed.

## 🚀 Phase 4: Closure

- [x] **Doc-drift sweep** — no change for every README §"AI-referenced docs" entry (`README.md`, `AGENTS.md`, `CLAUDE.md`, `.flaitron/PLAN.md`, `VISION.md`, `docs/ADOPT.md`, `docs/WORKFLOW.md`, `docs/REVIEW-LOOP.md`, `docs/GROK-AGENT.md`): none names `cross-spawn` or `ws`.

- [x] Closed — Acceptance ticked or annotated (`N/A` / not met + reason), YAML `status: completed`, PLAN.md line → `Completed YYYY-MM-DD.` stub (standalone → top of `## Completed`; epic child → stays nested under its parent); a section this move leaves empty gets its `(none)` back (see `SPEC/plan-filing.md` §"Empty-section placeholder" if unclear), then tasknote moved to `.flaitron/tasknote/archive/<area>/`

- [x] **Evidence-based recap** drafted — see Final Summary.

- [x] **Learnings** — `N/A`: nothing for the always-loaded layer. DEPLOY-015 already recorded the one reusable fact (plain `npm audit` covers dev deps, so it disagrees with CI's `--omit=dev` gate).

**Final Summary:**

`npm update cross-spawn ws` moved two dev-only packages past their advisory ranges (`cross-spawn` 7.0.6 → 7.1.2, `ws` 8.22.0 → 8.23.1), so plain `npm audit` now reports 0 vulnerabilities. The change is six lines in `package-lock.json`; `package.json` is untouched.

Verification: `npm audit` and `npm audit --omit=dev --audit-level=high` → 0; typecheck, lint, test (837), `build:verify` and e2e (54, chromium + webkit) all → 0.

Refactors: none. Doc verdict: no change. Scope: declared 1 file (`package-lock.json`), changed 1; nothing undeclared. Effect: the full tree is audit-clean, so a future plain `npm audit` that goes red is a new finding.

**Archived:** 2026-12-04
