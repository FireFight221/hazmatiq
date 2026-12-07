// Release-rate (source strength) screening calculator.
//
// Orifice discharge equations from Crowl & Louvar, "Chemical Process Safety:
// Fundamentals with Applications" (gas: Eq. 4-50 choked / 4-48 subsonic;
// liquid: Eq. 4-6) and the discharge-coefficient default used in EPA's Risk
// Management Program Guidance for Offsite Consequence Analysis (2009),
// Appendix D (Cd = 0.8). Results are a planning estimate only: they assume a
// round hole and steady tank pressure. Liquid and two-phase paths keep their
// phase-specific mass accounting; a liquid result is never treated as vapor.

export const RELEASE_RATE_REFERENCES = Object.freeze([
  { name: "EPA RMP Guidance for Offsite Consequence Analysis (2009), Ch. 7 and Appendix D", url: "https://www.epa.gov/rmp/rmp-guidance-offsite-consequence-analysis" },
  { name: "Crowl & Louvar, Chemical Process Safety (3rd ed.), Ch. 4 orifice discharge", url: null },
]);

const R = 8.314462618; // J/(mol·K)
const G = 9.80665; // m/s²
const ATM_PA = 101325;
const PSI_TO_PA = 6894.757;
const IN_TO_M = 0.0254;
const FT_TO_M = 0.3048;
const KG_TO_LB = 2.2046226218;

export type ReleasePhase = "gas" | "liquid" | "two-phase";

export type ReleaseRateMode = "fixed" | "variable";

export type ReleaseRateInput = {
  phase: ReleasePhase;
  holeDiameterIn: number;
  /** Gauge pressure in the container (psig). For liquefied gases use the tank gauge or vapor pressure. */
  tankPressurePsig: number;
  /** Container (stored product) temperature, °F. Required for gas releases. */
  tankTempF?: number;
  /** Molecular weight, g/mol. Required for gas releases. */
  molecularWeight?: number;
  /** Heat-capacity ratio Cp/Cv. Defaults to 1.3 (conservative for most gases). */
  heatCapacityRatio?: number;
  /** Liquid density, g/cm³ (specific gravity). Required for liquid releases. */
  liquidDensityGcm3?: number;
  /** Liquid height above the hole, ft. Liquid releases only. */
  liquidHeadFt?: number;
  /** Discharge coefficient. Defaults to 0.8 (EPA RMP OCA guidance). */
  dischargeCoefficient?: number;
  /** Optional quantity available to release, lb, used to estimate duration. */
  availableQuantityLb?: number;
  /** Required thermodynamic inputs for a flashing/superheated two-phase release. */
  latentHeatJPerKg?: number;
  vaporSpecificVolumeM3PerKg?: number;
  liquidSpecificVolumeM3PerKg?: number;
  heatCapacityJPerKgK?: number;
  /** Hole or short-pipe length. A zero length selects the hole limit. */
  pipeLengthM?: number;
  /** Mass quality (vapor mass / total mass), when known. */
  quality?: number;
};

export type ReleaseRateResult = {
  ok: boolean;
  error?: string;
  phase: ReleasePhase;
  flowRegime?: "choked" | "subsonic" | "liquid" | "two-phase";
  kgPerSec?: number;
  lbPerMin?: number;
  lbPerSec?: number;
  /** Minutes to release the available quantity at the initial rate (lower bound; real rate declines). */
  durationMinutes?: number | null;
  dischargeCoefficient?: number;
  quality?: number;
  qualityMax?: number;
  vaporRateKgPerSec?: number;
  liquidRateKgPerSec?: number;
  method?: "EPA RMP OCA" | "ALOHA HNEM";
  assumptions: string[];
};

