import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runPlume } from "@/lib/model/plume";

const inputs = {
  chemicalId: "ammonia",
  releaseKind: "plume" as const,
  releaseRateKgPerSec: 0.07559872833333334,
  durationSec: 600,
  releaseHeightM: 0,
  windSpeedMps: 2.2352,
  windDirDeg: 270,
  stabilityClass: "D" as const,
  surfaceRoughness: "rural" as const,
  tempC: 20,
  molecularWeight: 17.03,
};

const thresholds = [
  { kind: "AEGL" as const, level: 1, valuePpm: 30, label: "AEGL-1" },
  { kind: "AEGL" as const, level: 2, valuePpm: 160, label: "AEGL-2" },
  { kind: "AEGL" as const, level: 3, valuePpm: 1100, label: "AEGL-3" },
];

function scientificFingerprint() {
  const result = runPlume(inputs, {
    thresholds,
    emissionRateKgPerSec: inputs.releaseRateKgPerSec,
    molecularWeight: inputs.molecularWeight,
  });
  const isopleths = result.isopleths.map(({ thresholdKind, thresholdLevel, maxDownwindM, maxCrosswindM, rangeTruncated }) => ({
    thresholdKind,
    thresholdLevel,
    maxDownwindM,
    maxCrosswindM,
    rangeTruncated,
  }));
  return {
    modelStatus: result.modelStatus,
    validationStatus: result.validationStatus,
    isopleths,
  };
}

describe("Electric Spectrum plume rendering guard", () => {
  it("preserves the recorded scientific output fingerprint", () => {
    const fingerprint = scientificFingerprint();
    expect(createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex"))
      .toBe("0385a0ebf642b65d40713ceba22640fdb64e62994901e3810c23b5d369b39961");
    expect(fingerprint.isopleths.map((zone) => zone.maxDownwindM)).toEqual([
      365.7776299672488,
      148.51304132947115,
      54.81045534910049,
    ]);
  });

  it("keeps the dispersion implementation outside the rendering milestone", () => {
    const plumeSource = readFileSync(new URL("../src/lib/model/plume.ts", import.meta.url), "utf8");
    expect(plumeSource).not.toContain("FF003C");
    expect(plumeSource).not.toContain("plumeZoneOpacity");
  });
});
