# Physical-State-Driven Plume Workflow Validation Report

Status: **NO-GO for production deployment** pending independent numerical comparison and scientific review.

This report is an auditable engineering record for the physical-state-driven plume workflow. It does not certify the application, certify a model, establish regulatory compliance, or replace the Incident Commander, qualified industrial hygienist, atmospheric scientist, field monitoring, agency SOPs, or legal review.

## Scope and decision

The implementation uses the verified Chemical Companion master profile as the source of chemical identity, physical state, molecular weight, density, vapor pressure, vapor density, and ERG linkage. The server recomputes workflow eligibility from that profile; client-supplied properties cannot authorize a model.

The default workflow is conservative:

| Profile / confirmed condition | Available workflow | Limitation |
| --- | --- | --- |
| Gas or vapor with reviewed molecular weight | Existing Gaussian continuous/puff paths; ERG overlay | Source rate must be an airborne gas/vapor rate. |
| Volatile liquid | Liquid spill inventory/ERG by default; Gaussian/puff only after explicit gas/vapor, aerosol/mist, or two-phase confirmation | Inventory and liquid discharge are not airborne vapor mass. Pool evaporation, flashing, aerosolization, and fire physics are not inferred. |
| Nonvolatile or insufficiently characterized liquid | Liquid spill inventory/ERG only | No dispersion source term is invented. |
| Compressed or liquefied gas | ERG; gas/vapor or two-phase modeling only after release-condition confirmation | Thermodynamic flashing and liquid/vapor partitioning require a supported source-term path and verified inputs. |
| Cryogenic liquid | ERG; explicit gas/vapor or two-phase path only when the physical release is confirmed and inputs are supported | Cryogenic heat/mass transfer is not silently extrapolated. |
| Solid, crystal, powder, or granular material | ERG only unless a separately validated airborne particulate method is added | The current Gaussian/DEGADIS paths are not particulate models. |
| Mixture or aqueous solution | Profile-driven spill/ERG; model only when composition, phase, and source properties are verified | Bulk density or vapor-pressure values do not establish composition-specific evaporation or airborne release. |

Physical state is shown in Hazard ID and in the Plume Model chemical-identification section. ERG isolation/protective-action information remains available without an active incident and independently of dispersion-model eligibility.

## Source-term and unit audit

The implementation preserves the existing Gaussian, puff, fixed-rate, variable-rate, tank-discharge, and supported DEGADIS calculation paths. Dense-gas selection now fails closed when the required DEGADIS solver is unavailable or fails; it never falls back to a neutral-gas Gaussian footprint. The following distinctions are enforced:

* Liquid gallons/liters are liquid inventory units. Verified density may convert that inventory to an estimated liquid mass for planning display only.
* Liquid lb/kg are liquid inventory mass units. Liquid flow is labeled as liquid mass flow or liquid volume flow and is not presented as an airborne vapor release rate.
* Airborne plume/puff inputs accept mass-based rates or total mass only. Gallons/liters are not accepted as airborne source terms.
* A liquid release requires a verified density for liquid discharge calculations. A missing or mismatched density is rejected by the backend.
* A liquid-containing profile requires an explicit operator-confirmed gas/vapor, aerosol/mist, or two-phase release condition before dispersion modeling.
* Existing two-phase calculations retain separate liquid and vapor quantities; the liquid component is not silently counted as airborne vapor.
* Density ranges use a documented midpoint only for the liquid-inventory conversion and retain the source range and basis. Temperature annotations are not interpreted as density endpoints.

All model outputs remain planning estimates unless and until an independent review establishes numerical validity for the stated conditions. No unsupported pool-evaporation correction factor or vaporization fraction is used.

## Eligibility and backend enforcement

`/api/plume/run` and `/api/plume/release-rate` validate the verified Chemical Companion profile, physical state, release phase, molecular weight, density, and source-term requirements on the server. Direct API requests cannot bypass the UI to supply a different physical state or chemical property.

The UI disables unsupported release types, but the server remains authoritative. ERG-only responses identify themselves as `ERG Protective Action Guide` / `Not a modeled plume`; their overlays are not concentration contours or guaranteed safe boundaries.

## Scientific validation matrix

Representative automated coverage now includes ordinary liquids, volatile liquids, nonvolatile liquids, gases, mixed liquefied-gas profiles, solids, mixtures/aqueous solutions, density ranges, liquid inventory conversion, explicit release-phase eligibility, ERG-only handling, Guide 128 distances, and regression cases for the existing model paths.

