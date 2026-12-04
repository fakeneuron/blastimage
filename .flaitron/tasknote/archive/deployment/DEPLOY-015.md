---
title: next-16-4-5
status: completed
tags: [deploy, dependencies, security]
created: 2026-12-04
due:
related-tasks: [DEPLOY-002]
touches:
  - package.json
  - package-lock.json
---

# DEPLOY-015 | next-16-4-5

[← PLAN.md](../PLAN.md) · ✅ Completed · 🔗 [[DEPLOY-002]]

## 🎯 Goal

Bump `next` from 16.4.3 to 16.4.5 so `npm audit --omit=dev` stops reporting the Next.js advisories (affected range 16.0.0 – 16.4.4), with every repo gate still green.

## ✅ Acceptance

- [x] Resolved `next` is 16.4.5 and `package.json` declares `^16.4.5` — `node -p "require('./node_modules/next/package.json').version"` prints `16.4.5`; `grep -q '"next": "\^16.4.5"' package.json`
- [x] `npm audit --omit=dev` reports no `next` advisory — `npm audit --omit=dev` exits 0
- [x] CI's gate still passes — `npm audit --omit=dev --audit-level=high` exits 0
- [x] Types clean — `npm run typecheck` exits 0
- [x] Lint clean — `npm run lint` exits 0
- [x] Unit tests pass — `npm test` exits 0
- [x] Production build succeeds — `npm run build` exits 0
- [x] e2e passes — `npm run test:e2e` exits 0
- [x] Diff is only `package.json` + `package-lock.json` — `git diff --name-only`

## 🧩 Subtasks

- [x] `npm install next@16.4.5` (rewrites the `package.json` range and the lockfile entry)
- [x] Confirm the lockfile diff touches only `next` and its own `@next/*` / transitive pins
- [x] Run the five repo gates plus both audit commands
- [x] Close; note that Dependabot PR #19 is now superseded

## 🔗 Related

- [[DEPLOY-002]] — the Next 15→16 move; same shape of bump, and it established the `npm audit --omit=dev --audit-level=high` CI gate as the measurement.

---

## 📝 Phase 1: Discovery

- [x] Reviewed the task entry in PLAN.md

- [x] **Relevance Assessment**

  **Verdict:** Proceed
  **Rationale:** `npm audit --omit=dev` today reports 1 moderate-severity package (`next`, range 16.0.0 – 16.4.4, 7 advisories), "fix available via `npm audit fix`". The tree is on 16.4.3. A patch bump is the whole fix and Dependabot PR #19 (`next-16.4.5`) ran all four checks green (ci, gitleaks, landing, Playwright e2e).

- [x] Read relevant source files — `package.json` pins `"next": "^16.4.3"`; `package-lock.json` resolves `node_modules/next` at 16.4.3. `npm view next@16.4.5` peers (`react ^19`, `react-dom ^19`) are satisfied by the pinned `react`/`react-dom` 19.3.0. `eslint-config-next` is not a dependency (replaced by `@next/eslint-plugin-next` in DEPLOY-002), so nothing else needs to move in step.

- [x] **Best Practices Review** — `N/A`: dependency-pin change only, no code or module-boundary work.

- [x] **Archive skim** — `archive/deployment/` checked (`<area>` confirmed against the README table: `DEPLOY-*` → `archive/deployment/`). Load-bearing: **DEPLOY-002** (Next 15→16, established the audit gate as the acceptance measurement; also records the `eslint-config-next` / flat-config changes that make this patch bump independent of lint config). No prior bump of `next` within 16.x.

- [x] **Drift check** — PLAN line matches the tree: `^16.4.3` in `package.json`, 16.4.3 in the lockfile, 16.4.5 exists on npm. One premise softer than the line reads: CI runs `npm audit --omit=dev --audit-level=high` (`.github/workflows/ci.yml:215`, `:279`), and these advisories are **moderate**, so that gate does not fail on them today. The bump is still wanted (it clears the advisories and the plain `npm audit` report); the Acceptance therefore checks both the plain audit and the high-level gate rather than treating the high gate as the discriminator.

- [x] Asked clarifying questions OR logged "No clarifications needed" with explicit assumptions — No clarifications needed (--fast). Assumptions: `npm install next@16.4.5` is the right mechanism (vs. `npm audit fix`, which can move unrelated packages); the `package.json` range moves to `^16.4.5`, matching Dependabot's PR; nothing is pushed.

- [x] Subtasks above populated with ordered steps; YAML `touches:` declared

**Discovery Notes:** Discovery surfaced no significant deviation → skip 🛠️.

## 🛠️ Phase 2: Execution

