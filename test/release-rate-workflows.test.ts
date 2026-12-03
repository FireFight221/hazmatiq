import { describe, expect, it } from "vitest";
import { calculateReleaseRate, simulateTankDischarge } from "@/lib/model/releaseRate";

describe("release-rate workflows", () => {
  it("keeps the EPA RMP choked-gas result consistent with the SI equation", () => {
    const result = calculateReleaseRate({
      phase: "gas",
      holeDiameterIn: 0.25,
      tankPressurePsig: 100,
      tankTempF: 70,
      molecularWeight: 70.91,
      heatCapacityRatio: 1.33,
    });
    const area = Math.PI * (0.25 * 0.0254 / 2) ** 2;
    const pressurePa = (100 * 6894.757) + 101325;
    const temperatureK = (70 - 32) * (5 / 9) + 273.15;
    const expectedKgPerSec = 0.8 * area * pressurePa * Math.sqrt(
      (1.33 * (70.91 / 1000)) / (8.314462618 * temperatureK)
      * (2 / 2.33) ** (2.33 / 0.33),
    );
    expect(result.ok).toBe(true);
    expect(result.method).toBe("EPA RMP OCA");
    expect(result.kgPerSec).toBeCloseTo(expectedKgPerSec, 4);
    expect(result.lbPerMin).toBeCloseTo(expectedKgPerSec * 2.2046226218 * 60, 1);
  });

  it("separates fixed initial-rate estimates from variable tank blowdown", () => {
    const fixed = calculateReleaseRate({
      phase: "gas", holeDiameterIn: 1, tankPressurePsig: 50, tankTempF: 68,
      molecularWeight: 28.96, heatCapacityRatio: 1.4, availableQuantityLb: 100,
    });
    const variable = simulateTankDischarge({
      phase: "gas", releaseRateMode: "variable", holeDiameterIn: 1, tankPressurePsig: 50,
      tankTempF: 68, molecularWeight: 28.96, heatCapacityRatio: 1.4, tankVolumeM3: 1,
      timeStepSec: 1, maxDurationSec: 60,
    });
    expect(fixed.ok).toBe(true);
    expect(fixed.assumptions.join(" ")).toMatch(/steady container pressure/i);
    expect(variable.ok).toBe(true);
    expect(variable.samples.length).toBeGreaterThan(2);
    expect(variable.samples[0].rateKgPerSec).toBeGreaterThan(variable.samples.at(-1)!.rateKgPerSec);
    expect(variable.samples[0].pressurePa).toBeGreaterThan(variable.samples.at(-1)!.pressurePa);
  });

  it("reduces a liquid tank rate as the liquid head falls", () => {
    const result = simulateTankDischarge({
      phase: "liquid", releaseRateMode: "variable", holeDiameterIn: 1, tankPressurePsig: 0,
      liquidDensityGcm3: 1, liquidHeadFt: 10, availableQuantityKg: 1000,
      tankCrossSectionM2: 1, timeStepSec: 1, maxDurationSec: 100,
    });
    expect(result.ok).toBe(true);
    expect(result.samples[0].flowRegime).toBe("liquid");
    expect(result.samples[0].rateKgPerSec).toBeGreaterThan(result.samples.at(-1)!.rateKgPerSec);
  });

  it("supports ALOHA's predominantly-liquid two-phase HNEM path and quality limit", () => {
    const result = calculateReleaseRate({
      phase: "two-phase", holeDiameterIn: 1, tankPressurePsig: 100, tankTempF: 68,
      latentHeatJPerKg: 200_000, vaporSpecificVolumeM3PerKg: 0.5,
      liquidSpecificVolumeM3PerKg: 0.001, heatCapacityJPerKgK: 2500,
      quality: 0.9,
    });
    expect(result.ok).toBe(true);
    expect(result.method).toBe("ALOHA HNEM");
    expect(result.qualityMax).toBeGreaterThan(0);
    expect(result.quality).toBeLessThanOrEqual(result.qualityMax!);
    expect(result.vaporRateKgPerSec).toBeDefined();
    expect(result.liquidRateKgPerSec).toBeDefined();
    expect(result.assumptions.join(" ")).toMatch(/quality|HNEM/i);
  });
});
