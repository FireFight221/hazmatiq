# ALOHA comparison result package

The comparison harness consumes a JSON package containing one `runs` entry per
completed scenario. Start with
[`aloha-comparison-results.template.json`](aloha-comparison-results.template.json).
The package is deliberately separate from the operational application and does
not alter plume calculations.

Each run must contain:

- `scenarioId`, `chemicalCompanionId`, and exact CAS identity;
- ALOHA version, Windows version, operator, run date, and
  `officialSourceConfirmed: true`;
- the selected ALOHA model family and source model;
- SHA-256 hashes for the saved `.alo`, Text Summary, Source Strength, Toxic
  Threat Zone, and any concentration-at-point exports;
- ALOHA LOC/distance or source-term results;
- matching EMERGENZ outputs, commit, model family, source history, LOC results,
  and source-term values where applicable.

Use `sourceRateHistoryStatus: external-aloha-replay` for the benzene replay and
include a plain-language `sourceTermDisclosure`. For HNEM, provide separate
`total`, `vapor`, and `liquid` source terms. Never place the total two-phase
rate in a vapor-only field.

The harness verifies SHA-256 values when `--artifacts-dir` is supplied, checks
identity and model compatibility, calculates source-rate/source-term/distance
ratios, assigns the declared discrepancy class, and returns a nonzero exit code
for pending, failed, not-comparable, or review-required results.

Run after completing the Windows package:

```bash
npm run plume:aloha:compare -- \
  --input path/to/aloha-comparison-results.json \
  --artifacts-dir path/to/aloha-artifacts \
  --output docs/aloha-comparison-report.json \
  --report docs/aloha-comparison-report.md \
  --update-register
```

`--update-register` updates only the generated comparison-status block. It does
not change the release-gate heading or claim independent validation. A reviewer
must inspect the artifacts and sign the separate reviewer package before the
Scientific Validation Register can be changed to a release recommendation.
