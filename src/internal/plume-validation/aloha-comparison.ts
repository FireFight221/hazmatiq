export const ALOHA_COMPARISON_SCHEMA_VERSION = "1.0" as const;

export type AlohaComparisonStatus =
  | "passed"
  | "passed-source-term-only"
  | "review-required"
  | "failed"
  | "not-comparable"
  | "pending";

export type AlohaDiscrepancyClass =
  | "numerical convergence"
  | "source-term difference"
  | "model limitation"
  | "property provenance"
  | "software defect"
  | "not-assigned";

export interface AlohaComparisonCriteria {
  modelFamily: "Gaussian" | "DEGADIS" | "HNEM" | "Gaussian source replay";
  sourceRateFractionMax?: number;
  distanceRatio?: { acceptedMin: number; acceptedMax: number; reviewMax: number };
  sourceTermFractionMax?: number;
  requiredSourceTermComponents?: Array<"total" | "vapor" | "liquid">;
  requiresCommonAirborneHistory?: boolean;
  requiresSourceSubstitutionDisclosure?: boolean;
  scoreThreatZones: boolean;
}

export interface AlohaComparisonScenario {
  id: string;
  chemical: { chemicalCompanionId: number; cas: string };
  comparisonCriteria: AlohaComparisonCriteria;
}

export interface AlohaArtifactReference {
  kind: "alo" | "text-summary" | "source-strength" | "toxic-threat-zone" | "concentration-point" | "screenshot" | "other";
  path: string;
  sha256: string;
}

export interface AlohaLocResult {
  kind: "AEGL" | "ERPG" | "HNEM";
  level: 1 | 2 | 3 | "total" | "vapor" | "liquid";
  durationMin?: number;
  distanceM?: number;
  sourceRateKgPerSec?: number;
  value?: number;
}

export interface AlohaRunResult {
  scenarioId: string;
  chemicalCompanionId: number;
  chemicalCas: string;
  alohaVersion: string;
  windowsVersion: string;
  operator: string;
  runDate: string;
  officialSourceConfirmed: boolean;
  modelFamily: AlohaComparisonCriteria["modelFamily"];
  modelSelected: string;
  sourceModel: string;
  sourceRateKgPerSec?: number;
  sourceDurationSec?: number;
  sourceRateHistoryStatus: "constant" | "time-varying" | "source-term-only" | "external-aloha-replay" | "not-applicable";
  artifacts: AlohaArtifactReference[];
  locResults: AlohaLocResult[];
  sourceTerms?: Partial<Record<"total" | "vapor" | "liquid", number>>;
  warnings?: string[];
}

export interface EmergenzRunResult {
  scenarioId: string;
  chemicalCompanionId: number;
  chemicalCas: string;
  commit: string;
  modelFamily: AlohaComparisonCriteria["modelFamily"];
  modelSelected: string;
  sourceRateKgPerSec?: number;
  sourceDurationSec?: number;
  sourceRateHistoryStatus: "constant" | "time-varying" | "source-term-only" | "external-aloha-replay" | "not-applicable";
  locResults: AlohaLocResult[];
  sourceTerms?: Partial<Record<"total" | "vapor" | "liquid", number>>;
  sourceTermDisclosure?: string;
  warnings?: string[];
}

export interface AlohaComparisonRun {
  scenarioId: string;
  aloha: AlohaRunResult;
  emergenz: EmergenzRunResult;
}

export interface AlohaComparisonPackage {
  schemaVersion: typeof ALOHA_COMPARISON_SCHEMA_VERSION;
  generatedAt: string;
  runs: AlohaComparisonRun[];
}

export interface AlohaComparisonFinding {
  category: "identity" | "source-rate" | "source-term" | "model" | "loc" | "artifact";
  status: "pass" | "review" | "fail" | "missing";
  message: string;
  discrepancyClass: AlohaDiscrepancyClass;
  ratio?: number;
}

export interface AlohaComparisonEvaluation {
  scenarioId: string;
  status: AlohaComparisonStatus;
  discrepancyClass: AlohaDiscrepancyClass;
  findings: AlohaComparisonFinding[];
  distanceRatios: Array<{ key: string; alohaDistanceM: number; emergenzDistanceM: number; ratio: number }>;
  sourceRateRatio: number | null;
  sourceTermRatios: Partial<Record<"total" | "vapor" | "liquid", number>>;
  message: string;
}

