# Independent ALOHA Comparison Package

Status: **Ready for Windows reference runs; no results are pre-populated**.

This package is deliberately a test protocol, not a fabricated validation
report. The machine-readable scenario definitions are in
[`aloha-validation-scenarios.json`](/workspaces/hazmat-response-support/docs/aloha-validation-scenarios.json).
All expected distances must be copied from the saved ALOHA output after a
Windows run. Do not enter an expected distance from memory or adjust an input
to obtain agreement.

## What this package compares

| Scenario | Chemical class | Source path | EMERGENZ comparison |
| --- | --- | --- | --- |
| `NH3-DIRECT-NEUTRAL-60M` | Toxic gas; light/neutral | Constant direct gas source | Gaussian plume, fixed airborne rate |
| `CL2-DIRECT-HEAVY-CONTINUOUS-60M` | Toxic dense gas; liquefied storage possible but gas phase confirmed | Constant direct gas source | EPA DEGADIS, fixed airborne rate |
| `SO2-DIRECT-DENSE-60M` | Toxic dense gas; liquefied storage possible but gas phase confirmed | Constant direct gas source | EPA DEGADIS, fixed airborne rate |
| `NH3-LIQUEFIED-HNEM-SOURCE-TERM` | Liquefied compressed toxic gas | Tank hole, predominantly-liquid HNEM | Existing fixed two-phase source-term path; dispersion only after common airborne history |
| `BENZENE-LIQUID-SOURCE-REPLAY` | Volatile liquid | Tank/puddle evaporation | ALOHA source-term replay into gas/vapor dispersion; not automatic EMERGENZ evaporation |

The chlorine published Example 3 is retained as documentary evidence only. It
is an instantaneous direct source; it does not supply the finite release
duration required by EMERGENZ's Gaussian puff path. The package therefore uses
a new continuous 1 kg/s, 3,600-second direct-source case. This resolves the
release-duration/model-selection discrepancy before numerical comparison.

## Common Windows procedure

Use the official NOAA/EPA ALOHA distribution and record the exact version from
Help → About, installer hash, Windows version, operator, date, and time zone.
The official ALOHA materials describe the source-strength and toxic-zone
outputs; those artifacts are required evidence, not optional screenshots.

For each scenario:

1. Open ALOHA and select the chemical by CAS/name exactly as listed. Confirm
   the displayed molecular weight and physical state against the JSON. If the
   value differs, stop and record a property-provenance discrepancy.
2. Enter the common Baton Rouge location plus the scenario-specific date/time,
   wind direction, wind speed, measurement height, temperature, relative
   humidity, terrain/roughness, cloud-cover level, no-inversion setting, and
   source details. ALOHA derives the stability class from those atmospheric
   inputs; confirm that the displayed class matches the scenario target before
   continuing.
3. For direct-source cases choose Source → Direct Source → Gas, enter the exact
   mass rate and duration, and do not let ALOHA replace the rate with a tank,
   puddle, pipeline, or instantaneous-source calculation.
4. For the ammonia HNEM case choose Source → Tank → Hole in Tank, enter the
   vessel, fill, hole, temperature, pressure, and two-phase values. Save the
   source-strength output before viewing threat zones.
5. For benzene reproduce ALOHA Example 1 exactly: Baton Rouge, June 20, 2016
   at 10:30 p.m.; 500-gallon vertical tank; 6-inch hole 10 inches above the
   bottom; 80°F liquid; 7 mph from southwest measured at 10 m; open country;
   more-than-half cloud cover; no low-level inversion; and 75% relative
   humidity. The package intentionally uses the published scenario's D
   stability result rather than an unspecified default.
6. Select the stated toxic LOCs and their 60-minute averaging time. Do not
   substitute a 60-minute LOC for a release duration. Record flammability LOCs
   separately; they are not EMERGENZ toxic-plume results.
7. Save: `.alo` scenario, Text Summary, Source Strength output, Toxic Threat
   Zone output, threat-zone/pass file if available, and a concentration-at-point
   output at each requested point. Hash each artifact with SHA-256.
