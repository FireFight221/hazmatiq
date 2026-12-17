#!/usr/bin/env python3
"""Build a reference-only CAMEO catalogue from NOAA's official 3.1.0 SQLite.

Obtain the Windows installer from NOAA's CAMEO Chemicals download page and
extract cameo.sqlite locally. Never commit the unfiltered source DB. The CAMEO
terms explicitly restrict DuPont, CAS, NFPA, AEGL and ERPG content. Import
datasheet identifiers/titles and only physical properties explicitly attributed
to a US government source. Unknown, mixed or third-party content stays out.
The source titles and IDs are navigation metadata, not approved master links.
"""
import argparse
import hashlib
import json
import re
import sqlite3
from pathlib import Path

TERMS = "https://cameochemicals.noaa.gov/help/reference/terms_and_conditions.htm"
GOVERNMENT = re.compile(r"^\((?:EPA|USCG|NTP|NIOSH), \d{4}\)$")
FIELDS = {
    "fp": ("Flash point", ["value", "range"]),
    "lel": ("Lower explosive limit", ["value", "range", "unit"]),
    "uel": ("Upper explosive limit", ["value", "range", "unit"]),
    "ai": ("Autoignition temperature", ["value", "range"]),
    "mp": ("Melting point", ["value", "range"]),
    "vp": ("Vapor pressure", ["value", "range", "value_tempDegF", "range_tempDegF", "unit"]),
    "vd": ("Vapor density", ["value", "range", "value_tempDegF", "range_tempDegF"]),
    "sg": ("Specific gravity", ["value", "range", "value_tempDegF", "range_tempDegF"]),
    "bp": ("Boiling point", ["value", "range", "value_presMMHG", "range_presMMHG"]),
    "molwgt": ("Molecular weight", ["value", "range"]),
    "idlh": ("IDLH", ["value", "unit"]),
    "solblty": ("Water solubility", ["value", "range", "unit"]),
    "ion": ("Ionization potential", ["value"]),
}
# CAMEO includes paragraphs from several sources. Accept only entire fields with
# a final, explicit government attribution and no other cited organization.
DEFAULT_UNITS = {"fp": "°F", "ai": "°F", "mp": "°F", "bp": "°F", "vd": "relative to air", "sg": "relative to water", "molwgt": "g/mol", "ion": "eV"}
PROSE = {
    "description": "Description",
    "health_haz": "Health hazards",
    "fire_haz": "Fire hazards",
    "air_water_reactions": "Air and water reactions",
}
CITATION = re.compile(r"\([^()]*, \d{4}\)")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    parser.add_argument("--retrieved", required=True)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[2] / "src/data/cameo-official-reference.json")
    args = parser.parse_args()
    conn = sqlite3.connect(f"file:{args.database.resolve()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    info = dict(conn.execute("SELECT version, import_date FROM info").fetchone())
    if info["version"] != "3.1.0":
        raise SystemExit("Review attribution schema before ingesting a different CAMEO edition")
    records = []
    for row in conn.execute("SELECT * FROM chemicals ORDER BY id"):
        sections = []
        for prefix, (label, suffixes) in FIELDS.items():
            citation = row[prefix + "_source"]
            if not citation or not GOVERNMENT.fullmatch(citation.strip()):
                continue
            values = {s: row[prefix + "_" + s] for s in suffixes if row[prefix + "_" + s] not in (None, "")}
            note = row[prefix + "_note"]
            if note and re.search(r"\b(?:DuPont|NFPA|CAS Registry|AEGL|ERPG)\b", str(note), re.I):
                continue
            if note:
                values["note"] = note
            if not any(k in values for k in ("value", "range", "note")):
                continue
            # Keep qualifiers with the value. Standard display units are those
            # used by CAMEO; any explicitly stored unit takes precedence.
            if prefix in DEFAULT_UNITS and ("value" in values or "range" in values):
                values.setdefault("unit", DEFAULT_UNITS[prefix])
            sections.append({"label": label, "sourceAttribution": citation, "sourceValues": values})
        for field, label in PROSE.items():
            value = row[field]
            if not isinstance(value, str):
                continue
            text = value.strip()
            citations = CITATION.findall(text)
            if citations and text.endswith(citations[-1]) and all(GOVERNMENT.fullmatch(citation) for citation in citations) and not re.search(r"\b(?:DuPont|NFPA|CAS Registry|AEGL|ERPG)\b", text, re.I):
                sections.append({"label": label, "sourceAttribution": citations[-1], "sourceText": text})
        records.append({"id": str(row["id"]), "name": row["name"], "sourceUrl": f"https://cameochemicals.noaa.gov/chemical/{row['id']}", "sections": sections})
    expected = conn.execute("SELECT count(*) FROM chemicals").fetchone()[0]
    if expected != 5094 or len(records) != expected:
        raise SystemExit(f"Unexpected source chemical count: {expected}")
    pack = {
        "source": "NOAA/EPA CAMEO Chemicals",
        "version": info["version"],
        "sourceImportDate": info["import_date"],
        "retrieved": args.retrieved,
        "sourceTerms": TERMS,
        "sourceDatabaseSha256": hashlib.sha256(args.database.read_bytes()).hexdigest(),
        "expectedRecords": expected,
        "scope": "All datasheet IDs and titles; only government-attributed physical facts and limited explicitly government-attributed narrative sections. Restricted and unattributed fields excluded.",
        "records": records,
    }
    args.output.write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(records)} datasheets; {sum(bool(r['sections']) for r in records)} with selected government-attributed fields; {sum(len(r['sections']) for r in records)} source sections")

if __name__ == "__main__":
    main()
