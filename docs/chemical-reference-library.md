# EMERGENZ chemical reference library

## Scope and baseline

The canonical bundled Chemical Companion SQLite database remains unchanged and
read-only. Direct count: 1,459 chemical master records, 13,570 synonym rows. The
legacy application `chemicals` table is not the master catalogue. NIOSH's
existing application projection and IDs also remain unchanged.

New local reference packs, fetched from official sources on 2026-12-11:

- CDC/NIOSH Pocket Guide: all 677 distinct source documents, independently
  reconciled across the official CAS and A-Z name/synonym indexes. Each
  document retains its CDC source URL, original source SHA-256 and labeled
  reference sections. No source record is auto-promoted to an operational
  master, no missing values inferred.
- NOAA/EPA CAMEO Chemicals 3.1.0: 5,094 source datasheet titles and IDs from the
  official installer, with 3,555 containing selected explicitly
  government-attributed physical/reference sections. This is **not a full clone
  of all CAMEO information**. CAMEO's distribution terms explicitly restrict
  third-party fields, including DuPont, CAS-provided identifiers/synonyms/formulas,
  NFPA, AEGL and ERPG. The raw SQLite package is not distributed. Unknown
  provenance or restricted fields are omitted; no claims of safety validation.
- Existing Chemical Companion source licensing/provenance and operational
  scientific review state still require their existing independent reviews.

## User access

Hazard ID → Browse chemical reference library. Search and paginate the master
catalogue, the full CDC/NIOSH source catalogue, and the CAMEO catalogue. Master
records open the existing chemical profile workflow. Source-only records open
a reference display and cannot set the active hazard or run a plume.
CAMEO catalogue entries with no approved source facts link to the original
NOAA datasheet only. Structured CAMEO physical values retain raw source field
encoding and attribution; do not interpret missing units as operational inputs.

## APIs

- `GET /api/chemicals/library`: honest counts and scope per source.
- `GET /api/chemicals/catalog?q=&offset=&limit=`: full master catalogue.
- `GET /api/niosh/reference?q=&offset=&limit=`, `GET /api/niosh/reference/:id`
- `GET /api/cameo/reference?q=&offset=&limit=`, `GET /api/cameo/reference/:id`

Existing APIs retain their identity contracts. The legacy `/api/chemicals`
endpoint is labeled as a CAMEO-derived application subset, no longer silently
limited to the first 500 rows, and links to the master catalogue.
The manifest exposes counts separately rather than summing overlapping sources.

## Reproduce the source packs

NIOSH source: https://www.cdc.gov/niosh/npg/ . Fetch the 26 official synonym
indexes (`npgsyn-a.html` through `npgsyn-z.html`) and CAS index
(`npgdcas.html`) into an external `index/{a..z,cas}.html` directory, then
download the distinct linked `npgdNNNN.html` into `pages/`.
Run `python scripts/niosh/build-official-reference.py <external-directory> --retrieved YYYY-MM-DD`.
The script requires Python lxml and refuses partial datasets.

CAMEO source: https://response.restoration.noaa.gov/cameochemicals .
Get the official CAMEO Chemicals 3.1.0 installer and extract its
`cameo.sqlite` externally with a tool such as innoextract. Run
`python scripts/cameo/build-authorized-reference.py <external-cameo.sqlite> --retrieved YYYY-MM-DD`.
Read https://cameochemicals.noaa.gov/help/reference/terms_and_conditions.htm
before any additional field or release is ingested. Never commit the unfiltered
source database. Current script admits only specified government-attributed
fields, excluding ambiguous attributions and third-party data.
