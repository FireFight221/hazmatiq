# EMERGENZ release-scope audit: `216e255` → `07115fd`

Date: 2026-12-07

## Decision

The feature branch contains a deployable software-safety release, but it is not
an independent scientific-validation release. The permanent Scientific
Validation Register remains **NO-GO for an independently validated plume claim**.
Calculated plume and source-term outputs remain explicitly labeled planning
estimates and must not be represented as ALOHA validation, certification, or a
safe boundary.

The release is defensible because the unresolved pathways are restricted at
both the UI and API boundaries:

- liquid inventory is kept separate from airborne vapor mass;
- mixtures and aqueous solutions remain in inventory/ERG workflows until a
  composition-specific source method is reviewed;
- density-range midpoints are allowed for liquid inventory display only, not
  liquid or two-phase source-term calculations;
- dense-gas dispersion fails closed when the required DEGADIS solver is absent
  or fails, rather than falling back to a neutral Gaussian footprint;
- ERG initial-isolation/protective-action guidance remains independently
  available and is labeled as an overlay, not a concentration contour.

## Scope comparison

| Change | Release determination | Scientific dependency | Enforcement/evidence |
| --- | --- | --- | --- |
| Standalone plume initialization | Safe | No new calculation; state/session correctness only | Resets stale standalone state, preserves contextual navigation, and clears old overlays when chemical identity changes. |
| Stale chemical selection removal | Safe | No new calculation | Restore generations prevent an older asynchronous profile from replacing a newer selection; empty state no longer invents a chemical. |
| Physical-state identification | Safe with restrictions | Profile provenance is required; state does not validate dispersion | Chemical Companion master properties drive available workflows; unknown/solid/unsupported profiles retain ERG-only handling. |
| Liquid inventory units | Safe | Inventory conversion is not an airborne source term | Gallons/liters/lb/kg are labeled as liquid inventory; verified density conversion is display-only and retains its basis. |
| Verified property parsing | Safe with restrictions | A source-term path requires exact applicable properties | Server ignores caller-authoritative molecular weight/density overrides, requires verified master identity, and rejects density-range source terms. |
| Independent ERG guidance | Safe | ERG distances are response guidance, not model output | ERG lookup is available independently of AEGL/plume eligibility and is labeled “Not a Plume Model.” |
| Existing Gaussian/puff planning paths | Deployable as planning estimates only | Independent ALOHA comparison remains open | Outputs remain `HazMatIQ Planning Estimate` / `Not independently validated`; validated mode is server-blocked. |
| Dense-gas path | Deployable only with the supported DEGADIS runtime | Requires the available DEGADIS solver and future independent comparison | Missing or failed DEGADIS now returns a blocked response; neutral-Gaussian fallback is prohibited. |
| ALOHA package/register/harness | Safe documentation and validation infrastructure | Independent Windows artifacts and review still required | Preserved unchanged in purpose; no acceptance criteria or evidence are altered. |

## Remaining scientific boundary

The release does not close the eight-case independent comparison program. The
ALOHA Windows package, comparison harness, reviewer documentation, register,
and all benchmark evidence remain in the repository. No expected distance,
reviewer approval, or independent validation claim is added by this release.

The release therefore promotes verified software behavior and safety controls,
not a scientifically validated dispersion model.
