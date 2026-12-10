# EMERGENZ Scientific Validation Register

Status: **NO-GO for independent plume-validation release**

Last reviewed: 2026-12-07

Implementation baseline: `33905da` (`Enforce physical-state-driven plume workflows`)

This register is a permanent release artifact for plume-model changes. A plume
release cannot be called independently validated, regulatorily compliant, or
certified merely because the automated regression suite is green. Each claim
requires a traceable chemical profile, release/source-term inputs, model path,
reference output, comparison calculation, reviewer, and acceptance decision.

Operational decisions remain with Incident Command and field monitoring. ERG
isolation/protective-action overlays are guidance distances, not guaranteed safe
boundaries and not calculated concentration contours.

## Release gate

The current gate is **closed**. The eight comparison records below are either
missing independent reference outputs or have an unresolved model/input mapping.
The local DEGADIS evidence is useful and partly executable, but it does not
close the ALOHA comparison gate for Gaussian, puff, source-term, or liquid
release behavior.

Required before merge/deployment:

1. Every comparison case has an authoritative reference scenario or an
   independently reproducible reference run, with the exact inputs and output
   artifact retained in the repository or attached to the release record.
2. EMERGENZ and reference model paths are scientifically compatible. ALOHA
   source-strength calculations, averaging times, LOC definitions, dense-gas
   treatment, and release phase must not be silently substituted or inferred.
3. A predefined acceptance test passes for each case. The provisional 20%
   threshold in the fixture is a screening value only; it is not a blanket
   scientific acceptance claim.
4. Any discrepancy is explained from documented model scope or blocks release.
5. The complete root/server test suites, typechecks, lint, Docker build, and
   desktop/mobile browser checks pass after the scientific evidence is added.

## Decontamination source cross-check — 2026-12-10

This redesign uses the following authoritative sources for the operational
framework and safety boundaries. These sources do **not** independently validate
any Chemical Companion medium for a particular chemical, physical state, PPE
assembly, concentration, contact time, or waste stream.

