import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const registerPath = path.resolve(process.cwd(), "docs/scientific-validation-register.md");

const caseIds = [
  "ammonia-railcar-release",
  "chlorine-cylinder-release",
  "published-neutral-gas-release",
  "published-dense-gas-release",
  "published-low-wind-stable-case",
  "published-moderate-wind-neutral-case",
  "published-urban-roughness-case",
  "published-rural-roughness-case",
];

describe("permanent scientific validation register", () => {
  it("tracks every independent comparison case and keeps the release gate explicit", async () => {
    const register = await readFile(registerPath, "utf8");
    expect(register).toContain("Status: **NO-GO for independent plume-validation release**");
    expect(register).toContain("33905da");
    expect(register).toContain("Six skipped server tests");
    expect(register).toContain("not independent validation");
    for (const id of caseIds) expect(register).toContain(`\`${id}\``);
  });

  it("preserves the safety distinction between liquid and airborne quantities", async () => {
    const register = await readFile(registerPath, "utf8");
    expect(register).toContain("Liquid inventory");
    expect(register).toContain("Liquid discharge");
    expect(register).toContain("Evaporation");
    expect(register).toContain("Airborne release");
    expect(register).toContain("ERG isolation/protective-action distance");
    expect(register).toContain("does not convert the mass to airborne vapor");
  });
});