Independent numerical validation is not complete. The repository fixture contains eight proposed comparison cases covering gas, volatile liquid, aqueous/mixture, liquefied gas, cryogenic liquid, solid, two-phase, and dense-gas scenarios. The current evidence review did not identify a directly comparable official ALOHA result for every case. In particular, the reviewed chlorine example does not provide a sufficiently compatible direct source/evaluation-time case for the current Gaussian-puff comparison, and no unverified result is substituted. Therefore no ALOHA acceptance claim is made.

The acceptance criterion for a future like-for-like comparison is documented in `test/model-validation/` and the existing validation documents: matching chemical/source/weather/endpoint definitions, reproducible inputs, and an agreed numerical tolerance before comparison. A case that differs in source-term physics, phase, evaluation time, endpoint, or boundary conditions is marked incompatible rather than scored.

## Operational and regulatory context

The [PHMSA ERG 2024 page](https://www.phmsa.dot.gov/training/hazmat/erg/emergency-response-guidebook-erg) and [ERG 2024 guide](https://www.phmsa.dot.gov/sites/phmsa.dot.gov/files/2024-04/ERG2024-Eng-Web-a.pdf) define initial isolation and protective-action guidance. Those distances are operational response guidance, not calculated concentration contours or guaranteed safe boundaries.

The [EPA/NOAA ALOHA documentation](https://19january2021snapshot.epa.gov/cameo/aloha-software_.html) and [ALOHA technical manual](https://nepis.epa.gov/Exe/ZyPURL.cgi?Dockey=P1003UZB.TXT) describe ALOHA's source-term/model scope and limitations. ALOHA limitations and chemical-mixture uncertainty are not silently filled by this application.

The [OSHA HAZWOPER standard, 29 CFR 1910.120](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.120) requires incident command, hazard evaluation, air monitoring, appropriate PPE, and operational controls for covered emergency responses. The application does not claim HAZWOPER compliance.

The [NIOSH Pocket Guide](https://www.cdc.gov/niosh/npg/default.html) is used as an occupational-hygiene reference source and does not constitute a dispersion-model validation. [NFPA 470](https://www.nfpa.org/codes-and-standards/nfpa-470-standard-development/470) concerns responder competencies; it is not a substitute for source-term or dispersion validation and is not used here as a certification claim.

## Assumptions and unresolved requirements

* Chemical properties are only as current and complete as the verified Chemical Companion source record; provenance and missing-data status must remain visible.
* The current application models are planning calculations and are not independently certified against ALOHA or field measurements.
* Atmospheric stability, terrain, obstructions, wind changes, source geometry, phase change, aerosol generation, reactions, and indoor/confined-space behavior can materially affect actual exposure.
* Field monitoring and Incident Command retain authority over boundaries, evacuation/shelter decisions, PPE, re-entry, and termination of response actions.
* Independent scientific review is still required for like-for-like ALOHA/reference comparisons across the eight validation cases, including reviewer-approved acceptance criteria and resolution of any discrepancy. The permanent case-by-case record is `docs/scientific-validation-register.md`.
* Independent legal/regulatory review is still required before making any compliance, certification, or operational assurance claim.

Because the independent numerical comparison remains unresolved, no independent plume-validation claim is permitted. The separately audited software-safety release may deploy only with the restrictions recorded in `docs/release-scope-audit-2026-12-07.md`; automated tests, browser checks, and Docker validation do not clear the scientific comparison gate.

## Final validation evidence for this change

* Root regression after the register and DEGADIS retry updates: `npm test` — 77 test files passed, 767 tests passed.
* Server regression with the Docker-built, ignored DEGADIS binaries: `npm --prefix server test` — 12 test files passed, 136 tests passed, 0 skipped. The six tests were originally skipped because the compiled executable was unavailable; the permanent register records the build and acceptance criteria.
* Root and server TypeScript checks passed.
* ESLint completed with zero errors and nine pre-existing `no-explicit-any` warnings in `test/guided-response-decision-builder.test.ts`.
* Chromium smoke checks passed at 1440×1000 and 390×844 for blank state, active incident preservation, gasoline liquid workflow, liquid units, hidden puff time, mixed physical-state release choices, and mass-only puff units.
* Local Docker build passed as `emergenz-plume-validation:local`; no registry push or deployment was performed.
* The hydrazine DEGADIS edge case required the existing bounded CRFGER numerical retry to reach the documented `0.032` criterion; no physical correction factor or source-term substitution was introduced.

The browser smoke harness blocked service-worker registration to isolate the local API; the resulting platform `registration.waiting` console error is a harness artifact and did not affect the UI assertions.
