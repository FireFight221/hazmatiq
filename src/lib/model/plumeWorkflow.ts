export type PlumeWorkflowReleaseType = "plume" | "puff" | "liquid-spill" | "erg-isolation";

export type PlumeWorkflowPhase = "gas" | "liquid" | "solid" | "mixed" | "unknown";

export type PlumeWorkflowUnits = {
  value: string;
  label: string;
  basis: "mass" | "liquid-volume" | "liquid-flow";
}[];

export type PlumeWorkflowCapabilities = {
  physicalState: string;
  phases: PlumeWorkflowPhase[];
  primaryPhase: PlumeWorkflowPhase;
  molecularWeightGmol: number | null;
  liquidDensityGcm3: number | null;
  liquidDensityRangeGcm3: [number, number] | null;
  liquidDensityBasis: "single verified value" | "verified range midpoint" | "not available";
  vaporPressure: number | null;
  vaporDensityAir: number | null;
  mixtureOrSolutionDetected: boolean;
  hasGasState: boolean;
  hasLiquidState: boolean;
  hasSolidState: boolean;
  airbornePropertiesVerified: boolean;
  releaseTypes: PlumeWorkflowReleaseType[];
  defaultReleaseType: PlumeWorkflowReleaseType;
  modelCapabilities: {
    gaussian: boolean;
    puff: boolean;
    denseGasScreen: boolean;
    ergIsolation: boolean;
    poolEvaporation: false;
  };
  limitations: string[];
};

export type PlumeWorkflowEligibility = {
  eligible: boolean;
  reason: string | null;
  capabilities: PlumeWorkflowCapabilities;
};

type UnknownRecord = Record<string, unknown>;

function recordOf(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : {};
}

function numericRange(value: unknown): { value: number | null; range: [number, number] | null } {
  const firstCondition = String(value ?? "").split(/[;@]/, 1)[0];
  const numbers = firstCondition.match(/\d+(?:\.\d+)?/g)?.map(Number).filter(Number.isFinite) ?? [];
  if (numbers.length === 1 && numbers[0] > 0) return { value: numbers[0], range: null };
  if (numbers.length >= 2 && numbers[0] > 0 && numbers[1] > 0) {
    const low = Math.min(numbers[0], numbers[1]);
    const high = Math.max(numbers[0], numbers[1]);
    return { value: (low + high) / 2, range: [low, high] };
  }
  return { value: null, range: null };
}

function propertyNumber(properties: UnknownRecord, ...keys: string[]): number | null {
  for (const key of keys) {
    const parsed = numericRange(properties[key]).value;
    if (parsed !== null) return parsed;
  }
  return null;
}

function phaseTokens(value: unknown): { phases: PlumeWorkflowPhase[]; state: string } {
  const state = String(value ?? "").trim();
  const lower = state.toLowerCase();
  const phases: PlumeWorkflowPhase[] = [];
  if (/\b(?:gas|vapor|vapour)\b/.test(lower)) phases.push("gas");
  if (/\bliquid\b/.test(lower)) phases.push("liquid");
  if (/\b(?:solid|crystal|powder|granule|pellet|dust)\w*\b/.test(lower)) phases.push("solid");
  if (phases.length > 1) return { phases, state };
  return { phases: phases.length ? phases : ["unknown"], state };
}

