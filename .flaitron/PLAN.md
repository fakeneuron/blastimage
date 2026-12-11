# blastimage — PLAN.md

## Vision

blastimage is a local Next.js application that helps create the many images needed for new or refreshed websites. Users define multiple prompt tasks, optionally attach reference photos, generate batches of candidate images with Grok Imagine, and work through an iterative review loop: keep the best results, discard the rest, attach targeted feedback to promising ones, and generate refined batches from the keepers until satisfied. Approved images are automatically collected with full provenance and can be exported together with a manifest.

See [.flaitron/core/SPEC.md](core/SPEC.md) for the canonical workflow contract.

## High

(none)

## Medium

(none)

## Low

- [ ] **BI-096** [light]🔧 | imagegen-fs-hygiene — in `lib/imagegenServerFs.ts`: `approvedConflict` tells a confinement refusal from "nothing to replace" by the `'Path escapes'` message prefix and treats every other read failure as no conflict, so BI-032's confirm can be skipped — classify by an `ENOENT` check instead; derive both `mkdir` paths from the resolved target (`dirname(target.value)`) rather than `join(root, …)`; export one round-folder regex from `lib/imagegenUrl.ts` for both `imagegenServerFs.ts` and `terminalRound.ts`. Surfaced by audit 2026-12-10 (Findings #4–#6, Low).
- [ ] **BI-097** [light]🔧 [unattended] | blob-url-vestiges — drop the no-op `retainDisplayUrl` (`ImagegenApi` member, provider, `NOOP_IMAGEGEN` stub) and `ResolvedImage`'s `blob:`-gated retain effect, unfed since BI-045; rewrite `ResolvedImage`'s header and inline comments (folder handle, provider-revoked blob URLs, LRU eviction) to the route-URL + `blobEpoch` cache-buster model; fix `lib/imageBlob.ts`'s "binds the root once", `lib/imagegenClient.ts`'s "every function returns `Result<T>`", and `e2e/helpers.ts`'s testing-contract pointer to `CLAUDE.md` (now `AGENTS.md` §Stack). Surfaced by audit 2026-12-10 (Findings #7–#9, Medium).
- [ ] **BI-102** [moderate] | closed-project-stored-write-race — closed-project stored writes (`generate`'s switched-away save, BI-101's rollback) and a reopen's load can overwrite each other; serialize per project id or compare-and-set.
- [ ] **BI-104** [light] | realpath-pin-mismatch — a bound project whose folder resolves to a different realpath refuses every imagegen write: `pinImagegenRoot` compares strings exactly; rebind to `/link`'s canonical root.
- [ ] **BI-108** [moderate] | load-banner-never-clears — after BI-106 a successful `loadRound` never clears a stale load banner, and the named-round commit still wipes a kept failure (BI-100); clear only `loadRound`'s own message, add tests.
- [ ] **BI-109** [light] | autoload-guard-failed-load — `Workspace.tsx`'s auto-load guard stays set after a failed same-project load (null or rejection), and s1 → linked s2 → s1 starts a second load while the first is pending; key the guard on a load token.
- [ ] **BI-110** [light] | remote-blob-soft-404 — `resolveImageBlob` still exports a remote URL that answers 200 with an HTML "link expired" page; reject non-`image/*`/`video/*` blob types after checking what Grok's CDN returns.
- [ ] **BI-111** [moderate] | autoload-rearm-sync-signal — BI-103's re-arm reads effect-set `openSessionId`; a load dropped before the switch's render commits never re-arms, so reopening skips auto-load. Key it on `loadRound`'s drop signal.
- [ ] **BI-112** [moderate] | unbound-pin-stale-root — `pinImagegenRoot` returns render-captured `imagegen.root` unchecked for an unbound project; a stale closure after `createSession` could write into the previous project's repo.

## Future Opportunities

- [ ] **DEPLOY-006** [light]🔧 [unattended] | typescript-7-revisit — retry TypeScript 5→7 once `typescript-eslint` supports TS 7 (7.1 compiler API). DEPLOY-004 measured: `tsc` and `next build` already clean on 7.0.2; eslint-config-next's typescript-eslint throws at config load; Microsoft dual-install breaks Next 16.3.3. Unblock check: `npm view typescript-eslint peerDependencies`. On landing, drop the `typescript` major-ignore from `.github/dependabot.yml`. Checked 2026-10-19: typescript-eslint 8.72.0, peer still `>=4.8.4 <6.1.0`; no stable TS 7.1.

## Completed

