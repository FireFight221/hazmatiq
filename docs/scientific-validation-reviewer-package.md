# Independent scientific reviewer package

This package is for a future third-party review of the EMERGENZ plume
comparison evidence. It does not claim regulatory certification, legal
compliance, or endorsement by NOAA, EPA, NIOSH, OSHA, PHMSA, NFPA, or any other
organization.

## Minimum reviewer qualifications

The lead reviewer should document:

- graduate-level or equivalent professional experience in atmospheric
  dispersion, chemical process safety, source-term modeling, or emergency
  response modeling;
- demonstrated experience interpreting ALOHA, DEGADIS, Gaussian dispersion,
  flashing/two-phase source terms, and uncertainty/validation methods;
- competence with units, thermodynamic property provenance, toxic LOCs,
  averaging times, and reproducible numerical analysis;
- familiarity with field monitoring, Incident Command limitations, PHMSA ERG
  guidance, NIOSH guidance, OSHA HAZWOPER practice, and the scope of NFPA 470;
- no role in authoring the compared EMERGENZ plume implementation unless the
  role is disclosed and a separate independent reviewer signs the decision.

Equivalent experience may be accepted, but the reviewer must explain it.

## Conflict-of-interest disclosure

Complete and sign before reviewing:

| Question | Response |
| --- | --- |
| Employer/organization | |
| Paid or unpaid EMERGENZ work in the last 5 years | |
| Paid or unpaid ALOHA/DEGADIS/vendor work in the last 5 years | |
| Financial interest in any compared product or customer | |
| Current or expected commercial relationship | |
| Prior publication or public position on the compared methods | |
| Personal/professional relationship with authors or operators | |
| Other circumstance that could affect impartiality | |
| Mitigation or recusal required | |

Signature: ____________________  Date: ____________________

## Reproducibility procedure

1. Obtain the committed scenario JSON, comparison result JSON, all hashed ALOHA
   artifacts, EMERGENZ commit identifier, and this register.
2. Verify every artifact hash and confirm the ALOHA version, authorized source,
   Windows environment, operator, and unmodified-installation declaration.
3. Recalculate the comparison with `npm run plume:aloha:compare`; do not edit
   the result package while reviewing.
4. Check chemical CAS, master ID, molecular weight, state, density, vapor
   pressure, thermodynamic properties, source geometry, phase, source history,
   met data, roughness, stability, LOC, and averaging time field by field.
5. Distinguish numerical convergence, source-term difference, model limitation,
   property provenance, and software defect. A model difference is not a
   software defect without a demonstrated defect in an applicable calculation.
6. Re-run the EMERGENZ regression and typecheck suites. Do not change model
   coefficients or add correction factors during the comparison.
7. Review the original eight cases and verify that each is completed, replaced
   by an explicitly justified scenario, or documented as unsupported/limited.
8. Record findings below and sign a recommendation. The release gate remains
   closed for any unresolved safety-critical discrepancy.

## Findings record

- Review ID: ____________________
- Repository commit: ____________________
- Result package SHA-256: ______________________________________________
- ALOHA version/install hash: __________________________________________
- Reviewer: ____________________
- COI disposition: ____________________
- Cases reviewed: ______________________________________________________
- Reproduction command and result: _____________________________________
- Independent rerun performed?  ☐ yes  ☐ no
- Numerical convergence findings: _______________________________________
- Source-term findings: _________________________________________________
- Model limitation findings: ____________________________________________
- Property provenance findings: _________________________________________
- Demonstrated software defects: ________________________________________
- Eight-case disposition: _______________________________________________
- Safety-critical unresolved issues: ____________________________________
- Recommendation: ☐ accept evidence for stated scope  ☐ review required  ☐ reject/block

Reviewer signature: ____________________  Date: ____________________

Operational decisions remain with Incident Command and field monitoring.
