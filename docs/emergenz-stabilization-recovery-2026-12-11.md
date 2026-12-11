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

- Recovery milestone committed as `06ceb2c` (`Recover EMERGENZ stabilization safeguards`) and pushed to `origin/development` with the repository-required credential-safe workflow. `HEAD` and `origin/development` matched after push.
- GitHub comparison shows `development` is one commit ahead of `current-hazscope-migration` with no divergence, but protected PR creation was rejected by the connected integration with HTTP 403 (`Resource not accessible by integration`). No protection bypass was attempted. The commit currently has no reported GitHub Actions runs or status checks.
- Render inspection confirmed the production `emergenz` service is healthy and configured to auto-deploy `current-hazscope-migration`. The current live deploy remains `28c708a`; `/health` returned 200 and `/app-version.json` returned commit `28c708a`, so the recovered milestone is not production-live. Render log retrieval returned HTTP 503 because Loki was unavailable.
- Authenticated production plume verification still requires an authorized production session; no authentication bypass is permitted.
