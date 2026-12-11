# Advanced Release Calculator — Scientific Audit

Date: 2026-12-10  
Scope: `src/lib/model/releaseRate.ts`, the optional release-rate calculator UI, and the existing ALOHA comparison register.

## Audit conclusion

The advanced calculator is suitable only as a clearly labelled planning source-term estimate. It is not an ALOHA implementation, certification, regulatory OCA submission, or independently validated dispersion result. The release gate for an independently validated plume claim remains **closed**.

The Basic Release Inputs workflow is separate: a responder who already has a direct airborne release rate, quantity, duration, phase, and weather can model without entering tank pressure, hole size, capacity, fill level, or discharge geometry. The advanced calculator remains optional and collapsed by default.

## Implemented calculation paths

| Path | Current implementation | Audit disposition |
| --- | --- | --- |
| Fixed gas | Ideal-gas round-orifice mass flow; choked/subsonic branch selected from the pressure ratio; default `Cd = 0.8`; returns an initial rate. | Planning estimate; needs case-specific comparison and verified thermodynamic properties. |
| Fixed liquid | Bernoulli round-orifice flow using pressure head and liquid head; liquid mass remains liquid. | Planning source description only; no pool evaporation or aerosolization is inferred. |
| Fixed two-phase | HNEM-style predominantly-liquid flashing calculation with explicit latent heat, specific volumes, heat capacity, quality cap, and optional short-pipe length. | Restricted planning estimate; requires exact property provenance and independent HNEM/ALOHA replay before operational reliance. |
| Variable gas tank | Time-stepped rigid, unvented, adiabatic ideal-gas blowdown with tank volume. | Engineering screening only; wall heat transfer, venting, vessel geometry, relief behavior, and real-fluid effects are not modeled. |
| Variable liquid tank | Time-stepped liquid-head reduction at held tank pressure and constant cross-sectional area. | Engineering screening only; flashing, pool formation, phase change, pressure decay, and vessel geometry are not modeled. |

All paths retain their phase-specific mass accounting. A liquid inventory or liquid discharge is not silently converted into airborne vapor. Unsupported or incomplete source terms are blocked or routed to ERG guidance rather than substituted with a guessed dispersion input.

## Reference alignment

The implementation and tests were checked against the established comparison method and the following authoritative references:

- [NOAA/EPA ALOHA overview](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/response-tools/aloha.html): ALOHA has separate direct, puddle, tank, and gas-pipeline source models; source strength may vary over time.
- [ALOHA 5.4.4 Technical Documentation](https://response.restoration.noaa.gov/sites/default/files/ALOHA_Tech_Doc.pdf): source-strength models, HNEM, time-varying source steps, model-specific averaging, and threat-zone construction are distinct from a single fixed Gaussian rate.
- [ALOHA Technical Resources](https://response.restoration.noaa.gov/oil-and-chemical-spills/chemical-spills/resources/aloha-technical-resources.html): the technical documentation is the governing description of ALOHA’s source-strength and dispersion equations.
- [EPA RMP Offsite Consequence Analysis Guidance](https://www.epa.gov/sites/default/files/2013-11/documents/oca-chps.pdf): Chapter 7 and Appendix D provide screening release-rate methods and explicitly distinguish initial rates, duration, liquid discharge, and vaporization assumptions.

The code’s fixed gas/liquid tests include an independent SI calculation and the EPA-style gas equation check. The two-phase tests verify internal HNEM property separation and quality limiting. These are equation/regression checks, not independent ALOHA executable comparisons.

## Established ALOHA comparison methodology

The repository’s comparison package and reviewer procedure remain authoritative for closing validation:

1. Run the official NOAA/EPA Windows ALOHA version and record version, scenario, operator, exact inputs, source history, LOC, averaging time, model selection, warnings, and output artifacts.
2. Hash the `.alo`, text summary, source-strength output, threat-zone output, and any concentration-at-point exports.
3. Reproduce the same EMERGENZ case with the same chemical identity, properties, source history, phase, meteorology, roughness, LOC, averaging time, and observable.
4. Classify discrepancies as source-term, model-scope, property, numerical, or software issues. Do not repair a mismatch by changing inputs or mapping an ERG distance to a concentration contour.
5. Obtain independent reviewer sign-off before changing the scientific release gate.

`npm --prefix server run plume:validation` currently reports 8 total cases, 0 runnable, 8 skipped, and `not-independently-validated`. The required gate command, `npm --prefix server run plume:validation:gate`, correctly exits nonzero with the same status. The ALOHA harness was executed with the repository template package and produced a temporary report; no fabricated reference distances or independent pass result was added.

## Remaining validation requirements

- Supply complete, authoritative ALOHA runs for the eight registered scenarios, including a compatible source history and LOC/averaging-time mapping.
- Resolve the chlorine instantaneous heavy-gas case before comparing it with the current finite-duration Gaussian puff path.
- Validate the benzene liquid/pool case only with an explicitly retained ALOHA source term; do not compare pool evaporation to a direct airborne rate.
- Obtain an independent review of the HNEM and variable tank paths, including flashing, pressure decay, heat transfer, venting, and property provenance.
- Confirm any numerical tolerance case-by-case. The fixture’s provisional 20% screening value is not a blanket acceptance rule.

Until those artifacts and review exist, the product must continue to show planning-estimate language, weather and field-verification requirements, and the distinction between modeled AEGL zones and ERG protective-action overlays.