export interface AlohaComparisonReport {
  schemaVersion: typeof ALOHA_COMPARISON_SCHEMA_VERSION;
  generatedAt: string;
  evaluations: AlohaComparisonEvaluation[];
  summary: {
    total: number;
    passed: number;
    passedSourceTermOnly: number;
    reviewRequired: number;
    failed: number;
    notComparable: number;
    pending: number;
    releaseGate: "closed";
  };
}

const HASH_PATTERN = /^[a-f0-9]{64}$/i;

function relativeDifference(left: number, right: number): number {
  if (left === 0 && right === 0) return 0;
  if (left === 0 || right === 0) return Number.POSITIVE_INFINITY;
  return Math.abs(left - right) / Math.abs(left);
}

function finding(
  category: AlohaComparisonFinding["category"],
  status: AlohaComparisonFinding["status"],
  message: string,
  discrepancyClass: AlohaDiscrepancyClass,
  ratio?: number,
): AlohaComparisonFinding {
  return { category, status, message, discrepancyClass, ...(ratio === undefined ? {} : { ratio }) };
}

function locKey(result: AlohaLocResult): string {
  return `${result.kind}-${result.level}-${result.durationMin ?? "na"}`;
}

function evaluateArtifacts(run: AlohaRunResult): AlohaComparisonFinding[] {
  const findings: AlohaComparisonFinding[] = [];
  if (!run.officialSourceConfirmed) {
    findings.push(finding("artifact", "fail", "The operator has not confirmed that the artifacts came from the authorized unmodified ALOHA installation.", "property provenance"));
  }
  if (!run.artifacts.length) {
    findings.push(finding("artifact", "missing", "No ALOHA artifacts were supplied.", "property provenance"));
  }
  for (const artifact of run.artifacts) {
    if (!HASH_PATTERN.test(artifact.sha256)) {
      findings.push(finding("artifact", "fail", `Artifact ${artifact.path} does not contain a SHA-256 hash.`, "property provenance"));
    }
  }
  return findings;
}

function evaluateIdentity(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): AlohaComparisonFinding[] {
  const findings: AlohaComparisonFinding[] = [];
  for (const [label, record] of [["ALOHA", run.aloha], ["EMERGENZ", run.emergenz]] as const) {
    if (record.scenarioId !== scenario.id || record.chemicalCompanionId !== scenario.chemical.chemicalCompanionId || record.chemicalCas !== scenario.chemical.cas) {
      findings.push(finding("identity", "fail", `${label} chemical or scenario identity does not exactly match the validation package.`, "property provenance"));
    }
  }
  return findings;
}

function evaluateModel(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): AlohaComparisonFinding[] {
  if (run.aloha.modelFamily !== scenario.comparisonCriteria.modelFamily || run.emergenz.modelFamily !== scenario.comparisonCriteria.modelFamily) {
    return [finding("model", "fail", `Expected ${scenario.comparisonCriteria.modelFamily}; observed ALOHA=${run.aloha.modelFamily}, EMERGENZ=${run.emergenz.modelFamily}.`, "model limitation")];
  }
  if (scenario.comparisonCriteria.requiresCommonAirborneHistory && run.aloha.sourceRateHistoryStatus !== run.emergenz.sourceRateHistoryStatus) {
    return [finding("model", "fail", "The source histories are not the same; threat-zone comparison is not scientifically comparable.", "source-term difference")];
  }
  if (scenario.comparisonCriteria.requiresSourceSubstitutionDisclosure && !run.emergenz.sourceTermDisclosure?.trim()) {
    return [finding("model", "fail", "The EMERGENZ result does not disclose the externally replayed ALOHA source term.", "source-term difference")];
  }
  return [finding("model", "pass", `Both results declare the required ${scenario.comparisonCriteria.modelFamily} path.`, "not-assigned")];
}