export function resolvePlumeWorkflowCapabilities(profile: unknown): PlumeWorkflowCapabilities {
  const source = recordOf(profile);
  const properties = recordOf(source.properties);
  const physical = phaseTokens(properties.physicalState);
  const phases = physical.phases;
  const hasGasState = phases.includes("gas");
  const hasLiquidState = phases.includes("liquid");
  const hasSolidState = phases.includes("solid");
  const molecularWeightGmol = propertyNumber(properties, "molecularWeight");
  const liquidDensityValue = numericRange(properties.liquidDensity);
  const liquidDensity = hasLiquidState && liquidDensityValue.value !== null
    ? liquidDensityValue
    : hasLiquidState ? numericRange(properties.specificGravity) : { value: null, range: null };
  const vaporPressure = propertyNumber(properties, "vaporPressure");
  const vaporDensityAir = propertyNumber(properties, "vaporDensity");
  const header = recordOf(source.header);
  const mixtureOrSolutionDetected = /(?:solution|mixture|blend|aqueous|water|gasoline|petroleum)/i.test(
    [header.name, properties.formula, properties.physicalState].map((value) => String(value ?? "")).join(" "),
  ) || /\d+\s*[-%]/.test(String(properties.formula ?? ""));
  // A bulk mixture/solution profile does not establish composition-specific
  // airborne behavior. Keep it in inventory/ERG workflows until a separately
  // reviewed source-term path exists; do not let a single bulk vapor property
  // authorize dispersion for the mixture as a whole.
  const airbornePropertiesVerified = !mixtureOrSolutionDetected && (hasGasState || (
    hasLiquidState && molecularWeightGmol !== null && (vaporPressure !== null || vaporDensityAir !== null)
  ));
  const releaseTypes: PlumeWorkflowReleaseType[] = ["erg-isolation"];
  if (hasLiquidState) releaseTypes.unshift("liquid-spill");
  if (airbornePropertiesVerified) releaseTypes.push("plume", "puff");
  const defaultReleaseType: PlumeWorkflowReleaseType = hasLiquidState
    ? "liquid-spill"
    : airbornePropertiesVerified
      ? "plume"
      : "erg-isolation";
  const limitations = [
    ...(hasLiquidState ? ["Liquid inventory is not assumed to be airborne; confirm the release phase and source term before selecting a dispersion model."] : []),
    ...(hasSolidState && !airbornePropertiesVerified ? ["Solid or powder dispersion is not calculated without a verified airborne source-term method."] : []),
    ...(airbornePropertiesVerified ? ["Gaussian and puff paths use the existing application planning calculations; independent ALOHA comparison remains a separate open validation requirement. Pool evaporation, flashing, aerosolization, and fire/explosion physics are not inferred from inventory alone."] : []),
    ...(mixtureOrSolutionDetected ? ["Mixtures and aqueous solutions require verified composition and phase-specific source data; no composition or evaporation behavior is inferred from a bulk profile."] : []),
  ];
  const primaryPhase = phases.length > 1 ? "mixed" : phases[0];
  return {
    physicalState: physical.state || "No Current Data Exists",
    phases,
    primaryPhase,
    molecularWeightGmol,
    liquidDensityGcm3: liquidDensity.value,
    liquidDensityRangeGcm3: liquidDensity.range,
    liquidDensityBasis: liquidDensity.value === null
      ? "not available"
      : liquidDensity.range ? "verified range midpoint" : "single verified value",
    vaporPressure,
    vaporDensityAir,
    mixtureOrSolutionDetected,
    hasGasState,
    hasLiquidState,
    hasSolidState,
    airbornePropertiesVerified,
    releaseTypes,
    defaultReleaseType,
    modelCapabilities: {
      gaussian: airbornePropertiesVerified,
      puff: airbornePropertiesVerified,
      denseGasScreen: airbornePropertiesVerified && vaporDensityAir !== null && vaporDensityAir > 1,
      ergIsolation: true,
      poolEvaporation: false,
    },
    limitations,
  };
}

/**
 * A liquid inventory is not an airborne vapor source term. Dispersion is only
 * eligible after the operator confirms a gas/vapor, aerosol/mist, or
 * two-phase release condition.
 */
export function validatePlumeWorkflowEligibility(
  profile: unknown,
  releaseKind: PlumeWorkflowReleaseType,
  releasePhase?: unknown,
): PlumeWorkflowEligibility {
  const capabilities = resolvePlumeWorkflowCapabilities(profile);
  if (!['plume', 'puff'].includes(releaseKind)) {
    return { eligible: false, reason: 'Only plume and puff releases are accepted by the dispersion endpoint.', capabilities };
  }
  if (!capabilities.airbornePropertiesVerified || !capabilities.modelCapabilities.gaussian) {
    return {
      eligible: false,
      reason: `The verified profile does not support an airborne dispersion model for physical state ${capabilities.physicalState}.`,
      capabilities,
    };
  }
  if (capabilities.mixtureOrSolutionDetected) {
    return {
      eligible: false,
      reason: "Mixtures and aqueous solutions remain in inventory/ERG workflows until composition-specific airborne source properties are independently verified.",
      capabilities,
    };
  }
  const airbornePhaseConfirmed = /gas|vapor|vapour|aerosol|mist|two-phase/i.test(String(releasePhase ?? '').trim());
  if (capabilities.hasLiquidState && !airbornePhaseConfirmed) {
    return {
      eligible: false,
      reason: 'A liquid inventory or liquid discharge is not an airborne vapor source term. Confirm Gas / vapor, Aerosol / mist, or Two-phase release conditions before dispersion modeling.',
      capabilities,
    };
  }
  if (capabilities.liquidDensityBasis === "verified range midpoint" && /liquid|two-phase/i.test(String(releasePhase ?? ""))) {
    return {
      eligible: false,
      reason: "A density range midpoint is suitable for liquid inventory display only; a single verified liquid density is required for a liquid or two-phase source-term calculation.",
      capabilities,
    };
  }
  return { eligible: true, reason: null, capabilities };
}
