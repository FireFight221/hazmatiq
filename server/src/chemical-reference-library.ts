import { readFileSync } from 'node:fs';
import { ALL_NPG } from '../../src/data/all-npg.js';
import { ALL_CHEMICALS } from '../../src/data/all-chemicals.js';
import { getCompanionDiagnostics } from './chemical-companion.js';

type NioshRecord = {
  id: string; name: string; aliases: string[]; indexedCas: string[]; sourceUrl: string; sourceSha256: string;
  sections: { label: string; value: string }[];
};
type CameoRecord = {
  id: string; name: string; sourceUrl: string;
  sections: { label: string; sourceAttribution: string; sourceValues?: Record<string, string | number>; sourceText?: string }[];
};
type NioshPack = { source: string; retrieved: string; sourceIndex: string; expectedRecords: number; records: NioshRecord[] };
type CameoPack = { source: string; version: string; retrieved: string; sourceTerms: string; expectedRecords: number; scope: string; records: CameoRecord[] };
// Read the bundled, generated reference artifacts at runtime. The explicit
// types avoid TypeScript inferring a huge literal type for thousands of records.
const nioshPack = JSON.parse(readFileSync(new URL('../../src/data/niosh-official-reference.json', import.meta.url), 'utf8')) as NioshPack;
const cameoPack = JSON.parse(readFileSync(new URL('../../src/data/cameo-official-reference.json', import.meta.url), 'utf8')) as CameoPack;
if (nioshPack.records.length !== nioshPack.expectedRecords || cameoPack.records.length !== cameoPack.expectedRecords) {
  throw new Error('Incomplete bundled official chemical reference pack');
}
const records = nioshPack.records;
const byId = new Map(records.map((record) => [record.id, record]));
const cameoRecords = cameoPack.records;
const cameoById = new Map(cameoRecords.map((record) => [record.id, record]));
const normalized = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function referenceLibrarySummary() {
  const companion = getCompanionDiagnostics();
  return {
    chemicalCompanion: {
      recordCount: Number(companion.sourceChemicalTotal),
      synonymCount: Number(companion.sourceAliasTotal),
      status: 'bundled master identity database',
      sourceReview: 'existing master; completeness and rights reviewed separately',
    },
    cameo: {
      recordCount: cameoRecords.length,
      expectedRecords: cameoPack.expectedRecords,
      governmentFieldRecordCount: cameoRecords.filter((record) => record.sections.length > 0).length,
      applicationProjectionCount: ALL_CHEMICALS.length,
      version: cameoPack.version,
      retrieved: cameoPack.retrieved,
      status: 'complete datasheet catalogue; selected government-attributed fields only, not full CAMEO content',
      sourceUrl: 'https://cameochemicals.noaa.gov/',
      termsUrl: cameoPack.sourceTerms,
      fullImportStatus: 'restricted and unattributed fields excluded; additional permissions required',
    },
    niosh: {
      recordCount: records.length,
      expectedRecords: nioshPack.expectedRecords,
      applicationProjectionCount: ALL_NPG.length,
      status: 'complete official online reference edition; reference-only, not an operational validation claim',
      retrieved: nioshPack.retrieved,
      sourceUrl: nioshPack.sourceIndex,
    },
    transportation: {
      recordCount: Number(companion.transportationIdentifierTotal),
      status: 'separate transportation identifiers; not counted as unique chemicals',
    },
  };
}

export function listOfficialNiosh(query: string, offset: number, limit: number) {
  const term = normalized(query);
  const matches = records.filter((record) => !term || [record.name, ...record.aliases, ...record.indexedCas].some((value) => normalized(value).includes(term)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    source: nioshPack.source,
    retrieved: nioshPack.retrieved,
    expectedRecords: nioshPack.expectedRecords,
    sourceRecordCount: records.length,
    total: matches.length,
    offset,
    limit,
    hasMore: offset + limit < matches.length,
    records: matches.slice(offset, offset + limit).map(({ id, name, indexedCas, sourceUrl }) => ({ id, name, indexedCas, sourceUrl, guidanceEligible: false })),
  };
}

export function officialNioshProfile(id: string) {
  const record = byId.get(id);
  return record ? { ...record, source: nioshPack.source, retrieved: nioshPack.retrieved, guidanceEligible: false } : null;
}


export function listOfficialCameo(query: string, offset: number, limit: number) {
  const term = normalized(query);
  const matches = cameoRecords.filter((record) => !term || normalized(record.name).includes(term) || record.id === query.trim())
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    source: cameoPack.source,
    version: cameoPack.version,
    expectedRecords: cameoPack.expectedRecords,
    sourceRecordCount: cameoRecords.length,
    total: matches.length,
    offset,
    limit,
    hasMore: offset + limit < matches.length,
    records: matches.slice(offset, offset + limit).map(({ id, name, sourceUrl, sections }) => ({
      id, name, sourceUrl, fieldCount: sections.length, guidanceEligible: false,
    })),
  };
}

export function officialCameoProfile(id: string) {
  const record = cameoById.get(id);
  return record ? {
    ...record, source: cameoPack.source, retrieved: cameoPack.retrieved, version: cameoPack.version,
    scope: cameoPack.scope, sourceTerms: cameoPack.sourceTerms, guidanceEligible: false,
  } : null;
}
