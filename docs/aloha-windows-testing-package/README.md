# EMERGENZ Windows ALOHA testing package

This folder is the printable/exportable operator package for the five
independent EPA/NOAA ALOHA comparison scenarios. It is a reference-model test
package, not a production deployment bundle and not a certification.

## Fast operator path

1. Use an authorized, unmodified NOAA/EPA ALOHA installation on Windows.
2. Print `01-PRINTABLE-WORKSHEET.md` and complete one section per scenario.
3. Enter the values in `02-SCENARIO-INPUTS.json` exactly. Stop if ALOHA shows a
   different chemical property, source history, model, LOC, averaging time, or
   stability class.
4. Save the ALOHA `.alo`, Text Summary, Source Strength, Toxic Threat Zone,
   and concentration-at-point files. Follow `06-ARTIFACT-COLLECTION.md` to
   hash them.
5. Fill `03-RESULTS-TEMPLATE.json` with the displayed outputs. Use the exact
   format in `04-RESULT-FORMAT.md`; never enter an expected distance from memory.
6. Return the result JSON and artifact directory to the repository operator.
   The harness performs the comparison and produces the register update:

   ```bash
   npm run plume:aloha:compare -- \
     --input path/to/aloha-comparison-results.json \
     --artifacts-dir path/to/aloha-artifacts \
     --output docs/aloha-comparison-report.json \
     --report docs/aloha-comparison-report.md \
     --update-register
   ```

7. A qualified independent reviewer completes
   `07-INDEPENDENT-REVIEWER-PACKAGE.md`. The scientific deployment gate remains
   closed until the artifacts and review are complete.

## Package contents

- `01-PRINTABLE-WORKSHEET.md` — simplified five-scenario Windows worksheet.
- `02-SCENARIO-INPUTS.json` — exact chemical, source, meteorological, model,
  threshold, and acceptance inputs.
- `03-RESULTS-TEMPLATE.json` — machine-readable result package starter.
- `04-RESULT-FORMAT.md` — required result fields and harness behavior.
- `05-FULL-PROTOCOL.md` — detailed procedure, limitations, and references.
- `06-ARTIFACT-COLLECTION.md` — file naming, export, hashing, and handoff steps.
- `07-INDEPENDENT-REVIEWER-PACKAGE.md` — reviewer qualifications, COI, and
  findings record.
- `08-SCIENTIFIC-VALIDATION-REGISTER.md` — register snapshot and case status.
- `09-ALOHA-RESULTS-WORKSHEET.csv` — row-based recording sheet.

Liquid inventory, liquid discharge, evaporation, airborne release, modeled
threat zones, and ERG isolation distances must remain separate quantities.
Operational decisions remain with Incident Command and field monitoring.
