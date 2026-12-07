import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  compareAlohaResults,
  type AlohaComparisonPackage,
  type AlohaComparisonScenario,
} from "@/internal/plume-validation";

const packageData = JSON.parse(readFileSync(
  new URL("../docs/aloha-validation-scenarios.json", import.meta.url),
  "utf8",
)) as { scenarios: AlohaComparisonScenario[] };

const hash = "a".repeat(64);

function baseRun(scenarioId: string, modelFamily: AlohaComparisonScenario["comparisonCriteria"]["modelFamily"]) {
  return {
    scenarioId,
    chemicalCompanionId: 10,
    chemicalCas: "7664-41-7",
    alohaVersion: "5.4.7-test-record",
    windowsVersion: "Windows test record",
    operator: "Independent operator",
    runDate: "2026-12-07",
    officialSourceConfirmed: true,
    modelFamily,
    modelSelected: modelFamily,
    sourceModel: "Direct source",
    sourceRateKgPerSec: 1,
    sourceDurationSec: 3600,
    sourceRateHistoryStatus: "constant" as const,
    artifacts: [{ kind: "text-summary" as const, path: "summary.txt", sha256: hash }],
    locResults: [
      { kind: "AEGL" as const, level: 1 as const, durationMin: 60, distanceM: 100 },
      { kind: "AEGL" as const, level: 2 as const, durationMin: 60, distanceM: 200 },
      { kind: "AEGL" as const, level: 3 as const, durationMin: 60, distanceM: 300 },
    ],
  };
}

describe("ALOHA comparison harness", () => {
  it("calculates like-for-like distance ratios and passes the declared Gaussian band", () => {
    const scenario = packageData.scenarios.find((item) => item.id === "NH3-DIRECT-NEUTRAL-60M")!;
    const aloha = baseRun(scenario.id, "Gaussian");
    const emergenz = { ...baseRun(scenario.id, "Gaussian"), commit: "test-commit", locResults: [
      { kind: "AEGL" as const, level: 1 as const, durationMin: 60, distanceM: 90 },
      { kind: "AEGL" as const, level: 2 as const, durationMin: 60, distanceM: 220 },
      { kind: "AEGL" as const, level: 3 as const, durationMin: 60, distanceM: 310 },
    ] };
    const input: AlohaComparisonPackage = { schemaVersion: "1.0", generatedAt: "2026-12-07T00:00:00Z", runs: [{ scenarioId: scenario.id, aloha, emergenz }] };
    const report = compareAlohaResults([scenario], input);
    expect(report.evaluations[0]).toMatchObject({ status: "passed", sourceRateRatio: 1 });
    expect(report.evaluations[0].distanceRatios.map((item) => item.ratio)).toEqual([0.9, 1.1, 1.033333333333]);
  });

  it("keeps HNEM source-term evidence separate from threat-zone acceptance", () => {
    const scenario = packageData.scenarios.find((item) => item.id === "NH3-LIQUEFIED-HNEM-SOURCE-TERM")!;
    const base = baseRun(scenario.id, "HNEM");
    const aloha = { ...base, sourceRateKgPerSec: undefined, sourceRateHistoryStatus: "source-term-only" as const, locResults: [], sourceTerms: { total: 10, vapor: 8, liquid: 2 } };
    const emergenz = { ...base, commit: "test-commit", sourceRateKgPerSec: undefined, sourceRateHistoryStatus: "source-term-only" as const, locResults: [], sourceTerms: { total: 10.02, vapor: 7.99, liquid: 2.01 } };
    const report = compareAlohaResults([scenario], { schemaVersion: "1.0", generatedAt: "2026-12-07T00:00:00Z", runs: [{ scenarioId: scenario.id, aloha, emergenz }] });
    expect(report.evaluations[0].status).toBe("passed-source-term-only");
    expect(report.evaluations[0].distanceRatios).toEqual([]);
  });

  it("rejects unconfirmed or mismatched reference artifacts as not comparable", () => {
    const scenario = packageData.scenarios.find((item) => item.id === "NH3-DIRECT-NEUTRAL-60M")!;
    const aloha = { ...baseRun(scenario.id, "DEGADIS"), officialSourceConfirmed: false };
    const emergenz = { ...baseRun(scenario.id, "Gaussian"), commit: "test-commit" };
    const report = compareAlohaResults([scenario], { schemaVersion: "1.0", generatedAt: "2026-12-07T00:00:00Z", runs: [{ scenarioId: scenario.id, aloha, emergenz }] });
    expect(report.evaluations[0].status).toBe("not-comparable");
    expect(report.evaluations[0].discrepancyClass).toBe("property provenance");
  });
});