8. Record any ALOHA warning, model selection, source-rate time history,
   averaging time, threat-zone distances, and displayed units in the worksheet.

If ALOHA selects a different dispersion model than the package target, or if a
source rate changes over time when a constant source is required, the scenario
is **not comparable**. Do not force the EMERGENZ input to match a changed
reference run.

## Matching EMERGENZ procedure

Use the `emergenz` object in the JSON. Select the same Chemical Companion
master record, release phase, source rate, duration, weather, surface, model
family, and endpoint duration. The backend must accept the request; a rejection
is a model-eligibility or property-provenance finding, not permission to bypass
validation.

For gas/vapor comparisons, record the returned model name, model version,
inputs used, threshold values, maximum downwind distance, and limitations. For
the HNEM case call `/api/plume/release-rate` first and record separate total,
vapor, and liquid rates. Never use total two-phase rate as airborne vapor rate.
For benzene, record that the vapor rate came from ALOHA; it is not an automatic
EMERGENZ pool-evaporation result.

## Acceptance methodology

1. **Input identity:** exact chemical CAS, molecular weight, release phase,
   source geometry, rate/history, duration, wind, temperature, roughness,
   stability, LOC and averaging time must match. Otherwise classify as
   `not-comparable`.
2. **Source entry check:** direct fixed mass rates must agree within 1% after
   documented unit conversion. This checks entry/conversion, not model accuracy.
3. **Neutral Gaussian screening:** distance and fixed-point concentration ratio
   must be 0.80–1.25. This is a predeclared engineering screening band for
   like-for-like direct-source output; 1.25–2.0 requires scientific review and
   greater than 2.0 blocks acceptance.
4. **Heavy-gas screening:** use a 0.50–2.0 distance ratio, consistent with
   ALOHA's published factor-of-two uncertainty guidance. This is not a claim
   that either model is correct and does not override model limitations.
5. **HNEM source term:** compare unrounded total, vapor and liquid rates only
   when both tools use the same HNEM assumptions. If the source history is not
   common, stop at source-term classification and do not score threat zones.
6. **Liquid evaporation:** no automatic EMERGENZ pool-evaporation acceptance is
   permitted because the current capability is explicitly `poolEvaporation:
   false`. ALOHA evaporation can be replayed as an external airborne input,
   with that substitution recorded.
7. Any discrepancy must be classified as `numerical convergence`,
   `source-term difference`, `model limitation`, `property provenance`, or
   `software defect`. Only the last category is corrected in code; no arbitrary
   factor is introduced.

## Automated result ingestion and review

After Windows runs, populate the machine-readable package described in
[`aloha-comparison-result-format.md`](aloha-comparison-result-format.md). Run
the repository harness to verify artifact hashes, calculate ratios, classify
discrepancies, and update the generated comparison block in the register. The
independent reviewer procedure is in
[`scientific-validation-reviewer-package.md`](scientific-validation-reviewer-package.md).

## Results worksheet

Use [`aloha-results-worksheet.csv`](/workspaces/hazmat-response-support/docs/aloha-results-worksheet.csv).
One row is required per scenario, LOC, and output artifact. Record blank rather
than zero when ALOHA did not produce a value.

The permanent register must be updated with the completed worksheet, artifact
hashes, ALOHA version, EMERGENZ commit, comparison ratios, discrepancy class,
reviewer, and decision. Until then, the production gate remains closed.

References: [ALOHA technical documentation](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Tech_Doc.pdf), [ALOHA examples](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Examples.pdf), [ALOHA output guidance](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/response-tools/aloha-threat-zones-and-other-output.html), [ALOHA limitations](https://response.restoration.noaa.gov/node/204), [NIST ammonia data](https://webbook.nist.gov/cgi/cbook.cgi?ID=C7664417&Mask=186C), and [PHMSA ERG 2024](https://www.phmsa.dot.gov/sites/phmsa.dot.gov/files/2024-04/ERG2024-Eng-Web-a.pdf).
