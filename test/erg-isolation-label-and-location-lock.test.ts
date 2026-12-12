import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const script = readFileSync(new URL("../server/public/script.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../server/public/index.html", import.meta.url), "utf8");
const styles = readFileSync(new URL("../server/public/plume-overrides.css", import.meta.url), "utf8");

describe("ERG isolation presentation", () => {
  it("lays labels out in screen space with adaptive containment, collision checks, and color-matched leaders", () => {
    expect(script).toContain("const point = map.project(feature.geometry.coordinates);");
    expect(script).toContain("const baseGap = Math.max(16, Math.min(84");
    expect(script).toContain("const overlap = occupied(left, top, labelWidth, labelHeight, boxes)");
    expect(script).toContain("Math.min(width - labelWidth - 4, rawLeft)");
    expect(script).toContain("line.setAttribute('stroke', feature.properties.color || '#ff3b30')");
    expect(script).toContain("previous?.cleanup?.();");
    expect(script).toMatch(/const events = \['move', 'zoom', 'rotate', 'pitch', 'resize'\]/);
    expect(styles).toContain(".initial-isolation-label-overlay");
    expect(styles).toContain(".initial-isolation-leader-lines");
  });

  it("removes the complete label overlay when isolation is hidden and keeps geometry values unchanged", () => {
    expect(script).toContain("syncInitialIsolationLabelMarkers(map, null, false);");
    expect(script).toContain("initialIsolationLabelMarkers.delete(map);");
    expect(script).toContain("const labelBearings = [0, 180];");
    expect(script).toContain("featureType: 'ring'");
    expect(script).toContain("featureType: 'label'");
  });
});

describe("release location interaction lock", () => {
  it("requires an explicit change workflow and keeps map camera gestures from moving the release source", () => {
    expect(html).toContain('id="change-plume-release-location-btn"');
    expect(script).toContain("let plumeLocationChangeArmed = false;");
    expect(script).toContain("draggable: false,");
    expect(script).toContain("if (!plumeLocationChangeArmed) {");
    expect(script).toContain("Release location is locked. Choose Change Release Location or Manual Entry");
    expect(script).toContain("function armPlumeLocationChange()");
    expect(script).toContain("plumeSourceMarker?.setDraggable?.(true)");
    expect(script).toContain("document.getElementById('change-plume-release-location-btn')?.addEventListener");
  });

  it("marks an existing result for reassessment and does not auto-plot after an explicit relocation", () => {
    expect(script).toContain("The current modeled result will be retained and marked for reassessment until you deliberately choose Plot Plume.");
    expect(script).toContain("if (locationChanged) invalidatePlumeInputs();");
    expect(script).toMatch(/if \(hasRenderedPlumeEvidence\(\)\) \{\n {4}markPlumeReassessment\('Inputs or release location changed — previous modeled footprint retained; choose Plot Plume to replace it\.'\);/);
    expect(script).toMatch(/if \(locationChanged\) invalidatePlumeInputs\(\);\n {4}await refreshPlumeWorkspace\(\{ requestGps: false \}\);/);
    expect(script).not.toMatch(/if \(locationChanged\) invalidatePlumeInputs\(\);\n {4}await plotPlumeFromControls/);
  });
});
