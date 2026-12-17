# EMERGENZ Plume / Command / Weather Checkpoint — 2026-12-17

Branch: `feature/official-ics-forms-correction-20261217`

## Completed in this checkpoint

- Command Dashboard now rehydrates its plume snapshot from the active incident's persisted `plumeModelResults` instead of relying only on the in-memory command object.
- Persisted results that no longer match the current incident inputs remain identifiable as retained historical evidence and are labeled `Needs Verification` with an explicit reassessment warning.
- An older in-flight `/api/incidents` response can no longer quarantine or block a newer local mutation. The newer queued mutation keeps its identity and advances to the server revision for retry.
- Plume saves report a local-storage failure instead of silently claiming an incident save completed.
- Manage Personnel keeps its full label and pending-request badge visible across responsive widths.
- Weather verification spans the weather control width and includes source, station, status, observation timestamp, local time with timezone, and freshness in readable rows.
- Existing plume calculations, geometry, thresholds, ERG distances, independent planning storage, incident security, and synchronization contracts remain unchanged.

## Verification evidence

- Root regression: `87` files, `816` tests passed; focused post-checkpoint suite: `96` tests passed.
- Server regression: `16` files, `155` tests passed with `--testTimeout=15000` to accommodate the existing Hydrazine numerical test under Codespaces load.
- Root and server typechecks passed.
- Root and server lint passed; root retains the existing nine `no-explicit-any` warnings in `test/guided-response-decision-builder.test.ts`.
- Headless browser verification passed for plume persistence through Command/Reports navigation and browser reload, stale-result labeling, desktop/tablet/mobile widths, full-width weather review rows, and Manage Personnel label/badge fit.

No deployment was performed. The existing protected draft pull request remains the release gate.
