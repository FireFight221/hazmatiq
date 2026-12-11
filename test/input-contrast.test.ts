import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../server/public/index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../server/public/input-contrast.css", import.meta.url), "utf8");

describe("EMERGENZ input contrast standard", () => {
  it("loads the shared light-field standard after the application styles", () => {
    expect(html).toContain('href="input-contrast.css?v=1"');
    expect(html.indexOf('href="input-contrast.css?v=1"')).toBeGreaterThan(html.indexOf('href="styles.css?v=production-sync-1"'));
  });

  it("covers the intentional Join Incident modal fields and required contrast properties", () => {
    expect(html).toContain('id="overview-join-request-form"');
    expect(html).toContain('id="overview-join-requester"');
    expect(html).toContain('id="overview-join-number"');
    expect(css).toContain("#overview-join-request-form");
    expect(css).toContain("background: #fff !important");
    expect(css).toContain("color: #0b2033 !important");
    expect(css).toContain("caret-color: #0b2033 !important");
    expect(css).toContain("color: #64748b !important");
    expect(css).toContain("font-size: 16px !important");
    expect(css).toContain("font-weight: 600 !important");
    expect(css).toContain("-webkit-text-fill-color: #0b2033 !important");
  });
});
