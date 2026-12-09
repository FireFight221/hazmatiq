export const PIPELINE_INTELLIGENCE_VERSION = 1 as const;

export type PipelineIntelligenceContract = {
  version: typeof PIPELINE_INTELLIGENCE_VERSION;
  status: "planning_only";
  sources: Array<{ id: string; label: string; url: string; use: string }>;
  evidence: Array<{ id: string; label: string; verification: string }>;
  operationalChecks: string[];
  boundaries: string[];
};

/**
 * A field checklist for pipeline planning. It intentionally does not contain
 * pipeline geometry or identify a product without verified operator evidence.
 */
export function pipelineIntelligenceContract(): PipelineIntelligenceContract {
  return {
    version: PIPELINE_INTELLIGENCE_VERSION,
    status: "planning_only",
    sources: [
      { id: "phmsa-npms", label: "PHMSA National Pipeline Mapping System", url: "https://www.npms.phmsa.dot.gov/", use: "Official public reference and source provenance." },
      { id: "npms-responders", label: "NPMS Information for Emergency Responders", url: "https://www.npms.phmsa.dot.gov/InformationForEmergencyResponders.aspx", use: "Authorized responder access and use constraints." },
      { id: "npms-government", label: "NPMS Government Official resources", url: "https://www.npms.phmsa.dot.gov/GovOfficial.aspx", use: "Authorized PIMMA/GIS access where the agency qualifies." },
    ],
    evidence: [
      { id: "operator", label: "Operator and emergency contact", verification: "Confirm with the operator; do not infer ownership from a map label." },
      { id: "product", label: "Product, state, pressure, and release behavior", verification: "Treat product identity and release conditions as unverified until confirmed." },
      { id: "isolation", label: "Valves, control points, and isolation sequence", verification: "Confirm the current operator isolation plan and field access." },
      { id: "access", label: "Right-of-way access, gates, crossings, and staging", verification: "Verify with current agency, operator, and field observations." },
      { id: "receptors", label: "Sensitive receptors and protective-action concerns", verification: "Review current authorized GIS and Incident Command direction." },
    ],
    operationalChecks: [
      "Establish exclusion areas and ignition control without assuming the product identity.",
      "Plan monitoring locations upwind, crosswind, and downwind using actual field conditions.",
      "Record the source, revision, verification owner, and review date for every imported reference.",
      "Keep proposed planning layouts separate from Live Map and active-incident state.",
    ],
    boundaries: [
      "EMERGENZ does not scrape NPMS or PIMMA.",
      "EMERGENZ does not fabricate pipeline geometry, valve locations, or operator data.",
      "Pipeline planning remains a decision-support aid; operator confirmation, field monitoring, agency SOPs, and Incident Command control actions.",
    ],
  };
}
