import { describe, expect, it } from "vitest";
import { AUTHORITATIVE_SOURCE_REGISTRY } from "../src/data/authoritative-source-registry.js";
import { medicalSourcesForChemical } from "../src/data/medical-source-registry.js";

describe("medical source registry", () => {
  it("uses the current CHEMM Patient Care portal and never the retired MMG home URL", () => {
    const chemm = medicalSourcesForChemical({ name: "Ammonia", cas: "7664-41-7", un: "1005" })[0];
    expect(chemm.url).toBe("https://www.chemm.hhs.gov/patient-care?search=Ammonia#chemicalContentArea");
    expect(chemm.searchQuery).toBe("Ammonia");
    expect(AUTHORITATIVE_SOURCE_REGISTRY.map((source) => source.url)).not.toContain("https://chemm.hhs.gov/mmghome.htm");
  });

  it("matches verified ammonia and chlorine CDC/ATSDR records by identifiers", () => {
    expect(medicalSourcesForChemical({ name: "Ammonia", cas: "7664-41-7", un: "1005" })[1].url)
      .toBe("https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=7&toxid=2");
    expect(medicalSourcesForChemical({ name: "Chlorine", cas: "7782-50-5", un: "1017" })[1].url)
      .toBe("https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=198&toxid=36");
  });

  it("uses the official general MMG index rather than unrelated chemical guidance", () => {
    const sources = medicalSourcesForChemical({ name: "Unknown supported chemical", cas: "1-1-1", un: "9999" });
    expect(sources[1].scope).toBe("general-reference");
    expect(sources[1].url).toBe("https://wwwn.cdc.gov/TSP/MMG/MMGLanding.aspx");
  });

  it("carries a verified CAS or UN when no usable chemical name is available", () => {
    const sources = medicalSourcesForChemical({ cas: "7782-50-5", un: "1017" });
    expect(sources[0].url).toContain("search=7782-50-5");
    expect(sources[1].url).toContain("mmgid=198");
  });
});
