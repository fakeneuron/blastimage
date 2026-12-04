---
title: dev-audit-cross-spawn-ws
status: sidequest
priority: Low
pickup: next-chat
created: 2026-12-04
parent: DEPLOY-015
---

# DEPLOY-016 | dev-audit-cross-spawn-ws

[← PLAN.md](../PLAN.md) · 📌 Sidequest (filed 2026-12-04)

## Idea

Plain `npm audit` (dev deps included) still reports `cross-spawn` 7.0.0–7.0.6 (critical, Windows-only command injection) and `ws` 8.0.0–8.22.2 (high, pong-flood DoS), both "fix available". Outside CI's `--omit=dev` gate and pre-existing. Fix with a targeted lockfile update (`npm update cross-spawn ws`), not a blanket `npm audit fix`, then rerun typecheck, lint, test, build and e2e.

## Resume anchor

Closing DEPLOY-015 (next 16.4.3 → 16.4.5): committed locally as 9400bdb, next move is the recap and next-task suggestion.
