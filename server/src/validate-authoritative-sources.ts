import { writeFile } from "node:fs/promises";
import { AUTHORITATIVE_SOURCE_REGISTRY } from "../../src/data/authoritative-source-registry.js";

const timeoutMs = 12_000;
const outputPath = process.argv[process.argv.indexOf("--output") + 1];

async function check(url: string | null) {
  if (!url) return { status: "legacy-unavailable", httpStatus: null, error: "No active URL registered" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response = await fetch(url, { method: "HEAD", redirect: "follow", signal: controller.signal });
    if (response.status === 405 || response.status === 403) {
      response = await fetch(url, { method: "GET", redirect: "follow", signal: controller.signal });
    }
    return { status: response.ok ? "available" : "unavailable", httpStatus: response.status, error: null };
  } catch (error) {
    return { status: "unavailable", httpStatus: null, error: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

const entries = [];
for (const source of AUTHORITATIVE_SOURCE_REGISTRY) {
  entries.push({ ...source, check: await check(source.url), checkedAt: new Date().toISOString() });
}
const report = { generatedAt: new Date().toISOString(), entries };
const json = `${JSON.stringify(report, null, 2)}\n`;
if (outputPath) await writeFile(outputPath, json, "utf8");
process.stdout.write(json);
