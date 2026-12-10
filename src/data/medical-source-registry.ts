/** External medical references used by the profile UI. */
export type MedicalSourceScope = "chemical-specific" | "general-reference";

export type MedicalSourceLink = {
  id: string;
  label: string;
  sourceName: "CHEMM" | "CDC/ATSDR";
  url: string;
  scope: MedicalSourceScope;
  availability: "verified" | "general-reference";
  matchBasis: string;
  lastVerified: string;
  searchQuery?: string;
  chemicalIdentity?: { name: string; cas: string; un: string };
  chemicalNames?: readonly string[];
  casNumbers?: readonly string[];
  unNumbers?: readonly string[];
};

export const MEDICAL_SOURCE_LAST_VERIFIED = "2026-12-09";

export const MEDICAL_SOURCE_REGISTRY: readonly MedicalSourceLink[] = Object.freeze([
  {
    id: "CHEMM_PATIENT_CARE", label: "Open CHEMM Patient Care", sourceName: "CHEMM",
    url: "https://www.chemm.hhs.gov/patient-care", scope: "general-reference", availability: "verified",
    matchBasis: "Official Patient Care index supports name, CAS, and UN filtering; no unstable deep route is invented.", lastVerified: MEDICAL_SOURCE_LAST_VERIFIED,
  },
  {
    id: "CDC_ATSDR_AMMONIA_MMG", label: "Open CDC/ATSDR Medical Management Guidelines", sourceName: "CDC/ATSDR",
    url: "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=7&toxid=2", scope: "chemical-specific", availability: "verified",
    matchBasis: "CAS 7664-41-7; UN 1005; verified ammonia MMG record.", lastVerified: MEDICAL_SOURCE_LAST_VERIFIED,
    chemicalNames: ["ammonia", "ammonia anhydrous", "ammonium hydroxide"], casNumbers: ["7664-41-7"], unNumbers: ["1005", "2672", "2073"],
  },
  {
    id: "CDC_ATSDR_CHLORINE_MMG", label: "Open CDC/ATSDR Medical Management Guidelines", sourceName: "CDC/ATSDR",
    url: "https://wwwn.cdc.gov/TSP/MMG/MMGDetails.aspx?mmgid=198&toxid=36", scope: "chemical-specific", availability: "verified",
    matchBasis: "CAS 7782-50-5; UN 1017; verified chlorine MMG record.", lastVerified: MEDICAL_SOURCE_LAST_VERIFIED,
    chemicalNames: ["chlorine", "molecular chlorine"], casNumbers: ["7782-50-5"], unNumbers: ["1017"],
  },
  {
    id: "CDC_ATSDR_MMG_INDEX", label: "Open CDC/ATSDR Medical Management Guidelines", sourceName: "CDC/ATSDR",
    url: "https://wwwn.cdc.gov/TSP/MMG/MMGLanding.aspx", scope: "general-reference", availability: "verified",
    matchBasis: "Official ATSDR MMG index used when a verified chemical-specific mapping is unavailable.", lastVerified: MEDICAL_SOURCE_LAST_VERIFIED,
  },
]);

function normalized(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ");
}

function normalizedIdentifier(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/^(?:CAS|UN|NA)\s*/i, "").replace(/[\s-]+/g, "");
}

function matchesChemical(source: MedicalSourceLink, identity: { name?: unknown; cas?: unknown; un?: unknown }): boolean {
  const name = normalized(identity.name);
  const cas = normalizedIdentifier(identity.cas);
  const un = normalizedIdentifier(identity.un);
  return Boolean(source.chemicalNames?.some((candidate) => normalized(candidate) === name)
    || source.casNumbers?.some((candidate) => normalizedIdentifier(candidate) === cas)
    || source.unNumbers?.some((candidate) => normalizedIdentifier(candidate) === un));
}

export function medicalSourcesForChemical(identity: { name?: unknown; cas?: unknown; un?: unknown }): MedicalSourceLink[] {
  const identityRecord = {
    name: String(identity.name ?? "").trim(),
    cas: String(identity.cas ?? "").trim(),
    un: String(identity.un ?? "").trim(),
  };
  const searchQuery = identityRecord.name || identityRecord.cas || identityRecord.un;
  const chemmBase = MEDICAL_SOURCE_REGISTRY.find((source) => source.id === "CHEMM_PATIENT_CARE");
  const chemm = chemmBase ? {
    ...chemmBase,
    url: (() => {
      const url = new URL(chemmBase.url);
      if (searchQuery) url.searchParams.set("search", searchQuery);
      url.hash = "chemicalContentArea";
      return url.toString();
    })(),
    searchQuery: searchQuery || undefined,
    chemicalIdentity: identityRecord,
  } : undefined;
  const cdcSpecific = MEDICAL_SOURCE_REGISTRY.find((source) => source.sourceName === "CDC/ATSDR" && source.scope === "chemical-specific" && matchesChemical(source, identity));
  const cdcFallback = MEDICAL_SOURCE_REGISTRY.find((source) => source.id === "CDC_ATSDR_MMG_INDEX");
  return [...(chemm ? [chemm] : []), ...(cdcSpecific ? [cdcSpecific] : cdcFallback ? [cdcFallback] : [])];
}
