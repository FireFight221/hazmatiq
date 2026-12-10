# EMERGENZ release checkpoint — 2026-12-10

## Codespace recovery continuation — 2026-12-10

- Reopened on `decon-operational-readiness-20261209` at `c1046a3`; the branch still matches `origin/decon-operational-readiness-20261209` before this recovery checkpoint.
- Preserved the Codespaces export commit `b4976b4` (parent `c1046a3`) as the source of the recovered screenshots, validation artifacts, `emergenz-plume-liquid-spill.patch`, and pending `server/public/script.js` changes. No recovery/export branch was present on the configured remote; no reset, clean, merge, or production-data mutation was performed.
- Completed the interrupted plume persistence correction: async weather refreshes retain the incident's last saved weather description/snapshot, the validated plot captures the incident record after its request completes, and coordinate-only locations populate the operator-facing location fields used by the replay snapshot. Applying a calculated release rate now also propagates the confirmed leak-point phase into the shared release-phase control.
- Render production remains `emergenz` (`srv-davkdq0u01pc73f463b0`) on `current-hazscope-migration`, with deploy `dep-dcd2ultg1s2s73ffsokg` live from merge commit `5cad13c`. Recent error logs are empty; the single instance is healthy with low CPU/memory. Direct endpoint probing from this Codespace was blocked by restricted DNS, so the Render MCP state and retained release evidence remain the authoritative production confirmation.
- Recovery host snapshot: workspace volume 32G total / 4.2G free, 7.8G memory / 5.4G available, 2 CPUs, no swap, and no stranded application/test process. No historical Codespaces diagnostic evidence was found locally, so the prior interruptions cannot be attributed to a confirmed cause.

## Recovery state

- Existing PR: #28, `decon-operational-readiness-20261209` → `current-hazscope-migration`.
- Recovered release candidate: `e701ccf4bcca3f6439aed786f3cd4bf9902d378c`.
- No reset, clean, overwrite, duplicate PR, or customer-data discard performed.
- This checkpoint is updated with the interactive plume correction before release work continues.

## Plume blocker diagnosis and correction

- A browser refresh could leave weather inputs partially populated while the workspace was still resolving location/weather/map state. Plot is now disabled during workspace refresh and while a plot request is in flight.
- Automatic planning could run before the operator confirmed the airborne release phase. Airborne readiness and model input parsing now require Gas / vapor, Aerosol / mist, or Two-phase confirmation; the manual Plot action also cancels a pending automatic timer.
- `/api/plume/run` returned a valid modeled result, but a later command-panel refresh overwrote the explicit completion state. Modeled AEGL zone and centerline state is now applied before the final operator-facing completion summary.
- Optional Census/facility enrichment is now asynchronous after modeled geometry is rendered; external receptor-source delays cannot block the critical plume result, map, or saved workflow.
- ERG protective-action overlays remain separate from modeled AEGL geometry and are not substituted for calculated dispersion output.

## Fresh browser evidence

- Interactive Playwright regression passed against a freshly initialized and seeded SQLite server using the actual Hazard ID search, verified suggestion, location entry, weather selection, container release-phase confirmation, and Plot Plume button.
- Verified one `POST /api/plume/run` response with HTTP 200, rendered satellite map, modeled AEGL zones, modeled plume/centerline, and ERG Protective Action layer inactive.
- New screenshot: `artifacts/plume-browser-smoke-ammonia-20261210.png`.
- Permanent command: `npm run test:browser:plume`.

## Verification and next steps

- Focused plume suite: 97 tests passed, including ammonia API geometry, liquid spill/ERG separation, Gaussian/DEGADIS selection, release-rate workflows, validation, workspace runtime, and map-layer contracts.
- Root typecheck, server lint, and `git diff --check` pass after the correction.
- Next: run full root/server tests and production Docker verification; commit and push this coherent checkpoint to the existing PR branch; verify protected checks; merge PR #28 through GitHub protection; wait for Render deployment; verify live commit/version; then run the authenticated production training-incident plume workflow and capture a new production screenshot.
- Outstanding infrastructure/scientific disclosure: plume output remains explicitly planning-only and not independently validated; retain all existing source attribution, safeguards, and validation disclosures.

## Protected-check recovery

- The first protected run after `b4a477f` exposed two CI-environment defects before merge: the monitoring smoke job did not install its Playwright Chromium binary, and the clean GitHub runner did not initialize the shared SQLite regression database before the root API suite.
- Corrective workflow changes now install Chromium explicitly and initialize/seed the shared regression database before verification. No application scope or scientific safeguard was reduced.

## Merge and production state

- Protected GitHub checks passed: `verify` and `monitoring-check`.
- PR #28 merged through GitHub protection at `5cad13c5446ed583ab28db2ca51e0a8b71808765`.
- Render deploy `dep-dcd2ultg1s2s73ffsokg` is live for that merge commit.
- Live `/health` returned 200; live `/app-version.json` reports commit `5cad13c` and build `d3d324ba8c602d12`.
- Live unauthenticated `/api/manifest` correctly returns `401 SIGN_IN_REQUIRED`.
- Codespace resource snapshot after release: 4.3 GiB disk available at 86% used; 4.2 GiB memory available; no swap; no stranded application/test process. This does not establish historical cause for earlier Codespace shutdowns, but disk pressure is now material and should be monitored.

## Remaining acceptance blocker

- The required authenticated production training-incident plume run and new live screenshot cannot be executed without an authorized production account/session. No production credentials are present in the workspace, and no authentication bypass is permitted. Resume from this checkpoint with an authorized temporary training account or an authenticated browser session; then run `npm run test:browser:plume` against the live authenticated base with a production screenshot path and verify the same independent modeled/ERG layer assertions.
