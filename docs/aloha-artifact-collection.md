# ALOHA artifact collection and handoff

Use one directory per scenario:

```text
SCENARIO-ID/
  aloha-scenario.alo
  text-summary.txt
  source-strength.txt
  toxic-threat-zone.txt
  concentration-point.txt       (when run)
  warnings.txt                  (if ALOHA displayed warnings)
  artifact-sha256.csv
```

1. In ALOHA, save the scenario file with `File → Save`.
2. Copy or export the Text Summary, Source Strength, Toxic Threat Zone, and
   concentration-at-point output. Preserve displayed units and full precision.
3. Capture the model/source panels and any warnings. Do not crop away labels,
   LOC values, averaging time, or source history.
4. On Windows PowerShell, from the directory containing the scenario folders:

   ```powershell
   Get-ChildItem -File .\SCENARIO-ID\ |
     Get-FileHash -Algorithm SHA256 |
     Export-Csv .\SCENARIO-ID\artifact-sha256.csv -NoTypeInformation
   ```

5. Record ALOHA Help → About version, Windows build, operator, run date/time,
   installer SHA-256, and the exact scenario ID in the result JSON.
6. Confirm `officialSourceConfirmed` only when the run used the authorized,
   unmodified installation. A screenshot alone is not sufficient evidence.
7. Copy the scenario directory without renaming files or changing line endings.
   Provide the result JSON and the complete artifact directory together.

Missing, mismatched, or unverifiable artifacts are `pending` or
`not-comparable`; they are never replaced with guessed values.
