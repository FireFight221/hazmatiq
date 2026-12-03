import { describe, expect, it } from "vitest";
import { alohaConcentration, alohaMaxConcentration, alohaSigmaY, alohaSigmaZ } from "@/lib/model/alohaMethod";
import { runPlume } from "@/lib/model/plume";
import type { PlumeInputs, ThresholdBand } from "@/lib/schema";

const chlorine: PlumeInputs = {
  chemicalId: "chlorine", releaseKind: "plume", releaseRateKgPerSec: 1,
  durationSec: 600, releaseHeightM: 0, windSpeedMps: 2, windDirDeg: 270,
  stabilityClass: "D", surfaceRoughness: "rural", tempC: 20, molecularWeight: 70.9,
};
const threshold: ThresholdBand = { kind: "AEGL", level: 2, valuePpm: 2, label: "AEGL-2" };

describe("ALOHA-method plume regression", () => {
  it("uses the documented Table 13 sigma relationships", () => {
    expect(alohaSigmaY(100, "D")).toBeCloseTo((0.08 * 100) / Math.sqrt(1 + 0.0001 * 100), 10);
    expect(alohaSigmaZ(100, "D", "rural")).toBeCloseTo(0.06 * 100 * (1 + 0.0015 * 100) ** -0.5, 10);
  });

  it("keeps finite-duration concentration zero before the cloud arrives", () => {
    const source = { releaseRateKgPerSec: 1, releaseDurationSec: 600, windSpeedMps: 2, stabilityClass: "D" as const, surface: "rural" as const, releaseHeightM: 0 };
    expect(alohaConcentration(source, 100, 0, 0, 10)).toBe(0);
    expect(alohaMaxConcentration(source, 100)).toBeGreaterThan(0);
  });

  it("changes the finite continuous threat zone when the entered duration changes", () => {
    const short = runPlume(chlorine, { thresholds: [threshold] }).isopleths[0];
    const long = runPlume({ ...chlorine, durationSec: 3600 }, { thresholds: [threshold] }).isopleths[0];
    expect(long.maxDownwindM).toBeGreaterThan(short.maxDownwindM);
  });

  it("integrates an ordered variable-rate source profile instead of treating it as fixed", () => {
    const fixed = runPlume({ ...chlorine, durationSec: 120 }, { thresholds: [threshold] });
    const variable = runPlume({ ...chlorine, durationSec: 120 }, {
      thresholds: [threshold],
      releaseRateMode: "variable",
      releaseRateProfile: [
        { timeSec: 0, durationSec: 60, releaseRateKgPerSec: 1 },
        { timeSec: 60, durationSec: 60, releaseRateKgPerSec: 0.25 },
      ],
    });
    expect(variable.isopleths[0].maxDownwindM).toBeLessThan(fixed.isopleths[0].maxDownwindM);
    expect(variable.limitations.join(" ")).toMatch(/finite source segments/i);
  });
});
