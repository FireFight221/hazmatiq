# Official FEMA ICS Forms Correction Checkpoint

Checkpoint date: 2026-12-17 UTC

## Completed

- Replaced the Reports catalog presentation with the 14 supported official FEMA ICS PDFs: 201, 202, 203, 204, 205, 205A, 206, 208, 208HM, 209, 213RR, 214, 215, and 215A.
- Verified each local official PDF against the FEMA ICS Forms Library source and recorded page geometry and SHA-256 values in `docs/ics-forms-fema-audit-2026-12-17.md`.
- Kept original FEMA pages and editable fields intact; added labelled EMERGENZ continuation pages only when recorded content cannot fit at the readable 10/9/8-point standard.
- Added automatic population from recorded incident, assignment, resource, activity, chemical, plume/map, monitoring, and decontamination data without fabricating signatures, approvals, or completions.
- Added incident-persisted manual text and checkbox corrections with manual precedence over later automatic refreshes.
- Made populated ICS 201 the default Reports view for an active incident and kept ICS 201 map/sketch integration.
- Retained direct legacy Command Notes endpoints for old stored links without exposing that non-FEMA sheet in the official Reports catalog.

## Verification checkpoint

- Root typecheck, lint, and regression suite: passing.
- Server typecheck, lint, and regression suite: passing.
- Official-form authority/hash tests: passing.
- PDF smoke checks: all 14 forms preserve source page counts for short entries; long ICS 201 and ICS 214 entries generate continuation pages.
- Browser checks: populated Reports default, 14-form catalog, desktop/tablet/mobile widths, no horizontal overflow, ICS 208 and ICS 208HM checkbox editor controls, and saved checkbox correction behavior.
- Local server is not deployed. Feature branch and protected pull request remain the handoff steps.

## Remaining handoff

1. Review the scoped diff and split into small recoverable commits while preserving pre-existing plume/map worktree changes.
2. Create or use the feature branch, push only after verification, and confirm the remote branch tip equals `HEAD`.
3. Prepare a protected pull request into the repository’s approved integration branch. Do not merge or deploy without release approval.