function positive(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function calculateReleaseRate(input: ReleaseRateInput): ReleaseRateResult {
  const assumptions = [
    "Round hole, steady container pressure: initial (maximum) release rate.",
    "Planning estimate only. Confirm container conditions and verify with air monitoring.",
  ];
  const phase: ReleasePhase = input.phase === "liquid" ? "liquid" : input.phase === "two-phase" ? "two-phase" : "gas";
  const diameterIn = positive(input.holeDiameterIn);
  if (!diameterIn) return { ok: false, phase, error: "Enter a hole diameter greater than zero.", assumptions };
  const gaugePsi = Number(input.tankPressurePsig);
  if (!Number.isFinite(gaugePsi) || gaugePsi < 0) return { ok: false, phase, error: "Enter container pressure in psig (0 or more).", assumptions };
  const cd = positive(input.dischargeCoefficient) ?? 0.8;
  if (cd > 1) return { ok: false, phase, error: "Discharge coefficient must be between 0 and 1.", assumptions };
  const areaM2 = Math.PI * ((diameterIn * IN_TO_M) / 2) ** 2;
  const gaugePa = gaugePsi * PSI_TO_PA;

  let kgPerSec: number;
  let flowRegime: ReleaseRateResult["flowRegime"];
  if (phase === "gas") {
    assumptions.push("Gas mass flow is the modeled gas source term; no liquid inventory is converted into vapor by this calculation.");
    const mw = positive(input.molecularWeight);
    if (!mw) return { ok: false, phase, error: "Molecular weight is required for a gas release.", assumptions };
    const tempF = Number(input.tankTempF);
    if (!Number.isFinite(tempF)) return { ok: false, phase, error: "Container temperature is required for a gas release.", assumptions };
    const tempK = (tempF - 32) * (5 / 9) + 273.15;
    if (tempK <= 0) return { ok: false, phase, error: "Container temperature is below absolute zero.", assumptions };
    if (gaugePsi <= 0) return { ok: false, phase, error: "A gas release needs container pressure above atmospheric (psig > 0).", assumptions };
    const gamma = positive(input.heatCapacityRatio) ?? 1.3;
    if (gamma <= 1) return { ok: false, phase, error: "Heat-capacity ratio must be greater than 1.", assumptions };
    const molarMass = mw / 1000; // kg/mol
    const p0 = gaugePa + ATM_PA;
    const ratio = ATM_PA / p0;
    const criticalRatio = (2 / (gamma + 1)) ** (gamma / (gamma - 1));
    if (ratio <= criticalRatio) {
      flowRegime = "choked";
      kgPerSec = cd * areaM2 * p0 * Math.sqrt((gamma * molarMass) / (R * tempK) * (2 / (gamma + 1)) ** ((gamma + 1) / (gamma - 1)));
    } else {
      flowRegime = "subsonic";
      kgPerSec = cd * areaM2 * p0 * Math.sqrt(
        ((2 * molarMass) / (R * tempK)) * (gamma / (gamma - 1)) * (ratio ** (2 / gamma) - ratio ** ((gamma + 1) / gamma)),
      );
    }
    assumptions.push(`Ideal-gas orifice flow, heat-capacity ratio ${gamma}.`);
  } else if (phase === "liquid") {
    assumptions.push("Liquid mass flow remains liquid. Vaporization, aerosolization, and pool evaporation are not calculated.");
    const densityGcm3 = positive(input.liquidDensityGcm3);
    if (!densityGcm3) return { ok: false, phase, error: "Liquid density is required for a liquid release.", assumptions };
    const rho = densityGcm3 * 1000; // kg/m³
    const headM = Math.max(0, Number(input.liquidHeadFt) || 0) * FT_TO_M;
    const drivingTerm = gaugePa / rho + G * headM;
    if (drivingTerm <= 0) return { ok: false, phase, error: "A liquid release needs container pressure or liquid height above the hole.", assumptions };
    flowRegime = "liquid";
    kgPerSec = cd * areaM2 * rho * Math.sqrt(2 * drivingTerm);
    assumptions.push("Bernoulli liquid orifice flow. Pressurized liquefied gases may flash to vapor and aerosol at the hole.");
  } else {
    assumptions.push("Vapor and liquid portions remain explicitly separated; the liquid portion is not counted as airborne vapor.");
    const latentHeat = positive(input.latentHeatJPerKg);
    const vaporSpecificVolume = positive(input.vaporSpecificVolumeM3PerKg);
    const liquidSpecificVolume = positive(input.liquidSpecificVolumeM3PerKg);
    const heatCapacity = positive(input.heatCapacityJPerKgK);
    const tempF = Number(input.tankTempF);
    const tempK = (tempF - 32) * (5 / 9) + 273.15;
    if (!latentHeat || !vaporSpecificVolume || !liquidSpecificVolume || !heatCapacity) {
      return { ok: false, phase, error: "Latent heat, vapor/liquid specific volume, and heat capacity are required for a two-phase release.", assumptions };
    }
    if (!Number.isFinite(tempF) || tempK <= 0) {
      return { ok: false, phase, error: "Container temperature is required and must be above absolute zero for a two-phase release.", assumptions };
    }
    if (vaporSpecificVolume <= liquidSpecificVolume) {
      return { ok: false, phase, error: "Vapor specific volume must exceed liquid specific volume.", assumptions };
    }
    if (gaugePsi <= 0) return { ok: false, phase, error: "A two-phase release needs pressure above atmospheric (psig > 0).", assumptions };
    const deltaP = gaugePa;
    const pipeLength = Number(input.pipeLengthM ?? 0);
    if (!Number.isFinite(pipeLength) || pipeLength < 0) return { ok: false, phase, error: "Pipe length must be zero or greater.", assumptions };
    const effectiveCd = input.dischargeCoefficient === undefined ? 0.61 : cd;
    const le = 0.1;
    const volumeDifference = vaporSpecificVolume - liquidSpecificVolume;
    const n = (latentHeat ** 2 * liquidSpecificVolume)
      / (2 * deltaP * effectiveCd ** 2 * volumeDifference ** 2 * tempK * heatCapacity)
      + pipeLength / le;
    const massFlux = latentHeat / volumeDifference / Math.sqrt(n * heatCapacity * tempK);
    const qualityMax = (gaugePa + ATM_PA) * heatCapacity * tempK * volumeDifference / latentHeat;
    const suppliedQuality = input.quality === undefined ? null : Number(input.quality);
    if (suppliedQuality !== null && (!Number.isFinite(suppliedQuality) || suppliedQuality < 0 || suppliedQuality > 1)) {
      return { ok: false, phase, error: "Two-phase quality must be between 0 and 1.", assumptions };
    }
    const quality = suppliedQuality === null ? null : Math.min(suppliedQuality, qualityMax);
    const qualityNote = suppliedQuality !== null && suppliedQuality > qualityMax
      ? `Entered quality exceeded the ALOHA HNEM limit; the release is evaluated at X(max)=${qualityMax.toFixed(4)}.`
      : "";
    flowRegime = "two-phase";
    kgPerSec = massFlux * areaM2;
    assumptions.push("ALOHA Homogeneous Nonequilibrium Model (HNEM) for a predominantly liquid flashing release.");
    assumptions.push("The short-pipe/hole length is used exactly as entered; no arbitrary flashing correction is applied.");
    if (qualityNote) assumptions.push(qualityNote);
    const lbPerSec = kgPerSec * KG_TO_LB;
    const available = positive(input.availableQuantityLb);
    return {
      ok: true, phase, flowRegime, kgPerSec: round(kgPerSec, 4), lbPerSec: round(lbPerSec, 3),
      lbPerMin: round(lbPerSec * 60, 1), durationMinutes: available ? round(available / (lbPerSec * 60), 1) : null,
      dischargeCoefficient: effectiveCd, quality: quality ?? undefined, qualityMax,
      vaporRateKgPerSec: quality === null ? undefined : kgPerSec * quality,
      liquidRateKgPerSec: quality === null ? undefined : kgPerSec * (1 - quality),
      method: "ALOHA HNEM", assumptions,
    };
  }

  const lbPerSec = kgPerSec * KG_TO_LB;
  const available = positive(input.availableQuantityLb);
  return {
    ok: true,
    phase,
    flowRegime,
    kgPerSec: round(kgPerSec, 4),
    lbPerSec: round(lbPerSec, 3),
    lbPerMin: round(lbPerSec * 60, 1),
    durationMinutes: available ? round(available / (lbPerSec * 60), 1) : null,
    dischargeCoefficient: cd,
    method: "EPA RMP OCA",
    assumptions,
  };
}

export type TankDischargeInput = ReleaseRateInput & {
  /** Selects a constant source rate or a source rate integrated as tank state changes. */
  releaseRateMode: ReleaseRateMode;
  /** Initial quantity in the tank. If omitted for gas, tankVolumeM3 is used with the ideal-gas law. */
  availableQuantityKg?: number;
  tankVolumeM3?: number;
  /** Liquid tank cross-sectional area, required to update liquid head. */
  tankCrossSectionM2?: number;
  timeStepSec?: number;
  maxDurationSec?: number;
};

export type DischargeSample = {
  timeSec: number;
  rateKgPerSec: number;
  releasedMassKg: number;
  remainingMassKg: number;
  pressurePa: number;
  temperatureC: number;
  flowRegime: "choked" | "subsonic" | "liquid";
};

export type TankDischargeResult = {
  ok: boolean;
  error?: string;
  phase: ReleasePhase;
  releaseRateMode: ReleaseRateMode;
  initialRateKgPerSec?: number;
  totalReleasedKg: number;
  durationSec: number;
  samples: DischargeSample[];
  assumptions: string[];
};

function gasMassFlowKgPerSec(areaM2: number, pressurePa: number, ambientPressurePa: number, tempK: number, molecularWeight: number, gamma: number, cd: number) {
  if (pressurePa <= ambientPressurePa) return { rate: 0, regime: "subsonic" as const };
  const ratio = ambientPressurePa / pressurePa;
  const criticalRatio = (2 / (gamma + 1)) ** (gamma / (gamma - 1));
  const molarMass = molecularWeight / 1000;
  if (ratio <= criticalRatio) {
    return {
      rate: cd * areaM2 * pressurePa * Math.sqrt((gamma * molarMass) / (R * tempK) * (2 / (gamma + 1)) ** ((gamma + 1) / (gamma - 1))),
      regime: "choked" as const,
    };
  }
  return {
    rate: cd * areaM2 * pressurePa * Math.sqrt(((2 * molarMass) / (R * tempK)) * (gamma / (gamma - 1)) * (ratio ** (2 / gamma) - ratio ** ((gamma + 1) / gamma))),
    regime: "subsonic" as const,
  };
}

/**
 * Integrates the source rate while a tank state changes. This is deliberately
 * separate from calculateReleaseRate(): that function is the fixed-rate/RMP
 * initial-rate workflow and must not silently imply tank depletion.
 */
export function simulateTankDischarge(input: TankDischargeInput): TankDischargeResult {
  const phase: ReleasePhase = input.phase === "liquid" ? "liquid" : input.phase === "two-phase" ? "two-phase" : "gas";
  const assumptions = [
    "Variable-rate tank discharge; each step uses the current tank state.",
    "Round hole and the entered discharge coefficient; no empirical correction factor is applied.",
    "Planning estimate only; validate container geometry, venting, phase behavior, and field conditions.",
  ];
  if (input.releaseRateMode !== "variable") {
    const fixed = calculateReleaseRate(input);
    return {
      ok: fixed.ok, ...(fixed.error ? { error: fixed.error } : {}), phase, releaseRateMode: "fixed",
      initialRateKgPerSec: fixed.kgPerSec, totalReleasedKg: 0, durationSec: 0, samples: [], assumptions: fixed.assumptions,
    };
  }
  if (phase === "two-phase") {
    return {
      ok: false,
      error: "Variable two-phase tank history requires a thermodynamic vessel model and is not inferred from incomplete state data. Use the fixed ALOHA HNEM source-rate workflow with explicit properties.",
      phase,
      releaseRateMode: "variable",
      totalReleasedKg: 0,
      durationSec: 0,
      samples: [],
      assumptions,
    };
  }
  const diameterIn = positive(input.holeDiameterIn);
  const gaugePsi = Number(input.tankPressurePsig);
  const cd = positive(input.dischargeCoefficient) ?? 0.8;
  const timeStepSec = positive(input.timeStepSec) ?? 1;
  const maxDurationSec = positive(input.maxDurationSec) ?? 3600;
  if (!diameterIn || !Number.isFinite(gaugePsi) || gaugePsi < 0) return { ok: false, error: "Hole diameter and non-negative tank pressure are required.", phase, releaseRateMode: "variable", totalReleasedKg: 0, durationSec: 0, samples: [], assumptions };
  const areaM2 = Math.PI * ((diameterIn * IN_TO_M) / 2) ** 2;
  const ambientPressurePa = ATM_PA;
  const samples: DischargeSample[] = [];
  let timeSec = 0;
  let releasedMassKg = 0;

  if (phase === "gas") {
    const mw = positive(input.molecularWeight);
    const tempF = Number(input.tankTempF);
    const gamma = positive(input.heatCapacityRatio) ?? 1.3;
    const volume = positive(input.tankVolumeM3);
    if (!mw || !Number.isFinite(tempF) || !volume || gamma <= 1) return { ok: false, error: "Gas variable-rate discharge requires molecular weight, tank temperature, heat-capacity ratio, and tank volume.", phase, releaseRateMode: "variable", totalReleasedKg: 0, durationSec: 0, samples: [], assumptions };
    const initialTempK = (tempF - 32) * (5 / 9) + 273.15;
    const initialPressurePa = gaugePsi * PSI_TO_PA + ATM_PA;
    if (initialTempK <= 0 || initialPressurePa <= ambientPressurePa) return { ok: false, error: "Gas tank pressure must exceed atmospheric pressure and temperature must be above absolute zero.", phase, releaseRateMode: "variable", totalReleasedKg: 0, durationSec: 0, samples: [], assumptions };
    const specificGasConstant = R / (mw / 1000);
    const initialMass = positive(input.availableQuantityKg) ?? initialPressurePa * volume / (specificGasConstant * initialTempK);
    let massKg = initialMass;
    const initialRate = gasMassFlowKgPerSec(areaM2, initialPressurePa, ambientPressurePa, initialTempK, mw, gamma, cd).rate;
    while (timeSec < maxDurationSec && massKg > 0) {
      const ratioMass = massKg / initialMass;
      const tempK = initialTempK * ratioMass ** (gamma - 1);
      const pressurePa = massKg * specificGasConstant * tempK / volume;
      const flow = gasMassFlowKgPerSec(areaM2, pressurePa, ambientPressurePa, tempK, mw, gamma, cd);
      if (flow.rate <= 0) break;
      const dt = Math.min(timeStepSec, maxDurationSec - timeSec);
      const stepMass = Math.min(massKg, flow.rate * dt);
      massKg -= stepMass;
      timeSec += dt;
      releasedMassKg += stepMass;
      samples.push({ timeSec, rateKgPerSec: flow.rate, releasedMassKg, remainingMassKg: massKg, pressurePa, temperatureC: tempK - 273.15, flowRegime: flow.regime });
    }
    assumptions.push("Rigid, unvented tank with adiabatic ideal-gas blowdown; wall heat transfer is not modeled.");
    return { ok: true, phase, releaseRateMode: "variable", initialRateKgPerSec: initialRate, totalReleasedKg: releasedMassKg, durationSec: timeSec, samples, assumptions };
  }

  const densityGcm3 = positive(input.liquidDensityGcm3);
  const crossSection = positive(input.tankCrossSectionM2);
  const availableMass = positive(input.availableQuantityKg) ?? (positive(input.availableQuantityLb) ?? 0) / KG_TO_LB;
  const initialHeadM = Math.max(0, Number(input.liquidHeadFt) || 0) * FT_TO_M;
  if (!densityGcm3 || !crossSection || !availableMass || initialHeadM <= 0) return { ok: false, error: "Liquid variable-rate discharge requires density, available mass, tank cross-sectional area, and liquid head.", phase, releaseRateMode: "variable", totalReleasedKg: 0, durationSec: 0, samples: [], assumptions };
  const density = densityGcm3 * 1000;
  let massKg = availableMass;
  const pressurePa = gaugePsi * PSI_TO_PA;
  const initialRate = cd * areaM2 * density * Math.sqrt(2 * (pressurePa / density + G * initialHeadM));
  while (timeSec < maxDurationSec && massKg > 0) {
    const headM = Math.max(0, initialHeadM - (availableMass - massKg) / (density * crossSection));
    const drivingTerm = pressurePa / density + G * headM;
    if (drivingTerm <= 0) break;
    const rate = cd * areaM2 * density * Math.sqrt(2 * drivingTerm);
    const dt = Math.min(timeStepSec, maxDurationSec - timeSec);
    const stepMass = Math.min(massKg, rate * dt);
    massKg -= stepMass;
    timeSec += dt;
    releasedMassKg += stepMass;
    samples.push({ timeSec, rateKgPerSec: rate, releasedMassKg, remainingMassKg: massKg, pressurePa: pressurePa + density * G * headM, temperatureC: Number(input.tankTempF ?? 20), flowRegime: "liquid" });
  }
  assumptions.push("Liquid level falls in a constant-area tank; tank pressure is held at the entered value and no flashing is modeled.");
  return { ok: true, phase, releaseRateMode: "variable", initialRateKgPerSec: initialRate, totalReleasedKg: releasedMassKg, durationSec: timeSec, samples, assumptions };
}

export const calculateTankDischarge = simulateTankDischarge;