function evaluateSourceRate(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): { findings: AlohaComparisonFinding[]; ratio: number | null } {
  const alohaRate = run.aloha.sourceRateKgPerSec;
  const emergenzRate = run.emergenz.sourceRateKgPerSec;
  const durationFindings: AlohaComparisonFinding[] = [];
  if (run.aloha.sourceDurationSec !== undefined || run.emergenz.sourceDurationSec !== undefined) {
    if (run.aloha.sourceDurationSec === undefined || run.emergenz.sourceDurationSec === undefined) {
      durationFindings.push(finding("source-rate", "missing", "One result is missing the release duration required for source-history comparison.", "source-term difference"));
    } else if (run.aloha.sourceDurationSec !== run.emergenz.sourceDurationSec) {
      durationFindings.push(finding("source-rate", "fail", `Release durations differ: ALOHA=${run.aloha.sourceDurationSec}s, EMERGENZ=${run.emergenz.sourceDurationSec}s.`, "source-term difference"));
    }
  }
  if (alohaRate === undefined || emergenzRate === undefined || scenario.comparisonCriteria.sourceRateFractionMax === undefined) {
    return { findings: durationFindings, ratio: null };
  }
  const ratio = emergenzRate / alohaRate;
  const difference = relativeDifference(alohaRate, emergenzRate);
  return {
    ratio: Number(ratio.toFixed(12)),
    findings: [...durationFindings, difference <= scenario.comparisonCriteria.sourceRateFractionMax
      ? finding("source-rate", "pass", `Airborne/source rate agrees within ${(scenario.comparisonCriteria.sourceRateFractionMax * 100).toFixed(2)}%.`, "not-assigned", ratio)
      : finding("source-rate", "fail", "Airborne/source rate differs beyond the predeclared entry/conversion tolerance.", "source-term difference", ratio)],
  };
}

function evaluateSourceTerms(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): { findings: AlohaComparisonFinding[]; ratios: Partial<Record<"total" | "vapor" | "liquid", number>> } {
  const required = scenario.comparisonCriteria.requiredSourceTermComponents ?? [];
  if (!required.length) return { findings: [], ratios: {} };
  if (scenario.comparisonCriteria.sourceTermFractionMax === undefined) {
    return { findings: [finding("source-term", "missing", "No source-term acceptance tolerance is declared; reviewer decision is required.", "source-term difference")], ratios: {} };
  }
  const ratios: Partial<Record<"total" | "vapor" | "liquid", number>> = {};
  const findings = required.map((component) => {
    const alohaValue = run.aloha.sourceTerms?.[component];
    const emergenzValue = run.emergenz.sourceTerms?.[component];
    if (alohaValue === undefined || emergenzValue === undefined) {
      return finding("source-term", "missing", `Missing ${component} source-term output.`, "source-term difference");
    }
    const ratio = emergenzValue / alohaValue;
    ratios[component] = Number(ratio.toFixed(12));
    return relativeDifference(alohaValue, emergenzValue) <= scenario.comparisonCriteria.sourceTermFractionMax!
      ? finding("source-term", "pass", `${component} source-term output agrees within the declared tolerance.`, "not-assigned", ratio)
      : finding("source-term", "fail", `${component} source-term output differs beyond the declared tolerance.`, "source-term difference", ratio);
  });
  return { findings, ratios };
}

function evaluateDistances(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): { findings: AlohaComparisonFinding[]; ratios: Array<{ key: string; alohaDistanceM: number; emergenzDistanceM: number; ratio: number }> } {
  const criteria = scenario.comparisonCriteria.distanceRatio;
  if (!criteria || !scenario.comparisonCriteria.scoreThreatZones) return { findings: [], ratios: [] };
  const emergenzByKey = new Map(run.emergenz.locResults.filter((result) => result.distanceM !== undefined).map((result) => [locKey(result), result]));
  const ratios: Array<{ key: string; alohaDistanceM: number; emergenzDistanceM: number; ratio: number }> = [];
  const findings: AlohaComparisonFinding[] = [];
  for (const alohaResult of run.aloha.locResults.filter((result) => result.distanceM !== undefined)) {
    const emergenzResult = emergenzByKey.get(locKey(alohaResult));
    if (!emergenzResult || emergenzResult.distanceM === undefined || alohaResult.distanceM === undefined) {
      findings.push(finding("loc", "missing", `Missing matching EMERGENZ result for ${locKey(alohaResult)}.`, "model limitation"));
      continue;
    }
    const ratio = emergenzResult.distanceM / alohaResult.distanceM;
    ratios.push({ key: locKey(alohaResult), alohaDistanceM: alohaResult.distanceM, emergenzDistanceM: emergenzResult.distanceM, ratio: Number(ratio.toFixed(12)) });
    const absoluteRatio = Math.abs(ratio);
    findings.push(absoluteRatio >= criteria.acceptedMin && absoluteRatio <= criteria.acceptedMax
      ? finding("loc", "pass", `${locKey(alohaResult)} is inside the accepted distance-ratio band.`, "not-assigned", ratio)
      : absoluteRatio <= criteria.reviewMax
        ? finding("loc", "review", `${locKey(alohaResult)} is outside the pass band but within the scientific-review band.`, "numerical convergence", ratio)
        : finding("loc", "fail", `${locKey(alohaResult)} exceeds the review band.`, "numerical convergence", ratio));
  }
  return { findings, ratios };
}

