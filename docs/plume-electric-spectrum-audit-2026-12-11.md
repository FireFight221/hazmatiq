# EMERGENZ Electric Spectrum plume presentation audit

Date: 2026-12-11  
Scope: rendering-only stabilization milestone; no dispersion equations, coordinates,
dimensions, concentration thresholds, release-rate calculations, or production data
were changed.

## Approved presentation contract

| Calculated zone | Color | Use |
|---|---|---|
| AEGL-3 | `#FF003C` | calculated concentration zone |
| AEGL-2 | `#FF7800` | calculated concentration zone |
| AEGL-1 | `#EEFF41` | calculated concentration zone |

The map, command preview, satellite/street/3D-terrain views, 3D screening envelope,
worksheet map, legends, and incident report zone table use the same AEGL palette.
The main map and command preview add translucent presentation fills, a restrained
internal shade layer, high-contrast boundaries, and a persisted operator-adjustable
opacity multiplier. Geometry is passed through unchanged. ERG protective-action and
initial-isolation guides remain separate cyan/violet overlays and are never relabeled
as AEGL concentration zones.

## Scientific output guard

The pre-rendering baseline used the following synthetic ammonia planning inputs:

- continuous plume, ammonia, `0.07559872833333334 kg/s`, 600 seconds;
- ground-level release, 2.2352 m/s wind from 270°, stability D, rural roughness;
- 20 °C, molecular weight 17.03;
- EPA AEGL thresholds: 30, 160, and 1100 ppm for AEGL-1/2/3.

The canonical fingerprint is the SHA-256 of the JSON serialization of
`{ modelStatus, validationStatus, isopleths[] }`, where each isopleth contains only
`thresholdKind`, `thresholdLevel`, `maxDownwindM`, `maxCrosswindM`, and
`rangeTruncated`.

| Check | Fingerprint | AEGL-1 / AEGL-2 / AEGL-3 downwind |
|---|---|---|
| Before rendering changes | `0385a0ebf642b65d40713ceba22640fdb64e62994901e3810c23b5d369b39961` | 365.7776299672488 m / 148.51304132947115 m / 54.81045534910049 m |
| After rendering changes | `0385a0ebf642b65d40713ceba22640fdb64e62994901e3810c23b5d369b39961` | identical |

The regression test `test/plume-electric-spectrum.test.ts` enforces this fingerprint.
The dispersion implementation under `src/lib/model/` is outside this commit.

## AEGL-1 distance audit

The endpoint source is EPA’s final [Ammonia AEGL results](https://www.epa.gov/aegl/ammonia-results-aegl-program)
for CAS 7664-41-7. The reviewed 60-minute values are AEGL-1 30 ppm, AEGL-2 160 ppm,
and AEGL-3 1100 ppm. The 365.78 m AEGL-1 result is therefore consistent with the
selected endpoint value, but endpoint agreement does not independently validate a
source term, weather observation, or dispersion distance.

NOAA describes ALOHA as a Gaussian model for passive, neutrally buoyant finite releases
in applicable conditions and documents limitations from input quality, low wind,
stability, terrain, buildings, and near-source variability. See the [ALOHA technical
documentation](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Tech_Doc.pdf)
and [ALOHA limitations](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/response-tools/alohas-limitations.html).
NOAA also explains that AEGL zones are concentration-duration threshold exceedances and
that ALOHA’s AEGL display is limited to the 60-minute endpoints in its interface; see
[Toxic Levels of Concern](https://response.restoration.noaa.gov/node/368).

No authorized ALOHA executable or matched ammonia result is available in this
Codespace. The available published NOAA/EPA example is a chlorine instantaneous
heavy-gas scenario, not an equivalent ammonia continuous neutral-gas scenario, so it
cannot support a valid distance comparison. This agrees with the existing scientific
validation package, which keeps the ALOHA comparison gate closed until an authorized
reference artifact supplies matching chemical, source term, duration, weather,
roughness/stability, endpoint, and model assumptions.

Finding: the AEGL-1 distance is flagged for independent validation, not classified as
an erroneous excessive distance. The yellow zone was not shortened or geometrically
altered. No scientific correction is authorized by this audit.

## Release gate

This is a reversible rendering commit only. Local regression, typecheck, lint, and
protected release checks must pass before any deployment decision. No deployment,
merge, production database operation, or external ALOHA claim is made by this document.
