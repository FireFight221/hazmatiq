#!/usr/bin/env python3
"""Build a local, source-preserving reference pack from CDC's full online NPG.

Acquire the CAS index, the A-Z synonym indexes and their linked npgdNNNN.html
pages directly from https://www.cdc.gov/niosh/npg/. Keep the fetched HTML outside
the repository. Requires lxml for parsing. No network access at application runtime.
Fails rather than silently publishing a partial edition.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from lxml import html

BASE = "https://www.cdc.gov/niosh/npg/"
EXPECTED = 677
DOC = re.compile(r"npgd\d{4}\.html$")
CAS = re.compile(r"\d{2,7}-\d{2}-\d")

def clean(text):
    return re.sub(r"\s+", " ", text).strip()

def text_of(node):
    # Preserve paragraphs, measurement exponents and label boundaries. Do not
    # concatenate "NIOSH REL" with the first numeric exposure value.
    blocks = {"p", "li", "div", "h3", "h4", "h5", "h6", "tr", "ul", "ol"}
    super_digits = str.maketrans("0123456789+-", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻")
    sub_digits = str.maketrans("0123456789+-", "₀₁₂₃₄₅₆₇₈₉₊₋")
    def render(element):
        tag = str(element.tag).lower()
        if tag == "br":
            return "\n"
        if tag == "sup":
            return element.text_content().translate(super_digits)
        if tag == "sub":
            return element.text_content().translate(sub_digits)
        value = element.text or ""
        for child in element:
            value += render(child) + (child.tail or "")
        if tag in blocks:
            return "\n" + value + "\n"
        if tag in {"strong", "b"}:
            return value + " "
        return value
    return "\n".join(line for line in (clean(part) for part in render(node).splitlines()) if line)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source_directory", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[2] / "src/data/niosh-official-reference.json")
    parser.add_argument("--retrieved", required=True, help="ISO date of source download")
    args = parser.parse_args()
    root = args.source_directory
    indexed = {}
    for index in ["cas", *"abcdefghijklmnopqrstuvwxyz"]:
        tree = html.parse(str(root / "index" / (index + ".html")))
        for anchor in tree.xpath("//a[@href]"):
            name = anchor.get("href").split("/")[-1]
            if not DOC.fullmatch(name):
                continue
            row = anchor.xpath("ancestor::tr[1]")
            item = indexed.setdefault(name, {"aliases": set(), "indexedCas": set()})
            item["aliases"].add(clean(anchor.text_content()))
            if index == "cas" and row:
                columns = row[0].xpath("./td")
                if columns:
                    item["indexedCas"].update(CAS.findall(columns[0].text_content()))
    if len(indexed) != EXPECTED:
        raise SystemExit(f"Expected {EXPECTED} distinct CDC documents, found {len(indexed)}")
    records = []
    for filename, identity in sorted(indexed.items()):
        profile = root / "pages" / filename
        raw = profile.read_bytes()
        tree = html.fromstring(raw)
        heading = tree.xpath("//h1")
        if len(heading) != 1:
            raise SystemExit(f"{filename}: invalid CDC profile heading")
        name = clean(heading[0].text_content())
        sections = []
        content = tree.xpath("//*[contains(concat(' ',normalize-space(@class),' '),' syndicate ')]")
        if not content:
            raise SystemExit(f"{filename}: no source content")
        for card in content[0].xpath(".//*[contains(concat(' ',normalize-space(@class),' '),' card ')]"):
            titles = card.xpath("./*[contains(concat(' ',normalize-space(@class),' '),' card-title ')]")
            bodies = card.xpath("./*[contains(concat(' ',normalize-space(@class),' '),' card-body ')]")
            if not bodies:
                continue
            value = text_of(bodies[0])
            if not value:
                continue
            title = clean(titles[0].text_content()) if titles else "Source note"
            sections.append({"label": title, "value": value})
        if len(sections) < 5 or not name:
            raise SystemExit(f"{filename}: invalid or incomplete source profile; {len(sections)} sections")
        records.append({
            "id": filename.removesuffix(".html"),
            "name": name,
            "aliases": sorted(identity["aliases"]),
            "indexedCas": sorted(identity["indexedCas"]),
            "sourceUrl": BASE + filename,
            "sourceSha256": hashlib.sha256(raw).hexdigest(),
            "sections": sections,
        })
    pack = {"source": "CDC/NIOSH Pocket Guide to Chemical Hazards", "retrieved": args.retrieved, "sourceIndex": BASE, "expectedRecords": EXPECTED, "records": records}
    args.output.write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n")
    print(f"Built {len(records)} source documents at {args.output}")

if __name__ == "__main__":
    main()
