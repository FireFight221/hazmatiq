export const MONITORING_READINESS_VERSION = 1 as const;

export type MonitoringReadiness = {
  version: typeof MONITORING_READINESS_VERSION;
  provider: "Honeywell Safety Suite / RAE";
  adapter: "staged";
  status: "blocked_pending_approved_artifacts" | "ready_for_authorized_test";
  liveFeed: "blocked" | "authorized_test_only";
  capabilities: {
    documentedEnvelope: true;
    responseDecryption: true;
    historicalNormalization: true;
    realtimeNormalization: true;
    requestSigning: "pending_vendor_sample" | "configured_for_authorized_test";
    livePersistence: "disabled_until_approved_mapping";
  };
  requirements: Array<{ id: string; label: string; status: "pending" | "complete" }>;
  safeguards: string[];
};

type HoneywellReadinessOptions = {
  endpointApproved: boolean;
  signingApproved: boolean;
  liveFeedEnabled: boolean;
};

/**
 * This is deliberately a readiness contract, not a connection attempt. The
 * vendor documentation does not authorize EMERGENZ to infer an endpoint,
 * signing formula, credentials, or a live persistence policy.
 */
export function honeywellSafetySuiteReadiness(options: HoneywellReadinessOptions): MonitoringReadiness {
  const readyForTest = options.endpointApproved && options.signingApproved && options.liveFeedEnabled;
  return {
    version: MONITORING_READINESS_VERSION,
    provider: "Honeywell Safety Suite / RAE",
    adapter: "staged",
    status: readyForTest ? "ready_for_authorized_test" : "blocked_pending_approved_artifacts",
    liveFeed: readyForTest ? "authorized_test_only" : "blocked",
    capabilities: {
      documentedEnvelope: true,
      responseDecryption: true,
      historicalNormalization: true,
      realtimeNormalization: true,
      requestSigning: options.signingApproved ? "configured_for_authorized_test" : "pending_vendor_sample",
      livePersistence: "disabled_until_approved_mapping",
    },
    requirements: [
      { id: "endpoint", label: "Approved local endpoint, TLS, and network path", status: options.endpointApproved ? "complete" : "pending" },
      { id: "credentials", label: "Server-side credentials provisioned through approved secret storage", status: "pending" },
      { id: "signing", label: "Honeywell signing and request-encryption sample reviewed", status: options.signingApproved ? "complete" : "pending" },
      { id: "fixtures", label: "Redacted representative payloads and stale/offline fixtures", status: "pending" },
      { id: "operations", label: "Agency review of alarms, audit logging, and incident mapping", status: "pending" },
    ],
    safeguards: [
      "No endpoint discovery, login-page scraping, or credential collection is performed.",
      "Safety Suite readings remain outside live incidents until the agency mapping is approved.",
      "Manual readings and approved exports remain available as explicitly labeled fallbacks.",
    ],
  };
}