- [x] **Pattern survey** — `N/A`: no code shape; the repo already pins `next` as a caret range plus a lockfile entry, and DEPLOY-002 bumped it the same way.

- [x] **Minimal refactor gate** — no refactor; the diff is the version bump only.

- [x] Implemented the minimal solution

- [x] Updated/added tests for non-trivial behavior — `N/A`: no behavior change; the existing 837 unit tests and 50 e2e tests are the check.

**Implementation Notes:** `npm install next@16.4.5` (3m, slow registry) → `package.json` `^16.4.3` → `^16.4.5`; lockfile moved `next`, `@next/env` and the nine `@next/swc-*` platform pins from 16.4.3 to 16.4.5 (41 lines changed, nothing else). The install-time audit line ("2 vulnerabilities (1 high, 1 critical)") is the full tree including dev deps; see Testing Notes.

## 🧪 Phase 3: Testing & Linting

- [x] Ran targeted test suite for changed code — the change is a framework bump, so the full suite ran (`npm test`, `npm run test:e2e`).

- [x] Ran lint/type-check on changed code

- [x] **Verification receipt** — see Testing Notes; no dead code or stale docs (a `16.4.3` grep over docs and config finds only this task's own workflow files).

- [x] **External review** — `N/A`: the diff is a two-file version pin plus its lockfile regeneration, with no hand-written code to grade — the shape `SPEC/tasknote-selection.md` would have sent to a direct edit. The lockfile diff was read in full: only `next`, `@next/env` and the nine `@next/swc-*` entries changed.

- [x] (frontend) Asked the user for visual confirmation — `N/A`: no rendered surface changed; the bump is behaviorally covered by the e2e suite on chromium and webkit (`--fast`, operator owns any visual check).

**Choosing a test strategy:** see SPEC.md §"🧪 Phase 3: Testing & Linting".

**Testing Notes:**

Verification receipt (2026-12-04):

- `node -p "require('./node_modules/next/package.json').version"` → `16.4.5`; `grep -q '"next": "\^16.4.5"' package.json` → exit 0
- `npm audit --omit=dev` → `found 0 vulnerabilities`, exit 0 (before the bump: 1 moderate package, 7 advisories)
- `npm audit --omit=dev --audit-level=high` → `found 0 vulnerabilities`, exit 0
- `npm run typecheck` → exit 0
- `npm run lint` → exit 0
- `npm test` → exit 0, 837 passed
- `npm run build` → exit 0
- `npm run test:e2e` → exit 0, 50 passed (chromium + webkit)
- `git diff --name-only` → `package-lock.json`, `package.json` (matches `touches:`)

Not caused by this change, outside its scope and outside CI's `--omit=dev` gate: plain `npm audit` still reports two **dev-only** advisories — `cross-spawn` 7.0.0–7.0.6 (critical, Windows-only command injection) and `ws` 8.0.0–8.22.2 (high, pong-flood DoS). Both list "fix available via `npm audit fix`". Filed as a follow-up at closure rather than widening this diff.

## 🚀 Phase 4: Closure

- [x] **Doc-drift sweep** — no change: the README §"AI-referenced docs" list names no doc carrying the `next` version, and a `16.4.3` grep over docs and config finds only this task's own workflow files.

- [x] Closed — Acceptance ticked or annotated (`N/A` / not met + reason), YAML `status: completed`, PLAN.md line → `Completed YYYY-MM-DD.` stub (standalone → top of `## Completed`; epic child → stays nested under its parent); a section this move leaves empty gets its `(none)` back (see `SPEC/plan-filing.md` §"Empty-section placeholder" if unclear), then tasknote moved to `.flaitron/tasknote/archive/<area>/`

- [x] **Evidence-based recap** drafted — changed files, verification results, refactors, doc verdict, `touches:` reconciliation (`git diff --name-only` vs declared), maintainability effect

- [x] **Learnings** — `N/A`: nothing for the always-loaded layer. One reusable fact, kept here only: `npm install`'s trailing audit line covers dev dependencies, so it disagrees with CI's `--omit=dev` gate.

**Final Summary:** Bumped `next` 16.4.3 → 16.4.5 (`package.json` `^16.4.5`, lockfile regenerated; `@next/env` and nine `@next/swc-*` pins moved with it). `npm audit --omit=dev` went from 1 moderate package (7 advisories) to 0, and typecheck, lint, 837 unit tests, build and 50 e2e tests all pass. `touches:` matches `git diff --name-only` exactly. Dependabot PR #19 is now redundant and can be closed. Two dev-only advisories (`cross-spawn`, `ws`) remain in plain `npm audit` and were filed as a follow-up.

**Archived:** 2026-12-04