| Source | What it supports | What it does not establish |
| --- | --- | --- |
| [OSHA 29 CFR 1910.120(k)](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.120/) | Written, communicated, monitored decontamination procedures; PPE/equipment decontamination or disposal; compatibility and worker-protection controls. | A universal wash solution, neutralizer, concentration, contact time, or clearance criterion. |
| [OSHA Hazardous Waste Decontamination](https://www.osha.gov/hazardous-waste/decontamination) | Separate stations, decreasing contamination, containment and collection, PPE/equipment compatibility, and controls for spent wash/rinse solutions. | Chemical-specific effectiveness or permission to mix acids, bases, oxidizers, reducers, or solvents. |
| [CHEMM Patient Decontamination](https://chemm.hhs.gov/incident-primer/decontamination) | Emergency patient gross/technical decontamination concepts and patient-care boundaries. | Responder/PPE/equipment decontamination instructions or a substitute for medical direction. |
| [NIOSH CBRN Respiratory Protection Handbook](https://www.cdc.gov/niosh/docs/2025-111/pdfs/2025-111revised092025.pdf) | Respirator decontamination/disposal cautions and the need to follow manufacturer and incident-specific controls. | Reuse or compatibility of a respirator exposed to an unknown chemical or chemical warfare agent. |

The Chemical Companion matrix is therefore rendered as deduplicated,
source-listed options classified as water only, soap and water, dry, air/
ventilation, or specialized solution. Acid/base entries are not promoted to
neutralizing agents unless the record explicitly says so. When identity,
mixture composition, physical state, water reactivity, PPE compatibility, or
verification criteria are missing or conflicting, the operational display
withholds a selection and directs chemical-specific expert review.

## Terminology and safety distinctions

The register uses these separate quantities:

| Quantity | Meaning | Permitted use |
| --- | --- | --- |
| Liquid inventory | Mass or volume present in a vessel, container, or spill | Inventory and scenario boundary; not airborne mass |
| Liquid discharge | Liquid mass or volume leaving a hole/valve per unit time | Source description; not vapor release rate |
| Evaporation | Liquid-to-vapor transfer calculated by a validated pool/source-term model or supplied as an independently supported value | May feed an airborne source term only when the method and conditions are supported |
| Airborne release | Vapor, gas, aerosol, or particulate mass entering the atmosphere per unit time, with phase and composition | Input to a dispersion model |
| Modeled threat zone | A model-specific concentration or effect threshold footprint for stated averaging time and assumptions | Screening result, with model limitations shown |
| ERG isolation/protective-action distance | PHMSA ERG response guidance for an incident description and time period | Independent response overlay; never a concentration contour or safe-boundary guarantee |

For liquid workflows, EMERGENZ may convert a measured volume to liquid mass
using the verified density in the Chemical Companion profile. That conversion
does not convert the mass to airborne vapor. A validated automatic source-term
calculation may be used when its inputs and applicability are satisfied;
otherwise the UI/API must request a measured or user-confirmed airborne rate,
offer ERG guidance, or identify the scenario as unsupported.

## Recovered earlier evidence

### ALOHA evidence

The repository history was searched for earlier end-to-end ALOHA comparisons.
No prior independently reproduced ALOHA output was found. The recovered
material is valuable but is not independent validation:

- `test/aloha-method.test.ts` and `test/plume-aloha-regression.test.ts`
  reproduce hand-calculated ALOHA 5.4.4 technical-document coefficients,
  stability/dispersion equations, finite-duration arrival behavior, and
  variable-rate integration. These are internal equation/regression tests,
  not comparisons against an independently run ALOHA executable.
- `docs/plume-model-scientific-validation.md` and
  `docs/plume-validation-source-review.md` correctly recorded the published
  chlorine candidate but did not claim completion. The candidate is NOAA/EPA
  *ALOHA Example Scenarios*, September 2016, Example 3, pp. 40–47:
  three damaged 150-lb chlorine cylinders, treated by ALOHA as one
  instantaneous direct heavy-gas source, 6 mph from 90 degrees, 72 F, rural,
  stability C, and 20 ppm AEGL-3. The published minimum distance is 1,484 yd
  (1,356.9696 m). It is not directly comparable to the current Gaussian puff
  path because the EMERGENZ puff path requires a release/evaluation duration;
  the 60-minute AEGL averaging period must not be invented as that duration.
- The official ALOHA Example 1 benzene scenario is a useful source-term
  limitation reference: 500-gallon tank, 6-inch hole, liquid benzene, 80 F,
  7 mph, open country, and an undiked concrete puddle. ALOHA reports a pool
  evaporation result and ERPG distances. It cannot be used as an automatic
  EMERGENZ liquid-vapor validation unless the ALOHA source term, endpoint
  mapping, and all source assumptions are retained and compared explicitly.

Authoritative sources used for this register:

- [NOAA/EPA ALOHA overview](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/response-tools/aloha.html)
- [ALOHA technical resources](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/resources/aloha-technical-resources.html)
- [ALOHA Technical Documentation 5.4.4](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Tech_Doc.pdf)
- [ALOHA Example Scenarios](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Examples.pdf)
- [ALOHA limitations](https://response.restoration.noaa.gov/node/204)
- [PHMSA ERG 2024](https://www.phmsa.dot.gov/sites/phmsa.dot.gov/files/2024-04/ERG2024-Eng-Web-a.pdf)
- [OSHA 29 CFR 1910.120 HAZWOPER](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.120)
- [NIOSH Pocket Guide](https://www.cdc.gov/niosh/npg/default.html)
- [NFPA 470](https://www.nfpa.org/codes-and-standards/nfpa-470-standard-development/470)

These sources describe model scope, response guidance, or occupational
practice. They do not constitute EMERGENZ certification or legal compliance.
NFPA 470 is relevant responder-qualification/operations context; it is not a
numerical dispersion-model validation standard.

### EPA DEGADIS evidence

The vendored source is EPA DEGADIS 2.1 from the EPA SCRAM alternative-model
distribution. Source and test-case hashes and the build provenance are recorded
in `server/vendor/degadis/README.md`. The three EPA reference reproductions in
`server/test/degadis.test.ts` compare parsed output tables for:

| Evidence | Status | Acceptance criterion |
| --- | --- | --- |
| Burro 9 LNG field trial, steady (`b9.inp` → `b9.lis`) | Executed locally in the validation image | Every table/time/row matches the bundled EPA listing within `max(1e-6, 1e-4 × reference)` |
| Burro 9 LNG field trial, transient (`b9t.inp` → `b9t.lis`) | Executed locally in the validation image | Same table/row tolerance |
| Enid, Oklahoma ammonia example (`ex3.inp` → `ex3.lis`) | Executed locally in the validation image | Same table/row tolerance |

The chlorine and hydrazine adapter tests are EMERGENZ integration/regression
tests, not independent field comparisons. All six guarded tests execute in the
Docker-built local validation image. The hydrazine long-release edge case
requires the existing bounded CRFGER numerical retry to reach `0.032` after
DEG1 integration error code 11 at the tighter criteria; no source code,
physical correction factor, or source-term substitution was added.

## The eight independent comparison cases

These are the eight cases in
`test/model-validation/plume-validation-cases.example.json`. The fixture
intentionally contains null fields for unclosed cases. Null is a safety blocker,
not permission to substitute a guessed chemical, source rate, duration,
weather value, endpoint, or reference distance.

| ID | Chemical and release scenario | EMERGENZ model to compare | Why skipped now | Required reference data | Acceptance criteria |
| --- | --- | --- | --- | --- | --- |
| `ammonia-railcar-release` | Chemical: anhydrous ammonia. Release: rail tank car; the fixture has no hole/fill/state/source rate, weather, or duration. | Run only the model selected by the verified ammonia profile and confirmed release condition: Gaussian, DEGADIS, or an explicitly supported two-phase path. | Chemical/source/weather/LOC/reference distance are incomplete; a railcar source may be cold/flashing or dense and cannot be mapped to a generic continuous gas rate. | ALOHA scenario file or exported text with ammonia identity/properties, railcar inventory and damage, release phase, source strength history, wind/direction/temperature/cloud/roughness/inversion, LOC and averaging time, model selected, and threat-zone distances. | Exact input/model mapping first; then source-term agreement within an approved case-specific tolerance and threat-zone distance within the approved tolerance for the same LOC/averaging time. Any tank/puddle evaporation mismatch is a fail/blocked result, not a fallback. |
| `chlorine-cylinder-release` | Chlorine; three damaged 150-lb cylinders treated by ALOHA as one instantaneous direct heavy-gas source. 6 mph from 90°, 72 F, stability C, rural; 20 ppm AEGL-3; published minimum 1,356.9696 m. | ALOHA heavy gas/DEGADIS only if a compatible EMERGENZ finite source history and comparison output are established; current Gaussian puff is not directly compatible. | Published ALOHA output has an instantaneous direct source, while the current Gaussian puff requires duration/evaluation time. The 60-minute AEGL averaging time is not a release duration. | The Example 3 source pages plus an ALOHA text summary/zone output or concentration-time output identifying the source history, model, LOC/averaging time, and distance. | Do not run a numeric comparison until model mapping is documented. After mapping, compare the same observable and LOC; provisional fixture screening is ±20%/minimum-distance only and must be reviewer-approved before it counts. |
| `published-neutral-gas-release` | Chemical: **not assigned in the fixture**. Required scenario: a verified neutral-gas direct/continuous release with measured mass rate, full weather, terrain, and LOC. | ALOHA neutral Gaussian ↔ EMERGENZ Gaussian fixed-rate or variable-rate path. | No chemical, molecular weight, source, weather, threshold, expected result, or authoritative scenario is present. | A reproducible ALOHA direct-source scenario and text output; chemical profile, mass rate, release height, wind, stability/roughness, temperature, LOC/averaging time, model selection, and distance. | Same source rate, model, LOC, averaging time, and geometry; compare concentration/distance at defined points. Screening criterion: predefined distance tolerance and no unexplained systematic bias; no result counts until all inputs are archived. |
| `published-dense-gas-release` | Chemical: **not assigned in the fixture**. Required scenario: verified dense gas direct/continuous release with source history. | ALOHA heavy gas/DEGADIS ↔ EMERGENZ DEGADIS where phase, source type, averaging time, and model eligibility match. | No chemical/source/weather/LOC/reference output; a generic “dense gas” label is not enough to select or validate DEGADIS. | ALOHA heavy-gas output or EPA/DEGADIS reference case with source data, model settings, LOC/averaging time, and full concentration/footprint output. | Same source history and meteorology; compare the same LOC and averaging time. Use the EPA table tolerance for EPA listing reproduction; use a separately approved distance criterion for ALOHA output. |
| `published-low-wind-stable-case` | Chemical: **not assigned in the fixture**. Required scenario: verified gas release at low wind and stability F, rural surface. | The explicitly selected supported path; ALOHA’s documented low-wind/stable limitations must be reported. | Chemical, source, weather magnitude, LOC, reference output, and source are absent. ALOHA warns that low wind and stable conditions increase uncertainty. | Exact ALOHA input/output, including wind speed, direction variability if used, stability/cloud/inversion, roughness, source, LOC and model; document whether ALOHA warns or refuses the scenario. | Either a pre-approved comparison passes with the limitation displayed, or the case is classified unsupported/estimate. A green numerical result cannot override a documented ALOHA limitation. |
| `published-moderate-wind-neutral-case` | Chemical: **not assigned in the fixture**. Required scenario: verified neutral gas under moderate wind, stability D, rural surface. | ALOHA neutral Gaussian ↔ EMERGENZ Gaussian. | All chemical, source, meteorological magnitude, LOC and expected output fields are absent. | Complete ALOHA direct-source scenario and exported text summary/threat-zone output with exact inputs and version. | Same source, geometry, model, LOC and averaging time; predeclared distance/concentration tolerance passes with no unexplained discrepancy. |
| `published-urban-roughness-case` | Chemical: **not assigned in the fixture**. Required scenario: verified release with urban roughness and a neutral or dense model that both tools support. | ALOHA-selected model ↔ matching EMERGENZ model; urban roughness must be explicit. | No chemical, source, weather, LOC, model, or output is supplied. ALOHA terrain/building/urban limitations must not be collapsed into a generic roughness number. | Exact ALOHA urban/forest setting, source, weather, model, LOC/averaging time, output, and a documented EMERGENZ roughness mapping. | Mapping review first; then compare only the compatible observable under identical roughness assumptions. If ALOHA’s urban/terrain treatment cannot be represented, classify as not comparable. |
| `published-rural-roughness-case` | Chemical: **not assigned in the fixture**. Required scenario: verified release with rural/open-country roughness. | ALOHA-selected neutral or dense model ↔ matching EMERGENZ model. | No chemical, source, weather, LOC, model, or output is supplied. | Exact ALOHA rural/open-country setting, source, weather, model, LOC/averaging time, output, and EMERGENZ roughness mapping. | Same compatibility and predeclared tolerance rules as the urban case; no result is accepted from a guessed “rural” default. |

The seven fixture cases with missing reference fields are therefore not
“failed calculations”; they are unexecuted validation records. The chlorine
record has published evidence but is still unexecuted in EMERGENZ because its
model mapping is unresolved.

## Windows ALOHA comparison procedure

ALOHA is a desktop application. A Windows run is acceptable evidence only when
the operator preserves the application version, scenario file, complete text
output, threat-zone output, screenshots, and a checksum. The official NOAA/EPA
example scenarios can be used as the starting reference, but the run must not
be altered to make the distance agree.

For each case that has a fully specified input record:

1. Download ALOHA from the official NOAA/EPA CAMEO/ALOHA page and record the
   installer/application version and SHA-256. Do not use a third-party mirror.
2. Install on Windows. Open ALOHA and record the version shown by Help/About.
3. Create a new scenario. Enter the location, date/time, chemical, atmospheric
   conditions, ground roughness/cloud cover/inversion, source/container and
   release details exactly from the register. Use the units shown in the
   reference scenario; record any conversion in the run log.
4. Select the documented toxic LOC and averaging time. Do not substitute ERPG
   for AEGL, or a 60-minute LOC for a release duration.
5. Generate the Text Summary and Toxic Threat Zone. Save the `.alo` scenario,
   export/print the text summary to PDF or text, save the threat-zone/pass file
   when available, and capture the model/source-strength panels.
6. If ALOHA chooses a different source or dispersion model than the intended
   case, stop that case and record “not comparable”; do not force an EMERGENZ
   model match by changing the input.
7. Record the displayed distance, source strength/time history, LOC, averaging
   time, model name, warnings, and all inputs. Compute the comparison from the
   saved artifacts, not from a screenshot transcription alone.
8. Hash every saved reference artifact and add the hashes, operator, date,
   ALOHA version, and acceptance result to this register in a dated entry.

Known official starting scenarios:

- **Chlorine:** ALOHA Example Scenarios, Example 3, pp. 40–47. Preserve its
  instantaneous direct-source treatment and the published 20 ppm AEGL-3 result;
  do not map it to a Gaussian puff without an approved duration/source-history
  mapping.
- **Benzene:** ALOHA Example Scenarios, Example 1, pp. 1–24. Preserve the
  500-gallon tank, 6-inch hole, 10-inch hole elevation, 80 F, 7 mph SW, 10 m
  wind measurement, open country, 75% RH, and undiked concrete puddle. This is
  an ALOHA liquid pool-evaporation/source-term example, not evidence that all
  benzene inventory becomes airborne in EMERGENZ.

For the seven incomplete fixture cases, the operator must first select and
document an authoritative scenario whose chemical, source, model, LOC, and
meteorology are compatible. A chemical name or distance may not be filled in
from memory.

## Reproducible comparison package

The five fully specified replacement/reference scenarios are maintained in
[`docs/aloha-validation-scenarios.json`](aloha-validation-scenarios.json), with
the Windows protocol in
[`docs/aloha-independent-validation-package.md`](aloha-independent-validation-package.md)
and the recording sheet in
[`docs/aloha-results-worksheet.csv`](aloha-results-worksheet.csv). The package
contains:

1. Ammonia direct neutral-gas Gaussian, 1 kg/s for 60 minutes.
2. Chlorine direct continuous heavy gas, 1 kg/s for 60 minutes. This is the
   corrected comparison scenario; the published instantaneous-cylinder case is
   not used as a Gaussian-puff comparison.
3. Sulfur dioxide direct dense gas, 0.5 kg/s for 30 minutes.
4. Liquefied-storage ammonia HNEM source-term comparison with separate vapor
   and liquid outputs.
5. Benzene liquid/puddle source-term replay using ALOHA's published evaporation
   output. It is explicitly not evidence of automatic EMERGENZ pool evaporation.

The package uses exact Chemical Companion master IDs, CAS numbers, molecular
weights, verified physical-state/property fields, source geometry, rates,
durations, weather, roughness, stability targets, and toxicity/flammability
thresholds. It deliberately stores no expected distances until the independent
Windows run artifacts are supplied. The package's acceptance bands are
predeclared engineering screening criteria, not regulatory limits or
certification.

The ammonia HNEM record uses a retained thermodynamic property source and
requires the unrounded ALOHA source-strength output to be compared separately
from dispersion. The benzene record uses an ALOHA-derived airborne source rate
as an external replay input; liquid inventory, evaporation, airborne mass, and
threat-zone results remain separate quantities.

The execution assessment is recorded in
[`docs/aloha-execution-assessment.md`](aloha-execution-assessment.md). No
authorized ALOHA executable or Windows execution environment is available in
the current Codespace, so automatic reference-model execution cannot be claimed.
The result-ingestion harness, printable worksheet, and reviewer procedure are
maintained in the linked comparison package. The register remains closed until
the artifact package and independent review are complete.

<!-- ALOHA-COMPARISON-REPORT:START -->
### Automated comparison harness status

No Windows ALOHA result package has been supplied. The harness is implemented
but has no reference outputs to evaluate. The release gate remains closed.
<!-- ALOHA-COMPARISON-REPORT:END -->

### Disposition of the original eight comparison records

| Original record | Disposition in the current package | Remaining limitation |
| --- | --- | --- |
| `ammonia-railcar-release` | Replaced for source-term coverage by `NH3-LIQUEFIED-HNEM-SOURCE-TERM`. | Not the same railcar geometry or failure history; the original railcar case remains unsupported until fully specified. |
| `chlorine-cylinder-release` | Replaced for numerical model comparison by `CL2-DIRECT-HEAVY-CONTINUOUS-60M`. | The published instantaneous 450-lb case remains documentary only; it is not mapped to a finite puff. |
| `published-neutral-gas-release` | Covered by `NH3-DIRECT-NEUTRAL-60M`. | Requires independent ALOHA output and compatible Gaussian selection. |
| `published-dense-gas-release` | Covered by `CL2-DIRECT-HEAVY-CONTINUOUS-60M` and `SO2-DIRECT-DENSE-60M`. | Requires independent outputs and matching heavy-gas averaging observable. |
| `published-low-wind-stable-case` | No replacement claimed. | ALOHA/EMERGENZ low-wind and stable-limit behavior still requires a separately specified case. |
| `published-moderate-wind-neutral-case` | Covered by `NH3-DIRECT-NEUTRAL-60M`. | Requires independent ALOHA output. |
| `published-urban-roughness-case` | No replacement claimed. | Urban/forest treatment remains not comparable without a documented mapping. |
| `published-rural-roughness-case` | Covered by the rural scenarios in the package. | Requires independent ALOHA output. |

This table prevents the five replacement scenarios from being presented as
completion of all eight original cases. Replacement coverage is scoped; the
non-equivalent railcar and instantaneous-cylinder cases, plus the unclaimed
low-wind/stable and urban-roughness cases, remain limitations and keep the
deployment gate closed.

## Six skipped server tests

The six server skips are in `server/test/degadis.test.ts` and are guarded by
`describe.skipIf(!degadisAvailable())`:

| Tests | Reason for original skip | Required action and acceptance |
| --- | --- | --- |
| Burro 9 LNG steady; Burro 9 LNG transient; Enid ammonia steady | The repository does not track compiled DEGADIS executables. The test environment had no `gfortran`/`server/vendor/degadis/bin` executable. | Build from the vendored source using the Dockerfile’s Alpine/gfortran stage or `sh server/vendor/degadis/build.sh`. Reproduce the bundled EPA `.lis` tables within `max(1e-6, 1e-4 × reference)` for every time, row and compared field. |
| Chlorine one-hour heavy-gas run; hydrazine edge-case run; chlorine short-vs-long run | Same missing executable condition. | Run with the built executable. All three now execute and pass; hydrazine reaches the documented bounded CRFGER retry criterion `0.032`. This resolves the executable-availability skip, but remains integration/regression evidence rather than independent ALOHA validation. |

The current workspace can build the binaries only through the existing Docker
toolchain because `gfortran` is not installed locally. Generated binaries are
ignored and must not be committed.

## Physical-state and workflow audit status

`docs/plume-physical-state-validation-report.md` is incorporated by reference.
Its key safety findings remain active:

- Gas, liquid, two-phase, cryogenic/liquefied-gas, solution/mixture and solid
  states must be derived from verified Chemical Companion properties and the
  user-confirmed release condition.
- Liquid gallons/liters and liquid lb/kg are inventory/discharge units. They
  cannot be sent to a gas dispersion calculation as airborne vapor without a
  validated source-term path.
- Nonvolatile liquids, aqueous solutions, solids, powders and unsupported
  particulate/aerosol releases must retain ERG guidance where available and be
  labeled unsupported or estimate for dispersion.
- Gasoline is not a special scientific exception; the profile-driven resolver
  applies to all chemicals. Density is required for volume-to-liquid-mass
  conversion and is never treated as vapor density unless the verified profile
  says so.
- Existing Gaussian, puff, fixed-rate, variable-rate, tank-discharge,
  two-phase and DEGADIS paths must remain regression-tested. A model result
  must state its eligibility, assumptions, limitations, and whether it is a
  validated path, estimate, ERG-only guidance, or unsupported scenario.

## Dated decisions

### 2026-12-07 — Register established

- Baseline: `33905da`.
- Eight independent comparison records remain open; automated validation
  reports `8 total / 0 runnable / 8 skipped / 0 failed`.
- Internal ALOHA equation tests are retained as regression evidence only.
- All six formerly skipped DEGADIS tests execute and pass in the Docker-built
  validation image; the hydrazine case uses the bounded documented numerical
  retry and remains integration/regression evidence.
- No merge, push, or deployment may claim an independently validated plume model
  while the scientific gate is closed. A separately audited software-safety
  release may proceed only when it preserves this gate, keeps all calculated
  output labeled as planning estimate/not independently validated, and blocks
  unsupported source-term or model fallbacks. See
  `docs/release-scope-audit-2026-12-07.md` for the evidence-based decision for
  the 216e255 → 07115fd release scope.

### 2026-12-07 — Software-safety partial-release decision

- Standalone state correction, stale-selection protection, physical-state
  display, liquid inventory units, verified property provenance, independent
  ERG overlays, and backend eligibility checks are separable software changes.
- Mixture/solution dispersion, density-range liquid/two-phase source terms, and
  dense-gas neutral-Gaussian fallback are not releaseable calculation paths.
  The first two remain blocked until their required properties/source methods
  are reviewed; the last now fails closed when DEGADIS is unavailable or fails.
- Existing Gaussian, puff, supported source-term, and DEGADIS calculations may
  remain available only as explicitly labeled planning/regression paths. This
  decision does not change the independent comparison cases, tolerances, or
  reviewer requirements above.

### Review requirements

Every future plume change must update this register with the affected case IDs,
input/property provenance, model version, regression result, comparison result,
limitations, and reviewer decision before deployment.