export function evaluateAlohaComparison(scenario: AlohaComparisonScenario, run: AlohaComparisonRun): AlohaComparisonEvaluation {
  const findings = [
    ...evaluateArtifacts(run.aloha),
    ...evaluateIdentity(scenario, run),
    ...evaluateModel(scenario, run),
  ];
  const sourceRate = evaluateSourceRate(scenario, run);
  const sourceTerms = evaluateSourceTerms(scenario, run);
  const distances = evaluateDistances(scenario, run);
  findings.push(...sourceRate.findings, ...sourceTerms.findings, ...distances.findings);

  const hasFail = findings.some((item) => item.status === "fail");
  const hasMissing = findings.some((item) => item.status === "missing");
  const hasReview = findings.some((item) => item.status === "review");
  const hasNonComparable = findings.some((item) => item.status === "fail"
    && ["identity", "model", "artifact"].includes(item.category));
  const sourceOnly = Boolean(scenario.comparisonCriteria.requiredSourceTermComponents?.length) && !scenario.comparisonCriteria.scoreThreatZones;
  const status: AlohaComparisonStatus = hasNonComparable
    ? "not-comparable"
    : hasFail
      ? "failed"
    : hasMissing
      ? "pending"
      : hasReview
        ? "review-required"
        : sourceOnly
          ? "passed-source-term-only"
          : "passed";
  const discrepancyClass = findings.find((item) => item.status === "fail" || item.status === "review")?.discrepancyClass ?? "not-assigned";
  return {
    scenarioId: scenario.id,
    status,
    discrepancyClass,
    findings,
    distanceRatios: distances.ratios,
    sourceRateRatio: sourceRate.ratio,
    sourceTermRatios: sourceTerms.ratios,
    message: status === "passed" || status === "passed-source-term-only"
      ? "All applicable predeclared checks passed; this is comparison evidence, not regulatory certification."
      : status === "pending"
        ? "Required ALOHA or EMERGENZ result fields are missing; no validation claim may be made."
        : status === "not-comparable"
          ? "The records are not scientifically comparable."
        : status === "review-required"
          ? "The result requires independent scientific review before it can support the release gate."
            : "A predeclared comparison check failed; investigate without applying a correction factor.",
  };
}

export function compareAlohaResults(
  scenarios: AlohaComparisonScenario[],
  input: AlohaComparisonPackage,
): AlohaComparisonReport {
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  const evaluations = input.runs.map((run) => {
    const scenario = byId.get(run.scenarioId);
    if (!scenario) {
      return {
        scenarioId: run.scenarioId,
        status: "not-comparable" as const,
        discrepancyClass: "property provenance" as const,
        findings: [finding("identity", "fail", "No matching scenario exists in the committed validation package.", "property provenance")],
        distanceRatios: [],
        sourceRateRatio: null,
        sourceTermRatios: {},
        message: "The result references an unknown scenario and is not comparable.",
      };
    }
    return evaluateAlohaComparison(scenario, run);
  });
  const count = (status: AlohaComparisonStatus) => evaluations.filter((evaluation) => evaluation.status === status).length;
  return {
    schemaVersion: ALOHA_COMPARISON_SCHEMA_VERSION,
    generatedAt: input.generatedAt,
    evaluations,
    summary: {
      total: evaluations.length,
      passed: count("passed"),
      passedSourceTermOnly: count("passed-source-term-only"),
      reviewRequired: count("review-required"),
      failed: count("failed"),
      notComparable: count("not-comparable"),
      pending: count("pending"),
      releaseGate: "closed",
    },
  };
}
