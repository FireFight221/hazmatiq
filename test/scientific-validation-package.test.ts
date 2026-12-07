import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const scenarioPath = path.resolve(process.cwd(), "docs/aloha-validation-scenarios.json");
const protocolPath = path.resolve(process.cwd(), "docs/aloha-independent-validation-package.md");
const worksheetPath = path.resolve(process.cwd(), "docs/aloha-results-worksheet.csv");

describe("independent ALOHA validation package", () => {
  it("contains fully specified chemical, source, weather, model, and EMERGENZ records", async () => {
    const data = JSON.parse(await readFile(scenarioPath, "utf8")) as { scenarios: Array<Record<string, unknown>> };
    expect(data.scenarios).toHaveLength(5);
    for (const scenario of data.scenarios) {
      expect(scenario.id).toEqual(expect.any(String));
      expect(scenario.chemical).toEqual(expect.objectContaining({ chemicalCompanionId: expect.any(Number), cas: expect.any(String), molecularWeightGmol: expect.any(Number) }));
      expect(scenario.release).toEqual(expect.objectContaining({ alohaSource: expect.any(String) }));
      expect(scenario.meteorology).toEqual(expect.objectContaining({
        dateLocal: expect.any(String),
        timeLocal: expect.any(String),
        windSpeedMps: expect.any(Number),
        windMeasurementHeightM: expect.any(Number),
        airTemperatureC: expect.any(Number),
        relativeHumidityPercent: expect.any(Number),
        cloudCover: expect.any(String),
        lowLevelInversion: expect.any(String),
        stabilityTarget: expect.any(String),
        surface: expect.any(String),
      }));
      expect(scenario.alohaModelTarget).toEqual(expect.any(String));
      expect(scenario.comparisonCriteria).toEqual(expect.objectContaining({ modelFamily: expect.any(String), scoreThreatZones: expect.any(Boolean) }));
      expect(scenario.emergenz).toEqual(expect.any(Object));
      expect(scenario.acceptance).toEqual(expect.any(String));
    }
  });

  it("keeps chlorine continuous and liquid evaporation explicitly separated", async () => {
    const data = JSON.parse(await readFile(scenarioPath, "utf8")) as { scenarios: Array<{ id: string; release: Record<string, unknown>; acceptance: string }> };
    const chlorine = data.scenarios.find((scenario) => scenario.id === "CL2-DIRECT-HEAVY-CONTINUOUS-60M")!;
    expect(chlorine.release.durationSec).toBe(3600);
    expect(chlorine.release.massRateKgPerSec).toBe(1);
    expect(chlorine.acceptance).toMatch(/instantaneous-cylinder comparison/i);
    const benzene = data.scenarios.find((scenario) => scenario.id === "BENZENE-LIQUID-SOURCE-REPLAY")!;
    expect(benzene.acceptance).toMatch(/do not claim automatic liquid evaporation/i);
  });

  it("ships a writable results worksheet and Windows procedure", async () => {
    const protocol = await readFile(protocolPath, "utf8");
    const worksheet = await readFile(worksheetPath, "utf8");
    expect(protocol).toMatch(/Help → About/);
    expect(protocol).toMatch(/not-comparable/);
    expect(protocol).toMatch(/numerical convergence/);
    expect(protocol).toMatch(/aloha-comparison-result-format/);
    expect(protocol).toMatch(/scientific-validation-reviewer-package/);
    expect(worksheet.split("\n").length).toBeGreaterThan(10);
    expect(worksheet).toContain("artifact_sha256");
  });
});
