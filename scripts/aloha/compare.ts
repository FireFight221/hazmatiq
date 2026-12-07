import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  compareAlohaResults,
  type AlohaComparisonPackage,
  type AlohaComparisonReport,
  type AlohaComparisonScenario,
  type AlohaComparisonStatus,
} from "../../src/internal/plume-validation/aloha-comparison.js";

const root = path.resolve(import.meta.dirname, "../..");
const registerPath = path.join(root, "docs/scientific-validation-register.md");
const startMarker = "<!-- ALOHA-COMPARISON-REPORT:START -->";
const endMarker = "<!-- ALOHA-COMPARISON-REPORT:END -->";

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function requireArgument(name: string): string {
  const value = argument(name);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

function requestedPath(value: string): string {
  if (path.isAbsolute(value)) return value;
  // npm --prefix server executes this script with server/ as cwd, while the
  // documented command accepts repository-relative docs/ and artifacts/ paths.
  if (process.cwd() === path.join(root, "server") && !value.startsWith("..")) {
    return path.resolve(root, value);
  }
  return path.resolve(process.cwd(), value);
}

async function sha256(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

async function verifyArtifacts(input: AlohaComparisonPackage, artifactRoot: string): Promise<void> {
  for (const run of input.runs) {
    for (const artifact of run.aloha.artifacts) {
      const filePath = path.resolve(artifactRoot, artifact.path);
      const actual = await sha256(filePath);
      if (actual.toLowerCase() !== artifact.sha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${artifact.path}: manifest=${artifact.sha256}, actual=${actual}`);
      }
    }
  }
}

function formatStatus(status: AlohaComparisonStatus): string {
  return status.replaceAll("-", " ").toUpperCase();
}

function reportMarkdown(report: AlohaComparisonReport): string {
  const lines = [
    "# ALOHA Comparison Harness Report",
    "",
    `Generated: ${report.generatedAt}`,
    "",
    "This report evaluates recorded ALOHA and EMERGENZ outputs. It does not alter plume calculations or certify regulatory compliance.",
    "",
    "| Scenario | Status | Discrepancy class | Distance ratios | Source-rate ratio |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const evaluation of report.evaluations) {
    lines.push(`| ${evaluation.scenarioId} | ${formatStatus(evaluation.status)} | ${evaluation.discrepancyClass} | ${evaluation.distanceRatios.map((item) => `${item.key}: ${item.ratio}`).join("; ") || "—"} | ${evaluation.sourceRateRatio ?? "—"} |`);
  }
  lines.push("", `Summary: ${JSON.stringify(report.summary)}`, "");
  for (const evaluation of report.evaluations) {
    lines.push(`## ${evaluation.scenarioId}`, "", evaluation.message, "");
    for (const item of evaluation.findings) lines.push(`- ${item.status.toUpperCase()}: ${item.message} [${item.discrepancyClass}]`);
    lines.push("");
  }
  return lines.join("\n");
}

function registerBlock(report: AlohaComparisonReport): string {
  const rows = report.evaluations.map((evaluation) => `| ${evaluation.scenarioId} | ${formatStatus(evaluation.status)} | ${evaluation.discrepancyClass} | ${evaluation.message} |`);
  return [
    startMarker,
    "### Automated comparison harness status",
    "",
    "This block is generated from a recorded comparison package. It is evidence tracking only; the release gate remains closed until an independent reviewer signs the findings.",
    "",
    "| Scenario | Status | Discrepancy class | Decision note |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    `Generated: ${report.generatedAt}`,
    endMarker,
  ].join("\n");
}

async function updateRegister(report: AlohaComparisonReport): Promise<void> {
  const current = await readFile(registerPath, "utf8");
  const block = registerBlock(report);
  const start = current.indexOf(startMarker);
  const end = current.indexOf(endMarker);
  const updated = start >= 0 && end > start
    ? `${current.slice(0, start)}${block}${current.slice(end + endMarker.length)}`
    : `${current.trimEnd()}\n\n${block}\n`;
  await writeFile(registerPath, updated, "utf8");
}

async function main(): Promise<void> {
  const inputPath = requestedPath(requireArgument("--input"));
  const outputPath = argument("--output") ? requestedPath(argument("--output")!) : undefined;
  const reportPath = argument("--report") ? requestedPath(argument("--report")!) : undefined;
  const artifactRoot = argument("--artifacts-dir");
  const [scenarioDocument, inputDocument] = await Promise.all([
    readFile(path.join(root, "docs/aloha-validation-scenarios.json"), "utf8"),
    readFile(inputPath, "utf8"),
  ]);
  const scenarios = (JSON.parse(scenarioDocument) as { scenarios: AlohaComparisonScenario[] }).scenarios;
  const input = JSON.parse(inputDocument) as AlohaComparisonPackage;
  if (input.schemaVersion !== "1.0") throw new Error(`Unsupported comparison package schema: ${input.schemaVersion}`);
  if (artifactRoot) await verifyArtifacts(input, requestedPath(artifactRoot));
  const report = compareAlohaResults(scenarios, input);
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (outputPath) await writeFile(outputPath, serialized, "utf8");
  if (reportPath) await writeFile(reportPath, reportMarkdown(report), "utf8");
  if (process.argv.includes("--update-register")) await updateRegister(report);
  if (!outputPath && !reportPath) process.stdout.write(serialized);
  const blocking = report.evaluations.some((evaluation) => ["failed", "not-comparable", "pending", "review-required"].includes(evaluation.status));
  if (blocking) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
});
