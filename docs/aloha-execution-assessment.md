# ALOHA execution assessment

Reviewed: 2026-12-07

## Result in this workspace

Automatic execution of the five ALOHA scenarios is **not available in this
Codespace**. The authorized/unmodified EPA/NOAA ALOHA executable is not present;
there is no Wine/Wine64 runtime, Windows VM, QEMU Windows image, or existing
ALOHA installation/artifact set. Docker is available, but a Linux container or
an implementation of ALOHA equations is not an independent execution of the
authorized Windows reference model.

The repository therefore must not download an unverified installer, run an
unmodified executable under an unapproved compatibility layer, or treat the
existing internal ALOHA-equation tests as independent reference output.

## Lowest-intervention supported path

1. On an authorized Windows computer, install ALOHA from the official NOAA/EPA
   distribution and record the installer SHA-256 and Help → About version.
2. Use the printable worksheet in
   [`aloha-windows-printable-worksheet.md`](aloha-windows-printable-worksheet.md).
3. Save the `.alo` file, Text Summary, Source Strength, Toxic Threat Zone, and
   concentration-at-point exports in a scenario-named directory.
4. Hash the files with the supplied PowerShell command.
5. Complete the JSON result package once per scenario. This is the only manual
   step that cannot currently be removed because ALOHA does not expose a
   repository-available headless interface here.
6. Run the comparison harness. It verifies artifacts, computes discrepancies,
   and writes a machine-readable report. A reviewer then signs the findings.

The package is designed so a future authorized Windows runner can automate
steps 2–5 without changing the comparison logic: the runner only needs to
produce the same result JSON and artifact hashes.

## Non-solutions explicitly rejected

- Reimplementing ALOHA equations and calling that ALOHA output.
- Modifying EMERGENZ coefficients until ratios fit the screening bands.
- Filling missing ALOHA distances from the published examples when the source
  history, model, or averaging time differs.
- Treating ERG isolation distances as model output or safe boundaries.
