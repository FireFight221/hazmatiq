# ALOHA Windows testing worksheet

Print one copy per scenario. Use an authorized, unmodified NOAA/EPA ALOHA
installation. If a displayed value differs from this sheet, stop and record a
mapping/property discrepancy; do not edit the value to obtain agreement.

## Common capture

- Operator: ____________________  Organization: ____________________
- Windows version/build: ____________________
- ALOHA Help → About version: ____________________
- Installer SHA-256: __________________________________________________
- Run date/time and time zone: _________________________________________
- Artifact directory: __________________________________________________
- ALOHA warning text copied?  ☐ yes  ☐ no

For every scenario: `File → Save` the `.alo`; save/export Text Summary, Source
Strength, Toxic Threat Zone, and any concentration-at-point result. Hash every
file in PowerShell:

```powershell
Get-ChildItem -File .\SCENARIO-ID\ | Get-FileHash -Algorithm SHA256 |
  Export-Csv .\SCENARIO-ID\artifact-sha256.csv -NoTypeInformation
```

## 1 — NH3-DIRECT-NEUTRAL-60M

Chemical: Ammonia (anhydrous), CAS 7664-41-7, Chemical Companion ID 10.

- Location: Baton Rouge, Louisiana; date/time: 2026-06-21 12:00 local.
- Wind: 3 m/s (6.7108 mph) from 90°/E, measured at 10 m.
- Air: 20°C (68°F), RH 50%, more-than-half cloud cover (ALOHA level 7), no
  low-level inversion, rural/open country; confirm stability D.
- Source: `Setup → Source → Direct → Gas`; constant 1 kg/s (132.277 lb/min)
  for 3,600 s; height 0 m. No liquid inventory.
- Model screen: confirm Gaussian/neutrally buoyant selection.
- Threat screen: Toxic Area; AEGL-1/2/3, each 60 minutes.
- Export: three AEGL distances and a concentration-at-point output.

## 2 — CL2-DIRECT-HEAVY-CONTINUOUS-60M

Chemical: Chlorine, CAS 7782-50-5, Chemical Companion ID 22.

- Location: Baton Rouge, Louisiana; date/time: 2016-06-04 15:00 local.
- Wind: 6 mph (2.68224 m/s) from east/90°, measured at 3 m.
- Air: 72°F (22.2222°C), RH 80%, one-third cloud cover (ALOHA level 3), no
  low-level inversion, rural/open country; confirm stability C.
- Source: `Setup → Source → Direct → Gas`; constant 1 kg/s (132.277 lb/min)
  for 3,600 s; height 0 m. This is not the published instantaneous 450-lb
  cylinder source.
- Model screen: confirm Heavy Gas/DEGADIS. Record averaging time exactly.
- Threat screen: Toxic Area; chlorine AEGL-1/2/3, each 60 minutes unless the
  selected ALOHA output reports a different averaging observable.
- Export: model/source history, three LOC distances, warnings, and any point
  concentration output.

## 3 — SO2-DIRECT-DENSE-60M

Chemical: Sulfur dioxide, CAS 7446-09-5, Chemical Companion ID 102.

- Location: Baton Rouge, Louisiana; date/time: 2026-06-21 12:00 local.
- Wind: 5 m/s (11.1847 mph) from 180°/S, measured at 10 m.
- Air: 20°C (68°F), RH 50%, more-than-half cloud cover (ALOHA level 7), no
  low-level inversion, rural/open country; confirm stability D.
- Source: `Setup → Source → Direct → Gas`; constant 0.5 kg/s (66.1385 lb/min)
  for 1,800 s; height 0 m.
- Model screen: confirm Heavy Gas/DEGADIS and record averaging time.
- Threat screen: Toxic Area; AEGL-1/2/3, each 60 minutes.
- Export: model/source history, three LOC distances, warnings, and point output.

## 4 — NH3-LIQUEFIED-HNEM-SOURCE-TERM

Chemical: Ammonia (anhydrous), CAS 7664-41-7, Chemical Companion ID 10.

- Location/date/weather: same as scenario 1; confirm stability D.
- Source: `Setup → Source → Tank → Hole in Tank`; vertical single-chemical tank,
  1,000 gal, 50% full; 1-inch hole 10 inches above bottom; pipe length 0 m;
  tank 20°C/68°F and 109.6 psig; quality 0.2.
- Property check: MW 17.0305; liquid specific volume 0.001639 m³/kg; vapor
  specific volume 0.149198 m³/kg; Cp 4,758 J/kg-K; latent heat 1,186,370 J/kg.
- Model screen: record HNEM/source-strength selection and all warnings.
- Export: unrounded total, vapor, and liquid source rates/history. Do not enter
  a total two-phase rate as airborne vapor.
- Do not score threat zones unless both tools produce the same airborne history,
  model, and averaging time.

## 5 — BENZENE-LIQUID-SOURCE-REPLAY

Chemical: Benzene, CAS 71-43-2, Chemical Companion ID 13.

- Location: Baton Rouge, Louisiana; date/time: 2016-06-20 22:30 local.
- Wind: 7 mph (3.12928 m/s) from southwest/225°, measured at 10 m.
- Air: 80°F (26.6667°C), RH 75%, more-than-half cloud cover (ALOHA level 7),
  no low-level inversion, open country/very few buildings; confirm stability D.
- Source: vertical 500-gallon, 4-foot-diameter tank, 100% full liquid; 6-inch
  circular hole 10 inches above bottom; concrete ground, air-temperature ground,
  unknown maximum puddle diameter, undiked.
- Model screen: let ALOHA decide; record Gaussian/heavy selection.
- Threat screen: Toxic Area; change LOCs to ERPG-1/2/3, 60-minute duration.
- Export: source-strength graph/history, ERPG distances, and warnings. Record
  ALOHA’s airborne source history; the EMERGENZ replay must disclose that it is
  externally supplied and is not automatic pool evaporation.

## Stop conditions

Stop and mark `not-comparable` if chemical identity, displayed property, model,
source history, LOC, averaging time, stability, roughness, or units differ from
the package. Do not make a correction-factor adjustment. Field monitoring and
Incident Command retain operational authority.