- [x] **BI-095** [light] | remote-blob-status — Completed 2026-12-11.
- [x] **BI-103** [light] | dropped-autoload-guard — Completed 2026-12-11.
- [x] **BI-107** [light] | next-round-stale-session — Completed 2026-12-11.
- [x] **BI-106** [light] | reopen-autoload-clears-kept — Completed 2026-12-11.
- [x] **BI-105** [light] | switch-banner-bleed — Completed 2026-12-10.
- [x] **BI-099** [light] | ref-upload-switch-leak — Completed 2026-12-10.
- [x] **BI-101** [moderate] | closed-project-approve-rollback — Completed 2026-12-10.
- [x] **BI-100** [moderate] | switched-away-error-drop — Completed 2026-12-10.
- [x] **BI-098** [moderate]🧩 | loadround-switch-race — Completed 2026-12-10.
- [x] **BI-094** [moderate]🧩 [unattended] | ref-upload-stale-session — Completed 2026-12-10.
- [x] **BI-093** [!critical] [heavy]🧠 | pin-imagegen-root — Completed 2026-12-10.
- [x] **DEPLOY-016** [light] | dev-audit-cross-spawn-ws — Completed 2026-12-04.
- [x] **BI-092** [light]🔧 [unattended] | app-frame-ancestors — Completed 2026-12-04.
- [x] **DEPLOY-015** [light] | next-16-4-5 — Completed 2026-12-04.
- [x] **BI-091** [light] | review-sheet-rating-escape — Completed 2026-12-04.
- [x] **BI-081** [light] | landing-hsts-promotion — Completed 2026-11-30.
- [x] **BI-090** [light] | brand-casing-visitor-paths — Completed 2026-11-30.
- [x] **BI-082** [light] | cf-account-pin-and-mail — Completed 2026-11-30.
- [x] **BI-089** [light] | folder-export-busy-state — Completed 2026-11-27.
- [x] **BI-088** [moderate] | safari-export-manifest — Completed 2026-11-27.
- [x] **BI-087** [light] | first-clip-app-review — Completed 2026-11-27.
- [x] **BI-EPIC-078** [heavy]🧠 | video-support — Completed 2026-11-26.
  - [x] **BI-078.1** [heavy]🧠 | video-support discovery — Completed 2026-11-12.
  - [x] **BI-078.2** [moderate]🧩 [unattended] | video-round-contract — Completed 2026-11-12.
  - [x] **BI-078.3** [moderate]🧩 [unattended] | file-route-video — Completed 2026-11-12.
  - [x] **BI-078.4** [heavy]🧠 | media-aware-review — Completed 2026-11-12.
  - [x] **BI-078.5** [moderate]🧩 | video-export — Completed 2026-11-13.
  - [x] **BI-078.6** [moderate]🧩 | blast-animate-skill — Completed 2026-11-26.
  - [x] **BI-078.N** [heavy]🧠 | video-support audit — Completed 2026-11-26.
- [x] **BI-085** [light] | round-chip-clip-label — Completed 2026-11-17.
- [x] **BI-079** [light] [unattended] | seo-intent — Completed 2026-11-15.
- [x] **BI-084** [light] | ci-coverage-last-green — Completed 2026-11-15.
- [x] **BI-086** [moderate] | webkit-clip-playback-e2e — not a codec limit: Linux WebKit loaded the clip's metadata (assertions passed); only the spec's `waitForResponse` for the `<video>`'s 206 timed out, since WebKitGTK fetches media via GStreamer outside Playwright's network events. `e2e/clip-playback.spec.ts` now asserts the range directly (`page.request` with `Range: bytes=0-1` → 206 + `Content-Range`); no tasknote. Completed 2026-11-15.
- [x] **CORE-016** [moderate] | grok-block-adoption — Grok block v3 public installed by natabula NAT-595.3 wave (`5fc9544`), no markers (public); duplicate CLAUDE.md prose link to AGENTS.md unlinked so one import remains; no tasknote. Completed 2026-11-11.
- [x] **BI-083** [light] [unattended] | port-registry-citation — Completed 2026-11-10.
- [x] **BI-077** [moderate] | landing-baseline-security-headers — Completed 2026-11-06.
- [x] **BI-80** [light] | ci-job-timeouts — set `timeout-minutes` on every `.github/workflows/ci.yml` job to the NAT-528 defaults: `ci` 30 (unit plus build), `secrets` 15, `landing` 30 (astro check plus build), `e2e` 20→30; no tasknote. Completed 2026-11-05.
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

- [x] **BI-010** [sonnet] | cost-ui — Won't do: SuperGrok is a flat subscription; per-image cost display is not applicable.
