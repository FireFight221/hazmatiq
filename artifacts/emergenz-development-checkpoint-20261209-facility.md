# EMERGENZ development checkpoint — Facility Intelligence — 2026-12-09

## Recovery state

- Production branch `current-hazscope-migration` is merged at `36c0b70c8836a77e6a3d47c9217f36383000fd84` (PR #23).
- Render service `emergenz` is live from that commit in Virginia; deploy `dep-dccbfup42hec73ead53g` is `live`.
- Recovery branch `dashboard-respond-prepare-20261209` remains preserved.
- Current development branch: `facility-intelligence-preplan-20261209`.
- Current verified commit: `35abcdf89ed77bd59cb25e2514a772014144148f`.
- Feature branch was pushed and its upstream resolves to the same SHA.
- Existing `artifacts/`, `emergenz-plume-liquid-spill.patch`, `server/local.db`, customer records, and scientific validation evidence were not staged or deleted.

## Production verification

- `https://app.getemergenz.com/health` returned HTTP 200 with `{ "ok": true }`.
- `https://app.getemergenz.com/app-version.json` returned HTTP 200 and reported commit `36c0b70`.
- Render error logs were empty; the service had one running instance.
- Render CPU and memory metrics were low and stable; no HTTP latency series was available in the queried window.
- Unauthenticated `/api/manifest`, `/api/planning/pipeline-intelligence`, and `/api/monitoring/integrations/readiness` returned HTTP 401 `SIGN_IN_REQUIRED` as required by production auth mode.
- A production authenticated success probe was not run because no authorized production account credentials were available in the Codespace. Local authenticated session, CSRF, tenant-isolation, planning, Tier II, and ICS API tests passed.

## Completed implementation

- Facility Intelligence search now presents matching authorized local facility records instead of silently selecting the first record.
- Facility Profile review loads source-labeled facility details, reported chemical inventory, and facility contacts through the existing `/api/facilities/:id` contract.
- Profile review supports explicit handoff into a draft Facility Pre-Plan or an active Incident Command record; without an active incident it does not mutate incident state.
- E-Plan remains an explicit user-authorized external login/import boundary. No credential collection, scraping, fabricated facility geometry, or scientific data changes were introduced.

## Validation

- Root typecheck: passed.
- Root lint: passed.
- Root Vitest: 80 files / 783 tests passed.
- Server Vitest: 16 files / 153 tests passed.
- Focused Planning UI suite: 5 tests passed.
- Focused platform/Tier II/operational suite: 18 tests passed.
- JavaScript syntax and `git diff --check`: passed.

## Release handoff

- Manual PR required because the GitHub connector returned `403 Resource not accessible by integration` when creating the PR.
- Create PR from `facility-intelligence-preplan-20261209` into `current-hazscope-migration`:
  `https://github.com/FireFight221/hazmatiq/compare/current-hazscope-migration...facility-intelligence-preplan-20261209?expand=1`
- After protected checks pass and merge, verify the new Render deploy reaches `live`, `/app-version.json` reports the merge commit, and authenticated facility/planning/ICS endpoints return 200 with the authorized session and CSRF header.

## Next authorized development priorities

- Extend facility profile review with approved E-Plan/Tier II export evidence only when the agency provides an authorized export artifact.
- Continue pre-incident plan attachments/maps, training/tabletop isolation, ICS/report automation, Admin Portal/support/pilot completion, and application-wide regression review in separate verified commits.
- Keep Honeywell Safety Suite live feeds blocked until endpoint, signing, credential, fixture, and agency review gates are complete.
