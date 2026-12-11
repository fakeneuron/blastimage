# PLAN Archive

Closed rows moved verbatim from [PLAN.md](PLAN.md) per [Completed rotation](core/SPEC/plan-filing.md#-completed-rotation).

## Completed 2026-11

- [x] **BI-80** [light] | ci-job-timeouts — set `timeout-minutes` on every `.github/workflows/ci.yml` job to the NAT-528 defaults: `ci` 30 (unit plus build), `secrets` 15, `landing` 30 (astro check plus build), `e2e` 20→30; no tasknote. Completed 2026-11-05.

## Completed 2026-10

- [x] **TEST-EPIC-012** [medium]🧩 | test-reach — Completed 2026-10-18.
  - [x] **TEST-012.2** [medium]🧩 [unattended] | webkit-e2e — Completed 2026-10-18.
  - [x] **TEST-012.3** [light]🔧 [unattended] | route-handler-tests — Completed 2026-10-18.
  - [x] **TEST-012.N** [medium]🧩 [unattended] | test-reach audit — Completed 2026-10-18.

- [x] **DEPLOY-013** [light] [unattended] | landing-ci — Completed 2026-10-18.

- [x] **DEPLOY-012** [light] [unattended] | personal-config-audit — Completed 2026-10-17.

- [x] **DEPLOY-011** [medium]🧩 | landing-page — Completed 2026-10-17.

- [x] **CORE-012** [medium] | brand-chamber-reference — Completed 2026-10-17.

- [x] **BI-EPIC-067** [medium]🧩 | sidebar-split — Completed 2026-10-16.
  - [x] **BI-067.2** [light]🔧 | sidebar-pin-draft — Completed 2026-10-15.
  - [x] **BI-067.3** [medium]🧩 | sidebar-draft-input — Completed 2026-10-15.
  - [x] **BI-067.4** [medium]🧩 | sidebar-project-menu — Completed 2026-10-16.
  - [x] **BI-067.N** [medium]🧩 | sidebar-split audit — Completed 2026-10-16.

- [x] **CORE-011** [heavy] | brand-pilot-manifest — Completed 2026-10-14.

- [x] **DEPLOY-EPIC-010** [light]🔧 | gates-green — Completed 2026-10-08.
  - [x] **DEPLOY-010.2** [light]🔧 [unattended] | runtime-advisories — Completed 2026-10-08.
  - [x] **DEPLOY-010.3** [light]🔧 [unattended] | setup-node-align — Completed 2026-10-08.
  - [x] **DEPLOY-010.4** [light]🔧 [unattended] | readme-doctrine-pointer — Completed 2026-10-08.
  - [x] **DEPLOY-010.5** [light]🔧 | push-and-ci-green — Completed 2026-10-08.
  - [x] **DEPLOY-010.N** [light]🔧 [unattended] | gates-green audit — Completed 2026-10-08.

- [x] **CORE-010** [light]🔧 | ci-setup-node-pin — Completed 2026-10-08.

- [x] **BI-066** [light] | docs-layering — Completed 2026-10-07.

- [x] **TEST-011** [light] | e2e-report-artifact — Completed 2026-10-07.

- [x] **TEST-010** [light] | playwright-spine — Completed 2026-10-07.

- [x] **CORE-009** [medium] | flaitron rename review — Completed 2026-10-05.

- [x] **CORE-015** [light]🔧 [unattended] | dev-vars-ignores — landed in CORE-014's commit (split from CORE-014 by 8f4f290 after that run had already made the edit): root `.gitignore` `.dev.vars*` / `!.dev.vars.example`; operator-run `git check-ignore -q --no-index` gave 0/0/0/1 at root and `landing/`. Completed 2026-10-29.

- [x] **CORE-014** [moderate] | secrets-posture — Completed 2026-10-29.

- [x] **BI-076** [moderate] | narrow-viewport-decision — Completed 2026-10-26.

- [x] **DEPLOY-005** [light]🔧 [unattended] | eslint-10-natabula-config — Completed 2026-10-19.

- [x] **BI-073** [light]🔧 [unattended] | dev-url-origin — Completed 2026-10-19.

- [x] **CORE-013** [medium]🧩 | audit-overlay-deltas — Completed 2026-10-19.

- [x] **BI-072** [!critical] [medium]🧩 | imagegen-symlink-confinement — Completed 2026-10-19.

- [x] **BI-074** [light] | adopt-stale-prereq — deleted the bootstrap-era "blastimage must be pushed to GitHub first" prerequisite from `docs/ADOPT.md` §Prerequisites (`origin/main` exists; Troubleshooting still covers an aborted add). Surfaced by audit-docs 2026-10-19 (Finding #2, Low), fixed inline.

- [x] **BI-075** [light] | readme-vision-link — added `VISION.md` to `README.md` §Docs, the only doc index that omitted it. Surfaced by audit-docs 2026-10-19 (Finding #3, Low), fixed inline.

- [x] **DEPLOY-EPIC-014** [light]🔧 | upkeep-honesty — Completed 2026-10-19.
  - [x] **DEPLOY-014.2** [light]🔧 [unattended] | dependabot-claim-reconcile — Completed 2026-10-18.
  - [x] **DEPLOY-014.3** [light]🔧 [unattended] | landing-dep-gates — Completed 2026-10-18.
  - [x] **DEPLOY-014.4** [light]🔧 [unattended] | doc-comment-drift — Completed 2026-10-18.
  - [x] **DEPLOY-014.5** [light]🔧 | arm-dependabot-security — Completed 2026-10-18.
  - [x] **DEPLOY-014.6** [light]🔧 | landing-go-live — Completed 2026-10-19.
  - [x] **DEPLOY-014.N** [light]🔧 | upkeep-honesty audit — Completed 2026-10-19.

- [x] **BI-070** [light] [unattended] | link-late-shift — Completed 2026-10-18.

- [x] **BI-071** [light] [unattended] | approve-teardown-race — Completed 2026-10-18.

- [x] **BI-069** [light] [unattended] | webkit-link-flake — Completed 2026-10-18.

- [x] **BI-068** [light] | safari-focus-restore — Completed 2026-10-18.

## Completed 2026-09

- [x] **TEST-009** [light]🔧 | playwright-exact-pin — Completed 2026-09-24.

- [x] **CORE-5** [medium]🧩 | quality-stack-gaps — Completed 2026-09-24.

- [x] **CORE-6** [medium]🧩 | brand-kit-fill — Completed 2026-09-24.

- [x] **BI-057** [light]🔧 | iterate-save-ack — Completed 2026-09-24.

- [x] **BI-054** [medium]🧩 | gallery-rail — Completed 2026-09-23.

- [x] **BI-055** [medium]🧩 | iterate-discoverability — Completed 2026-09-21.

- [x] **BI-056** [medium]🧩 | round-reload-chip-name — Completed 2026-09-21.

- [x] **BI-EPIC-053** [heavy]🧠 | session-round-navigation — Completed 2026-09-20.
  - [x] **BI-053.1** [heavy]🧠 | session-round-navigation discovery — Completed 2026-09-20.
  - [x] **BI-053.2** [medium]🧩 | project-identity — Completed 2026-09-20.
  - [x] **BI-053.3** [medium]🧩 | round-summaries-auto-ingest — Completed 2026-09-20.
  - [x] **BI-053.4** [heavy]🧠 | round-view-filter — Completed 2026-09-20.
  - [x] **BI-053.5** [medium]🧩 | sidebar-restructure — Completed 2026-09-20.
  - [x] **BI-053.N** [heavy]🧠 | session-round-navigation audit — Completed 2026-09-20.

- [x] **TEST-008** [medium]🧩 | iterate-feedback-modal-e2e — Completed 2026-09-10.

- [x] **TEST-EPIC-007** [heavy]🧠 | playwright-e2e — Completed 2026-09-10.
  - [x] **TEST-007.2** [medium]🧩 | playwright-harness — Completed 2026-09-09.
  - [x] **TEST-007.3** [medium]🧩 | imagegen-link-load-e2e — Completed 2026-09-09.
  - [x] **TEST-007.4** [medium]🧩 | review-keyboard-e2e — Completed 2026-09-09.
  - [x] **TEST-007.N** [light]🔧 | playwright-e2e audit — Completed 2026-09-10.

- [x] **BI-EPIC-052** [medium]🧩 | post-server-doc-currency — Completed 2026-09-09.
  - [x] **BI-052.2** [medium]🧩 | grok-agent-server-surface — Completed 2026-09-09.
  - [x] **BI-052.3** [light]🔧 | adopt-no-backend-claim — Completed 2026-09-09.
  - [x] **BI-052.4** [light]🔧 | ai-referenced-docs-list — Completed 2026-09-09.
  - [x] **BI-052.5** [light]🔧 | comment-claim-fossils — Completed 2026-09-09.
  - [x] **BI-052.N** [light]🔧 | post-server-doc-currency audit — Completed 2026-09-09.

- [x] **BI-051** [light]🔧 | focusable-tabindex-gap — Completed 2026-09-09.

- [x] **TEST-005** [light]🔧 | focus-trap-direct-tests — Completed 2026-09-09.

- [x] **CORE-004** [light]🔧 | just-e2e-inert-verb — Completed 2026-09-09.

- [x] **TEST-006** [light]🔧 | vitest-config-esm — Completed 2026-09-09.

- [x] **DEPLOY-EPIC-007** [medium]🧩 | ci-gate-recovery — Completed 2026-09-09.
  - [x] **DEPLOY-007.2** [light]🔧 | sharp-audit-gate — Completed 2026-09-09.
  - [x] **DEPLOY-007.3** [medium]🧩 | push-backlog-ci-verify — Completed 2026-09-09.
  - [x] **DEPLOY-007.N** [light]🔧 | ci-gate-recovery audit — Completed 2026-09-09.

- [x] **BI-063** [light]🔧 [unattended] | approve-promote-rollback — Completed 2026-09-25.

- [x] **BI-062** [medium]🧩 [unattended] | selection-write-integrity — Completed 2026-09-25.

- [x] **BI-061** [heavy]🧠 | link-race-ownership — Completed 2026-09-25.

- [x] **CORE-8** [light] | doc-drift-inline — ADOPT.md:149/199/201 now say blastimage reads/writes the linked imagegen/ folder (localhost only) with session metadata in localStorage; "⟳ Iterate" → "Iterate →" in REVIEW-LOOP.md:91 and lib/useWorkspace.ts:151; GROK-AGENT.md line-number refs → "inside generate()" and error surfacing → "error banner"; REVIEW-LOOP.md:99 "undo above" → "approve undo below (BI-030.2)". Surfaced by audit 2026-09-25 (Finding #11, Medium; Findings #14–#16, Low), fixed inline.

- [x] **BI-EPIC-060** [heavy]🧠 | review-ux-speed — Completed 2026-09-25.
  - [x] **BI-060.1** [heavy]🧠 | review-ux-speed discovery — Completed 2026-09-24.
  - [x] **BI-060.2** [medium]🧩 | review-progress-status — Completed 2026-09-24.
  - [x] **BI-060.3** [heavy]🧠 | lightbox-review-surface — Completed 2026-09-24.
  - [x] **BI-060.4** [light]🔧 | viewer-mode-layout — Completed 2026-09-25.
  - [x] **BI-060.5** [light]🔧 | kept-badge-e2e-collision — Completed 2026-09-25.
  - [x] **BI-060.N** [heavy]🧠 | review-ux-speed audit — Completed 2026-09-25.

- [x] **BI-059** [light]🔧 | browse-comment-boundary — Completed 2026-09-24.

- [x] **DEPLOY-EPIC-009** [light]🔧 | upkeep-drift — Completed 2026-09-24.
  - [x] **DEPLOY-009.2** [light]🔧 [unattended] | useworkspace-size-fossil — Completed 2026-09-24.
  - [x] **DEPLOY-009.3** [light]🔧 | dependabot-backlog-triage — Completed 2026-09-24.
  - [x] **DEPLOY-009.N** [light]🔧 | upkeep-drift audit — Completed 2026-09-24.

- [x] **DEPLOY-EPIC-008** [medium]🧩 | verification-gate-reach — Completed 2026-09-24.
  - [x] **DEPLOY-008.2** [light]🔧 | push-backlog-ci-verify — Completed 2026-09-24.
  - [x] **DEPLOY-008.3** [light]🔧 | e2e-dev-coexistence — Completed 2026-09-24.
  - [x] **DEPLOY-008.N** [light]🔧 | verification-gate-reach audit — Completed 2026-09-24.

- [x] **BI-EPIC-058** [medium]🧩 | loopback-bind — Completed 2026-09-24.
  - [x] **BI-058.2** [light]🔧 [unattended] | loopback-bind-scripts — Completed 2026-09-24.
  - [x] **BI-058.3** [light]🔧 [unattended] | guard-threat-model-doc — Completed 2026-09-24.
  - [x] **BI-058.N** [light]🔧 | loopback-bind audit — Completed 2026-09-24.

- [x] **CORE-7** [light]🔧 [unattended] | shared-result-and-strings — Completed 2026-09-25.

- [x] **BI-065** [light]🔧 [unattended] | orphan-sweep — Completed 2026-09-25.

- [x] **BI-064** [light]🔧 [unattended] | adopter-docs-disk-era — Completed 2026-09-25.

## Completed 2026-08

- [x] **DEPLOY-004** [heavy]🧠 | typescript-7-upgrade — Completed 2026-08-31.

- [x] **DEPLOY-003** [medium]🧩 | eslint-10-upgrade — Completed 2026-08-30.

- [x] **BI-050** [medium]🧩 | react-hooks-7-effect-cleanup — Completed 2026-08-30.

- [x] **DEPLOY-002** [medium]🧩 | next-16-and-override-drop — Completed 2026-08-30.

- [x] **BI-049** [heavy]🧠 | useworkspace-decomposition-survey — Completed 2026-08-30.

- [x] **BI-048** [light]🔧 | file-route-hardening — Completed 2026-08-30.

- [x] **TEST-EPIC-004** [medium]🧩 | imagegen-server-surface-tests — Completed 2026-08-30.
  - [x] **TEST-004.2** [medium]🧩 | imagegen-route-tests — Completed 2026-08-30.
  - [x] **TEST-004.3** [medium]🧩 | route-guard-coverage — Completed 2026-08-30.
  - [x] **TEST-004.4** [light]🔧 | imagegen-client-tests — Completed 2026-08-30.
  - [x] **TEST-004.N** [light]🔧 | imagegen-server-surface-tests audit — Completed 2026-08-30.

- [x] **CORE-003** [light]🔧 | eslint-next-verify-ignore — Completed 2026-08-30.

- [x] **CORE-002** [light]🔧 | build-clobbers-dev-server — Completed 2026-08-30.

- [x] **BI-044** [light]🔧 | adopt-symlink-path — Completed 2026-08-30.

- [x] **BI-047** [heavy]🧠 | imagegen-project-binding — Completed 2026-08-30.

- [x] **BI-046** [medium]🧩 | imagegen-folder-picker — Completed 2026-08-30.

- [x] **BI-045** [heavy]🧠 | imagegen-server-adapter — Completed 2026-08-29.

- [x] **DEPLOY-001** [light]🔧 | ci-secret-scan — Completed 2026-08-09.

- [x] **BI-043** [medium]🧩 | round-reingest-idempotence — Completed 2026-08-09.

- [x] **BI-EPIC-042** [heavy]🧠 | blob-url-lifetime — Completed 2026-08-09.
  - [x] **BI-042.2** [medium]🧩 | revocation-epoch — Completed 2026-08-09.
  - [x] **BI-042.3** [medium]🧩 | consumer-recovery-test — Completed 2026-08-09.
  - [x] **BI-042.4** [light]🔧 | memoize-imagegen-value — Completed 2026-08-09.
  - [x] **BI-042.N** [light]🔧 | audit — Completed 2026-08-09.

- [x] **BI-041** [light]🔧 | imagegenFs-path-walk-dedup — Completed 2026-08-09.

- [x] **BI-036** [medium]🧩 | unchecked-index-access — Completed 2026-08-09.

- [x] **BI-038** [medium]🧩 | resolved-image-restore-race — Completed 2026-08-09.

- [x] **BI-040** [light]🔧 | jsx-a11y-lint — Completed 2026-08-09.

- [x] **BI-039** [medium]🧩 | remaining-modal-focus — Completed 2026-08-09.

- [x] **BI-EPIC-035** [medium]🧩 | doc-currency-polish — Completed 2026-08-09.
  - [x] **BI-035.2** [medium]🧩 | vision-mode-rewrite — Completed 2026-08-09.
  - [x] **BI-035.3** [light]🔧 | sidebar-aria-labels — Completed 2026-08-09.
  - [x] **BI-035.4** [light]🔧 | review-sheet-src-escape — Completed 2026-08-09.
  - [x] **BI-035.5** [medium]🧩 | lightbox-focus-management — Completed 2026-08-09.
  - [x] **BI-035.N** [light]🔧 | audit — Completed 2026-08-09.

- [x] **TEST-003** [medium]🧩 | modal-chrome-tests — Completed 2026-08-09.

- [x] **TEST-EPIC-002** [heavy]🧠 | component-test-coverage — Completed 2026-08-09.
  - [x] **TEST-002.2** [medium]🧩 | review-grid-tests — Completed 2026-08-09.
  - [x] **TEST-002.3** [medium]🧩 | task-detail-tests — Completed 2026-08-09.
  - [x] **TEST-002.4** [medium]🧩 | lightbox-tests — Completed 2026-08-09.
  - [x] **TEST-002.5** [light]🔧 | gallery-bulk-tests — Completed 2026-08-09.
  - [x] **TEST-002.6** [light]🔧 | import-reference-tests — Completed 2026-08-09.
  - [x] **TEST-002.N** [light]🔧 | component-test-coverage audit — Completed 2026-08-09.

- [x] **BI-037** [light]🔧 | dependabot-actions-ecosystem — Completed 2026-08-09.

- [x] **BI-EPIC-034** [heavy]🧠 | dependency-vuln-gate — Completed 2026-08-09.
  - [x] **BI-034.2** [light]🔧 | relax-next-pin — Completed 2026-08-08.
  - [x] **BI-034.3** [medium]🧩 | ci-audit-step — Completed 2026-08-08.
  - [x] **BI-034.4** [light]🔧 | dependabot-config — Completed 2026-08-08.
  - [x] **BI-034.5** [medium]🧩 | secret-scan-decision — Completed 2026-08-08.
  - [x] **BI-034.N** [light]🔧 | dependency-vuln-gate audit — Completed 2026-08-09.

- [x] **BI-033** [medium]🧩 | delete-slug-guard — Completed 2026-08-08.

- [x] **BI-032** [medium]🧩 | approved-collision-guard — Completed 2026-08-08.

- [x] **BI-EPIC-031** [medium]🧩 | generation-mode-clarity — Completed 2026-08-08.
  - [x] **BI-031.2** [light]🔧 | provider-absent-ux — Completed 2026-08-08.
  - [x] **BI-031.3** [light]🔧 | readme-mode-labels — Completed 2026-08-08.
  - [x] **BI-031.4** [light]🔧 | orphan-config-cleanup — Completed 2026-08-08.
  - [x] **BI-031.5** [light]🔧 | generate-comment-drift — Completed 2026-08-08.
  - [x] **BI-031.N** [light]🔧 | audit — Completed 2026-08-08.

- [x] **BI-EPIC-030** [heavy]🧠 | silent-drift-surfacing — Completed 2026-08-08.
  - [x] **BI-030.2** [medium]🧩 | reversible-approve — Completed 2026-08-08.
  - [x] **BI-030.3** [medium]🧩 | rename-slug-guard — Completed 2026-08-08.
  - [x] **BI-030.4** [medium]🧩 | schema-mismatch-banner — Completed 2026-08-08.
  - [x] **BI-030.N** [light]🔧 | silent-drift-surfacing audit — Completed 2026-08-08.

- [x] **BI-EPIC-029** [heavy]🧠 | imagegen-byte-resolution — Completed 2026-08-08.
  - [x] **BI-029.2** [heavy]🧠 | resolve-image-blob-seam — Completed 2026-08-07.
  - [x] **BI-029.3** [medium]🧩 | export-imagegen-regression — Completed 2026-08-08.
  - [x] **BI-029.4** [light]🔧 | blob-cache-bounds — Completed 2026-08-08.
  - [x] **BI-029.N** [light]🔧 | audit — Completed 2026-08-08.

- [x] **TEST-EPIC-001** [heavy] | test-gate-coverage — Completed 2026-08-07.
  - [x] **TEST-001.2** [light] | vitest-include-tsx — Completed 2026-08-06.
  - [x] **TEST-001.3** [medium] | workspace-autoload-test — Completed 2026-08-06.
  - [x] **TEST-001.N** [light] | audit — Completed 2026-08-07.

## Completed 2026-07

- [x] **BI-028** [medium] | supabase-to-r2-neon — Completed 2026-07-07.

## Completed 2026-06

- [x] **BI-027** [light] | image-lightbox — Completed 2026-06-24.

- [x] **BI-026** [light] | autoload-round — Completed 2026-06-18.

- [x] **BI-025** [light] | workflow-terminal-xref — Completed 2026-06-18.

- [x] **BI-EPIC-024** [heavy] | review-loop — Completed 2026-06-18.
  - [x] **BI-024.1** [heavy] | load-round-ingest — Completed 2026-06-18.
  - [x] **BI-024.2** [heavy] | next-round-request — Completed 2026-06-18.
  - [x] **BI-024.3** [heavy] | gen-iterate-skills — Completed 2026-06-18.
  - [x] **BI-024.4** [heavy] | audit — Completed 2026-06-18.

- [x] **BI-023** [heavy] | grok-hosted-gen — Completed 2026-06-16.

- [x] **BI-EPIC-022** [heavy] | hosted-webapp — Completed 2026-06-16.
  - [x] **BI-022.1** [heavy] | discovery — Completed 2026-06-15.
  - [x] **BI-022.2** [heavy] | storage-adapter-seam — Completed 2026-06-15.
  - [x] **BI-022.3** [heavy] | supabase-auth-schema — Completed 2026-06-16.
  - [x] **BI-022.4** [heavy] | cloud-images-buckets — Completed 2026-06-16.
  - [x] **BI-022.5** [heavy] | cloudflare-deploy — Completed 2026-06-16.
  - [x] **BI-022.6** [heavy] | oauth-login — Completed 2026-06-16.
  - [x] **BI-022.7** [heavy] | session-importer — Completed 2026-06-16.
  - [x] **BI-022.8** [heavy] | audit — Completed 2026-06-16.

- [x] **BI-EPIC-021** [heavy] | adopter-workflow-ux — Completed 2026-06-14.
  - [x] **BI-021.1** [heavy] | discovery — Completed 2026-06-14.
  - [x] **BI-021.2** [heavy] | export-folder-write — Completed 2026-06-14.
  - [x] **BI-021.3** [heavy] | import-builder — Completed 2026-06-14.
  - [x] **BI-021.4** [heavy] | review-sheet — Completed 2026-06-14.
  - [x] **BI-021.5** [heavy] | adopter-playbook — Completed 2026-06-14.
  - [x] **BI-021.6** [heavy] | audit — Completed 2026-06-14.

- [x] **BI-020** [light] | adopter-repo-layout — Completed 2026-06-11.

- [x] **BI-019** [heavy] | task-import — Completed 2026-06-11.

- [x] **BI-018** [sonnet] | adopter-usage-guide — Completed 2026-06-11.

- [x] **BI-017** [sonnet] | generated-quota — Completed 2026-06-10.

- [x] **BI-014** [sonnet] | submodule-adopt — Completed 2026-06-10.

- [x] **CORE-EPIC-001** [opus] | code-quality-sweep — Completed 2026-06-10.
  - [x] **CORE-001.1** [opus] | code-quality-sweep discovery — Completed 2026-06-10.
  - [x] **CORE-001.2** [opus] | lib-quality — Completed 2026-06-10.
  - [x] **CORE-001.3** [opus] | component-quality — Completed 2026-06-10.
  - [x] **CORE-001.4** [opus] | config-docs-strays — Completed 2026-06-10.
  - [x] **CORE-001.5** [opus] | audit — Completed 2026-06-10.

- [x] **BI-001** [opus] | types — Completed 2026-06-06.

- [x] **BI-002** [opus] | persistence — Completed 2026-06-06.

- [x] **BI-003** [opus] | layout — Completed 2026-06-06.

- [x] **BI-004** [opus] | ref-library — Completed 2026-06-06.

- [x] **BI-007** [opus] | generate — Completed 2026-06-06.

- [x] **BI-005** [opus] | review-grid — Completed 2026-06-06.

- [x] **BI-006** [opus] | feedback — Completed 2026-06-06.

- [x] **BI-009** [opus] | end-to-end — Completed 2026-06-06.

- [x] **BI-008** [sonnet] | gallery — Completed 2026-06-06.

- [x] **BI-011** [sonnet] | grok-handoff — Completed 2026-06-07.

- [x] **BI-012** [sonnet] | docs — Completed 2026-06-07.

- [x] **BI-013** [grok] | grok-live-test — Completed 2026-06-07.

- [x] **BI-016** [light] | docs-refresh — Completed 2026-06-08.

- [x] **BI-015** [opus] | batch-generate — Completed 2026-06-10.
