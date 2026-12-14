export type AuthoritativeSourceStatus = "verified" | "review-required" | "legacy-unavailable";

export type AuthoritativeSourceRegistryEntry = {
  id: string;
  agency: string;
  name: string;
  url: string | null;
  status: AuthoritativeSourceStatus;
  lastVerified: string;
  notes: string;
};

export const AUTHORITATIVE_SOURCE_REGISTRY: readonly AuthoritativeSourceRegistryEntry[] = Object.freeze([
  { id: "CHEMM_PATIENT_CARE", agency: "HHS / ASPR", name: "CHEMM Patient Care", url: "https://www.chemm.hhs.gov/patient-care", status: "verified", lastVerified: "2026-12-09", notes: "Official searchable chemical-specific patient-care index; deep routes are not guessed." },
  { id: "CHEMM_DOWNLOAD", agency: "HHS / ASPR", name: "Download CHEMM offline package", url: "https://www.chemm.hhs.gov/download-chemm", status: "verified", lastVerified: "2026-12-09", notes: "Official PWA download; requires user acknowledgement and initial connectivity, with external links unavailable offline." },
  { id: "CDC_ATSDR_MMG", agency: "CDC / ATSDR", name: "Medical Management Guidelines", url: "https://wwwn.cdc.gov/TSP/MMG/MMGLanding.aspx", status: "verified", lastVerified: "2026-12-09", notes: "Use a chemical-specific record only after CAS/UN/name match." },
  { id: "NIOSH_NPG", agency: "CDC / NIOSH", name: "NIOSH Pocket Guide", url: "https://www.cdc.gov/niosh/npg/", status: "verified", lastVerified: "2026-12-09", notes: "Bundled chemical records remain available offline." },
  { id: "CAMEO_CHEMICALS", agency: "NOAA / EPA", name: "CAMEO Chemicals", url: "https://cameochemicals.noaa.gov/", status: "verified", lastVerified: "2026-12-09", notes: "Use exact chemical identity linkage." },
  { id: "OSHA_CHEMICAL_DATA", agency: "OSHA", name: "OSHA Chemical Data", url: "https://www.osha.gov/chemicaldata", status: "verified", lastVerified: "2026-12-09", notes: "Regulatory reference; not a treatment or plume model." },
  { id: "EPA_AEGL", agency: "EPA", name: "Acute Exposure Guideline Levels", url: "https://www.epa.gov/aegl/access-acute-exposure-guideline-levels-aegls-values", status: "verified", lastVerified: "2026-12-09", notes: "Exact CAS and duration linkage required." },
  { id: "PHMSA_ERG", agency: "PHMSA", name: "Emergency Response Guidebook", url: "https://www.phmsa.dot.gov/training/hazmat/erg/emergency-response-guidebook-erg", status: "verified", lastVerified: "2026-12-09", notes: "2024 ERG data is bundled for offline use." },
  { id: "OSHA_HAZWOPER_DECON", agency: "OSHA", name: "HAZWOPER 29 CFR 1910.120", url: "https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.120/", status: "verified", lastVerified: "2026-12-10", notes: "Framework source for written, communicated, monitored decontamination procedures and PPE/equipment controls; it does not select a chemical-specific medium." },
  { id: "OSHA_DECONTAMINATION", agency: "OSHA", name: "Hazardous Waste Decontamination", url: "https://www.osha.gov/hazardous-waste/decontamination", status: "verified", lastVerified: "2026-12-10", notes: "Framework source for station sequencing, containment, compatibility, PPE, equipment, and spent-solution controls; chemical-specific effectiveness remains incident-specific." },
  { id: "CHEMM_PATIENT_DECONTAMINATION", agency: "HHS / ASPR", name: "CHEMM Patient Decontamination", url: "https://chemm.hhs.gov/incident-primer/decontamination", status: "verified", lastVerified: "2026-12-10", notes: "Patient gross and technical decontamination reference; kept separate from responder and equipment decontamination." },
  { id: "EPA_NRT_QRG", agency: "EPA / National Response Team", name: "CBRN Quick Reference Guides", url: "https://www.epa.gov/emergency-response/chemical-biological-radiological-and-nuclear-quick-reference-guides", status: "verified", lastVerified: "2026-12-14", notes: "Agent-specific guide index; partial manual source packs, not a full ingestion or automated tactical model." },
  { id: "EPA_NRT_AMMONIA_QRG", agency: "EPA / National Response Team", name: "Anhydrous Ammonia QRG (2020)", url: "https://nrt.response.epa.gov/sites/2/files/NRT%20CBRN%20CHEM%20Ammonia%20NH3%20QRG%20FINAL%202020%2004%2006.pdf", status: "verified", lastVerified: "2026-12-14", notes: "Selected clinical recognition and supportive-care facts in Guided Response for exact CAS 7664-41-7 / UN 1005 identity; verify with medical control." },
  { id: "REMM", agency: "HHS / REMM", name: "Radiation Emergency Medical Management", url: "https://remm.hhs.gov/", status: "verified", lastVerified: "2026-12-09", notes: "Radiological medical reference; medical direction remains required." },
  { id: "WISER", agency: "NIH / NLM", name: "WISER", url: null, status: "legacy-unavailable", lastVerified: "2026-12-09", notes: "Legacy reference retired from active links; no replacement is presented as equivalent." },
]);
