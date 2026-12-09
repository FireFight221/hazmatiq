import { describe, expect, it } from "vitest";
import { resolvePlumeWorkflowCapabilities, validatePlumeWorkflowEligibility } from "@/lib/model/plumeWorkflow";

const profile = (physicalState: string, properties: Record<string, string> = {}) => ({
  properties: { physicalState, ...properties },
});

describe("profile-driven plume workflow capabilities", () => {
  it("keeps ordinary liquids in ERG isolation by default while recognizing verified airborne properties", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Liquid", {
      molecularWeight: "85.11",
      liquidDensity: "0.932",
      vaporPressure: "0.76",
    }));
    expect(result.defaultReleaseType).toBe("liquid-spill");
    expect(result.releaseTypes).toEqual(["liquid-spill", "erg-isolation", "plume", "puff"]);
    expect(result.liquidDensityGcm3).toBe(0.932);
    expect(result.modelCapabilities.gaussian).toBe(true);
  });

  it("uses a verified density range midpoint for volume-to-mass planning conversions", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Liquid", {
      molecularWeight: "100",
      liquidDensity: "0.70-0.80",
      vaporPressure: "38-300 @ 20°C",
    }));
    expect(result.liquidDensityGcm3).toBe(0.75);
    expect(result.liquidDensityRangeGcm3).toEqual([0.7, 0.8]);
    expect(result.liquidDensityBasis).toBe("verified range midpoint");
  });

  it("does not mistake a density temperature annotation for a density range", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Liquid", {
      molecularWeight: "98",
      liquidDensity: "1.04 @ 60 deg C",
      vaporPressure: "0.35",
    }));
    expect(result.liquidDensityGcm3).toBe(1.04);
    expect(result.liquidDensityRangeGcm3).toBeNull();
  });

  it("offers gas dispersion and retains ERG independently for compressed gases", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Gas", {
      molecularWeight: "17.03",
      vaporDensity: "0.59",
    }));
    expect(result.releaseTypes).toEqual(["erg-isolation", "plume", "puff"]);
    expect(result.defaultReleaseType).toBe("plume");
    expect(result.modelCapabilities.ergIsolation).toBe(true);
    expect(result.modelCapabilities.denseGasScreen).toBe(false);
  });

  it("keeps mixed liquefied-gas profiles safe by default and identifies dense-gas capability", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Liquid, Gas", {
      molecularWeight: "70.91",
      liquidDensity: "1.563",
      vaporDensity: "2.4",
      vaporPressure: "5830",
    }));
    expect(result.primaryPhase).toBe("mixed");
    expect(result.defaultReleaseType).toBe("liquid-spill");
    expect(result.modelCapabilities.denseGasScreen).toBe(true);
    expect(result.releaseTypes).toContain("puff");
  });

  it("does not infer an airborne model from a solid profile", () => {
    const result = resolvePlumeWorkflowCapabilities(profile("Solid, Crystals", {
      molecularWeight: "337.4",
      vaporDensity: "11.6",
    }));
    expect(result.releaseTypes).toEqual(["erg-isolation"]);
    expect(result.defaultReleaseType).toBe("erg-isolation");
    expect(result.modelCapabilities.gaussian).toBe(false);
  });

  it("keeps mixtures and aqueous solutions in spill/ERG workflows even when bulk vapor data is present", () => {
    const result = resolvePlumeWorkflowCapabilities({
      header: { name: "Aqueous solution" },
      properties: { physicalState: "Liquid", molecularWeight: "40", liquidDensity: "1.1", vaporPressure: "12", formula: "40% water" },
    });
    expect(result.releaseTypes).toEqual(["liquid-spill", "erg-isolation"]);
    expect(result.modelCapabilities.gaussian).toBe(false);
    expect(result.mixtureOrSolutionDetected).toBe(true);
    expect(result.limitations.join(" ")).toMatch(/composition/i);
  });

  it("requires an explicit airborne phase for volatile and mixed liquid profiles", () => {
    const gasoline = { header: { name: "Gasoline" }, ...profile("Liquid", { molecularWeight: "100", liquidDensity: "0.75", vaporPressure: "100" }) };
    expect(validatePlumeWorkflowEligibility(gasoline, "plume").eligible).toBe(false);
    expect(validatePlumeWorkflowEligibility(gasoline, "plume", "Gas / vapor").eligible).toBe(false);
    const chlorine = profile("Liquid, Gas", { molecularWeight: "70.91", liquidDensity: "1.563", vaporPressure: "5830", vaporDensity: "2.4" });
    expect(validatePlumeWorkflowEligibility(chlorine, "puff").eligible).toBe(false);
    expect(validatePlumeWorkflowEligibility(chlorine, "puff", "Two-phase").eligible).toBe(true);
    const rangedDensity = profile("Liquid", { molecularWeight: "100", liquidDensity: "0.70-0.80", vaporPressure: "100" });
    expect(validatePlumeWorkflowEligibility(rangedDensity, "plume", "Two-phase").eligible).toBe(false);
    expect(validatePlumeWorkflowEligibility(rangedDensity, "plume", "Gas / vapor").eligible).toBe(true);
  });
});
