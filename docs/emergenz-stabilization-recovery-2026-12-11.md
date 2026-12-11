# EMERGENZ stabilization recovery checkpoint — 2026-12-11

## Recovery state

- Recovery branch: `incident-sync-reconciliation-20261211`
- Recovery base: `28c708a` (`Merge pull request #29 from FireFight221/decon-operational-readiness-20261209`)
- The branch was recovered with the working changes preserved. No reset, clean, rebase, database reset, or production-data mutation was performed.
- The local `origin/current-hazscope-migration` ref also pointed to `28c708a` at recovery. Remote network inspection was unavailable because GitHub DNS was blocked, and `.git/FETCH_HEAD` is read-only in this Codespace.
- The prior Codespaces shutdown has no local previous-boot journal or diagnostic record. The current host snapshot was 4.2 GiB free on the 32 GiB workspace volume, 4.8 GiB memory available, 2 CPUs, no swap, and no stranded application/test process.

## Recovered implementation scope

- Incident sync authorization denials now quarantine rather than retry-loop: complete local records remain visible, are durably indexed when storage permits, can be downloaded, and can be retried only after access is restored. Tenant and membership checks remain fail-closed; organization owners can reconcile legacy records without membership rows.
- Release pins are non-draggable and ordinary map clicks are ignored until the operator confirms “Change Release Location” or uses Manual Entry. Explicit relocation invalidates/reassesses the prior modeled result and never auto-plots.
- ERG initial-isolation labels use a screen-space DOM overlay with containment, collision checks, color-matched leader lines, and cleanup across map movement, pitch, resize, visibility changes, and basemap changes.
- ERG protective action is independently loadable and rendered without replacing or clearing calculated plume geometry. Physical release types no longer include `erg-isolation`; liquid spill remains a physical source record and explicitly points to the separate ERG guidance layer.
- Map controls are consolidated into an always-visible compact toolbar with no Map Options dropdown. Existing Help & Support contrast and standalone plume/incident/weather workflows remain covered by the regression suite.

## Verification completed after recovery

- Focused recovered suite: 95 tests passed.
- Root regression: 85 files / 805 tests passed.
- Server regression: 16 files / 155 tests passed.
- Root typecheck and server typecheck passed.
- Root lint passed with 0 errors and 9 pre-existing `no-explicit-any` warnings.
- `git diff --check` passed.
- Real Playwright plume smoke passed on a fresh local server: one HTTP 200 modeled run, AEGL zones and centerline rendered, ERG protective action independently inactive, no page errors.
- Real Playwright location/ERG workflow passed on viewports 1440, 768, and 390: labels contained and non-overlapping, clean toggle behavior, independent ERG overlay, ordinary click lock, explicit relocation, and no automatic second plume run.
- Browser evidence: `artifacts/plume-browser-smoke-ammonia.png` (local recovery evidence; not production evidence).

## Remaining release gates

## Incident Command continuation — 2026-12-11

- The interrupted Start Incident / Join Incident work was resumed on `incident-sync-reconciliation-20261211` without resetting, stashing, deleting, or rewriting the existing stabilization changes. Verified implementation commit `3916fa7` is pushed to `origin/development`; the pre-existing plume browser artifact remains untracked and preserved.
- Starting a new incident now creates and saves an active incident before opening Command, so the incident name, location, chemical, facility, and Command Overview render immediately. The active indicator is lifecycle-based and clears when the incident is completed or closed.
- The oversized embedded Join This Incident panel was removed. Join requests are available only through an intentional compact modal for a valid saved active incident. Owners and approved members/commanders are excluded from join requests; authorized commanders receive a compact Manage Personnel control and pending-request badge. Closed, archived, placeholder, unsaved, training, and exercise records fail closed.
- Regression coverage now includes creation, owner access, additional responder request and approval, rejection, membership exclusion, closure, join-request authorization, responsive layout, and intentional join-form visibility. Release-duration workflow verification passed separately: `release-rate-workflows` 4 tests and `plume-chemical-workflow` 8 tests.
- Sequential verification completed: focused UI 24 tests passed; focused server join workflow 14 tests passed; root regression 85 files / 806 tests passed; server regression 16 files / 155 tests passed; root and server typechecks passed; lint passed with 0 errors and 9 pre-existing warnings; `git diff --check` passed. A fresh local Playwright Command workflow passed at 1440, 768, and 390 pixels, including active-to-closed lifecycle and no horizontal overflow.
- No merge or deployment was performed. Production verification is intentionally deferred until an approved deployment; no production functionality is being reported as verified by this continuation.

## Codespaces shutdown evidence and durable recommendation

- The current workspace volume is the only concrete resource concern: 32 GiB total, 26 GiB used, 4.2 GiB available (87%). `/tmp` has 38 GiB available. Memory is not currently constrained: 7.8 GiB total, approximately 5.3 GiB available, and no swap. These snapshots do not establish an OOM shutdown.
- `journalctl -b -1` reports that no previous boot journal exists, so there is no local evidence identifying a kernel, container, or Codespaces host shutdown cause. The earlier local-listener `EPERM` was a sandbox permission boundary, not evidence of an application crash.
- Recommended durable controls, based on this evidence: keep at least 15–20% workspace disk free by removing only verified disposable test output/caches; continue bounded, sequential test/browser/build operations; checkpoint and push after each verified milestone; and have the Codespaces administrator review auto-stop/idle settings plus host lifecycle logs, because those records are unavailable inside this workspace. Do not attribute the shutdown to memory or the plume engine without new diagnostics.

- Recovery milestone committed as `06ceb2c` (`Recover EMERGENZ stabilization safeguards`) and pushed to `origin/development` with the repository-required credential-safe workflow. `HEAD` and `origin/development` matched after push.
- GitHub comparison shows `development` is one commit ahead of `current-hazscope-migration` with no divergence, but protected PR creation was rejected by the connected integration with HTTP 403 (`Resource not accessible by integration`). No protection bypass was attempted. The commit currently has no reported GitHub Actions runs or status checks.
- Render inspection confirmed the production `emergenz` service is healthy and configured to auto-deploy `current-hazscope-migration`. The current live deploy remains `28c708a`; `/health` returned 200 and `/app-version.json` returned commit `28c708a`, so the recovered milestone is not production-live. Render log retrieval returned HTTP 503 because Loki was unavailable.
- Authenticated production plume verification still requires an authorized production session; no authentication bypass is permitted.
