import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Hono } from "hono";
import { asc, eq } from "drizzle-orm";
import { ALL_NPG } from "../../src/data/all-npg.js";
import { NPG } from "../../src/data/npg.js";
import * as schema from "../src/schema.js";

let app: Hono;

function currentManualWeather() {
  return {
    lat: 38.9517,
    lng: -92.3341,
    weatherSourceMode: "manual",
    weatherSource: "Manual Entry",
    weatherObservationTime: new Date().toISOString(),
  };
}

beforeAll(async () => {
  const dbPath = path.join(mkdtempSync(path.join(tmpdir(), "hazmat-test-")), "test.db");
  process.env.SQLITE_PATH = dbPath;

  execFileSync(process.execPath, ["--import", "tsx", "src/init-sqlite.ts"], {
    cwd: path.resolve(__dirname, ".."),
    env: process.env,
  });
  execFileSync(process.execPath, ["--import", "tsx", "src/seed.ts"], {
    cwd: path.resolve(__dirname, ".."),
    env: process.env,
  });
  ({ default: app } = await import("../src/app.js"));
}, 30_000);

describe("API routes", () => {
  it("GET /health", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
  });

  it("blocks direct dispersion requests that bypass physical-state and release-phase eligibility", async () => {
    const base = {
      releaseKind: "plume",
      releaseRateKgPerSec: 1,
      releaseDurationSec: 60,
      windSpeedMps: 2,
      windDirDeg: 180,
      stabilityClass: "D",
      tempC: 20,
      ...currentManualWeather(),
    };
    const liquid = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base, chemicalId: "54", releasePhase: "Liquid" }),
    });
    expect(liquid.status).toBe(422);
    expect((await liquid.json() as { error?: string }).error).toMatch(/not an airborne vapor source term|confirm/i);

    const solid = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...base, chemicalId: "515" }),
    });
    expect(solid.status).toBe(200);
    expect(await solid.json()).toMatchObject({
      mode: "erg-protective-action",
      modelStatus: "Not a modeled plume",
    });
  });

  it("requires a verified master profile for release-rate calculations", async () => {
    const response = await app.request("/api/plume/release-rate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase: "gas", holeDiameterIn: 1, tankPressurePsig: 50, tankTempF: 70 }),
    });
    expect(response.status).toBe(422);
    expect((await response.json() as { error?: string }).error).toMatch(/verified Chemical Companion master profile/i);
  });

  it("uses verified liquid density for liquid flow display without treating it as vapor release", async () => {
    const response = await app.request("/api/plume/release-rate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "54", phase: "liquid", holeDiameterIn: 1, tankPressurePsig: 50,
        liquidHeadFt: 2, liquidDensityGcm3: 1.004,
      }),
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { propertiesUsed: { physicalState: string; liquidDensityGcm3: number }; liquidFlowRate: { basis: string; litersPerMin: number } | null };
    expect(body.propertiesUsed).toMatchObject({ physicalState: "Liquid, Oily, Fuming", liquidDensityGcm3: 1.004 });
    expect(body.liquidFlowRate?.litersPerMin).toBeGreaterThan(0);
    expect(body.liquidFlowRate?.basis).toMatch(/not an airborne vapor release rate/i);
  });

  it("lists the ICS Forms Library in numerical order with 213RR and Command Notes last (3 rows of 5)", async () => {
    const res = await app.request("/api/ics-forms");
    const { forms } = (await res.json()) as { forms: Array<{ id: string }> };
    expect(forms.map((f) => f.id)).toEqual(["201", "202", "203", "204", "205", "205A", "206", "208", "208HM", "209", "213RR", "214", "215", "215A", "NOTES"]);
    for (const id of ["213RR", "NOTES"]) {
      const blank = await app.request(`/api/ics-forms/${id}/blank`);
      expect(blank.status).toBe(200);
      expect(blank.headers.get("content-type")).toContain("pdf");
    }
  });

  it("exposes planning evidence and keeps Honeywell live feeds behind explicit opt-in gates", async () => {
    const pipeline = await app.request("/api/planning/pipeline-intelligence");
    expect(pipeline.status).toBe(200);
    expect(await pipeline.json()).toMatchObject({ version: 1, status: "planning_only" });
    const monitoring = await app.request("/api/monitoring/integrations/readiness");
    expect(monitoring.status).toBe(200);
    expect(await monitoring.json()).toMatchObject({ version: 1, provider: "Honeywell Safety Suite / RAE", adapter: "staged", status: "blocked_pending_approved_artifacts", liveFeed: "blocked" });
  });

  it("exposes optional Tactical 3D configuration from deployment environment", async () => {
    const res = await app.request("/api/map/config");
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("googleMapsTileApiKey");
  });

  it("reports radar provider capabilities without exposing credentials", async () => {
    const res = await app.request("/api/radar/providers");
    expect(res.status).toBe(200);
    const body = await res.json() as {
      defaultProviderId: string;
      providers: Record<string, { status: string; configured: boolean }>;
    };
    expect(Object.keys(body.providers).sort()).toEqual([
      "NOAA_MRMS_OFFICIAL_FALLBACK",
      "RAINVIEWER_VISUAL_PROTOTYPE",
    ]);
    expect(body.providers.NOAA_MRMS_OFFICIAL_FALLBACK).toMatchObject({ status: "Official Fallback", configured: true });
    expect(["Disabled", "Visual Prototype"]).toContain(body.providers.RAINVIEWER_VISUAL_PROTOTYPE.status);
    expect(JSON.stringify(body)).not.toMatch(/apiKey|clientSecret|accessToken/i);
  });

  it("rejects incomplete threat-zone Census geometry instead of leaving a pending lookup", async () => {
    const res = await app.request("/api/threat-zones/census", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ring: [[-86.65, 33.38], [-86.6, 33.38]] }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ status: "error" });
  });

  it("GET /api/manifest reports the seeded chemical count", async () => {
    const res = await app.request("/api/manifest");
    const body = (await res.json()) as { sources: { cameo: { recordCount: number } } };
    expect(body.sources.cameo.recordCount).toBeGreaterThan(200);
  });

  it("returns chemical identity and reported quantities from facility-linked inventory rows", async () => {
    const searchResponse = await app.request("/api/facilities?q=water%20treatment");
    expect(searchResponse.status).toBe(200);
    const searchBody = await searchResponse.json() as {
      facilities: Array<{
        id: string;
        name: string;
        address: string;
        chemicals: Array<{ chemicalName: string | null; hazardClass: string | null }>;
      }>;
    };
    const facility = searchBody.facilities.find((record) => record.id === "demo-water-treatment-plant");
    expect(facility).toBeDefined();
    expect(facility).toMatchObject({
      name: "Regional Water Treatment Plant",
      address: "1200 Reservoir Rd, Austin, TX 78701",
    });
    expect(facility?.chemicals).toEqual(expect.arrayContaining([
      expect.objectContaining({ chemicalName: "Chlorine", hazardClass: '["2.3","8","5.1"]' }),
    ]));

    const detailResponse = await app.request(`/api/facilities/${facility!.id}`);
    expect(detailResponse.status).toBe(200);
    const detail = await detailResponse.json() as {
      chemicals: Array<{
        chemicalId: string;
        chemicalName: string | null;
        cas: string | null;
        un: string | null;
        ergGuide: string | null;
        maxDailyAmountValue: string;
        maxDailyAmountUnit: string;
      }>;
    };
    const chlorine = detail.chemicals.find((chemical) => chemical.chemicalId === "chlorine");
    expect(chlorine).toMatchObject({
      chemicalId: "chlorine",
      chemicalName: expect.any(String),
      maxDailyAmountValue: "18000",
      maxDailyAmountUnit: "lb",
    });
    expect(chlorine).toHaveProperty("cas");
    expect(chlorine).toHaveProperty("un");
    expect(chlorine).toHaveProperty("ergGuide");
  });

  it("reconciles the complete canonical NPG projection and manifest", async () => {
    const response = await app.request("/api/npg?limit=200&offset=0");
    expect(response.status).toBe(200);
    const firstPage = await response.json() as {
      records: Array<{ id: string; cas: string | null }>;
      total: number;
      count: number;
      offset: number;
      limit: number;
      hasMore: boolean;
    };
    expect(firstPage).toMatchObject({ total: ALL_NPG.length, count: 200, offset: 0, limit: 200, hasMore: true });

    const records = [...firstPage.records];
    for (let offset = firstPage.count; offset < firstPage.total; offset += firstPage.limit) {
      const pageResponse = await app.request(`/api/npg?limit=${firstPage.limit}&offset=${offset}`);
      expect(pageResponse.status).toBe(200);
      const page = await pageResponse.json() as typeof firstPage;
      records.push(...page.records);
    }

    expect(records).toHaveLength(ALL_NPG.length);
    expect(new Set(records.map((record) => record.id))).toEqual(new Set(ALL_NPG.map((record) => record.id)));
    expect(records.filter((record) => record.cas == null)).toHaveLength(ALL_NPG.filter((record) => !record.cas).length);
    expect(new Set(records.filter((record) => record.cas).map((record) => record.cas)).size)
      .toBe(ALL_NPG.filter((record) => record.cas).length);

    const manifestResponse = await app.request("/api/manifest");
    const manifest = await manifestResponse.json() as { sources: { nioshNpg: { recordCount: number } } };
    expect(manifest.sources.nioshNpg.recordCount).toBe(ALL_NPG.length);
  });

  it("keeps curated and compact-only NPG records addressable by source ID", async () => {
    const compactOnly = ALL_NPG.find((record) => !NPG.some((curated) => curated.id === record.id));
    expect(compactOnly).toBeDefined();

    const compactResponse = await app.request(`/api/npg/${encodeURIComponent(compactOnly!.id)}`);
    expect(compactResponse.status).toBe(200);
    expect(await compactResponse.json()).toMatchObject({ id: compactOnly!.id, cas: compactOnly!.cas ?? null });

    const sulfurDioxideResponse = await app.request("/api/npg/sulfur-dioxide");
    expect(sulfurDioxideResponse.status).toBe(200);
    expect(await sulfurDioxideResponse.json()).toMatchObject({ id: "sulfur-dioxide", name: "Sulfur dioxide", cas: "7446-09-5" });
  });

  it("keeps NPG reconciliation idempotent and isolated from incidents", async () => {
    const incident = {
      incidentId: "npg-reconciliation-incident",
      incidentName: "NPG reconciliation safety check",
      status: "Active",
    };
    const saved = await app.request("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ incidents: [incident] }),
    });
    expect(saved.status).toBe(200);

    const { getDb } = await import("../src/db.js");
    const { reconcileNpgProjection } = await import("../src/npg-projection.js");
    const db = getDb();
    await db.insert(schema.npgRecords).values({
      id: "obsolete-npg-test-record",
      name: "Obsolete NPG test record",
      cas: null,
      synonyms: "[]",
      exposureLimits: "{}",
      physical: "{}",
      health: "{}",
      ppe: "{}",
      reactivity: "{}",
      sources: "[]",
    });
    const incidentsBefore = await (await app.request("/api/incidents")).json();
    const projectionBefore = await db.select({ id: schema.npgRecords.id, cas: schema.npgRecords.cas, name: schema.npgRecords.name })
      .from(schema.npgRecords).orderBy(asc(schema.npgRecords.id));

    expect(reconcileNpgProjection(db)).toBe(ALL_NPG.length);
    expect(reconcileNpgProjection(db)).toBe(ALL_NPG.length);

    const projectionAfter = await db.select({ id: schema.npgRecords.id, cas: schema.npgRecords.cas, name: schema.npgRecords.name })
      .from(schema.npgRecords).orderBy(asc(schema.npgRecords.id));
    const completeProjection = await db.select().from(schema.npgRecords);
    const incidentsAfter = await (await app.request("/api/incidents")).json() as { incidents: unknown[] };
    expect(projectionBefore).toHaveLength(ALL_NPG.length + 1);
    expect(new Set(projectionAfter.map((record) => JSON.stringify(record)))).toEqual(new Set(
      ALL_NPG.map((record) => JSON.stringify({ id: record.id, cas: record.cas ?? null, name: record.name })),
    ));
    expect(projectionAfter.some((record) => record.id === "obsolete-npg-test-record")).toBe(false);
    for (const curated of NPG) {
      expect(completeProjection.find((record) => record.id === curated.id)).toMatchObject({
        id: curated.id,
        name: curated.name,
        synonyms: JSON.stringify(curated.synonyms ?? []),
        cas: curated.cas ?? null,
        rtecs: curated.rtecs ?? null,
        formula: curated.formula ?? null,
        exposureLimits: JSON.stringify(curated.exposureLimits ?? {}),
        physical: JSON.stringify(curated.physical ?? {}),
        health: JSON.stringify(curated.health ?? {}),
        ppe: JSON.stringify(curated.ppe ?? {}),
        reactivity: JSON.stringify(curated.reactivity ?? {}),
        sources: JSON.stringify(curated.sources ?? []),
      });
    }
    expect(incidentsAfter).toEqual(incidentsBefore);

    const duplicateCasRows = await db.select({ cas: schema.npgRecords.cas }).from(schema.npgRecords)
      .where(eq(schema.npgRecords.cas, "7446-09-5"));
    expect(duplicateCasRows).toHaveLength(1);
    expect(incidentsAfter.incidents).toContainEqual(expect.objectContaining(incident));
  });

  it("keeps NPG API identifier boundaries and sync completeness", async () => {
    const numericResponse = await app.request("/api/npg/102");
    expect(numericResponse.status).toBe(404);

    const syncResponse = await app.request("/api/sync/npg-reconciliation-client");
    expect(syncResponse.status).toBe(200);
    const sync = await syncResponse.json() as {
      npg: Array<{ id: string }>;
      manifest: Array<{ key: string; recordCount: number }>;
    };
    expect(sync.npg).toHaveLength(ALL_NPG.length);
    expect(sync.manifest.find((source) => source.key === "nioshNpg")?.recordCount).toBe(ALL_NPG.length);
  });

  it("serves Hazard ID and the backward-compatible Chemical ID alias", async () => {
    for (const route of ["/hazard-id", "/chemical-id"]) {
      const response = await app.request(route);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<h1 class="hazmat-hero-title">HAZARD ID</h1>');
    }
  });

  it("searches hydrated CBRNE and radiological records with review-gated responder facts", async () => {
    const cbrne = await (await app.request("/api/hazards/search?lane=CBRNE_CWA&q=GB")).json() as { results: Array<{ id: string; displayName: string }> };
    expect(cbrne.results[0]).toMatchObject({ id: "sarin-gb", displayName: "Sarin" });
    const radiological = await (await app.request("/api/hazards/search?lane=RADIOLOGICAL&q=Cs-137")).json() as { results: Array<{ id: string; displayName: string }> };
    expect(radiological.results[0]).toMatchObject({ id: "cesium-137", displayName: "Cesium-137" });

    const profile = await (await app.request("/api/hazards/RADIOLOGICAL/cesium-137/profile")).json() as {
      verificationStatus: string;
      isolationStandoffFacts: Array<{ value: unknown; verificationStatus: string }>;
    };
    expect(profile.verificationStatus).toBe("Requires SME Review");
    expect(profile.isolationStandoffFacts[0]).toMatchObject({ verificationStatus: "Requires SME Review" });
    expect(profile.isolationStandoffFacts[0]?.value).toEqual(expect.any(String));
  });

  it("searches Anthrax and renders its source-backed, review-gated Hazard ID profile", async () => {
    const searchResponse = await app.request("/api/hazards/search?lane=CBRNE_CWA&q=Bacillus%20anthracis");
    expect(searchResponse.status).toBe(200);
    const search = await searchResponse.json() as { results: Array<{ id: string; displayName: string; scientificName: string }> };
    expect(search.results[0]).toMatchObject({ id: "anthrax", displayName: "Anthrax", scientificName: "Bacillus anthracis" });

    const profileResponse = await app.request("/api/hazards/CBRNE_CWA/anthrax/profile");
    expect(profileResponse.status).toBe(200);
    const profile = await profileResponse.json() as {
      displayName: string;
      scientificName: string;
      hazardFacts: Array<{ value: unknown; verificationStatus: string }>;
      actionCards: Array<{ title: string }>;
    };
    expect(profile).toMatchObject({ displayName: "Anthrax", scientificName: "Bacillus anthracis" });
    expect(profile.hazardFacts[0]).toMatchObject({ verificationStatus: "Requires SME Review" });
    expect(profile.hazardFacts[0]?.value).toEqual(expect.any(String));
    expect(profile.actionCards).toContainEqual(expect.objectContaining({ title: "Identify / Verify Biological Threat" }));
  });

  it("catalogues all Chemical Companion master records separately from legacy CAMEO and shipping identifiers", async () => {
    const summaryResponse = await app.request("/api/chemicals/library");
    expect(summaryResponse.status).toBe(200);
    const summary = await summaryResponse.json() as {
      chemicalCompanion: { recordCount: number; synonymCount: number };
      cameo: { recordCount: number; applicationProjectionCount: number; governmentFieldRecordCount: number };
      niosh: { recordCount: number; applicationProjectionCount: number };
    };
    expect(summary.chemicalCompanion).toMatchObject({ recordCount: 1459, synonymCount: 13570 });
    expect(summary.cameo).toMatchObject({ recordCount: 5094, governmentFieldRecordCount: 3555 });
    expect(summary.cameo.applicationProjectionCount).toBeGreaterThan(200);
    expect(summary.niosh).toMatchObject({ recordCount: 677, applicationProjectionCount: ALL_NPG.length });
    const ids = new Set<number>();
    for (let offset = 0; offset < 1459; offset += 500) {
      const response = await app.request(`/api/chemicals/catalog?limit=500&offset=${offset}`);
      expect(response.status).toBe(200);
      const page = await response.json() as { total: number; records: Array<{ id: number; recordType: string }> };
      expect(page.total).toBe(1459);
      for (const record of page.records) {
        expect(record.recordType).toBe("master-chemical");
        expect(ids.has(record.id)).toBe(false);
        ids.add(record.id);
      }
    }
    expect(ids.size).toBe(1459);
    const filtered = await app.request("/api/chemicals/catalog?q=7664-41-7");
    const page = await filtered.json() as { records: Array<{ name: string }> };
    expect(page.records.some((r) => /ammonia/i.test(r.name))).toBe(true);
    expect((await app.request("/api/chemicals/catalog?limit=0")).status).toBe(400);
  });

  it("provides all 677 original CDC NIOSH references separately from operational projection IDs", async () => {
    const ids = new Set<string>();
    for (let offset = 0; offset < 677; offset += 500) {
      const response = await app.request(`/api/niosh/reference?limit=500&offset=${offset}`);
      expect(response.status).toBe(200);
      const page = await response.json() as { total: number; records: Array<{ id: string; guidanceEligible: boolean }> };
      expect(page.total).toBe(677);
      for (const record of page.records) {
        expect(record.guidanceEligible).toBe(false);
        ids.add(record.id);
      }
    }
    expect(ids.size).toBe(677);
    const response = await app.request("/api/niosh/reference/npgd0028");
    const profile = await response.json() as { name: string; guidanceEligible: boolean; sections: Array<{ label: string; value: string }> };
    expect(profile.name).toBe("Ammonia");
    expect(profile.guidanceEligible).toBe(false);
    expect(profile.sections.find((x) => x.label === "Exposure Limits")?.value).toContain("NIOSH REL\nTWA");
    expect((await app.request("/api/niosh/reference/nonexistent")).status).toBe(404);
  });

  it("catalogues all 5094 CAMEO datasheets with restricted fields excluded and no operational eligibility", async () => {
    const ids = new Set<string>();
    for (let offset = 0; offset < 5094; offset += 500) {
      const response = await app.request(`/api/cameo/reference?limit=500&offset=${offset}`);
      expect(response.status).toBe(200);
      const page = await response.json() as { total: number; records: Array<{ id: string; guidanceEligible: boolean }> };
      expect(page.total).toBe(5094);
      for (const record of page.records) {
        expect(record.guidanceEligible).toBe(false);
        ids.add(record.id);
      }
    }
    expect(ids.size).toBe(5094);
    const response = await app.request("/api/cameo/reference/2862");
    const profile = await response.json() as { name: string; guidanceEligible: boolean; sections: Array<{ label: string; sourceAttribution: string }> };
    expect(profile.name).toBe("CHLORINE");
    expect(profile.guidanceEligible).toBe(false);
    expect(profile.sections.length).toBeGreaterThan(0);
    expect(profile.sections.every((section) => /^\((EPA|USCG|NTP|NIOSH), \d{4}\)$/.test(section.sourceAttribution))).toBe(true);
    for (const key of ["cas", "synonyms", "formulas", "nfpa", "dupont"]) expect(profile).not.toHaveProperty(key);
    expect((await app.request("/api/cameo/reference/nonexistent")).status).toBe(404);
  });

  it("GET /api/chemicals?q=ammonia finds ammonia", async () => {
    const res = await app.request("/api/chemicals?q=ammonia");
    const body = (await res.json()) as { chemicals: Array<{ id: string }> };
    expect(body.chemicals.some((c) => c.id === "ammonia")).toBe(true);
  });

  it("keeps Chemical Companion master identity fields authoritative in profiles", async () => {
    const res = await app.request("/api/chemicals/479/profile?identifier=2312&shippingName=Phenol%2C%20molten");
    expect(res.status).toBe(200);
    const body = await res.json() as {
      masterRecord: { sourceName: string; sourceRecordId: string };
      header: { name: string; un: string; ergGuide: string };
    };
    expect(body.masterRecord).toEqual(expect.objectContaining({
      sourceName: "Chemical Companion",
      sourceRecordId: "479",
    }));
    expect(body.header).toMatchObject({ name: "Phenol", un: "1671", ergGuide: "153" });
  });

  it("lists each physical state once when overlapping source rows repeat a term", async () => {
    // ChemicalCompanionDB links HF to both "Liquid" and "Liquid, Fuming".
    const res = await app.request("/api/chemicals/1160/profile");
    expect(res.status).toBe(200);
    const body = await res.json() as { properties: { physicalState: string } };
    expect(body.properties.physicalState).toBe("Liquid, Fuming");
  });

  it("hydrates the reviewed HCl profile with NFPA, exposure, response, and source provenance", async () => {
    const res = await app.request("/api/chemicals/56/profile");
    expect(res.status).toBe(200);
    const body = await res.json() as {
      header: { name: string; nfpa704: { health: string; flammability: string; instability: string } };
      properties: { formula: string; physicalState: string; molecularWeight: string; boilingPoint: string; vaporPressure: string };
      exposures: { oshaPel: string; monitoringConcerns: string[] };
      response: { spillOrLeak: string[] };
      sourceLinks: Array<{ sourceName: string; sourceUrl?: string; reviewStatus: string }>;
    };
    expect(body.header).toMatchObject({
      name: "Hydrogen chloride, anhydrous",
      nfpa704: { health: "3", flammability: "1", instability: "1" },
    });
    expect(body.properties).toMatchObject({
      formula: "HCl",
      physicalState: expect.stringMatching(/gas/i),
      molecularWeight: "36.46",
    });
    expect(body.properties.boilingPoint).not.toMatch(/Not available|No Current Data/i);
    expect(body.properties.vaporPressure).not.toMatch(/Not available|No Current Data/i);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.exposures.oshaPel).toBe("Ceiling: 5 ppm");
    expect(body.exposures.monitoringConcerns).toContain("AEGL2_60min: 22");
    expect(body.response.spillOrLeak.length).toBeGreaterThan(0);
    expect(body.sourceLinks).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceName: "EPA AEGL", reviewStatus: "approved", sourceUrl: expect.stringContaining("epa.gov") }),
      expect.objectContaining({ sourceName: "CAMEO Chemicals", reviewStatus: "approved", sourceUrl: expect.stringContaining("cameochemicals.noaa.gov") }),
      expect.objectContaining({ sourceName: "ERG", reviewStatus: "approved", sourceUrl: expect.stringContaining("phmsa.dot.gov") }),
    ]));
  });

  it("exposes the canonical CAMEO link for the Chlorine master profile", async () => {
    const res = await app.request("/api/chemicals/22/profile");
    expect(res.status).toBe(200);
    const body = await res.json() as {
      sourceUrl?: string;
      header: { name: string; cas: string };
      sourceLinks: Array<{ sourceName: string; sourceRecordId?: string; sourceUrl?: string; reviewStatus?: string }>;
    };
    expect(body.header).toMatchObject({ name: "Chlorine", cas: "7782-50-5" });
    expect(body.sourceUrl).toBe("https://cameochemicals.noaa.gov/chemical/2237");
    expect(body.sourceLinks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceName: "CAMEO Chemicals",
        sourceRecordId: "2237",
        sourceUrl: "https://cameochemicals.noaa.gov/chemical/2237",
        reviewStatus: "verified",
      }),
    ]));
  });

  it("GET /api/erg/:un returns the Table 1 row matching the requested guide", async () => {
    const res = await app.request("/api/erg/1005?guide=125");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { un: string; guide: string; tih: number };
    expect(body).toMatchObject({ un: "1005", guide: "125", tih: 1 });
  });

  it("GET /api/erg/:un includes Table 2 references without a redundant Table 3 notice", async () => {
    const table2 = await (await app.request("/api/erg/1428?guide=138")).json() as { additionalTables: Array<{ table: number }> };
    expect(table2.additionalTables).toContainEqual(expect.objectContaining({ table: 2 }));

    const table3 = await (await app.request("/api/erg/1017?guide=124")).json() as { additionalTables: Array<{ table: number }> };
    expect(table3.additionalTables).toEqual([]);
  });

  it("GET /api/erg/:un includes container-specific Table 3 distances", async () => {
    const response = await app.request("/api/erg/1005?guide=125");
    const body = await response.json() as { containerSpecificDistances: Array<{ container: string }> };
    expect(body.containerSpecificDistances).toContainEqual(
      expect.objectContaining({ container: "Agricultural nurse tank" }),
    );
  });

  it("POST /api/plume/run returns isopleths for a valid request", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        ...currentManualWeather(),
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isopleths: unknown[];
      disclaimer: string;
      modelStatus: string;
      validationStatus: string;
      validated: boolean;
      limitations: string[];
      endpoint: { endpointSource: string; selectedDurationMinutes: number; aegl1: number; aegl2: number; aegl3: number };
      plumeStatus: string;
      masterChemicalId: string;
      modelMode: string;
      modelModeLabel: string;
      modelFamily: string;
      sourceStrength: { status: string; sourceStrengthValue: number };
      weather: { freshness: string; usableForPlanning: boolean };
      confidenceLevel: string;
      fieldVerificationRequirements: string[];
      textSummary: string;
    };
    expect(Array.isArray(body.isopleths)).toBe(true);
    expect(body.isopleths.length).toBeGreaterThan(0);
    expect(typeof body.disclaimer).toBe("string");
    expect(body.modelStatus).toBe("Planning Estimate");
    expect(body.validationStatus).toBe("Not independently validated");
    expect(body.validated).toBe(false);
    expect(body.limitations).not.toHaveLength(0);
    expect(body.endpoint).toMatchObject({ endpointSource: "EPA AEGL", selectedDurationMinutes: 60, aegl1: 30, aegl2: 160, aegl3: 1100 });
    expect(body.plumeStatus).toBe("Planning Estimate");
    expect(body.masterChemicalId).toBe("10");
    expect(body.modelMode).toBe("HAZMATIQ_PLANNING_ESTIMATE");
    expect(body.modelModeLabel).toBe("HazMatIQ Planning Estimate");
    expect(body.sourceStrength.sourceStrengthValue).toBe(1);
    expect(body.weather.usableForPlanning).toBe(true);
    expect(body.confidenceLevel).not.toMatch(/validated/i);
    expect(body.fieldVerificationRequirements.join(" ")).toMatch(/field monitoring/i);
    expect(body.textSummary).toMatch(/Ammonia|7664-41-7/i);
  });

  it("POST /api/plume/run uses the EPA DEGADIS heavy-gas model for chlorine and Gaussian for ammonia", async () => {
    const run = async (chemicalId: string, stabilityClass: string, windSpeedMps: number) => {
      const res = await app.request("/api/plume/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chemicalId, releaseKind: "plume", releasePhase: chemicalId === "22" ? "gas / vapor" : undefined, releaseRateKgPerSec: 1, releaseDurationSec: 1800,
          windSpeedMps, windDirDeg: 270, stabilityClass, tempC: 10,
          ...currentManualWeather(),
        }),
      });
      return { status: res.status, body: await res.json() as {
        modelFamily: string;
        modelName: string;
        denseGas: unknown;
        heavyGas: { applied: boolean; fallbackReason: string | null; selection: { model: string; denserThanAir: boolean; richardsonNumber: number | null } };
        isopleths: Array<{ thresholdLevel: number; maxDownwindM: number; maxCrosswindM: number; polygon: Array<[number, number]> }>;
        error?: string;
      }};
    };
    const chlorineResponse = await run("22", "F", 2);
    const { degadisAvailable } = await import("../src/degadis.js");
    if (degadisAvailable()) {
      expect(chlorineResponse.status).toBe(200);
      const chlorine = chlorineResponse.body;
      expect(chlorine.heavyGas.selection.model).toBe("heavy-gas");
      expect(chlorine.heavyGas.selection.richardsonNumber!).toBeGreaterThan(1);
      expect(chlorine.heavyGas.applied).toBe(true);
      expect(chlorine.modelFamily).toBe("Heavy gas / dense gas");
      expect(chlorine.modelName).toMatch(/DEGADIS 2\.1/);
      expect(chlorine.denseGas).toBeNull();
      const aegl3 = chlorine.isopleths.find((zone) => zone.thresholdLevel === 3)!;
      expect(aegl3.maxDownwindM).toBeGreaterThan(1000);
      expect(aegl3.polygon.some(([x]) => x < 0)).toBe(true); // upwind blanket
    } else {
      expect(chlorineResponse.status).toBe(422);
      expect(chlorineResponse.body.error).toMatch(/dense-gas dispersion is blocked/i);
    }
    const ammonia = await run("10", "F", 2);
    expect(ammonia.status).toBe(200);
    expect(ammonia.body.heavyGas.selection.denserThanAir).toBe(false);
    expect(ammonia.body.heavyGas.applied).toBe(false);
    expect(ammonia.body.modelFamily).toBe("Gaussian neutral gas");
  }, 60_000);

  it("fails closed instead of falling back to Gaussian when the dense-gas solver is unavailable", async () => {
    const previous = process.env.DEGADIS_BIN_DIR;
    process.env.DEGADIS_BIN_DIR = path.join(tmpdir(), "missing-degadis-release-audit");
    try {
      const response = await app.request("/api/plume/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chemicalId: "22",
          releaseKind: "plume",
          releasePhase: "gas / vapor",
          releaseRateKgPerSec: 1,
          releaseDurationSec: 1800,
          windSpeedMps: 2,
          windDirDeg: 270,
          stabilityClass: "F",
          tempC: 10,
          ...currentManualWeather(),
        }),
      });
      expect(response.status).toBe(422);
      expect((await response.json() as { error?: string }).error).toMatch(/dense-gas dispersion is blocked/i);
    } finally {
      if (previous === undefined) delete process.env.DEGADIS_BIN_DIR;
      else process.env.DEGADIS_BIN_DIR = previous;
    }
  });

  it("POST /api/plume/run plots Hydrazine with its reviewed final EPA AEGL endpoint", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "54",
        releaseKind: "plume",
        releasePhase: "gas / vapor",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        ...currentManualWeather(),
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as {
      isopleths: unknown[];
      endpoint: { selectedDurationMinutes: number; aegl1: number; aegl2: number; aegl3: number };
      chemicalIdentity: { chemicalName: string; casNumber: string };
      masterChemicalId: string;
    };
    expect(body.isopleths).toHaveLength(3);
    expect(body.endpoint).toMatchObject({ selectedDurationMinutes: 60, aegl1: 0.1, aegl2: 13, aegl3: 35 });
    expect(body.chemicalIdentity).toMatchObject({ chemicalName: "Hydrazine", casNumber: "302-01-2" });
    expect(body.masterChemicalId).toBe("54");
  });

  it("falls back to an ERG protective-action overlay when AEGL is unavailable", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "479",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        ...currentManualWeather(),
        ergSpillSize: "large",
        ergPeriod: "night",
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "erg-protective-action",
      modelStatus: "Not a modeled plume",
      ergOverlay: {
        un: "1671",
        guide: "153",
        spillSize: "large",
        period: "night",
        initialIsolationFt: 150,
        protectiveActionMi: 0.3,
        source: "PHMSA Emergency Response Guidebook 2024 Table 1",
      },
    });
  });

  it("selects ERG fallback mode without requiring plume-only release inputs", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=479&endpointDurationMinutes=60&ergSpillSize=large&ergPeriod=night");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "erg-protective-action",
      modelStatus: "Not a modeled plume",
      ergOverlay: {
        un: "1671",
        spillSize: "large",
        period: "night",
        initialIsolationFt: 150,
        protectiveActionMi: 0.3,
      },
    });
  });

  it("selects AEGL mode before requiring release and weather inputs", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=54&endpointDurationMinutes=60");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mode: "aegl-plume" });
  });

  it.each([
    ["10", "Ammonia"],
    ["22", "Chlorine"],
    ["60", "Hydrogen sulfide"],
    ["102", "Sulfur dioxide"],
  ])("defaults supported TIH Chemical Companion record %s (%s) to Planning Plume", async (chemicalId) => {
    const res = await app.request(`/api/plume/availability?chemicalId=${chemicalId}&endpointDurationMinutes=60`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "aegl-plume",
      modelMode: "HAZMATIQ_PLANNING_ESTIMATE",
    });
  });

  it("makes anhydrous hydrogen chloride Planning Plume eligible through reviewed identity and source links", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=56&endpointDurationMinutes=60");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "aegl-plume",
      modelMode: "HAZMATIQ_PLANNING_ESTIMATE",
      masterChemicalId: "56",
      chemicalIdentity: { chemicalName: "Hydrogen chloride, anhydrous", casNumber: "7647-01-0" },
      endpoint: {
        endpointSource: "EPA AEGL",
        endpointStatus: "Final",
        selectedDurationMinutes: 60,
        aegl1: 1.8,
        aegl2: 22,
        aegl3: 100,
      },
      ergAvailability: { status: "Found", un: "1050", guide: "125" },
      sourceLinks: {
        chemicalCompanion: { status: "Verified", recordId: "56" },
        aegl: { status: "Verified" },
        cameo: { status: "Verified", sourceUrl: "https://cameochemicals.noaa.gov/chemical/4649" },
        erg: { status: "Verified", un: "1050", guide: "125" },
      },
    });
  });

  it("fails closed for anhydrous hydrogen chloride when DEGADIS cannot complete", async () => {
    const previous = process.env.DEGADIS_BIN_DIR;
    process.env.DEGADIS_BIN_DIR = path.join(tmpdir(), "missing-degadis-hcl-test");
    try {
      const res = await app.request("/api/plume/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chemicalId: "56",
          releaseKind: "plume",
          releaseRateKgPerSec: 1,
          windSpeedMps: 3,
          windDirDeg: 270,
          stabilityClass: "D",
          tempC: 20,
          ...currentManualWeather(),
        }),
      });
      expect(res.status).toBe(422);
      const body = await res.json() as { error?: string; display?: string; plumeStatus?: string };
      expect(body.error).toMatch(/dense-gas dispersion is blocked/i);
      expect(body.display).toBe("Model Blocked — Dense-Gas Solver Unavailable");
      expect(body.plumeStatus).toBe("Not Independently Validated");
    } finally {
      if (previous === undefined) delete process.env.DEGADIS_BIN_DIR;
      else process.env.DEGADIS_BIN_DIR = previous;
    }
  });

  it("uses the canonical molecular weight instead of a caller override", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        molecularWeight: 999,
        ...currentManualWeather(),
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ inputs: { molecularWeight: 17.03 } });
  });

  it("rejects client-asserted calculation evidence", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        calculationEvidence: { approved: true },
        ...currentManualWeather(),
      }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: "Calculation evidence is server-controlled and cannot be supplied by a client.",
    });
  });

  it("blocks a plume when weather source or observation time is missing", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        lat: 38.9517,
        lng: -92.3341,
      }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      plumeStatus: "Blocked Missing Weather",
      weather: { usableForPlanning: false },
    });
  });

  it("blocks a plume without an incident or planning location", async () => {
    const weather = currentManualWeather();
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "10",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        weatherSourceMode: weather.weatherSourceMode,
        weatherSource: weather.weatherSource,
        weatherObservationTime: weather.weatherObservationTime,
      }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: "Cannot plot plume without a valid incident or planning location.",
    });
  });

  it("does not transfer the anhydrous-gas AEGL master link to hydrochloric acid solution", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=965&endpointDurationMinutes=60");
    expect(res.status).toBe(200);
    const body = await res.json() as { mode: string; endpoint?: unknown; chemicalIdentity?: { casNumber: string } };
    expect(body.mode).not.toBe("aegl-plume");
    expect(body.endpoint).toBeUndefined();
  });

  it("supports an explicit ERG-only source selection without replacing the normal Planning Plume path", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=10&ergSpillSize=large&ergPeriod=night&ergOnly=true");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "erg-protective-action",
      modelStatus: "Not a modeled plume",
      ergOverlay: { un: "1005" },
    });
  });

  it("uses the PHMSA Guide 154 distance for sodium hydroxide solid without borrowing solution data", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=515&ergOnly=true&ergSpillSize=large&ergPeriod=night");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "erg-protective-action",
      modelStatus: "Not a modeled plume",
      ergOverlay: {
        un: "1823",
        guide: "154",
        initialIsolationMeters: 25,
        initialIsolationDistance: {
          value: 25,
          units: "m",
          basis: "ERG 2024 Guide text",
        },
        protectiveActionMi: 0,
        source: "PHMSA Emergency Response Guidebook 2024 Guide 154",
      },
    });
  });

  it("keeps UN 1824 sodium hydroxide solution from driving the solid master guidance", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=515&unNumber=1824&ergOnly=true");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "no-distance-data",
      endpointStatus: "The selected transport form is not linked to this verified master profile.",
    });
  });

  it("returns the manual/IC review state when neither AEGL nor ERG distances exist", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "693",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
      }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      mode: "no-distance-data",
      error: "No Current Data Exists. Establish isolation using agency SOPs, field observations, monitoring, and Incident Command.",
      display: "No Current Data Exists",
    });
  });

  it("preflights the manual/IC review state without requiring model inputs", async () => {
    const res = await app.request("/api/plume/availability?chemicalId=693&endpointDurationMinutes=60");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      mode: "no-distance-data",
      error: "No Current Data Exists. Establish isolation using agency SOPs, field observations, monitoring, and Incident Command.",
      display: "No Current Data Exists",
    });
  });

  it("blocks canonical slugs that are not verified Chemical Companion master links", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "ammonia",
        releaseKind: "plume",
        releaseRateKgPerSec: 1,
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
      }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ plumeStatus: "Blocked Missing Chemical Link" });
  });

  it("does not permit an unsupported independently validated claim", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chemicalId: "ammonia",
        releaseKind: "plume",
        windSpeedMps: 3,
        windDirDeg: 270,
        stabilityClass: "D",
        tempC: 20,
        validated: true,
      }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toEqual(expect.objectContaining({
      error: "Cannot mark plume output as independently validated. Published comparison cases, formula documentation, validation tolerances, and limitations are required.",
    }));
  });

  it("POST /api/plume/run rejects invalid inputs", async () => {
    const res = await app.request("/api/plume/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chemicalId: "ammonia" }),
    });
    expect(res.status).toBe(400);
  });

  it("persists completed incident reports", async () => {
    const incident = {
      incidentId: "incident-test-1",
      incidentName: "Warehouse response",
      status: "Completed",
      startedAt: "2026-06-29T20:00:00.000Z",
      completedAt: "2026-06-29T21:00:00.000Z",
    };
    const saved = await app.request("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ incidents: [incident] }),
    });
    expect(saved.status).toBe(200);

    const response = await app.request("/api/incidents");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { incidents: (typeof incident)[] };
    expect(body.incidents).toContainEqual(expect.objectContaining({ ...incident, _syncRevision: 1, _syncUpdatedAt: expect.any(String) }));
  });

  it("deletes completed incidents while blocking stale sync and active deletion", async () => {
    const completed = {
      incidentId: "disposable-delete-completed-incident",
      incidentName: "Disposable deletion fixture",
      status: "Completed",
      completedAt: "2026-10-29T12:00:00.000Z",
    };
    const active = {
      incidentId: "disposable-delete-active-incident",
      incidentName: "Disposable active fixture",
      status: "Active",
    };
    const saved = await app.request("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ incidents: [completed, active] }),
    });
    expect(saved.status).toBe(200);

    const deleted = await app.request(`/api/incidents/${completed.incidentId}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);

    const staleSync = await app.request("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ incidents: [completed] }),
    });
    expect(staleSync.status).toBe(409);
    expect(await staleSync.json()).toMatchObject({ saved: 0, ignored: 1 });

    const activeDeletion = await app.request(`/api/incidents/${active.incidentId}`, { method: "DELETE" });
    expect(activeDeletion.status).toBe(409);

    const listing = await (await app.request("/api/incidents")).json() as { incidents: { incidentId: string }[] };
    expect(listing.incidents.some((incident) => incident.incidentId === completed.incidentId)).toBe(false);
    expect(listing.incidents.some((incident) => incident.incidentId === active.incidentId)).toBe(true);
  });

  it("prepares and generates a populated FEMA ICS form", async () => {
    const incident = {
      incidentId: "incident-pdf-1",
      incidentName: "Warehouse response",
      incidentNumber: "HM-42",
      status: "Active",
      startDate: "7/1/2026",
      startTime: "10:15:00 AM",
      icsForms: { "201": { fields: {} } },
    };
    const prepared = await app.request("/api/ics-forms/201/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incident),
    });
    expect(prepared.status).toBe(200);
    const preparation = (await prepared.json()) as {
      fields: Array<{ name: string; value: string }>;
    };
    expect(preparation.fields).toContainEqual(
      expect.objectContaining({ name: "Incident Name", value: "Warehouse response" }),
    );

    const pdf = await app.request("/api/ics-forms/201/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incident),
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 4))).toBe("%PDF");
  });

  it("prefills hazmat ICS fields from the incident chemical profile snapshot", async () => {
    const incident = {
      incidentId: "incident-chemical-profile-1",
      incidentName: "Ammonia release",
      chemicalName: "Ammonia (anhydrous)",
      chemicalProfile: {
        header: {
          name: "Ammonia (anhydrous)",
          cas: "7664-41-7",
          un: "1005",
          ergGuide: "125",
          idlh: "300 ppm",
          hazard: "Toxic gas",
        },
        properties: {
          physicalState: "Gas",
          flashPoint: "Not relevant",
          vaporPressure: "7600 mmHg",
          vaporDensity: "0.59",
          specificGravity: "0.6818",
          lelUel: "15 / 28",
        },
        exposures: { idlh: "300 ppm", symptoms: ["Burning", "Difficulty breathing"] },
        ppeRespiratory: { bestMatch: "Kappler — Frontline 500" },
        detectors: { items: ["Ammonia electrochemical sensor"] },
        medical: { firstAid: ["Remove victim from contaminated area"] },
      },
      icsForms: { "208HM": { fields: {} } },
    };
    const response = await app.request("/api/ics-forms/208HM/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incident),
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { fields: Array<{ name: string; value: string; source: string }> };
    expect(body.fields).toContainEqual(expect.objectContaining({
      name: "19 MaterialRow1",
      value: "Ammonia (anhydrous)",
      source: "automatic",
    }));
    expect(body.fields).toContainEqual(expect.objectContaining({
      name: "IDLHRow1",
      value: "300 ppm",
      source: "automatic",
    }));
    expect(body.fields).toContainEqual(expect.objectContaining({ name: "Phys StateRow1", value: "Gas" }));
    expect(body.fields).toContainEqual(expect.objectContaining({ name: "LELRow1", value: "15" }));
    expect(body.fields).toContainEqual(expect.objectContaining({ name: "UELRow1", value: "28" }));
  });

  it("does not promote incompatible respirator products or unverified decon methods into ICS 208", async () => {
    const incident = {
      incidentId: "incident-208-level",
      incidentName: "Nerve agent release",
      chemicalName: "Sarin (GB)",
      chemicalProfile: {
        header: { name: "Sarin (GB)", cas: "107-44-8" },
        ppeRecommendation: { displayLabel: "Vapor Protective Level A w/ SCBA" },
        ppeRespiratory: { bestMatch: "Kappler — Frontline 500", respiratorRecommendations: ["Respirator: 3M — Cartridge FR-15-CBRN"] },
      },
    };
    const response = await app.request("/api/ics-forms/208/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incident),
    });
    const body = await response.json() as { fields: Array<{ name: string; value: string }> };
    const message = body.fields.find((field) => /Safety Message/.test(field.name))?.value ?? "";
    expect(message.split("\n")[0]).toBe("Required protection level: Vapor Protective Level A w/ SCBA");
    expect(message).toMatch(/do not substitute air-purifying respirators or cartridges/);
    expect(message).not.toMatch(/FR-15|3M|Frontline/);
    expect(message).toContain("No medium selected automatically");
  });

  it("uses the ammonia-specific safety reference without recommending cartridges or generic product decon", async () => {
    const incident={incidentId:"ammonia-training",incidentName:"Training",chemicalName:"Ammonia (anhydrous)",casNumber:"7664-41-7",unNumber:"1005",
      chemicalProfile:{header:{name:"Ammonia (anhydrous)",cas:"7664-41-7",un:"1005"},ppeRecommendation:{displayLabel:"Vapor Protective Level A w/ SCBA"},ppeRespiratory:{respiratorRecommendations:["3M cartridge"],bestMatch:"Product match"},decon:{preferredMethod:"Unverified neutralizer"}}};
    const result=await app.request("/api/ics-forms/208/prepare",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(incident)});
    expect(result.status).toBe(200);
    const body=await result.json() as {fields:Array<{name:string,value:string}>};
    const msg=body.fields.find(f=>/Safety Message/.test(f.name))?.value || "";
    expect(msg).toContain("SCBA");
    expect(msg).toContain("CDC/NIOSH");
    expect(msg).not.toMatch(/3M|Unverified neutralizer|Product match/);
  });

  it("maps Guided Response assignments and history into operational ICS forms", async () => {
    const incident = {
      incidentId: "incident-guided-assignment-1",
      incidentName: "Warehouse response",
      guidedResponseAssignments: [{
        phaseId: "identify-isolate-notify",
        role: "Entry Team",
        personnel: "Entry Team 2",
        unit: "Unit 4",
        supervisor: "Command",
        responsibility: "Initial Perimeter",
        status: "Confirmed",
        locationStatus: "Location not set",
      }],
      guidedResponseAssignmentHistory: [{
        action: "assigned",
        phaseId: "identify-isolate-notify",
        assignment: { personnel: "Entry Team 2", unit: "Unit 4" },
        changedAt: "2026-10-21T00:00:00.000Z",
        changedBy: "Commander",
      }],
      icsForms: { "203": { fields: {} }, "204": { fields: {} }, "214": { fields: {} }, "215": { fields: {} } },
    };
    const request = (formId: string) => app.request(`/api/ics-forms/${formId}/prepare`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(incident),
    });
    const prepared203 = await (await request("203")).json() as { fields: Array<{ name: string; value: string }> };
    const prepared204 = await (await request("204")).json() as { fields: Array<{ name: string; value: string }> };
    const prepared214 = await (await request("214")).json() as { fields: Array<{ name: string; value: string }> };
    const prepared215 = await (await request("215")).json() as { fields: Array<{ name: string; value: string }> };
    expect(prepared203.fields).toContainEqual(expect.objectContaining({ name: "AgencyOrganizationRow1", value: "Unit 4" }));
    expect(prepared203.fields).toContainEqual(expect.objectContaining({ name: "NameRow1", value: expect.stringContaining("Entry Team 2") }));
    expect(prepared204.fields).toContainEqual(expect.objectContaining({ name: "LeaderRow1", value: "Entry Team 2" }));
    expect(prepared204.fields).toContainEqual(expect.objectContaining({ name: "6 Work Assignments", value: expect.stringContaining("Location not set") }));
    expect(prepared214.fields).toContainEqual(expect.objectContaining({ name: "Notable ActivitiesRow1", value: expect.stringContaining("Entry Team 2") }));
    expect(prepared215.fields).toContainEqual(expect.objectContaining({ name: "Work Assignment 1", value: expect.stringContaining("Initial Perimeter") }));
  });

  it("serves the static UI at /", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("EMERGENZ");
  });
  it("serves the dedicated administrator login at /admin-login", async () => {
    const res = await app.request("/admin-login");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.text()).toContain('id="admin-login-form"');
  });
});
