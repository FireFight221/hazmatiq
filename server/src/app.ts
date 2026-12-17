import { createHash, randomUUID } from 'node:crypto';
import { appVersion, offlineWorker, stampBuild } from './pwa.js';
import { accessGuard, accessRoutes, accountForRequest, approveCustomerRequest, auditEvent, denyCustomerRequest, listAllOrganizationAccounts, listOrganizationAccounts, listOrganizations, listSecurityAuditEvents, ownerForRequest, updateAnyOrganizationAccount, updateOrganizationAccount, updateOrganizationRecord } from './access.js';
// Hono REST API for the Hazmat Response Support backend.
//
// Routes:
//   GET  /api/manifest            → data version + source metadata
//   GET  /api/chemicals           → list (with ?q= search and ?class= filter)
//   GET  /api/chemicals/:id       → single chemical
//   GET  /api/npg                 → list
//   GET  /api/npg/:id             → single NPG record
//   GET  /api/erg                 → ERG Table 1 entries
//   GET  /api/erg/:un             → ERG entry by UN number
//   GET  /api/thresholds          → all thresholds (or ?chemicalId=)
//   GET  /api/facilities          → list (with ?q= search)
//   GET  /api/facilities/:id      → single facility with chemicals
//   GET  /api/sync/:clientId      → delta since last sync (manifest + changed rows)
//
// Run: npm run dev  (starts on http://localhost:3000)

import { Hono } from "hono";
import type { Context } from "hono";
import { logger } from "hono/logger";
import { cors } from "hono/cors";
import { serveStatic } from "@hono/node-server/serve-static";
import { compress } from "hono/compress";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createIcsTemplate, fillIcsPdf } from './ics-pdf.js';
import { commandNotesText, formatNoteTimestamp } from './command-notes.js';
import { recordedIcsValue, recordedIcsContinuations } from "./ics-prefill.js";
import { PDFTextField } from "pdf-lib";
import { getDb } from "./db.js";
import * as schema from "./schema.js";
import { NIOSH_IDENTITY_STATUS, listCompanionCatalog, queryChemicalProfile, searchCompanionChemicals } from "./chemical-companion.js";
import { listOfficialCameo, officialCameoProfile, listOfficialNiosh, officialNioshProfile, referenceLibrarySummary } from "./chemical-reference-library.js";
import { reviewedSourceLinksForMaster } from "./chemical-companion/reviewed-source-links.js";
import { plumeConfidenceHalfAngleDeg, runPlume } from "../../src/lib/model/plume.js";
import { ALOHA_ROUGHNESS_PRESETS_M, ALOHA_TECH_DOC_REFERENCE, ALOHA_MIN_RELEASE_DURATION_SEC, alohaStabilityClass, clampReleaseDuration, type StabilityDetermination } from "../../src/lib/model/alohaMethod.js";
import { selectHeavyGasModel } from "../../src/lib/model/heavyGasSelection.js";
import { DEGADIS_MODEL_VERSION, DEGADIS_PRIMARY_SOURCE_RADIUS_M, DEGADIS_REFERENCE, DEGADIS_TOXIC_AVERAGING_TIME_SEC, degadisAvailable, runDegadis, type DegadisResult } from "./degadis.js";
import { PlumeInputs } from "../../src/lib/schema/plume.js";
import { aeglThresholdBands, selectVerifiedAeglEndpoint } from "../../src/lib/model/plume-endpoints.js";
import { determinePlumeStatus } from "../../src/lib/model/plume-status.js";
import { PLUME_MODEL_MODES, plumeModelModeLabel } from "../../src/lib/model/plumeModelModes.js";
import { selectPlumeModelFamily } from "../../src/lib/model/plumeModelSelector.js";
import { validatePlumeWeather } from "../../src/lib/model/plumeWeatherValidation.js";
import { validateSourceStrength } from "../../src/lib/model/sourceStrengthValidation.js";
import { calculateReleaseRate, RELEASE_RATE_REFERENCES, simulateTankDischarge, type ReleasePhase, type ReleaseRateMode } from "../../src/lib/model/releaseRate.js";
import { denseGasScreen, windShiftHalfAngleDeg, type DenseGasLevel } from "../../src/lib/model/denseGasBritterMcQuaid.js";
import { ERG_TABLE_1, getErgAdditionalTables, getErgContainerDistances, lookupErgGuideInitialIsolation } from "../../src/data/erg.js";
import { molecularWeightOf } from "../../src/data/molecular-weight.js";
import { resolvePlumeWorkflowCapabilities, validatePlumeWorkflowEligibility } from "../../src/lib/model/plumeWorkflow.js";
import { searchStarterHazards } from "../../src/lib/hazard-id/hazardSearch.js";
import { UNKNOWN_SUBSTANCE_ID, matchesUnknownSubstanceQuery, unknownSubstanceProfile, unknownSubstanceSearchResult } from "../../src/lib/hazard-id/unknownSubstanceProtocol.js";
import { starterHazardProfile } from "../../src/lib/hazard-id/hazardProfileAdapter.js";
import type { HazardIdLane } from "../../src/lib/hazard-id/hazardTypes.js";
import { lookupStructures } from "./structure-exposure.js";
import { lookupCriticalInfrastructure, classifyFacilitiesByThreatZone, type CriticalFacility, type ThreatZoneFeature } from "./critical-infrastructure.js";
import { findTier2FacilitiesInBounds, TIER2_SOURCE_SYSTEM, validateMapBounds } from "./tier2/importer.js";
import { tier2ChildCounts } from "./tier2/verify-links.js";
import { queryFirms } from "./wildfire/firms.js";
import { queryHms } from "./wildfire/hms.js";
import { queryWfigs } from "./wildfire/wfigs.js";
import { parseMapBounds } from "./wildfire/types.js";
import { getWeatherFloodHealth, normalizeNwpsStageflow, queryNwpsGauge, queryNwpsGaugeMetadata, queryNwpsHealth, queryNwpsStageflow, queryWeatherFlood, queryWeatherWind } from "./weather/providers.js";
import { requestFingerprint, sendCustomerRequestEmails, webhookStatus, type CustomerRequestType } from "./email.js";
import { Resend } from "resend";
import { honeywellSafetySuiteReadiness } from "./monitoring-readiness.js";
import { pipelineIntelligenceContract } from "./pipeline-intelligence.js";
import { medicalSourcesForChemical } from "../../src/data/medical-source-registry.js";
import { AUTHORITATIVE_SOURCE_REGISTRY } from "../../src/data/authoritative-source-registry.js";

const planningModelMode = PLUME_MODEL_MODES.HAZMATIQ_PLANNING_ESTIMATE;
const ergModelMode = PLUME_MODEL_MODES.ERG_ISOLATION_PROTECTIVE_ACTION_OVERLAY;

function safeRequestLogger(message: string, ...rest: string[]) {
  // Facility names, source IDs, and search parameters are private operational
  // data. Keep request logging useful without echoing those values to deploy logs.
  const redacted = message.replace(/(\/api\/(?:tier2\/)?facilities)(?:\/[^\s]*)?(?:\?[^\s]*)?/g, "$1/[redacted]");
  console.log(redacted, ...rest);
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const match = String(value ?? "").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function canonicalIncidentContent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalIncidentContent);
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const result = Object.keys(source)
    .filter((key) => !['_syncRevision', '_syncFingerprint', '_syncMutation', '_syncUpdatedAt', 'createdBy', 'lastSavedBy'].includes(key))
    .sort()
    .reduce<Record<string, unknown>>((target, key) => {
      target[key] = canonicalIncidentContent(source[key]);
      return target;
    }, {});
  // These fields are added by the server only when the client did not supply
  // preparedBy. They are provenance metadata, not a second client mutation.
  if (source.preparedBySource === 'account-profile') {
    delete result.preparedBy;
    delete result.preparedByUserId;
    delete result.preparedBySource;
  }
  return result;
}

type CanonicalChemicalRow = typeof schema.chemicals.$inferSelect;

function parsedStringList(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed.map(String).map((item) => item.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function normalizedTransportList(value: unknown): string[] {
  const parsed = parsedStringList(value);
  if (parsed.length) return parsed.map((item) => item.replace(/^(?:UN|NA)\s*/i, "").trim());
  return String(value ?? "")
    .split(/[,;/|]/)
    .map((item) => item.replace(/^(?:UN|NA)\s*/i, "").trim())
    .filter(Boolean);
}

function parsedSourceNames(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => typeof item === "string" ? item : String(item?.source ?? ""))
      .map((item) => item.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function resolveCanonicalChemical(
  chemicalRows: CanonicalChemicalRow[],
  companionCas: string,
  companionUn: string,
): CanonicalChemicalRow | null {
  const casMatches = chemicalRows.filter((row) => parsedStringList(row.cas).includes(companionCas));
  if (casMatches.length === 1) return casMatches[0];
  const normalizedUn = companionUn.replace(/^(?:UN|NA)\s*/i, "").trim();
  if (normalizedUn) {
    const transportMatch = casMatches.find((row) => parsedStringList(row.un).includes(normalizedUn)
      || parsedStringList(row.na).includes(normalizedUn));
    if (transportMatch) return transportMatch;
  }
  return null;
}

function resolveErgOverlayDistance({
  ergRows,
  canonicalUns,
  guide,
  spillSize,
  period,
}: {
  ergRows: Array<{ un: string; name: string; guide: string; [key: string]: unknown }>;
  canonicalUns: string[];
  guide: string;
  spillSize: "small" | "large";
  period: "day" | "night";
}) {
  const normalizedGuide = String(guide || "").replace(/P$/i, "");
  const ergRow = ergRows.find((row) => row.guide.replace(/P$/i, "") === normalizedGuide) ?? ergRows[0];
  const initialField = `${spillSize}Initial${period === "day" ? "Day" : "Night"}Ft` as const;
  const protectiveField = `${spillSize}Protective${period === "day" ? "Day" : "Night"}Mi` as const;
  const tableInitialFt = Number(ergRow?.[initialField]);
  const protectiveActionMi = Number(ergRow?.[protectiveField]);
  if (ergRow && (tableInitialFt > 0 || protectiveActionMi > 0)) {
    return {
      un: ergRow.un,
      guide: ergRow.guide,
      materialName: ergRow.name,
      spillSize,
      period,
      initialIsolationFt: tableInitialFt,
      initialIsolationMeters: tableInitialFt > 0 ? tableInitialFt * 0.3048 : null,
      initialIsolationDistance: tableInitialFt > 0 ? {
        value: tableInitialFt,
        units: "ft",
        basis: "ERG 2024 Table 1",
        reference: "ERG 2024 Table 1 — Initial Isolation and Protective Action Distances",
      } : null,
      protectiveActionMi: protectiveActionMi > 0 ? protectiveActionMi : 0,
      source: "PHMSA Emergency Response Guidebook 2024 Table 1",
      sourceUrl: "https://www.phmsa.dot.gov/training/hazmat/erg/emergency-response-guidebook-erg",
      reference: "ERG 2024 Table 1 — Initial Isolation and Protective Action Distances",
      provenanceStatus: "PHMSA ERG 2024 Table 1 source",
      limitations: [
        "This is an ERG initial-isolation/protective-action guide overlay, not a dispersion model or toxic concentration contour.",
        "Verify the UN/NA identification, spill size, day/night condition, wind direction, current ERG, field observations, monitoring, agency SOPs, and Incident Command.",
      ],
    };
  }

  // Some Guide 154 materials are indexed in the ERG but are not highlighted
  // in Table 1. Use only an explicitly sourced guide-text distance for the
  // exact UN/form; never borrow a distance from another sodium hydroxide form.
  const guideDistance = canonicalUns
    .map((un) => lookupErgGuideInitialIsolation(un, normalizedGuide))
    .find(Boolean);
  if (!guideDistance) return null;
  return {
    un: guideDistance.un,
    guide: guideDistance.guide,
    materialName: guideDistance.name,
    spillSize,
    period,
    initialIsolationFt: guideDistance.distanceM * 3.28084,
    initialIsolationMeters: guideDistance.distanceM,
    initialIsolationDistance: {
      value: guideDistance.distanceM,
      units: "m",
      basis: "ERG 2024 Guide text",
      reference: guideDistance.reference,
    },
    protectiveActionMi: 0,
    source: guideDistance.source,
    sourceUrl: guideDistance.sourceUrl,
    reference: guideDistance.reference,
    provenanceStatus: "PHMSA ERG 2024 Guide 154 source",
    limitations: [
      "This is an ERG immediate-precautionary-distance guide overlay, not a dispersion model or toxic concentration contour.",
      "Guide 154 distinguishes the solid and solution forms; verify the UN/NA identity, formulation, field observations, monitoring, agency SOPs, and Incident Command.",
    ],
  };
}

function plumeBlockedFields(display = "Cannot Plot — Missing Required Data") {
  return {
    modelMode: PLUME_MODEL_MODES.BLOCKED_MISSING_REQUIRED_DATA,
    modelModeLabel: display,
    confidenceLevel: "Insufficient Data",
  };
}

const app = new Hono();
app.use(logger(safeRequestLogger));
// Gzip text responses (JSON, JS, CSS, HTML). Incident lists and chemical
// profiles are large JSON payloads; on small hosts compression is the
// difference between sub-second and multi-second Hazard Profile loads.
app.use(compress({ threshold: 1024 }));
// Versioned static assets are safe to cache in the browser. Images are
// revalidated daily; scripts/styles carry ?v= cache-busting query strings.
app.use("/assets/*", async (c, next) => {
  await next();
  if (c.res.ok && !c.res.headers.has("Cache-Control")) c.header("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
});
app.use("/api/*", accessGuard);
app.route("/api/auth", accessRoutes);
app.use("/api/tier2/*", async (c, next) => {
  const account = accountForRequest(c);
  if (account?.plan === "commander_trial") return c.json({ error: "Tier II data requires an authorized production account", code: "TIER2_AUTHORIZATION_REQUIRED" }, 403);
  await next();
});

// The marketing site is hosted separately from the application. Allow only
// the explicitly configured public origins to preflight and submit intake
// requests; all other origins receive no CORS grant and remain origin-rejected.
app.use("/api/customer-requests", cors({
  origin: (origin, c) => customerRequestOriginAllowed(c) ? origin : undefined,
  allowMethods: ["POST", "OPTIONS"],
  allowHeaders: ["Content-Type", "Idempotency-Key"],
  maxAge: 600,
}));

// Public marketing-site intake. This route deliberately does not create an
// operator account or grant trial access; it records a request and sends the
// configured notification/confirmation pair.
app.post("/api/customer-requests", async (c) => {
  if (!customerRequestOriginAllowed(c)) return c.json({ error: "Origin is not allowed" }, 403);
  const contentLength = Number(c.req.header("Content-Length") || 0);
  if (contentLength > 16_384) return c.json({ error: "Request is too large" }, 413);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json({ error: "A JSON request body is required" }, 400);
  // Silent success prevents a simple form bot from learning that it reached a
  // real endpoint, while the real form remains fully server-validated.
  if (customerRequestValue(body.website, 200)) return c.json({ accepted: true }, 202);

  const requestType = customerRequestValue(body.requestType, 20);
  const name = customerRequestValue(body.name, 120);
  const email = customerRequestValue(body.email, 254).toLowerCase();
  const organization = customerRequestValue(body.organization, 160);
  const phone = customerRequestValue(body.phone, 60);
  const message = customerRequestValue(body.message, 2_000);
  const source = customerRequestValue(body.source, 120);
  if (!(["demo", "trial", "support"] as string[]).includes(requestType) || name.length < 2 || !validEmail(email) || organization.length < 2) {
    return c.json({ error: "Provide a valid request type, name, work email, and organization." }, 400);
  }

  const now = Date.now();
  for (const [key, attempt] of customerRequestAttempts) if (attempt.resetAt <= now) customerRequestAttempts.delete(key);
  const addressHash = createHash("sha256").update(customerRequestAddress(c)).digest("hex");
  const rateKey = `${addressHash}:${email}`;
  const attempt = customerRequestAttempts.get(rateKey);
  if (attempt && attempt.count >= customerRequestMaxAttempts && attempt.resetAt > now) {
    return c.json({ error: "Too many requests. Please try again later." }, 429);
  }
  customerRequestAttempts.set(rateKey, { count: (attempt?.count || 0) + 1, resetAt: attempt?.resetAt || now + customerRequestWindowMs });

  const request = {
    id: randomUUID(),
    requestType: requestType as CustomerRequestType,
    name,
    email,
    organization,
    phone,
    message,
    source,
  };
  const headerIdempotencyKey = c.req.header("Idempotency-Key")?.trim();
  const idempotencyKey = headerIdempotencyKey && /^[A-Za-z0-9._:/-]{8,256}$/.test(headerIdempotencyKey)
    ? headerIdempotencyKey
    : requestFingerprint(request);
  const db = getDb();
  const prior = db.select().from(schema.customerRequests).where(eq(schema.customerRequests.idempotencyKey, idempotencyKey)).get();
  if (prior) return c.json({ accepted: true, duplicate: true, requestId: prior.id }, 200);
  db.insert(schema.customerRequests).values({
    ...request,
    idempotencyKey,
    ipHash: addressHash,
  }).run();

  const delivery = await sendCustomerRequestEmails(request);
  if (!delivery.configured) {
    db.update(schema.customerRequests).set({ status: "email_not_configured" }).where(eq(schema.customerRequests.id, request.id)).run();
    return c.json({ error: "Your request was recorded, but email delivery is not configured yet.", requestId: request.id }, 503);
  }
  if (delivery.errors.length) {
    console.error(`[email] customer request delivery failed request=${request.id} errors=${delivery.errors.length}`);
    db.update(schema.customerRequests).set({ status: "email_delivery_failed" }).where(eq(schema.customerRequests.id, request.id)).run();
    return c.json({ error: "Your request was recorded, but notification delivery failed. Please try again later.", requestId: request.id }, 502);
  }
  db.update(schema.customerRequests).set({ status: "notified" }).where(eq(schema.customerRequests.id, request.id)).run();
  return c.json({ accepted: true, requestId: request.id }, 202);
});

app.get("/api/commercial/requests", (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  const requests = getDb().select({
    id: schema.customerRequests.id,
    requestType: schema.customerRequests.requestType,
    name: schema.customerRequests.name,
    email: schema.customerRequests.email,
    organization: schema.customerRequests.organization,
    phone: schema.customerRequests.phone,
    message: schema.customerRequests.message,
    source: schema.customerRequests.source,
    status: schema.customerRequests.status,
    organizationId: schema.customerRequests.organizationId,
    reviewedBy: schema.customerRequests.reviewedBy,
    reviewedAt: schema.customerRequests.reviewedAt,
    denialReason: schema.customerRequests.denialReason,
    trialEndsAt: schema.customerRequests.trialEndsAt,
    activationUsername: schema.customerRequests.activationUsername,
    createdAt: schema.customerRequests.createdAt,
  }).from(schema.customerRequests).orderBy(desc(schema.customerRequests.createdAt)).all();
  return c.json({ requests });
});

app.post("/api/commercial/requests/:requestId/approve", (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  const result = approveCustomerRequest(c.req.param("requestId"), owner.username);
  return "error" in result ? c.json({ error: result.error }, result.status as 404 | 409) : c.json(result);
});

app.post("/api/commercial/requests/:requestId/deny", async (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  const body = await c.req.json().catch(() => null) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason : "Request denied by owner.";
  const result = denyCustomerRequest(c.req.param("requestId"), owner.username, reason);
  return "error" in result ? c.json({ error: result.error }, result.status as 404 | 409) : c.json(result);
});

app.get("/api/admin/accounts", (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  const accounts = owner.organizationId === "platform-owner" ? listAllOrganizationAccounts() : listOrganizationAccounts(owner.organizationId);
  return c.json({ accounts });
});

app.patch("/api/admin/accounts/:userId", async (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  const userId = c.req.param("userId").trim();
  if (userId === owner.userId || userId === owner.username) return c.json({ error: "The active owner cannot be disabled here" }, 409);
  const body = await c.req.json().catch(() => null) as { status?: unknown; trialEndsAt?: unknown; plan?: unknown } | null;
  const status = body?.status;
  if (status !== "active" && status !== "suspended" && status !== "revoked") return c.json({ error: "status must be active, suspended, or revoked" }, 400);
  const trialEndsAt = body?.trialEndsAt === null ? null : typeof body?.trialEndsAt === "number" && Number.isFinite(body.trialEndsAt) ? body.trialEndsAt : undefined;
  const plan = body?.plan === "pilot" || body?.plan === "commander_trial" || body?.plan === "commander" ? body.plan : undefined;
  const updated = owner.organizationId === "platform-owner"
    ? updateAnyOrganizationAccount(userId, status, trialEndsAt, plan)
    : updateOrganizationAccount(owner.organizationId, userId, status, trialEndsAt, plan);
  if (!updated) return c.json({ error: "Account not found" }, 404);
  return c.json({ updated: true, userId, status, plan });
});

app.get("/api/admin/organizations", (c) => {
  const owner = ownerForRequest(c);
  if (!owner || owner.organizationId !== "platform-owner") return c.json({ error: "Platform Owner authorization required" }, 403);
  return c.json({ organizations: listOrganizations() });
});

app.patch("/api/admin/organizations/:organizationId", async (c) => {
  const owner = ownerForRequest(c);
  if (!owner || owner.organizationId !== "platform-owner") return c.json({ error: "Platform Owner authorization required" }, 403);
  const body = await c.req.json().catch(() => null) as { status?: unknown; plan?: unknown; seatLimit?: unknown; agencyId?: unknown } | null;
  const status = body?.status === "active" || body?.status === "suspended" ? body.status : undefined;
  const plan = body?.plan === "pilot" || body?.plan === "commander_trial" || body?.plan === "commander" ? body.plan : undefined;
  const seatLimit = typeof body?.seatLimit === "number" && Number.isInteger(body.seatLimit) && body.seatLimit >= 1 && body.seatLimit <= 10000 ? body.seatLimit : undefined;
  const agencyId = typeof body?.agencyId === "string" ? body.agencyId : undefined;
  if (!status && !plan && seatLimit === undefined && agencyId === undefined) return c.json({ error: "Provide a valid organization update" }, 400);
  if (!updateOrganizationRecord(c.req.param("organizationId"), { status, plan, seatLimit, agencyId })) return c.json({ error: "Organization not found or Agency ID is already in use" }, 409);
  return c.json({ updated: true });
});

app.get("/api/admin/audit", (c) => {
  const owner = ownerForRequest(c);
  if (!owner || owner.organizationId !== "platform-owner") return c.json({ error: "Platform Owner authorization required" }, 403);
  return c.json({ events: listSecurityAuditEvents(Number(c.req.query("limit") || 200)) });
});

// Support is a persisted, tenant-scoped record rather than an email-only
// workflow. Email delivery is best-effort after the database commit so a
// Resend outage never loses the customer's request or creates a duplicate.
const supportCategories = ["Technical Issue", "Account or Login Assistance", "Feature Question", "Subscription or Billing", "Feature Request or Suggestion", "Other"] as const;
const supportStatuses = ["new", "in_progress", "awaiting_customer", "resolved", "archived"] as const;
const supportPriorities = ["low", "normal", "high"] as const;
function supportText(value: unknown, max: number) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function supportReference() { return `SUP-${new Date().getUTCFullYear()}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`; }
function supportRequestVisibleTo(account: ReturnType<typeof accountForRequest>, request: { requesterUserId: string | null; organizationId: string | null }) {
  // A customer may review only requests they created. Organization membership
  // is not enough: support records can contain account, billing, or incident
  // context that must not be disclosed to another agency member.
  return Boolean(account && (account.role === "owner" || request.requesterUserId === account.userId));
}

app.get("/api/support/requests", (c) => {
  const account = accountForRequest(c);
  if (!account) return c.json({ error: "Sign in required" }, 401);
  const db = getDb();
  const rows = account.role === "owner"
    ? db.select().from(schema.customerRequests).where(eq(schema.customerRequests.requestType, "support")).orderBy(desc(schema.customerRequests.updatedAt)).all()
    : db.select().from(schema.customerRequests).where(and(eq(schema.customerRequests.requestType, "support"), eq(schema.customerRequests.requesterUserId, account.userId))).orderBy(desc(schema.customerRequests.updatedAt)).all();
  return c.json({ requests: rows.map((request) => ({ ...request, message: undefined })) });
});

app.post("/api/support/requests", async (c) => {
  const account = accountForRequest(c);
  if (!account) return c.json({ error: "Sign in required" }, 401);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const name = supportText(body?.name, 120) || account.displayName;
  const organization = supportText(body?.organization, 160) || account.agencyName || account.organizationId;
  const email = supportText(body?.email, 254).toLowerCase() || account.verifiedEmail || "";
  const category = supportText(body?.category, 80);
  const subject = supportText(body?.subject, 180);
  const description = supportText(body?.description, 8_000);
  if (!email || !category || !supportCategories.includes(category as typeof supportCategories[number]) || !subject || !description) return c.json({ error: "Complete the support category, subject, and description." }, 400);
  const fingerprint = requestFingerprint({ requestType: "support", email, organization, message: `${subject}\n${description}` });
  const idempotencyKey = `support:${account.userId}:${fingerprint}`;
  const db = getDb();
  const prior = db.select().from(schema.customerRequests).where(eq(schema.customerRequests.idempotencyKey, idempotencyKey)).get();
  if (prior) return c.json({ request: { reference: prior.id, status: prior.status }, duplicate: true }, 200);
  const id = randomUUID(); const reference = supportReference();
  db.insert(schema.customerRequests).values({ id: reference, requestType: "support", name, email, organization, phone: "", message: `${subject}\n\n${description}`, source: "authenticated-support", idempotencyKey, status: "new", organizationId: account.organizationId, requesterUserId: account.userId, priority: "normal", unread: 1, updatedAt: new Date().toISOString() }).run();
  db.insert(schema.supportMessages).values({ id, requestId: reference, authorType: "customer", authorUserId: account.userId, body: description, privateNote: 0 }).run();
  let emailStatus = "not_configured";
  try {
    const delivery = await sendCustomerRequestEmails({ id: reference, requestType: "support", name, email, organization, phone: "", message: `${subject}\n\n${description}`, source: "authenticated-support" });
    emailStatus = delivery.errors.length ? "delivery_failed" : delivery.configured ? "sent" : "not_configured";
  } catch { emailStatus = "delivery_failed"; }
  auditEvent(account.username, "support-request-created", reference, { organizationId: account.organizationId, category });
  return c.json({ request: { reference, status: "new", emailStatus }, message: "SUPPORT REQUEST RECEIVED" }, 202);
});

app.get("/api/support/requests/:requestId", (c) => {
  const account = accountForRequest(c);
  if (!account) return c.json({ error: "Sign in required" }, 401);
  const request = getDb().select().from(schema.customerRequests).where(and(eq(schema.customerRequests.id, c.req.param("requestId")), eq(schema.customerRequests.requestType, "support"))).get();
  if (!request || !supportRequestVisibleTo(account, request)) return c.json({ error: "Support request not found" }, 404);
  const messages = getDb().select().from(schema.supportMessages).where(eq(schema.supportMessages.requestId, request.id)).orderBy(asc(schema.supportMessages.createdAt)).all().filter((message) => account.role === "owner" || !message.privateNote);
  return c.json({ request: { ...request, message: undefined }, messages });
});

app.post("/api/support/requests/:requestId/messages", async (c) => {
  const account = accountForRequest(c);
  if (!account) return c.json({ error: "Sign in required" }, 401);
  const db = getDb();
  const request = db.select().from(schema.customerRequests).where(and(eq(schema.customerRequests.id, c.req.param("requestId")), eq(schema.customerRequests.requestType, "support"))).get();
  if (!request || !supportRequestVisibleTo(account, request)) return c.json({ error: "Support request not found" }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const message = supportText(body?.message, 8_000); const privateNote = account.role === "owner" && body?.privateNote === true;
  if (!message) return c.json({ error: "A message is required." }, 400);
  db.insert(schema.supportMessages).values({ id: randomUUID(), requestId: request.id, authorType: privateNote ? "owner_private" : account.role === "owner" ? "owner" : "customer", authorUserId: account.userId, body: message, privateNote: privateNote ? 1 : 0 }).run();
  db.update(schema.customerRequests).set({ status: privateNote ? request.status : account.role === "owner" ? "awaiting_customer" : "new", unread: account.role === "owner" ? 0 : 1, updatedAt: new Date().toISOString() }).where(eq(schema.customerRequests.id, request.id)).run();
  auditEvent(account.username, privateNote ? "support-private-note-added" : "support-message-added", request.id);
  return c.json({ saved: true });
});

app.patch("/api/support/requests/:requestId", async (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Platform Owner authorization required" }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const status = typeof body?.status === "string" && supportStatuses.includes(body.status as typeof supportStatuses[number]) ? body.status : undefined;
  const priority = typeof body?.priority === "string" && supportPriorities.includes(body.priority as typeof supportPriorities[number]) ? body.priority : undefined;
  if (!status && !priority) return c.json({ error: "Provide a valid status or priority." }, 400);
  const updated = getDb().update(schema.customerRequests).set({ ...(status ? { status } : {}), ...(priority ? { priority } : {}), unread: 0, updatedAt: new Date().toISOString() }).where(and(eq(schema.customerRequests.id, c.req.param("requestId")), eq(schema.customerRequests.requestType, "support"))).run();
  if (!updated.changes) return c.json({ error: "Support request not found" }, 404);
  auditEvent(owner.username, "support-request-updated", c.req.param("requestId"), { status, priority });
  return c.json({ updated: true });
});

app.get("/api/admin/dashboard", async (c) => {
  const owner = ownerForRequest(c);
  if (!owner || owner.organizationId !== "platform-owner") return c.json({ error: "Platform Owner authorization required" }, 403);
  const db = getDb();
  const support = db.select().from(schema.customerRequests).where(eq(schema.customerRequests.requestType, "support")).orderBy(desc(schema.customerRequests.updatedAt)).all();
  const requests = db.select().from(schema.customerRequests).orderBy(desc(schema.customerRequests.createdAt)).all();
  const organizations = listOrganizations() as Array<{ id: string; name: string; agencyId: string | null; plan: string; status: string; seatLimit: number; trialEndsAt: number | null }>;
  const accounts = listAllOrganizationAccounts() as Array<{ role: string; plan: string }>;
  const audit = listSecurityAuditEvents(200);
  return c.json({
    attention: { requests: requests.filter((item) => ["received", "notified", "approved", "new"].includes(item.status)).length, support: support.filter((item) => item.unread).length, expiringTrials: organizations.filter((item) => item.trialEndsAt && item.trialEndsAt > Date.now() && item.trialEndsAt < Date.now() + 7 * 86400000).length },
    overview: { agencies: organizations.filter((item) => item.id !== "platform-owner").length, accounts: accounts.filter((item) => item.role !== "owner").length, activeTrials: organizations.filter((item) => item.plan === "commander_trial" && item.status === "active").length, pilotPartners: accounts.filter((item) => item.plan === "pilot").length },
    requests: requests.slice(0, 100), support: support.slice(0, 100), organizations, accounts: accounts.slice(0, 200), audit, health: { application: "Operational", database: "Operational", authentication: "Operational", email: process.env.RESEND_API_KEY ? "Configured" : "Not Configured", synchronization: "Operational", version: (await appVersion(publicDirectory)).commit },
  });
});

app.get("/api/admin/source-registry", (c) => {
  const owner = ownerForRequest(c);
  if (!owner) return c.json({ error: "Owner authorization required" }, 403);
  return c.json({ generatedAt: new Date().toISOString(), sources: AUTHORITATIVE_SOURCE_REGISTRY });
});

// ─── Preparedness workspaces ────────────────────────────────────────────
// Planning data is deliberately separate from incidents. A saved plan,
// exercise, or map can be reused by an agency without changing live command
// state; transfer into an incident is an explicit, non-destructive operation.
type PlanningCollection = "plans" | "exercises" | "maps";
const planningTable = (collection: PlanningCollection) => collection === "plans"
  ? schema.preIncidentPlans
  : collection === "exercises" ? schema.planningExercises : schema.planningMaps;

function planningOrganization(c: Context) {
  return accountForRequest(c)?.organizationId || "default-org";
}

function planningText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function planningPayload(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  const encoded = JSON.stringify(value);
  if (encoded.length > 12 * 1024 * 1024) return null;
  return value;
}

function planningAttachmentsSafe(payload: Record<string, unknown>) {
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  for (const attachment of attachments) {
    if (!attachment || typeof attachment !== "object") return false;
    const item = attachment as Record<string, unknown>;
    const size = typeof item.size === "number" ? item.size : 0;
    const name = planningText(item.fileName, 240);
    if (!name || size < 0 || size > 3 * 1024 * 1024) return false;
    if (typeof item.dataUrl === "string" && item.dataUrl.length > 4_500_000) return false;
  }
  const image = payload.siteImage;
  if (image && typeof image === "object") {
    const item = image as Record<string, unknown>;
    if (typeof item.dataUrl === "string" && item.dataUrl.length > 5_500_000) return false;
  }
  return true;
}

function planningRecord(row: typeof schema.preIncidentPlans.$inferSelect | typeof schema.planningExercises.$inferSelect | typeof schema.planningMaps.$inferSelect) {
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(row.payload) as Record<string, unknown>; } catch { /* return the envelope even if legacy payload is malformed */ }
  return { ...payload, id: row.id, name: row.name, planType: row.planType, status: row.status, revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function planningRows(collection: PlanningCollection, organizationId: string, query: string) {
  const table = planningTable(collection);
  const rows = getDb().select().from(table).where(eq(table.organizationId, organizationId)).all();
  const normalized = query.toLowerCase();
  return rows.filter((row) => !normalized || `${row.name} ${row.status} ${row.payload}`.toLowerCase().includes(normalized))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(planningRecord);
}

for (const collection of ["plans", "exercises", "maps"] as const) {
  app.get(`/api/planning/${collection}`, (c) => c.json({ [collection]: planningRows(collection, planningOrganization(c), planningText(c.req.query("q"), 120)) }));
  app.post(`/api/planning/${collection}`, async (c) => {
    const payload = planningPayload(await c.req.json().catch(() => null));
    if (!payload || !planningAttachmentsSafe(payload)) return c.json({ error: "Planning payload is invalid or exceeds attachment limits" }, 400);
    const table = planningTable(collection);
    const organizationId = planningOrganization(c);
    const id = planningText(payload.id, 120) || randomUUID();
    const name = planningText(payload.name, 180) || (collection === "plans" ? "Untitled Pre-Plan" : collection === "exercises" ? "Untitled Tabletop Exercise" : "Untitled Planning Map");
    const status = planningText(payload.status, 40) || "Draft";
    const expectedRevision = typeof payload.revision === "number" ? payload.revision : null;
    const existing = getDb().select().from(table).where(eq(table.id, id)).get();
    if (existing && existing.organizationId !== organizationId) return c.json({ error: "Planning record is not available to this organization" }, 404);
    if (existing && expectedRevision !== null && expectedRevision !== existing.revision) return c.json({ error: "Planning record changed by another user", code: "REVISION_CONFLICT", server: planningRecord(existing) }, 409);
    const now = new Date().toISOString();
    const planType = planningText(payload.planType, 120) || (collection === "plans" ? "Facility Pre-Plan" : collection === "exercises" ? "Tabletop Readiness Exercise" : "Planning Map");
    const { revision: _incomingRevision, createdAt: _incomingCreatedAt, updatedAt: _incomingUpdatedAt, ...payloadFields } = payload;
    void _incomingRevision; void _incomingCreatedAt; void _incomingUpdatedAt;
    const recordPayload = { ...payloadFields, id, name, planType, status };
    const revision = (existing?.revision || 0) + 1;
    const ownerUsername = accountForRequest(c)?.username || existing?.ownerUsername || null;
    getDb().insert(table).values({ id, organizationId, ownerUsername, name, planType, status, payload: JSON.stringify(recordPayload), revision, createdAt: existing?.createdAt || now, updatedAt: now })
      .onConflictDoUpdate({ target: table.id, set: { ownerUsername, name, planType, status, payload: JSON.stringify(recordPayload), revision, updatedAt: now } }).run();
    const saved = getDb().select().from(table).where(eq(table.id, id)).get();
    return c.json({ [collection.slice(0, -1)]: saved ? planningRecord(saved) : recordPayload }, existing ? 200 : 201);
  });
}

app.post("/api/planning/plans/:planId/transfer", async (c) => {
  const organizationId = planningOrganization(c);
  const plan = getDb().select().from(schema.preIncidentPlans).where(and(eq(schema.preIncidentPlans.id, c.req.param("planId")), eq(schema.preIncidentPlans.organizationId, organizationId))).get();
  if (!plan) return c.json({ error: "Pre-plan not found" }, 404);
  const body = await c.req.json().catch(() => null) as { incidentId?: unknown } | null;
  const incidentId = typeof body?.incidentId === "string" ? body.incidentId.trim() : "";
  const incident = incidentId ? getDb().select().from(schema.incidents).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId))).get() : undefined;
  if (!incident) return c.json({ error: "Incident is not available to this organization" }, 404);
  let record: Record<string, unknown> = {};
  let planPayload: Record<string, unknown> = {};
  try { record = JSON.parse(incident.report); planPayload = JSON.parse(plan.payload); } catch { return c.json({ error: "Incident or plan record is unreadable" }, 409); }
  const fill = (key: string, value: unknown) => { if (!String(record[key] || "").trim() && String(value || "").trim()) record[key] = String(value).trim(); };
  fill("facilityName", planPayload.facility || planPayload.name);
  fill("address", planPayload.address);
  fill("stagingResources", planPayload.resources);
  const note = `Pre-plan attached: ${planningText(planPayload.name, 180) || plan.name}`;
  if (!String(record.notes || "").includes(note)) record.notes = [record.notes, note].filter(Boolean).join("\n\n");
  record.attachedPreplan = { ...planPayload, attachedAt: new Date().toISOString(), transferredBy: accountForRequest(c)?.username || "local" };
  const revision = incident.revision + 1;
  getDb().update(schema.incidents).set({ report: JSON.stringify(record), revision, updatedAt: new Date().toISOString() }).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId), eq(schema.incidents.revision, incident.revision))).run();
  return c.json({ transferred: true, incidentId, revision, incident: record });
});

// Authorized NPMS references are links and provenance only. EMERGENZ never
// scrapes NPMS/PIMMA or fabricates pipeline geometry; approved GeoJSON/KML is
// stored as an agency attachment through the normal plan limits.
app.get("/api/planning/pipeline-sources", (c) => c.json({ sources: [
  { name: "PHMSA NPMS", url: "https://www.npms.phmsa.dot.gov/", limitation: "Official public reference; operator/GIS access restrictions apply." },
  { name: "NPMS Information for Emergency Responders", url: "https://www.npms.phmsa.dot.gov/InformationForEmergencyResponders.aspx", limitation: "Use authorized responder resources and current operator confirmation." },
  { name: "NPMS Government Official", url: "https://www.npms.phmsa.dot.gov/GovOfficial.aspx", limitation: "PIMMA and GIS data are subject to NPMS terms and access controls." },
] }));

app.get("/api/planning/pipeline-intelligence", (c) => c.json(pipelineIntelligenceContract()));

app.get("/api/monitoring/integrations/readiness", (c) => c.json(honeywellSafetySuiteReadiness({
  // These flags are intentionally opt-in. A future approved deployment can
  // enable an authorized test without changing the default production gate.
  endpointApproved: enabledEnvironment("EMERGENZ_HONEYWELL_ENDPOINT_APPROVED"),
  signingApproved: enabledEnvironment("EMERGENZ_HONEYWELL_SIGNING_APPROVED"),
  liveFeedEnabled: enabledEnvironment("EMERGENZ_HONEYWELL_LIVE_FEED_ENABLED"),
})));

function eligibleJoinableIncident(row: { status: string }, report: Record<string, unknown>) {
  if (row.status !== "Active") return false;
  if (report.closedAt || report.completedAt || report.archivedAt) return false;
  if (report.initialized === false || report.initialized === "false") return false;
  if ([report.training, report.isTraining, report.exercise, report.isExercise].some((value) => value === true || value === "true")) return false;
  const mode = [report.operationalMode, report.mode, report.incidentMode, report.type, report.planType]
    .filter((value) => typeof value === "string").join(" ").toLowerCase();
  if (/training|tabletop|exercise|demo/.test(mode)) return false;
  const incidentName = typeof report.incidentName === "string" ? report.incidentName.trim() : "";
  const address = typeof report.address === "string" ? report.address.trim() : "";
  if (/^(?:new|current|untitled) incident$/i.test(incidentName)) return false;
  return Boolean(incidentName && address);
}

function incidentCommanderAuthorized(account: ReturnType<typeof accountForRequest>, row: { id: string; organizationId: string }, report: Record<string, unknown>, memberships?: Array<{ incidentId: string; username: string; role: string }>) {
  // The access guard is disabled in local development/test mode. In that mode
  // the route remains usable for the local operator; production requires the
  // authenticated account supplied by accessGuard.
  if (!account) return true;
  if (account.role === "owner" || report.createdBy === account.username) return true;
  const member = memberships?.find((item) => item.incidentId === row.id && item.username === account.username)
    || getDb().select().from(schema.incidentMembers).where(and(
      eq(schema.incidentMembers.incidentId, row.id),
      eq(schema.incidentMembers.organizationId, row.organizationId),
      eq(schema.incidentMembers.username, account.username),
    )).get();
  return member?.role === "owner" || member?.role === "creator" || member?.role === "commander";
}

function eligibleWeatherIncident(row: { status: string }, report: Record<string, unknown>) {
  if (row.status !== "Active" || report.initialized === false || report.initialized === "false") return false;
  if ([report.training, report.isTraining, report.exercise, report.isExercise].some((value) => value === true || value === "true")) return false;
  const mode = [report.operationalMode, report.mode, report.incidentMode, report.type, report.planType]
    .filter((value) => typeof value === "string").join(" ").toLowerCase();
  const hasStartedAt = Boolean(String(report.startedAt || "").trim());
  return !/training|tabletop|exercise|demo/.test(mode)
    && (hasStartedAt || report.initialized === true || report.initialized === "true");
}

function weatherBriefDedupeKey(brief: Record<string, unknown>, incidentId: string) {
  const current = brief.currentConditions && typeof brief.currentConditions === "object" ? brief.currentConditions as Record<string, unknown> : {};
  const location = brief.weatherLocation && typeof brief.weatherLocation === "object" ? brief.weatherLocation as Record<string, unknown> : {};
  const basis = {
    incidentId,
    observedAt: brief.observationTime || current.observedAt || "",
    source: current.source || (Array.isArray(brief.sourceSummary) ? brief.sourceSummary[0] : ""),
    lat: location.lat ?? null,
    lon: location.lon ?? null,
    temperatureF: current.temperatureF ?? null,
    humidity: current.humidity ?? null,
    windSpeedMph: current.windSpeedMph ?? null,
    windFromDeg: current.windFromDeg ?? null,
    gustMph: current.gustMph ?? null,
    precipitation: current.precipitation ?? null,
  };
  return createHash("sha256").update(JSON.stringify(basis)).digest("hex");
}

function weatherObservationFromBrief(brief: Record<string, unknown>, submittedBy: Record<string, unknown>, submittedAt: string, dedupeKey: string) {
  const current = brief.currentConditions && typeof brief.currentConditions === "object" ? brief.currentConditions as Record<string, unknown> : {};
  const alerts = Array.isArray(brief.activeAlerts) ? brief.activeAlerts : [];
  const impacts = Array.isArray(brief.operationalImpacts) ? brief.operationalImpacts : [];
  const sourceSummary = Array.isArray(brief.sourceSummary) ? brief.sourceSummary.map(String).filter(Boolean) : [];
  const observationTime = typeof brief.observationTime === "string" && Number.isFinite(Date.parse(brief.observationTime))
    ? brief.observationTime : (typeof current.observedAt === "string" ? current.observedAt : submittedAt);
  return {
    id: String(brief.id || `weather-observation-${dedupeKey}`),
    briefId: String(brief.id || ""),
    dedupeKey,
    observedAt: observationTime,
    submittedAt,
    temperatureF: current.temperatureF ?? null,
    windSpeedMph: current.windSpeedMph ?? null,
    windDirDeg: current.windFromDeg ?? null,
    gustMph: current.gustMph ?? null,
    rh: current.humidity ?? null,
    pressureInHg: current.pressureInHg ?? null,
    precipitationIn: current.precipitation ?? null,
    atmosphericConditions: current.atmosphericConditions || current.conditions || "",
    precipitationConditions: current.precipitationConditions || "",
    visibilityMi: current.visibilityMi ?? null,
    alerts,
    operationalImpacts: impacts,
    source: sourceSummary.join(" / ") || current.source || "Weather source unavailable",
    sourceSummary,
    submittedBy,
  };
}

// Return only the identifying fields needed to request access to another
// active incident in the same agency. Full incident data remains subject to
// the membership filter in GET /api/incidents; this endpoint never grants a
// requester local ownership or an active-incident pointer.
app.get("/api/incidents/joinable", (c) => {
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  const rows = getDb().select().from(schema.incidents)
    .where(eq(schema.incidents.organizationId, organizationId)).all();
  const memberships = account
    ? getDb().select().from(schema.incidentMembers)
      .where(and(eq(schema.incidentMembers.organizationId, organizationId), eq(schema.incidentMembers.username, account.username))).all()
    : [];
  const memberIncidentIds = new Set(memberships.map((member) => member.incidentId));
  const requests = account
    ? getDb().select().from(schema.incidentJoinRequests)
      .where(and(eq(schema.incidentJoinRequests.organizationId, organizationId), eq(schema.incidentJoinRequests.requesterUsername, account.username))).all()
    : [];
  const requestByIncident = new Map(requests.map((request) => [request.incidentId, request]));
  const incidents = rows.flatMap((row) => {
    if (memberIncidentIds.has(row.id)) return [];
    let report: Record<string, unknown>;
    try { report = JSON.parse(row.report) as Record<string, unknown>; } catch { return []; }
    if (!eligibleJoinableIncident(row, report)) return [];
    if (incidentCommanderAuthorized(account, row, report, memberships)) return [];
    const request = requestByIncident.get(row.id);
    return [{
      incidentId: row.id,
      status: row.status,
      incidentName: typeof report.incidentName === "string" ? report.incidentName : "Active agency incident",
      incidentNumber: typeof report.incidentNumber === "string" ? report.incidentNumber : "",
      facilityName: typeof report.facilityName === "string" ? report.facilityName : "",
      address: typeof report.address === "string" ? report.address : "",
      city: typeof report.city === "string" ? report.city : "",
      state: typeof report.state === "string" ? report.state : "",
      startedAt: typeof report.startedAt === "string" ? report.startedAt : row.updatedAt,
      updatedAt: row.updatedAt,
      requestStatus: request?.status || null,
    }];
  });
  return c.json({ incidents });
});

app.post("/api/incidents/:incidentId/join-requests", async (c) => {
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  const incident = getDb().select().from(schema.incidents).where(and(eq(schema.incidents.id, c.req.param("incidentId")), eq(schema.incidents.organizationId, organizationId))).get();
  if (!incident) return c.json({ error: "Incident is not available to this organization" }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  let report: Record<string, unknown> = {};
  try { report = JSON.parse(incident.report) as Record<string, unknown>; } catch { /* the record remains requestable by id only if its metadata is valid */ }
  if (!eligibleJoinableIncident(incident, report)) return c.json({ error: "Incident is not available to this organization" }, 404);
  if (incidentCommanderAuthorized(account, incident, report)) return c.json({ error: "Incident owners and approved commanders do not submit join requests" }, 409);
  const membership = account && getDb().select().from(schema.incidentMembers).where(and(
    eq(schema.incidentMembers.incidentId, incident.id),
    eq(schema.incidentMembers.organizationId, organizationId),
    eq(schema.incidentMembers.username, account.username),
  )).get();
  if (membership) return c.json({ error: "Incident membership is already approved" }, 409);
  const requesterName = planningText(account?.displayName || body?.requesterName || "", 120);
  const incidentName = planningText(report.incidentName || body?.incidentName, 180);
  const address = planningText(report.address || body?.address, 240);
  const incidentNumber = planningText(report.incidentNumber || body?.incidentNumber, 80);
  if (!requesterName || !incidentName || !address) return c.json({ error: "Requester name, incident name, and address are required" }, 400);
  const requesterUsername = account?.username || "local-user";
  const existingRequest = getDb().select().from(schema.incidentJoinRequests).where(and(
    eq(schema.incidentJoinRequests.incidentId, incident.id),
    eq(schema.incidentJoinRequests.organizationId, organizationId),
    eq(schema.incidentJoinRequests.requesterUsername, requesterUsername),
  )).get();
  if (existingRequest && ["pending", "approved"].includes(existingRequest.status)) return c.json({ requestId: existingRequest.id, status: existingRequest.status }, 200);
  const id = randomUUID();
  getDb().insert(schema.incidentJoinRequests).values({ id, incidentId: incident.id, organizationId, requesterUsername, requesterName, incidentName, address, incidentNumber, status: "pending" }).run();
  return c.json({ requestId: id, status: "pending" }, 201);
});

app.get("/api/incidents/:incidentId/join-requests", (c) => {
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  const incident = getDb().select().from(schema.incidents).where(and(eq(schema.incidents.id, c.req.param("incidentId")), eq(schema.incidents.organizationId, organizationId))).get();
  if (!incident) return c.json({ error: "Incident is not available to this organization" }, 404);
  let report: Record<string, unknown> = {};
  try { report = JSON.parse(incident.report) as Record<string, unknown>; } catch { return c.json({ error: "Incident record is unreadable" }, 409); }
  if (!eligibleJoinableIncident(incident, report)) return c.json({ error: "Join requests are available only for a valid active incident" }, 409);
  if (!incidentCommanderAuthorized(account, incident, report)) return c.json({ error: "Incident commander authorization required" }, 403);
  const requests = getDb().select().from(schema.incidentJoinRequests).where(and(eq(schema.incidentJoinRequests.incidentId, c.req.param("incidentId")), eq(schema.incidentJoinRequests.organizationId, organizationId))).all();
  return c.json({ requests });
});

app.post("/api/incidents/:incidentId/join-requests/:requestId/:decision", (c) => {
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  const incident = getDb().select().from(schema.incidents).where(and(eq(schema.incidents.id, c.req.param("incidentId")), eq(schema.incidents.organizationId, organizationId))).get();
  if (!incident) return c.json({ error: "Incident is not available to this organization" }, 404);
  let report: Record<string, unknown> = {};
  try { report = JSON.parse(incident.report) as Record<string, unknown>; } catch { return c.json({ error: "Incident record is unreadable" }, 409); }
  if (!eligibleJoinableIncident(incident, report)) return c.json({ error: "Join requests can be reviewed only for a valid active incident" }, 409);
  if (!incidentCommanderAuthorized(account, incident, report)) return c.json({ error: "Incident commander authorization required" }, 403);
  const decision = c.req.param("decision");
  if (decision !== "approve" && decision !== "deny") return c.json({ error: "Decision must be approve or deny" }, 400);
  const request = getDb().select().from(schema.incidentJoinRequests).where(and(eq(schema.incidentJoinRequests.id, c.req.param("requestId")), eq(schema.incidentJoinRequests.incidentId, c.req.param("incidentId")), eq(schema.incidentJoinRequests.organizationId, organizationId))).get();
  if (!request) return c.json({ error: "Join request not found" }, 404);
  if (request.status !== "pending") return c.json({ error: "Join request already decided" }, 409);
  const now = new Date().toISOString();
  getDb().transaction((tx) => {
    tx.update(schema.incidentJoinRequests).set({ status: decision === "approve" ? "approved" : "denied", reviewedBy: account?.username || "local-owner", reviewedAt: now }).where(eq(schema.incidentJoinRequests.id, request.id)).run();
    if (decision === "approve") tx.insert(schema.incidentMembers).values({ incidentId: request.incidentId, organizationId, username: request.requesterUsername, role: "member" }).onConflictDoNothing().run();
  });
  return c.json({ requestId: request.id, status: decision === "approve" ? "approved" : "denied" });
});

// Resend signs webhook requests with Svix headers. Always verify the raw body
// before parsing it, then persist the event id so retries are harmless.
app.post("/api/webhooks/resend", async (c) => {
  const secret = backendEnvironment("RESEND_WEBHOOK_SECRET");
  if (!secret) return c.json({ error: "Webhook is not configured" }, 503);
  const rawBody = await c.req.text();
  if (rawBody.length > 1_048_576) return c.json({ error: "Webhook is too large" }, 413);
  const eventId = c.req.header("svix-id");
  const timestamp = c.req.header("svix-timestamp");
  const signature = c.req.header("svix-signature");
  if (!eventId || !timestamp || !signature) return c.json({ error: "Missing webhook signature" }, 400);
  let event: Record<string, unknown>;
  try {
    event = new Resend().webhooks.verify({
      payload: rawBody,
      headers: { id: eventId, timestamp, signature },
      webhookSecret: secret,
    }) as unknown as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid webhook signature" }, 400);
  }
  const eventType = typeof event.type === "string" ? event.type : "unknown";
  const data = event.data && typeof event.data === "object" ? event.data as unknown as Record<string, unknown> : {};
  const emailId = typeof data.email_id === "string" ? data.email_id : null;
  const db = getDb();
  db.insert(schema.emailEvents).values({ id: eventId, eventType, emailId, payload: rawBody }).onConflictDoNothing().run();
  const status = webhookStatus(eventType);
  if (status && emailId) {
    db.update(schema.emailDeliveries).set({ status, updatedAt: sql`datetime('now')` }).where(eq(schema.emailDeliveries.resendId, emailId)).run();
  }
  return c.json({ received: true });
});
app.use("/service-worker.js", async (c, next) => { c.header("Cache-Control", "no-cache"); await next(); });
const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDirectory = path.join(serverDirectory, "public");
const publicIndexPath = path.join(publicDirectory, "index.html");
const adminIndexPath = path.join(publicDirectory, "admin.html");
const serveHazardIdWorkspace = async (c: Context) => {
  if (new URL(c.req.url).hostname.toLowerCase().startsWith("admin.")) {
    c.header("Cache-Control", "no-store");
    return c.html(await readFile(adminIndexPath, "utf8"));
  }
  const { build } = await appVersion(publicDirectory);
  c.header("Cache-Control", "no-cache");
  return c.html(stampBuild(await readFile(publicIndexPath, "utf8"), build));
};
const serveAdminWorkspace = async (c: Context) => {
  c.header("Cache-Control", "no-store");
  return c.html(await readFile(adminIndexPath, "utf8"));
};
app.get("/", serveHazardIdWorkspace);
app.get("/index.html", serveHazardIdWorkspace);
app.get("/hazard-id", serveHazardIdWorkspace);
app.get("/chemical-id", serveHazardIdWorkspace);
app.get("/admin", serveAdminWorkspace);
app.get("/admin/", serveAdminWorkspace);
app.get("/admin-login", serveAdminWorkspace);
app.get("/activate", serveHazardIdWorkspace);
app.get("/reset-password", serveHazardIdWorkspace);
app.get("/recover-admin-code", serveHazardIdWorkspace);
// Open tabs poll this to detect a new deploy; never cached.
app.get("/app-version.json", async (c) => {
  c.header("Cache-Control", "no-store");
  return c.json(await appVersion(publicDirectory));
});
app.get("/service-worker.js", async (c) => {
  c.header("Content-Type", "text/javascript; charset=utf-8");
  return c.body(await offlineWorker(publicDirectory));
});
app.use("/*", serveStatic({ root: publicDirectory }));

function backendEnvironment(...names: string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}

function enabledEnvironment(...names: string[]) {
  return /^(1|true|yes|on)$/i.test(backendEnvironment(...names));
}

function radarProviderConfiguration() {
  const configured = backendEnvironment("ENABLE_RAINVIEWER_RADAR", "VITE_ENABLE_RAINVIEWER_RADAR");
  // RainViewer supplies the animated visual frame stack used by the Weather
  // workspace. Keep an explicit environment opt-out for deployments that
  // require the official NOAA fallback only.
  const rainViewerEnabled = configured ? enabledEnvironment("ENABLE_RAINVIEWER_RADAR", "VITE_ENABLE_RAINVIEWER_RADAR") : true;
  return { rainViewerEnabled };
}

const customerRequestAttempts = new Map<string, { count: number; resetAt: number }>();
const customerRequestWindowMs = 15 * 60 * 1000;
const customerRequestMaxAttempts = 5;

function customerRequestAddress(c: Context) {
  return c.req.header("CF-Connecting-IP") || c.req.header("X-Real-IP") || c.req.header("X-Forwarded-For")?.split(",")[0]?.trim() || "unknown";
}

function customerRequestOriginAllowed(c: Context) {
  const origin = c.req.header("Origin");
  if (!origin) return true;
  try {
    const requestOrigin = new URL(origin).origin;
    const allowed = new Set([
      new URL(c.req.url).origin,
      ...backendEnvironment("EMERGENZ_ALLOWED_FORM_ORIGINS").split(",").map((item) => item.trim()).filter(Boolean),
    ]);
    return allowed.has(requestOrigin);
  } catch {
    return false;
  }
}

function customerRequestValue(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const icsFormDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../assets/ics-forms",
);
const icsForms = [
  ["201", "ICS 201 Incident Briefing", "ics-201.pdf"],
  ["202", "ICS 202 Incident Objectives", "ics-202.pdf"],
  ["203", "ICS 203 Organization Assignment List", "ics-203.pdf"],
  ["204", "ICS 204 Assignment List", "ics-204.pdf"],
  ["205", "ICS 205 Communications Plan", "ics-205.pdf"],
  ["205A", "ICS 205A Communications List", "ics-205a.pdf"],
  ["206", "ICS 206 Medical Plan", "ics-206.pdf"],
  ["208", "ICS 208 Safety Message / Plan", "ics-208.pdf"],
  ["208HM", "ICS 208HM Site Safety and Control Plan", "ics-208hm.pdf"],
  ["209", "ICS 209 Incident Status Summary", "ics-209.pdf"],
  ["213RR", "ICS 213RR Resource Request Message", "ics-213rr.pdf"],
  ["214", "ICS 214 Activity Log", "ics-214.pdf"],
  ["215", "ICS 215 Operational Planning Worksheet", "ics-215.pdf"],
  ["215A", "ICS 215A IAP Safety Analysis", "ics-215a.pdf"],
] as const;

const legacyIcsForms = [
  // Retained for existing command-note records, but not presented as an official FEMA form.
  ["NOTES", "Command Notes", "command-notes.pdf"],
] as const;

function getIcsForm(formId: string) {
  return [...icsForms, ...legacyIcsForms].find(([id]) => id.toLowerCase() === formId.toLowerCase());
}

function textValue(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function incidentContainerSummary(incident: Record<string, unknown>, detailed = false) {
  const known = (value: unknown) => {
    const text = textValue(value).trim();
    return /^(unknown(?:\s*\/.*)?|not (?:specified|available)|no current data exists)$/i.test(text) ? '' : text;
  };
  const size = [known(incident.containerSize), incident.containerSize ? incident.containerSizeUnit : '']
    .map(textValue)
    .filter(Boolean)
    .join(" ");
  const pressure = [known(incident.containerPressure), incident.containerPressure !== '' && incident.containerPressure != null ? incident.containerPressureUnit : '']
    .map(textValue)
    .filter(Boolean)
    .join(" ");
  const parts = [
    known(incident.containerType),
    size && `Size ${size}`,
    incident.containerFillLevel && `Fill ${textValue(incident.containerFillLevel)}%`,
    pressure && `Pressure ${pressure}`,
  ];
  if (detailed) {
    parts.push(
      !size && known(incident.containerCapacity)
        ? `Capacity ${known(incident.containerCapacity)}`
        : "",
      known(incident.containerPressureProfile)
        ? `Pressure profile ${known(incident.containerPressureProfile)}`
        : "",
      incident.containerPayloadNotes ? `Payload ${textValue(incident.containerPayloadNotes)}` : "",
      incident.containerModelSource
        ? `Source type ${textValue(incident.containerModelSource)}`
        : "",
      incident.containerCfrReference
        ? `Specification ${textValue(incident.containerCfrReference)}`
        : "",
    );
  }
  return parts.map(textValue).filter(Boolean).join(" · ");
}

function incidentChemicalProfile(incident: Record<string, unknown>) {
  const profile = incident.chemicalProfile;
  return profile && typeof profile === "object" && !Array.isArray(profile)
    ? (profile as Record<string, unknown>)
    : {};
}

function profileSection(profile: Record<string, unknown>, key: string) {
  const section = profile[key];
  return section && typeof section === "object" && !Array.isArray(section)
    ? (section as Record<string, unknown>)
    : {};
}

function profileText(value: unknown, limit = 1400): string {
  const unavailable = /^(not available|not established|n\/a)$/i;
  const values = Array.isArray(value)
    ? value.flatMap((item) => profileText(item, limit)).filter(Boolean)
    : value && typeof value === "object"
      ? Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
          const text = profileText(item, limit);
          return text ? `${key.replace(/([a-z])([A-Z0-9])/g, "$1 $2")}: ${text}` : [];
        })
      : [textValue(value)].filter((text) => text && !unavailable.test(text));
  return values.join("; ").slice(0, limit);
}

function chemicalIdentityForIcs(incident: Record<string, unknown>) {
  const profile = incidentChemicalProfile(incident);
  const header = profileSection(profile, "header");
  return [
    header.name || incident.chemicalName,
    header.cas && `CAS ${profileText(header.cas)}`,
    header.un && `UN/NA ${profileText(header.un)}`,
    header.ergGuide && `ERG ${profileText(header.ergGuide)}`,
    header.idlh && `IDLH ${profileText(header.idlh)}`,
    header.hazard,
  ].map((value) => profileText(value)).filter(Boolean).join(" · ");
}

function chemicalSafetyForIcs(incident: Record<string, unknown>) {
  const profile = incidentChemicalProfile(incident);
  const exposure = profileSection(profile, "exposures");
  const reactivity = profileSection(profile, "reactivity");
  const fire = profileSection(profile, "fire");
  const isolation = profileSection(profile, "isolationErg");
  return [
    chemicalIdentityForIcs(incident),
    profileText(exposure.symptoms) && `Symptoms: ${profileText(exposure.symptoms, 400)}`,
    profileText(reactivity.incompatibilities) && `Incompatibilities: ${profileText(reactivity.incompatibilities, 400)}`,
    profileText(fire.firefightingPrecautions) && `Fire: ${profileText(fire.firefightingPrecautions, 400)}`,
    profileText(isolation.protectiveActionDistance) && `Isolation/PAD: ${profileText(isolation.protectiveActionDistance, 400)}`,
  ].filter(Boolean).join("\n").slice(0, 1800);
}

function protectionLevelForIcs(incident: Record<string, unknown>, profile: Record<string, unknown>) {
  const recommendation = profileSection(profile, "ppeRecommendation");
  const fromProfile = typeof recommendation.displayLabel === "string" ? recommendation.displayLabel.trim() : "";
  if (fromProfile) return fromProfile;
  const summary = incident.ppeSummary && typeof incident.ppeSummary === "object" ? incident.ppeSummary as Record<string, unknown> : {};
  const items = Array.isArray(summary.items) ? summary.items : [];
  const first = items.find((item) => typeof item === "string" && /level\s+[abcd]\b/i.test(item));
  return typeof first === "string" ? first.replace(/^Recommended protection level:\s*/i, "").trim() : "";
}

function chemicalMitigationsForIcs(incident: Record<string, unknown>) {
  const profile = incidentChemicalProfile(incident);
  const header = profileSection(profile, "header");
  const recommendation = profileSection(profile, "ppeRecommendation");
  const exposure = profileSection(profile, "exposures");
  const level = protectionLevelForIcs(incident, profile);
  const scba = recommendation.scbaRequired === true || /\bSCBA\b|\bLevel\s+A\b/i.test(level);
  const ammonia = String(header.cas || incident.casNumber || '') === '7664-41-7'
    && String(header.un || incident.unNumber || '') === '1005'
    && /ammonia/i.test(String(header.name || incident.chemicalName || ''));
  const approvedDecon = textValue(incident.deconPlan || incident.decontaminationPlan).trim();
  // A source product or method list is NOT an approved equipment or decon plan.
  // Never promote cartridge recommendations or unrelated imported decon methods.
  return [
    level ? `Required protection level: ${level}` : 'PPE: Confirm chemical, exposure conditions and protection requirements with Incident Command before entry.',
    scba ? 'Respiratory protection: SCBA as required; do not substitute air-purifying respirators or cartridges.' : 'Respiratory and suit selection: verify task, measured conditions, compatibility and agency respiratory protection requirements.',
    profileText(exposure.idlh || header.idlh) ? `IDLH reference: ${profileText(exposure.idlh || header.idlh)}. Not an entry clearance.` : '',
    'Safety: Confirm zones, monitoring, backup, withdrawal criteria, communications and decon readiness before any authorized task.',
    approvedDecon ? `Recorded decontamination plan (review applicability): ${approvedDecon}` : ammonia
      ? 'Decontamination reference (NIOSH ammonia emergency response card): soap and water for contaminated personnel/PPE as applicable to the approved plan. Distinguish personal decon from source control; do not direct water at the spill or leak. Control contaminated runoff.'
      : 'Decontamination: Confirm an incident-specific personnel, equipment and patient plan with the qualified specialist; verify compatibility and runoff controls. No medium selected automatically.',
    ammonia ? 'Reference: CDC/NIOSH Emergency Response Safety and Health Database — Ammonia, anhydrous (CDC emergency response card 29750013).' : '',
    'Incident Command / Safety Officer review required. Do not interpret this draft as authorization to enter or execute a control task.',
  ].filter(Boolean).join("\n");
}

function guidedAssignmentsForIcs(incident: Record<string, unknown>) {
  const direct = Array.isArray(incident.guidedResponseAssignments)
    ? incident.guidedResponseAssignments
    : Object.entries(
        incident.guidedResponsePhaseState && typeof incident.guidedResponsePhaseState === "object"
          ? incident.guidedResponsePhaseState
          : {},
      ).flatMap(([phaseId, state]) => {
        if (!state || typeof state !== "object" || !Array.isArray((state as Record<string, unknown>).assignments)) return [];
        return ((state as Record<string, unknown>).assignments as unknown[]).map((assignment) => ({
          ...(assignment && typeof assignment === "object" ? assignment : {}),
          phaseId,
        }));
      });
  return direct.filter((assignment): assignment is Record<string, unknown> => (
    Boolean(assignment && typeof assignment === "object" && assignment.status !== "Suggested")
  ));
}

function guidedAssignmentSummary(assignment: Record<string, unknown>) {
  return [
    assignment.phaseId,
    assignment.role,
    assignment.personnel,
    assignment.unit,
    assignment.supervisor,
    assignment.responsibility,
    assignment.status,
    assignment.locationStatus || "Location not set",
  ].map(textValue).filter(Boolean).join(" · ");
}

function guidedAssignmentLocation(assignment: Record<string, unknown>) {
  return textValue(assignment.locationStatus) || "Location not set";
}

function automaticIcsValue(fieldName: string, incident: Record<string, unknown>, formId = "") {
  const recorded = recordedIcsValue(formId, fieldName, incident);
  if (recorded !== undefined) return recorded;
  const normalized = fieldName.toLowerCase().replace(/[^a-z0-9]/g, "");
  const guidedAssignments = guidedAssignmentsForIcs(incident);
  const firstGuidedAssignment = guidedAssignments[0];
  const guidedAssignmentSummaries = guidedAssignments.map(guidedAssignmentSummary).filter(Boolean);
  const profile = incidentChemicalProfile(incident);
  const properties = profileSection(profile, "properties");
  const exposures = profileSection(profile, "exposures");
  const detectors = profileSection(profile, "detectors");
  const medical = profileSection(profile, "medical");
  if (/^(1)?incidentname\d*$/.test(normalized)) return textValue(incident.incidentName);
  if (/^(2)?incidentnumber\d*$/.test(normalized)) return textValue(incident.incidentNumber);
  if (formId === "NOTES") {
    if (normalized === "3datetimeprepared") return formatNoteTimestamp(Date.now(), incident.clientTimeZone || incident.timeZone);
    if (normalized === "5primarymaterialsorhazards") {
      // One line on this sheet: identity only (name, CAS, UN/NA, ERG guide).
      const material = [chemicalIdentityForIcs(incident), incident.quantity].map(textValue).filter(Boolean).join(" · ");
      return material.split(" · ").slice(0, 4).join(" · ");
    }
    if (normalized === "7incidentcommander") return textValue(incident.commanderName);
    if (normalized === "9commandnotes") return commandNotesText(incident);
  }
  if (normalized === "datefrom") return textValue(incident.startDate);
  if (normalized === "timefrom") return textValue(incident.startTime);
  if (normalized === "dateto") return textValue(incident.completedDate);
  if (normalized === "timeto") return textValue(incident.completedTime);
  if (normalized === "incidentobjectives" || normalized.includes("objectives")) return textValue(incident.objectives);
  if (normalized === "commandstructure" || normalized.includes("commandstructure")) return textValue(incident.commandStructure);
  if (normalized === "communications" || normalized.includes("communicationsplan")) return textValue(incident.communications);
  if (normalized === "medicalplan" || normalized.includes("medicalplan")) return textValue(incident.medicalPlan);
  if (normalized === "stagingresources" || normalized.includes("staging") || normalized.includes("resourceassignment")) return textValue(incident.stagingResources);
  if (normalized === "agencyorganizationrow1") return textValue(firstGuidedAssignment?.unit);
  if (normalized === "namerow1") return [
    firstGuidedAssignment?.personnel,
    firstGuidedAssignment?.role,
    firstGuidedAssignment?.responsibility,
  ].map(textValue).filter(Boolean).join(" · ");
  if (normalized === "6workassignments") return guidedAssignmentSummaries.join("\n");
  if (normalized.startsWith("resourceidentifierrow1")) return textValue(firstGuidedAssignment?.unit);
  if (normalized === "leaderrow1") return textValue(firstGuidedAssignment?.personnel);
  if (normalized === "numberofpersonsrow1") return firstGuidedAssignment ? "1" : "";
  if (normalized.startsWith("reportinglocationspecialequipmentandsuppliesremarksnotesinformation")) {
    return [firstGuidedAssignment?.responsibility, firstGuidedAssignment && guidedAssignmentLocation(firstGuidedAssignment)]
      .map(textValue).filter(Boolean).join(" · ");
  }
  if (normalized === "notableactivitiesrow1" || normalized === "notableactivitiesrow12") {
    const history = Array.isArray(incident.guidedResponseAssignmentHistory)
      ? incident.guidedResponseAssignmentHistory
        .map((entry) => entry && typeof entry === "object" ? [
          (entry as Record<string, unknown>).action || "assignment",
          (entry as Record<string, unknown>).phaseId,
          ((entry as Record<string, unknown>).assignment as Record<string, unknown> | undefined)?.personnel,
          ((entry as Record<string, unknown>).assignment as Record<string, unknown> | undefined)?.unit,
          (entry as Record<string, unknown>).changedAt,
          (entry as Record<string, unknown>).changedBy,
        ].map(textValue).filter(Boolean).join(" · ") : "")
        .filter(Boolean)
      : [];
    return [...guidedAssignmentSummaries, ...history].join("\n");
  }
  if (normalized === "6resources1") return guidedAssignmentSummaries.join("\n");
  if (normalized === "workassignment1") return [
    firstGuidedAssignment?.role,
    firstGuidedAssignment?.responsibility,
  ].map(textValue).filter(Boolean).join(" · ");
  if (normalized === "reportinglocation1") return firstGuidedAssignment ? guidedAssignmentLocation(firstGuidedAssignment) : "";
  if (normalized.includes("incidentlocation")) {
    return [incident.facilityName, incident.address, incident.city, incident.state, incident.zip]
      .map(textValue)
      .filter(Boolean)
      .join(", ");
  }
  if (normalized === "weather" || normalized.includes("weatherconcerns")) {
    const latestBrief = incident.latestCommandWeatherBrief && typeof incident.latestCommandWeatherBrief === "object" ? incident.latestCommandWeatherBrief as Record<string, unknown> : {};
    const current = latestBrief.currentConditions && typeof latestBrief.currentConditions === "object" ? latestBrief.currentConditions as Record<string, unknown> : {};
    const alerts = Array.isArray(latestBrief.activeAlerts) ? latestBrief.activeAlerts.map((item) => typeof item === "object" ? (item as Record<string, unknown>).event : item).filter(Boolean).join(", ") : "";
    const impact = Array.isArray(latestBrief.operationalImpacts) ? latestBrief.operationalImpacts.map((item) => typeof item === "object" ? (item as Record<string, unknown>).title : item).filter(Boolean).join(", ") : "";
    return [
      incident.weather,
      incident.windSpeed && `Wind ${textValue(incident.windSpeed)} mph`,
      incident.windDirection,
      current.temperatureF !== undefined && `Temperature ${textValue(current.temperatureF)} °F`,
      current.humidity !== undefined && `RH ${textValue(current.humidity)}%`,
      current.pressureInHg !== undefined && `Pressure ${textValue(current.pressureInHg)} inHg`,
      current.atmosphericConditions || current.conditions,
      alerts && `Alerts: ${alerts}`,
      impact && `Operational impact: ${impact}`,
      latestBrief.sourceSummary && `Source: ${textValue((latestBrief.sourceSummary as unknown[]).join(" / "))}`,
    ]
      .map(textValue)
      .filter(Boolean)
      .join(" · ");
  }
  if (formId === "208HM") {
    const header = profileSection(profile, "header");
    if (normalized === "19materialrow1") return textValue(header.name || incident.chemicalName);
    if (normalized === "containertyperow1") {
      const container = textValue(incident.containerType);
      return container.match(/^MC[- ]?\d{3}(?:\b|$)/i)?.[0] || container;
    }
    if (normalized === "qtyrow1") {
      const quantity = textValue(incident.quantity || incident.amountReleased);
      const unit = textValue(incident.releaseQuantityUnit || incident.quantityUnit);
      return quantity ? [quantity,unit || '(unit not recorded)'].join(' ') : '';
    }
    if (normalized === "phrow1") return profileText(properties.pH || properties.ph);
    if (normalized === "comment") return [
      header.cas || incident.casNumber ? `CAS: ${profileText(header.cas || incident.casNumber)}` : '',
      header.un || incident.unNumber ? `UN/NA: ${profileText(header.un || incident.unNumber)}` : '',
      header.ergGuide || incident.ergGuide ? `ERG guide: ${profileText(header.ergGuide || incident.ergGuide)}` : '',
      header.hazard ? `Hazard class: ${profileText(header.hazard)}` : '',
      incidentContainerSummary(incident,true),
    ].filter(Boolean).join(' | ');
  }
  if (normalized.includes("primarymaterialsorhazards")) {
    return chemicalIdentityForIcs(incident);
  }
  if (normalized.startsWith("5situationsummary")) {
    return [
      incident.notes,
      incident.responsibleParty && `Responsible party: ${textValue(incident.responsibleParty)}`,
      incident.amountReleased && `Reported release: ${textValue(incident.amountReleased)} ${textValue(incident.releaseQuantityUnit)}`,
      incident.amountRemaining && `Remaining: ${textValue(incident.amountRemaining)} ${textValue(incident.releaseQuantityUnit)}`,
      incident.patientCount !== undefined && incident.patientCount !== '' && `Recorded patients: ${textValue(incident.patientCount)}`,
      chemicalSafetyForIcs(incident),
      incidentContainerSummary(incident, true),
      incident.address,
      incident.weather,
    ]
      .map(textValue)
      .filter(Boolean)
      .join(" · ");
  }
  if (normalized.startsWith("3safetymessage")) {
    return chemicalMitigationsForIcs(incident) || chemicalSafetyForIcs(incident);
  }
  if (normalized === "idlhrow1") return profileText(exposures.idlh || incident.idlh);
  if (normalized === "physstaterow1") return profileText(properties.physicalState);
  if (normalized === "fprow1") return profileText(properties.flashPoint);
  if (normalized === "itrow1") return profileText(properties.ignitionTemperature);
  if (normalized === "vprow1") return profileText(properties.vaporPressure);
  if (normalized === "vdrow1") return profileText(properties.vaporDensity);
  if (normalized === "sgrow1") return profileText(properties.specificGravity);
  if (normalized === "lelrow1") return profileText(properties.lelUel).split("/")[0]?.trim() || "";
  if (normalized === "uelrow1") return profileText(properties.lelUel).split("/")[1]?.trim() || "";
  if (normalized === "20lelinstruments") return profileText(detectors.lelMeterRelevance || detectors.items, 700);
  if (normalized === "22toxicityppminstruments") return profileText(detectors.items, 700);
  if (normalized === "specialmedicalemergencyprocedures") {
    return [profileText(medical.firstAid), profileText(medical.treatmentNotes), profileText(medical.antidotes)]
      .filter(Boolean).join("\n").slice(0, 1800);
  }
  if (/^6hazardsrisksrow1$/.test(normalized)) return chemicalSafetyForIcs(incident).split(/\n/).slice(0, 3).join(' ');
  if (/^7mitigationsrow1$/.test(normalized)) return chemicalMitigationsForIcs(incident).split(/\n/).slice(0, 3).join(' ');
  if (normalized === "33emergencyprocedures") {
    return [chemicalSafetyForIcs(incident), chemicalMitigationsForIcs(incident)].filter(Boolean).join("\n").slice(0, 1800);
  }
  return "";
}

async function loadIcsPdf(formId: string) {
  const definition = getIcsForm(formId);
  if (!definition) return null;
  const pdf = await createIcsTemplate(definition[0], definition[1], await readFile(path.join(icsFormDirectory, definition[2])));
  return { definition, pdf };
}

// ─── Manifest ───────────────────────────────────────────────────────────
app.get("/api/manifest", async (c) => {
  const db = getDb();
  const rows = await db.select().from(schema.dataSources);
  const version = new Date().toISOString().slice(0, 10);
  return c.json({
    version,
    generatedAt: new Date().toISOString(),
    chemicalLibrary: referenceLibrarySummary(),
    sources: Object.fromEntries(
      rows.map((r) => [
        r.key,
        { edition: r.edition, license: r.license, recordCount: r.recordCount },
      ]),
    ),
  });
});

// ─── Chemicals ──────────────────────────────────────────────────────────
app.get("/api/hazards/search", (c) => {
  const lane = c.req.query("lane") as HazardIdLane | undefined;
  const query = c.req.query("q") ?? "";
  if (lane !== "CBRNE_CWA" && lane !== "RADIOLOGICAL") {
    return c.json({ error: "lane must be CBRNE_CWA or RADIOLOGICAL", results: [] }, 400);
  }
  const results = searchStarterHazards(lane, query);
  // Unknown / white-powder protocol (ERG 111 + FBI-DHS-CDC guidance) is
  // offered first in the CBRNE lane for unknown-material searches.
  if (lane === "CBRNE_CWA" && matchesUnknownSubstanceQuery(query)) results.unshift(unknownSubstanceSearchResult(lane));
  return c.json({ lane, results });
});

app.get("/api/hazards/:lane/:id/profile", (c) => {
  const lane = c.req.param("lane") as HazardIdLane;
  if (lane !== "CBRNE_CWA" && lane !== "RADIOLOGICAL") {
    return c.json({ error: "Chemical profiles use the existing Chemical Companion endpoint" }, 400);
  }
  if (lane === "CBRNE_CWA" && c.req.param("id") === UNKNOWN_SUBSTANCE_ID) return c.json(unknownSubstanceProfile());
  const profile = starterHazardProfile(lane, c.req.param("id"));
  return profile ? c.json(profile) : c.json({ error: "not found" }, 404);
});

// Source-specific read-only browse endpoints preserve the legacy application API
// and never turn a raw source record into an operational master chemical.
function referencePage(c: Context) {
  const offset = Number(c.req.query("offset") ?? 0);
  const limit = Number(c.req.query("limit") ?? 50);
  return Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(limit) && limit >= 1 && limit <= 500
    ? { offset, limit } : null;
}

app.get("/api/chemicals/library", (c) => c.json(referenceLibrarySummary()));

app.get("/api/chemicals/catalog", (c) => {
  const page = referencePage(c);
  if (!page) return c.json({ error: "Invalid catalogue pagination" }, 400);
  return c.json(listCompanionCatalog(c.req.query("q") ?? "", page.offset, page.limit));
});

app.get("/api/cameo/reference", (c) => {
  const page = referencePage(c);
  if (!page) return c.json({ error: "Invalid reference pagination" }, 400);
  return c.json(listOfficialCameo(c.req.query("q") ?? "", page.offset, page.limit));
});

app.get("/api/cameo/reference/:id", (c) => {
  const profile = officialCameoProfile(c.req.param("id"));
  return profile ? c.json(profile) : c.json({ error: "CAMEO reference record not found" }, 404);
});

app.get("/api/niosh/reference", (c) => {
  const page = referencePage(c);
  if (!page) return c.json({ error: "Invalid reference pagination" }, 400);
  return c.json(listOfficialNiosh(c.req.query("q") ?? "", page.offset, page.limit));
});

app.get("/api/niosh/reference/:id", (c) => {
  const profile = officialNioshProfile(c.req.param("id"));
  return profile ? c.json(profile) : c.json({ error: "NIOSH reference record not found" }, 404);
});

app.get("/api/chemicals", async (c) => {
  const db = getDb();
  const q = c.req.query("q");
  const hazClass = c.req.query("class");
  const rows = await db.select().from(schema.chemicals);
  const filtered = rows.filter((r) => {
    const hazardClass = JSON.parse(r.hazardClass as unknown as string) as string[];
    if (hazClass && !hazardClass.includes(hazClass)) return false;
    if (!q) return true;
    const n = q.toLowerCase();
    const synonyms = JSON.parse(r.synonyms as unknown as string) as string[];
    const unList = (r.un ? (JSON.parse(r.un as unknown as string) as string[] | null) : null) ?? [];
    const casList =
      (r.cas ? (JSON.parse(r.cas as unknown as string) as string[] | null) : null) ?? [];
    return (
      r.name.toLowerCase().includes(n) ||
      synonyms.some((s) => s.toLowerCase().includes(n)) ||
      unList.some((u) => u.includes(q)) ||
      casList.some((u) => u.includes(q))
    );
  });
  return c.json({ chemicals: filtered, source: "CAMEO-derived application subset", masterCatalogue: "/api/chemicals/catalog", libraryCoverage: "/api/chemicals/library" });
});

app.get("/api/chemicals/search", async (c) => {
  const q = c.req.query("q");
  if (!q) return c.json({ chemicals: [] });
  return c.json({ chemicals: searchCompanionChemicals(q) });
});

app.get("/api/chemicals/:id/profile", async (c) => {
  c.header("Cache-Control", "no-store");
  const id = c.req.param("id");
  if (!/^\d+$/.test(id)) return c.json({ error: "ChemicalID must be a positive integer" }, 400);
  const profile = queryChemicalProfile(id);
  if (!profile) return c.json({ error: "not found" }, 404);
  const ergTable1 = ERG_TABLE_1.find((entry) =>
    entry.un === profile.header.un
    && entry.guide.replace(/P$/i, "") === profile.header.ergGuide.replace(/P$/i, ""),
  );
  const ergTable2 = ergTable1 ? getErgAdditionalTables(ergTable1) : [];
  const ergTable3 = getErgContainerDistances(profile.header.un);
  const reviewedLinks = reviewedSourceLinksForMaster(Number(id)).map((link) => ({
    ...link,
    sourceVersion: link.sourceName === "ERG" ? "2024 repository dataset" : "Reviewed local source link",
  }));
  const nioshLink = profile.niosh?.status === NIOSH_IDENTITY_STATUS.VERIFIED_NIOSH
    && profile.niosh.sourceRecordId
    ? {
      sourceName: "NIOSH",
      sourceRecordId: profile.niosh.sourceRecordId,
      sourceIdentifierType: "CAS",
      sourceIdentifierValue: profile.niosh.sourceCas,
      matchBasis: "Canonical CAS number",
      reviewStatus: "verified",
      sourceVersion: "Bundled NIOSH Pocket Guide-derived dataset (Lucas et al., 2024)",
    }
    : null;
  const sourceLinks: Array<Record<string, unknown>> = [
    ...reviewedLinks,
    ...(nioshLink ? [nioshLink] : []),
  ];
  const canonicalCameoUrl = typeof profile.sourceUrl === "string" && /^https:\/\/cameochemicals\.noaa\.gov\/chemical\/[^/]+$/i.test(profile.sourceUrl)
    ? profile.sourceUrl
    : "";
  if (canonicalCameoUrl && !sourceLinks.some((link) => link.sourceName === "CAMEO Chemicals")) {
    sourceLinks.push({
      sourceName: "CAMEO Chemicals",
      sourceRecordId: canonicalCameoUrl.match(/\/chemical\/([^/]+)$/i)?.[1] || "canonical-profile-link",
      sourceIdentifierType: "CAMEO chemical ID",
      sourceIdentifierValue: canonicalCameoUrl.match(/\/chemical\/([^/]+)$/i)?.[1] || null,
      matchBasis: "Canonical CAMEO URL retained by the selected Chemical Companion profile",
      reviewStatus: "verified",
      sourceVersion: "Canonical linked CAMEO profile; edition/date not retained",
      sourceUrl: canonicalCameoUrl,
    });
  }
  if (!sourceLinks.some((link) => link.sourceName === "ERG")) {
    sourceLinks.push({
      sourceName: "ERG",
      sourceRecordId: profile.header.un || null,
      sourceIdentifierType: "UN/NA",
      sourceIdentifierValue: profile.header.un || null,
      matchBasis: "Chemical Companion master record fields",
      reviewStatus: ergTable1 ? "source-displayed" : "needs review",
      sourceVersion: "2024 repository dataset",
    });
  }
  return c.json({
    id,
    selectedChemicalId: Number(id),
    masterRecord: {
      sourceName: "Chemical Companion",
      sourceRecordId: id,
      sourceStatus: "Imported Source",
      reviewStatus: "master-record",
    },
    sourceLinks,
    medicalSources: medicalSourcesForChemical({
      name: profile.header.name,
      cas: profile.header.cas,
      un: profile.header.un,
    }),
    ...profile,
    isolationErg: {
      ...profile.isolationErg,
      ergTable1: ergTable1 ? [ergTable1] : [],
      ergTable2,
      ergTable3,
    },
  });
});

app.get("/api/chemicals/:id", async (c) => {
  const id = c.req.param("id");
  const profile = queryChemicalProfile(id);
  if (profile) {
    return c.json({
      id,
      selectedChemicalId: Number(id),
      ChemicalID: Number(id),
      ChemicalName: profile.header.name,
      name: profile.header.name,
      cas: profile.header.cas,
      un: profile.header.un,
      ergGuide: profile.header.ergGuide,
      hazardClass: [profile.header.hazard],
    });
  }

  const db = getDb();
  const rows = await db.select().from(schema.chemicals).where(eq(schema.chemicals.id, id));
  if (rows.length === 0) return c.json({ error: "not found" }, 404);
  return c.json(rows[0]);
});

// ─── NPG ────────────────────────────────────────────────────────────────
app.get("/api/npg", async (c) => {
  const db = getDb();
  const rawLimit = c.req.query("limit");
  const rawOffset = c.req.query("offset");
  const limit = rawLimit == null ? 100 : Number(rawLimit);
  const offset = rawOffset == null ? 0 : Number(rawOffset);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    return c.json({ error: "limit must be an integer from 1 to 500" }, 400);
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return c.json({ error: "offset must be a non-negative integer" }, 400);
  }

  const [{ total }] = await db.select({ total: sql<number>`count(*)` }).from(schema.npgRecords);
  const records = await db.select().from(schema.npgRecords)
    .orderBy(asc(schema.npgRecords.id))
    .limit(limit)
    .offset(offset);
  return c.json({
    records,
    total,
    count: records.length,
    offset,
    limit,
    hasMore: offset + records.length < total,
  });
});

app.get("/api/npg/:id", async (c) => {
  const id = c.req.param("id");
  if (/^\d+$/.test(id)) return c.json({ error: "NPG source record IDs are separate from Chemical Companion IDs" }, 404);
  const db = getDb();
  const rows = await db.select().from(schema.npgRecords).where(eq(schema.npgRecords.id, id));
  if (rows.length === 0) return c.json({ error: "not found" }, 404);
  return c.json(rows[0]);
});

// ─── ERG ────────────────────────────────────────────────────────────────
app.get("/api/erg", async (c) => {
  const db = getDb();
  const rows = await db.select().from(schema.ergTable1);
  return c.json({ entries: rows });
});

app.get("/api/erg/:un", async (c) => {
  const db = getDb();
  const un = c.req.param("un");
  const rows = await db.select().from(schema.ergTable1).where(eq(schema.ergTable1.un, un));
  const guide = c.req.query("guide")?.replace(/P$/i, "");
  const row = guide ? rows.find((entry) => entry.guide.replace(/P$/i, "") === guide) : rows[0];
  if (!row) return c.json({ error: "not found" }, 404);
  return c.json({ ...row, additionalTables: getErgAdditionalTables({
    ...row,
    smallProtectiveDayMi: Number(row.smallProtectiveDayMi),
    largeProtectiveDayMi: Number(row.largeProtectiveDayMi),
    smallProtectiveNightMi: Number(row.smallProtectiveNightMi),
    largeProtectiveNightMi: Number(row.largeProtectiveNightMi),
    isWaterReactive: Boolean(row.isWaterReactive),
    tih: Boolean(row.tih),
    waterReactiveName: row.waterReactiveName || undefined,
  }), containerSpecificDistances: getErgContainerDistances(row.un) });
});

// ─── Thresholds ─────────────────────────────────────────────────────────
app.get("/api/thresholds", async (c) => {
  const db = getDb();
  const chemicalId = c.req.query("chemicalId");
  const rows = chemicalId
    ? await db.select().from(schema.thresholds).where(eq(schema.thresholds.chemicalId, chemicalId))
    : await db.select().from(schema.thresholds);
  return c.json({ thresholds: rows });
});

// ─── Plume model ────────────────────────────────────────────────────────
app.get("/api/plume/availability", async (c) => {
  const masterChemicalId = c.req.query("chemicalId")?.trim() || "";
  const companionProfile = /^\d+$/.test(masterChemicalId)
    ? queryChemicalProfile(masterChemicalId)
    : null;
  const companionCas = companionProfile?.header.cas?.trim() || "";
  if (!companionProfile || !companionCas) {
    return c.json({
      error: "Chemical-specific plume guidance requires a verified Chemical Companion master link and CAS number.",
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
    }, 422);
  }
  const requestedUn = String(c.req.query("unNumber") || "").replace(/^(?:UN|NA)\s*/i, "").trim();
  if (requestedUn && !normalizedTransportList(companionProfile.header.un).includes(requestedUn)) {
    return c.json({
      mode: "no-distance-data",
      error: `The selected UN/NA ${requestedUn} does not match the verified Chemical Companion master form; unresolved transport forms cannot drive chemical-specific plume guidance.`,
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
      endpointStatus: "The selected transport form is not linked to this verified master profile.",
    });
  }

  const db = getDb();
  const chemicalRows = await db.select().from(schema.chemicals);
  const canonicalChemical = resolveCanonicalChemical(
    chemicalRows,
    companionCas,
    companionProfile.header.un?.trim() || "",
  );
  if (!canonicalChemical) {
    return c.json({
      error: "Chemical Companion record has no verified canonical chemical/CAS link for plume modeling.",
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
    }, 422);
  }

  const requestedDurationValue = Number(c.req.query("endpointDurationMinutes"));
  const requestedDuration = ([10, 30, 60, 240, 480] as const)
    .find((duration) => duration === requestedDurationValue) ?? 60;
  const canonicalUns = parsedStringList(canonicalChemical.un);
  const ergRows = (await Promise.all(canonicalUns.map((un) =>
    db.select().from(schema.ergTable1).where(eq(schema.ergTable1.un, un))))).flat();
  const canonicalGuide = String(canonicalChemical.ergGuide || "").replace(/P$/i, "");
  const ergRow = ergRows.find((row) => row.guide.replace(/P$/i, "") === canonicalGuide)
    ?? ergRows[0];
  const endpoint = selectVerifiedAeglEndpoint(canonicalChemical.id, companionCas, requestedDuration, masterChemicalId);
  const ergOnly = c.req.query("ergOnly") === "true";
  if (endpoint && !ergOnly) {
    const sources = parsedSourceNames(canonicalChemical.sources);
    return c.json({
      mode: "aegl-plume",
      display: "AEGL / LOC Plume Model",
      modelMode: planningModelMode,
      modelModeLabel: plumeModelModeLabel(planningModelMode),
      endpointStatus: "Source-backed AEGL / LOC endpoint available; complete release and weather inputs are required.",
      masterChemicalId,
      chemicalIdentity: {
        chemicalName: companionProfile.header.name,
        casNumber: companionCas,
        sourceStatus: "Verified Chemical Companion Master Record",
      },
      endpoint,
      ergAvailability: ergRow ? { status: "Found", un: ergRow.un, guide: ergRow.guide } : { status: "Missing" },
      sourceLinks: {
        chemicalCompanion: { status: "Verified", recordId: masterChemicalId },
        aegl: { status: "Verified", source: endpoint.endpointSource, sourceUrl: endpoint.sourceUrlOrCitationKey },
        cameo: { status: sources.some((source) => /CAMEO/i.test(source)) ? "Verified" : "Missing", sourceUrl: canonicalChemical.sdsUrl },
        erg: ergRow ? { status: "Verified", un: ergRow.un, guide: ergRow.guide } : { status: "Missing" },
      },
    });
  }

  {
    const spillSize = c.req.query("ergSpillSize") === "small" ? "small" : "large";
    const period = c.req.query("ergPeriod") === "day" ? "day" : "night";
    const ergOverlay = resolveErgOverlayDistance({
      ergRows,
      canonicalUns,
      guide: canonicalGuide,
      spillSize,
      period,
    });
    if (ergOverlay) {
      return c.json({
        mode: "erg-protective-action",
        display: "ERG Initial Isolation / Protective Action Overlay",
        modelMode: ergModelMode,
        modelModeLabel: plumeModelModeLabel(ergModelMode),
        endpointStatus: "AEGL / LOC unavailable; using bundled ERG distances that require current-PHMSA verification.",
        plumeStatus: "ERG Protective Action Guide",
        modelStatus: "Not a modeled plume",
        validationStatus: "Bundled ERG 2024 data — row-level source reconciliation required",
        masterChemicalId,
        chemicalIdentity: {
          chemicalName: companionProfile.header.name,
          casNumber: companionCas,
          sourceStatus: "Verified Chemical Companion Master Record",
        },
        ergOverlay,
      });
    }
  }

  return c.json({
    mode: "no-distance-data",
    error: "No Current Data Exists. Establish isolation using agency SOPs, field observations, monitoring, and Incident Command.",
    display: "No Current Data Exists",
    modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
    modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
    endpointStatus: "No approved AEGL / LOC or ERG distance data is available.",
  });
});

// Lower explosive limit as a volume fraction, read from the Chemical Companion
// "LEL / UEL" display value (e.g. "2.1 % / 10.8 %"). Null when not published.
function lowerExplosiveFraction(lelUel: unknown): number | null {
  const match = String(lelUel ?? "").match(/^\s*([\d.]+)\s*%/);
  const percent = match ? Number(match[1]) : NaN;
  return Number.isFinite(percent) && percent > 0 && percent < 100 ? percent / 100 : null;
}

function denseGasLevelsFor(lelUel: unknown): DenseGasLevel[] {
  const levels: DenseGasLevel[] = [];
  const lel = lowerExplosiveFraction(lelUel);
  if (lel) {
    levels.push({ id: "lel", label: `LEL ${(lel * 100).toFixed(1)}%`, volumeFraction: lel });
    levels.push({ id: "half-lel", label: `50% LEL ${(lel * 50).toFixed(2)}%`, volumeFraction: lel / 2 });
  }
  levels.push({ id: "one-percent", label: "1% (10,000 ppm)", volumeFraction: 0.01 });
  levels.push({ id: "dense-limit", label: "0.2% (2,000 ppm) dense-gas limit", volumeFraction: 0.002 });
  const seen = new Set<number>();
  return levels.filter((level) => (seen.has(level.volumeFraction) ? false : (seen.add(level.volumeFraction), true)));
}

app.post("/api/plume/release-rate", async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ ok: false, error: "invalid request" }, 400);
  const chemicalId = String(body.chemicalId ?? "");
  const profile = /^\d+$/.test(chemicalId) ? queryChemicalProfile(chemicalId) : null;
  if (!profile) {
    return c.json({ ok: false, error: "A verified Chemical Companion master profile is required before calculating a release rate." }, 422);
  }
  const workflowCapabilities = resolvePlumeWorkflowCapabilities(profile);
  if (workflowCapabilities.primaryPhase === "unknown") {
    return c.json({ ok: false, error: "The selected chemical has no verified physical state; source-term calculation is blocked." }, 422);
  }
  if (workflowCapabilities.mixtureOrSolutionDetected) {
    return c.json({ ok: false, error: "Mixtures and aqueous solutions require a reviewed composition-specific source-term method; release-rate calculation is blocked." }, 422);
  }
  const requestedPhase = body.phase === "liquid" || body.phase === "two-phase" ? body.phase : body.phase === "gas" ? "gas" : null;
  if (!requestedPhase) return c.json({ ok: false, error: "Select a verified gas, liquid, or two-phase release condition." }, 422);
  const phaseAllowed = requestedPhase === "gas"
    ? workflowCapabilities.hasGasState || (workflowCapabilities.hasLiquidState && workflowCapabilities.airbornePropertiesVerified)
    : requestedPhase === "liquid"
      ? workflowCapabilities.hasLiquidState
      : workflowCapabilities.hasLiquidState && workflowCapabilities.airbornePropertiesVerified;
  if (!phaseAllowed) {
    return c.json({ ok: false, error: `The verified physical state ${workflowCapabilities.physicalState} does not support a ${requestedPhase} source-term calculation.` }, 422);
  }
  const profileMolecularWeight = workflowCapabilities.molecularWeightGmol;
  const requestedMolecularWeight = numericValue(body.molecularWeight);
  if (requestedMolecularWeight !== null && profileMolecularWeight !== null && Math.abs(requestedMolecularWeight - profileMolecularWeight) > Math.max(0.01, profileMolecularWeight * 0.001)) {
    return c.json({ ok: false, error: "Molecular weight must match the verified Chemical Companion master property." }, 422);
  }
  const molecularWeight = profileMolecularWeight;
  const liquidDensityGcm3 = workflowCapabilities.liquidDensityGcm3;
  const requestedDensity = numericValue(body.liquidDensityGcm3);
  if (requestedDensity !== null && liquidDensityGcm3 !== null && Math.abs(requestedDensity - liquidDensityGcm3) > Math.max(0.001, liquidDensityGcm3 * 0.001)) {
    return c.json({ ok: false, error: "Liquid density must match the verified Chemical Companion master property." }, 422);
  }
  if (requestedPhase === "liquid" && liquidDensityGcm3 === null) {
    return c.json({ ok: false, error: "Verified liquid density is required for a liquid source-term calculation." }, 422);
  }
  if (requestedPhase === "two-phase" && liquidDensityGcm3 === null) {
    return c.json({ ok: false, error: "Verified liquid density is required for a two-phase source-term calculation." }, 422);
  }
  if ((requestedPhase === "liquid" || requestedPhase === "two-phase") && workflowCapabilities.liquidDensityBasis === "verified range midpoint") {
    return c.json({ ok: false, error: "A single verified liquid density is required for liquid or two-phase source-term calculations; the published density range may only support inventory display." }, 422);
  }
  if (requestedPhase === "gas" && molecularWeight === null) {
    return c.json({ ok: false, error: "Verified molecular weight is required for a gas source-term calculation." }, 422);
  }
  const phase: ReleasePhase = requestedPhase;
  const releaseRateMode: ReleaseRateMode = body.releaseRateMode === "variable" ? "variable" : "fixed";
  const shared = {
    phase,
    holeDiameterIn: Number(body.holeDiameterIn),
    tankPressurePsig: Number(body.tankPressurePsig),
    tankTempF: numericValue(body.tankTempF) ?? undefined,
    molecularWeight: molecularWeight ?? undefined,
    heatCapacityRatio: numericValue(body.heatCapacityRatio) ?? undefined,
    liquidDensityGcm3: liquidDensityGcm3 ?? undefined,
    liquidHeadFt: numericValue(body.liquidHeadFt) ?? undefined,
    dischargeCoefficient: numericValue(body.dischargeCoefficient) ?? undefined,
    availableQuantityLb: numericValue(body.availableQuantityLb) ?? undefined,
    latentHeatJPerKg: numericValue(body.latentHeatJPerKg) ?? undefined,
    vaporSpecificVolumeM3PerKg: numericValue(body.vaporSpecificVolumeM3PerKg) ?? undefined,
    liquidSpecificVolumeM3PerKg: numericValue(body.liquidSpecificVolumeM3PerKg)
      ?? (liquidDensityGcm3 ? 1 / (liquidDensityGcm3 * 1000) : undefined),
    heatCapacityJPerKgK: numericValue(body.heatCapacityJPerKgK) ?? undefined,
    pipeLengthM: numericValue(body.pipeLengthM) ?? undefined,
    quality: numericValue(body.quality) ?? undefined,
  };
  const result = releaseRateMode === "variable"
    ? simulateTankDischarge({
      ...shared,
      releaseRateMode,
      availableQuantityKg: numericValue(body.availableQuantityKg) ?? undefined,
      tankVolumeM3: numericValue(body.tankVolumeM3) ?? undefined,
      tankCrossSectionM2: numericValue(body.tankCrossSectionM2) ?? undefined,
      timeStepSec: numericValue(body.timeStepSec) ?? undefined,
      maxDurationSec: numericValue(body.maxDurationSec) ?? undefined,
    })
    : calculateReleaseRate(shared);
  return c.json({
    ...result,
    chemical: profile ? { id: chemicalId, name: profile.header.name } : null,
    propertiesUsed: {
      molecularWeight: phase === "gas" || phase === "two-phase" ? molecularWeight : null,
      liquidDensityGcm3: phase === "liquid" || phase === "two-phase" ? liquidDensityGcm3 : null,
      source: "Chemical Companion master record (unchanged)",
      physicalState: workflowCapabilities.physicalState,
    },
    liquidFlowRate: (phase === "liquid" || phase === "two-phase") && result.ok && liquidDensityGcm3
      ? (() => {
        const liquidMassRate = "liquidRateKgPerSec" in result
          ? result.liquidRateKgPerSec
          : "kgPerSec" in result
            ? result.kgPerSec
            : "initialRateKgPerSec" in result
              ? result.initialRateKgPerSec
              : null;
        return !liquidMassRate ? null : {
        litersPerSec: liquidMassRate / liquidDensityGcm3,
        litersPerMin: (liquidMassRate / liquidDensityGcm3) * 60,
        usGallonsPerMin: (liquidMassRate / liquidDensityGcm3) * 60 / 3.785411784,
        basis: "Liquid mass flow divided by verified liquid density; not an airborne vapor release rate.",
        };
      })()
      : null,
    modelStatus: "Planning Estimate",
    validationStatus: "Not independently validated",
    references: RELEASE_RATE_REFERENCES,
  }, result.ok ? 200 : 422);
});

app.post("/api/plume/run", async (c) => {
  const db = getDb();
  const body = await c.req.json().catch(() => null);
  // ALOHA 4.2.1: stability class from 10 m wind, location, time and cloud cover.
  let stabilityDetermination: StabilityDetermination | null = null;
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const autoRequested = record.stabilityMode === "auto" || record.stabilityClass === "auto";
    if (autoRequested) {
      const lat = Number(record.lat);
      const lng = Number(record.lng);
      const wind = Number(record.windSpeedMps);
      const observed = typeof record.weatherObservationTime === "string" && Number.isFinite(Date.parse(record.weatherObservationTime))
        ? new Date(record.weatherObservationTime)
        : new Date();
      if (Number.isFinite(lat) && Number.isFinite(lng) && Number.isFinite(wind) && wind > 0) {
        const cloud = record.cloudCoverPct === null || record.cloudCoverPct === undefined || record.cloudCoverPct === ""
          ? null
          : Number(record.cloudCoverPct);
        stabilityDetermination = alohaStabilityClass({
          windSpeed10mMps: wind,
          latDeg: lat,
          lonDeg: lng,
          observationTime: observed,
          cloudCoverPct: Number.isFinite(cloud as number) ? cloud : null,
        });
        record.stabilityClass = stabilityDetermination.stabilityClass;
      } else if (record.stabilityClass === "auto") {
        record.stabilityClass = undefined;
      }
    }
  }
  const parsed = PlumeInputs.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid plume inputs", issues: parsed.error.issues, ...plumeBlockedFields() }, 400);
  }
  const bodyRecord = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const validatedModeRequested = bodyRecord.modelMode === "validated-operational"
    || bodyRecord.validated === true
    || bodyRecord.validationStatus === "Independently validated";
  if (validatedModeRequested) {
    return c.json({
      error: "Cannot mark plume output as independently validated. Published comparison cases, formula documentation, validation tolerances, and limitations are required.",
      display: "No Current Data Exists",
      ...plumeBlockedFields(),
    }, 400);
  }
  if (Object.hasOwn(bodyRecord, "calculationEvidence")) {
    return c.json({
      error: "Calculation evidence is server-controlled and cannot be supplied by a client.",
      ...plumeBlockedFields(),
    }, 400);
  }
  const inputs = parsed.data;

  // A numeric Chemical Companion master ID is required. Transportation-only
  // identifiers and canonical slugs cannot independently establish identity.
  const masterChemicalId = inputs.chemicalId;
  const companionProfile = /^\d+$/.test(masterChemicalId)
    ? queryChemicalProfile(masterChemicalId)
    : null;
  const companionCas = companionProfile?.header.cas?.trim() || "";
  const workflowCapabilities = resolvePlumeWorkflowCapabilities(companionProfile || {});
  if (!companionProfile || !companionCas) {
    return c.json({
      error: "Chemical-specific plume guidance requires a verified Chemical Companion master link and CAS number.",
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
      confidenceLevel: "Insufficient Data",
      plumeStatus: determinePlumeStatus({ hasChemicalLink: false, hasAeglEndpoint: false, hasWeather: true, hasReleaseInputs: true }),
    }, 422);
  }
  const requestedUn = String(bodyRecord.unNumber || "").replace(/^(?:UN|NA)\s*/i, "").trim();
  if (requestedUn && !normalizedTransportList(companionProfile.header.un).includes(requestedUn)) {
    return c.json({
      error: `The selected UN/NA ${requestedUn} does not match the verified Chemical Companion master form; unresolved transport forms cannot drive chemical-specific plume guidance.`,
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
      confidenceLevel: "Insufficient Data",
      plumeStatus: determinePlumeStatus({ hasChemicalLink: false, hasAeglEndpoint: false, hasWeather: true, hasReleaseInputs: true }),
    }, 422);
  }

  const chemicalRows = await db.select().from(schema.chemicals);
  const canonicalChemical = resolveCanonicalChemical(
    chemicalRows,
    companionCas,
    companionProfile.header.un?.trim() || "",
  );
  if (!canonicalChemical) {
    return c.json({
      error: "Chemical Companion record has no verified canonical chemical/CAS link for plume modeling.",
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
      confidenceLevel: "Insufficient Data",
      plumeStatus: determinePlumeStatus({ hasChemicalLink: false, hasAeglEndpoint: false, hasWeather: true, hasReleaseInputs: true }),
    }, 422);
  }

  const endpoint = selectVerifiedAeglEndpoint(
    canonicalChemical.id,
    companionCas,
    inputs.endpointDurationMinutes ?? 60,
    masterChemicalId,
  );
  if (!endpoint) {
    const canonicalUns = (() => {
      try {
        return JSON.parse(String(canonicalChemical.un || "[]")) as string[];
      } catch {
        return [];
      }
    })();
    const ergRows = (await Promise.all(canonicalUns.map((un) =>
      db.select().from(schema.ergTable1).where(eq(schema.ergTable1.un, un))))).flat();
    const canonicalGuide = String(canonicalChemical.ergGuide || "").replace(/P$/i, "");
    const spillSize = bodyRecord.ergSpillSize === "small" ? "small" : "large";
    const period = bodyRecord.ergPeriod === "day" ? "day" : "night";
    const ergOverlay = resolveErgOverlayDistance({
      ergRows,
      canonicalUns,
      guide: canonicalGuide,
      spillSize,
      period,
    });
    if (ergOverlay) {
        return c.json({
          id: `erg-overlay-${masterChemicalId}-${Date.now()}`,
          generatedAt: new Date().toISOString(),
          mode: "erg-protective-action",
          display: "ERG Initial Isolation / Protective Action Overlay",
          modelMode: ergModelMode,
          modelModeLabel: plumeModelModeLabel(ergModelMode),
          confidenceLevel: "ERG Protective Action Guide",
          endpointStatus: "AEGL / LOC unavailable; using bundled ERG distances that require current-PHMSA verification.",
          plumeStatus: "ERG Protective Action Guide",
          modelStatus: "Not a modeled plume",
          validationStatus: "Bundled ERG 2024 data — row-level source reconciliation required",
          masterChemicalId,
          releaseScenario: "ERG source-distance lookup; no dispersion source term calculated",
          inputs: {
            chemicalId: canonicalChemical.id,
            windDirDeg: inputs.windDirDeg,
            lat: inputs.lat,
            lng: inputs.lng,
          },
          chemicalIdentity: {
            chemicalName: companionProfile.header.name,
            casNumber: companionCas,
            physicalState: workflowCapabilities.physicalState,
            sourceStatus: "Verified Chemical Companion Master Record",
          },
          chemical: {
            masterChemicalId,
            canonicalChemicalId: canonicalChemical.id,
            chemicalName: companionProfile.header.name,
            casNumber: companionCas,
            physicalState: workflowCapabilities.physicalState,
            identityStatus: "Verified Chemical Companion Master Record",
          },
          plumeCapabilities: workflowCapabilities,
          sourceStrength: {
            status: "No Current Data Exists",
            sourceStrengthValue: null,
            sourceStrengthUnits: "No Current Data Exists",
            sourceStrengthMethod: "No dispersion calculation — bundled ERG distance lookup requiring current-source verification",
            missingInputs: [],
            sourceStrengthLimitations: ["ERG distances are not calculated from operator-entered source strength."],
          },
          weather: {
            status: Number.isFinite(inputs.windDirDeg) ? "Requires Review" : "Missing Required Inputs",
            freshness: "Time Unknown",
            windDirectionDeg: inputs.windDirDeg,
            usableForPlanning: Number.isFinite(inputs.windDirDeg),
            eligibleForValidatedModel: false,
            limitations: ["ERG overlay orientation uses wind direction; verify current conditions."],
          },
          endpoint: {
            endpointType: "ERG 2024 initial isolation / protective action",
            endpointSource: ergOverlay.source,
            endpointStatus: "AEGL / LOC unavailable; bundled ERG distances require current-PHMSA verification.",
          },
          terrain: { status: "Not applied to ERG distance overlay", terrainAppliedToDispersion: false },
          ergOverlay,
          isopleths: [],
          threatZones: [],
          zones: [],
          mapOverlay: null,
          validation: { validationStatus: "Not a modeled plume", alohaComparisonCasesPassed: false },
          textSummary: `${companionProfile.header.name}: ERG isolation/protective-action overlay displayed because no verified AEGL/LOC endpoint is available. This rectangle is not a concentration plume.`,
          assumptions: [`Operator selected ${spillSize} spill and ${period} condition.`],
          fieldVerificationRequirements: [
            "Verify chemical and UN/NA identity.", "Verify spill size and day/night condition.",
            "Verify wind direction and establish boundaries with field monitoring and Incident Command.",
          ],
          disclaimers: [
            "This is an ERG protective-action guide overlay, not a toxic concentration contour.",
            "Verify with the current ERG, field observations, monitoring, agency SOPs, and Incident Command.",
          ],
        });
    }
    return c.json({
      mode: "no-distance-data",
      error: "No Current Data Exists. Establish isolation using agency SOPs, field observations, monitoring, and Incident Command.",
      display: "No Current Data Exists",
      modelMode: PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS,
      modelModeLabel: plumeModelModeLabel(PLUME_MODEL_MODES.NO_CURRENT_DATA_EXISTS),
      confidenceLevel: "Insufficient Data",
      endpointStatus: "No approved AEGL / LOC or ERG distance data is available.",
      plumeStatus: determinePlumeStatus({ hasChemicalLink: true, hasAeglEndpoint: false, hasWeather: true, hasReleaseInputs: true }),
    }, 422);
  }

  if (!Number.isFinite(inputs.lat) || !Number.isFinite(inputs.lng)) {
    return c.json({
      error: "Cannot plot plume without a valid incident or planning location.",
      display: "Cannot Plot — Missing Required Location Data",
      plumeStatus: "Blocked Missing Location",
      ...plumeBlockedFields("Cannot Plot — Missing Required Location Data"),
    }, 422);
  }

  inputs.chemicalId = canonicalChemical.id;
  // Molecular weight is chemical identity data, not an operator override.
  const canonicalMolecularWeight = canonicalChemical.molecularWeight
    ? Number(canonicalChemical.molecularWeight)
    : molecularWeightOf(canonicalChemical.id);
  if (!canonicalMolecularWeight || !Number.isFinite(canonicalMolecularWeight)) {
    return c.json({
      error: "No reviewed molecular weight is available for this chemical.",
      display: "No Current Data Exists",
      ...plumeBlockedFields(),
    }, 422);
  }
  inputs.molecularWeight = canonicalMolecularWeight;

  const thresholds = aeglThresholdBands(endpoint);
  const weather = validatePlumeWeather({
    windSpeedMps: inputs.windSpeedMps,
    windDirectionDeg: inputs.windDirDeg,
    source: typeof bodyRecord.weatherSource === "string" ? bodyRecord.weatherSource : null,
    sourceMode: typeof bodyRecord.weatherSourceMode === "string" ? bodyRecord.weatherSourceMode : null,
    observationTime: typeof bodyRecord.weatherObservationTime === "string" ? bodyRecord.weatherObservationTime : null,
  });
  if (!weather.usableForPlanning) {
    return c.json({
      error: "Cannot plot plume without identified, time-valid weather data and valid wind inputs.",
      display: "Cannot Plot — Missing Required Weather Data",
      weather,
      plumeStatus: determinePlumeStatus({ hasChemicalLink: true, hasAeglEndpoint: true, hasWeather: false, hasReleaseInputs: true }),
      ...plumeBlockedFields("Cannot Plot — Missing Required Weather Data"),
    }, 422);
  }
  if (inputs.chemicalPhysicalState && inputs.chemicalPhysicalState !== workflowCapabilities.physicalState) {
    return c.json({
      error: "Chemical physical state is server-controlled and must match the verified Chemical Companion profile.",
      display: "No Current Data Exists",
      ...plumeBlockedFields(),
    }, 422);
  }
  const eligibility = validatePlumeWorkflowEligibility(companionProfile, inputs.releaseKind, inputs.releasePhase);
  if (!eligibility.eligible) {
    return c.json({
      error: eligibility.reason || "The verified chemical profile is not eligible for this dispersion release.",
      display: "Model Blocked — Release Conditions Not Supported",
      plumeCapabilities: workflowCapabilities,
      ...plumeBlockedFields(),
    }, 422);
  }
  if (inputs.liquidDensityGcm3 !== undefined && workflowCapabilities.liquidDensityGcm3 !== null
    && Math.abs(inputs.liquidDensityGcm3 - workflowCapabilities.liquidDensityGcm3) > Math.max(0.001, workflowCapabilities.liquidDensityGcm3 * 0.001)) {
    return c.json({
      error: "Liquid density is server-controlled and must match the verified Chemical Companion property.",
      display: "No Current Data Exists",
      ...plumeBlockedFields(),
    }, 422);
  }
  if (inputs.releaseKind === "plume" && !Number.isFinite(Number(inputs.releaseRateKgPerSec))) {
    return c.json({ error: "Continuous plume requests require a positive airborne release rate.", ...plumeBlockedFields() }, 422);
  }
  if (inputs.releaseKind === "puff" && (!(Number(inputs.totalMassKg) > 0) || !(Number(inputs.durationSec) > 0))) {
    return c.json({ error: "Puff requests require a positive airborne mass and puff evaluation time.", ...plumeBlockedFields() }, 422);
  }
  const sourceStrength = validateSourceStrength({
    chemicalId: masterChemicalId,
    releaseKind: inputs.releaseKind,
    sourceType: typeof bodyRecord.sourceType === "string" ? bodyRecord.sourceType : null,
    containerType: typeof bodyRecord.containerType === "string" ? bodyRecord.containerType : inputs.containerType,
    containerCapacity: bodyRecord.containerCapacity as string | number | null,
    releaseRateKgPerSec: inputs.releaseRateKgPerSec,
    totalMassKg: inputs.totalMassKg,
    releaseDurationSec: numericValue(bodyRecord.releaseDurationSec),
    evaluationTimeSec: inputs.durationSec,
    phase: typeof bodyRecord.releasePhase === "string" ? bodyRecord.releasePhase : null,
    pressureCondition: typeof bodyRecord.pressureCondition === "string" ? bodyRecord.pressureCondition : null,
    latitude: inputs.lat,
    longitude: inputs.lng,
    weatherAvailable: weather.usableForPlanning,
  });
  const vaporDensityAir = workflowCapabilities.vaporDensityAir;
  const modelSelection = selectPlumeModelFamily({
    releaseKind: inputs.releaseKind,
    sourceType: typeof bodyRecord.sourceType === "string" ? bodyRecord.sourceType : null,
    vaporDensityAir,
  });

  try {
    const releaseRateProfile = Array.isArray(bodyRecord.releaseRateProfile)
      ? bodyRecord.releaseRateProfile.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const value = entry as Record<string, unknown>;
        const timeSec = numericValue(value.timeSec);
        const durationSec = numericValue(value.durationSec);
        const releaseRateKgPerSec = numericValue(value.releaseRateKgPerSec);
        return timeSec !== null && durationSec !== null && releaseRateKgPerSec !== null
          ? [{ timeSec, durationSec, releaseRateKgPerSec }]
          : [];
      })
      : undefined;
    const result = runPlume(inputs, {
      thresholds,
      releaseDurationSec: numericValue(bodyRecord.releaseDurationSec) ?? inputs.durationSec,
      releaseRateMode: bodyRecord.releaseRateMode === "variable" ? "variable" : inputs.releaseRateMode,
      releaseRateProfile,
    });
    // ALOHA 4.4.1: choose Gaussian or Heavy Gas (DEGADIS) from the critical
    // Richardson number. Gases not denser than air always use the Gaussian model.
    const isContinuous = inputs.releaseKind === "plume";
    const heavyGasDurationSec = isContinuous
      ? clampReleaseDuration(numericValue(bodyRecord.releaseDurationSec) ?? inputs.durationSec)
      : ALOHA_MIN_RELEASE_DURATION_SEC;
    const heavyGasRate = isContinuous
      ? Number(inputs.releaseRateKgPerSec)
      : Number(inputs.totalMassKg) / ALOHA_MIN_RELEASE_DURATION_SEC;
    const roughnessM = ALOHA_ROUGHNESS_PRESETS_M[inputs.surfaceRoughness === "urban" ? "urban" : "rural"];
    const heavyGasSelection = selectHeavyGasModel({
      releaseRateKgPerSec: heavyGasRate,
      molecularWeight: Number(inputs.molecularWeight),
      gasTempC: inputs.tempC,
      ambientTempC: inputs.tempC,
      windSpeed10mMps: inputs.windSpeedMps,
      stabilityClass: inputs.stabilityClass,
      roughnessM,
    });
    let degadis: DegadisResult | null = null;
    let heavyGasFallbackReason: string | null = null;
    if (heavyGasSelection.model === "heavy-gas") {
      if (!degadisAvailable()) {
        heavyGasFallbackReason = "The DEGADIS heavy-gas executables are not installed on this server.";
        return c.json({
          error: "Dense-gas dispersion is blocked because the required DEGADIS solver is unavailable. Use the independent ERG isolation guidance and field monitoring until an approved heavy-gas model is available.",
          display: "Model Blocked — Dense-Gas Solver Unavailable",
          plumeCapabilities: workflowCapabilities,
          heavyGas: { selection: heavyGasSelection, applied: false, fallbackReason: heavyGasFallbackReason },
          ...plumeBlockedFields("Model Blocked — Dense-Gas Solver Unavailable"),
          plumeStatus: "Not Independently Validated",
        }, 422);
      } else {
        try {
          degadis = await runDegadis({
            releaseRateKgPerSec: heavyGasRate,
            releaseDurationSec: heavyGasDurationSec,
            molecularWeight: Number(inputs.molecularWeight),
            ambientTempC: inputs.tempC,
            windSpeed10mMps: inputs.windSpeedMps,
            stabilityClass: inputs.stabilityClass,
            roughnessM,
            levels: thresholds.map((band) => ({ key: `${band.kind}-${band.level}`, ppm: band.valuePpm })),
            maxRangeM: result.computationalRangeM,
            gasName: companionProfile.header.name,
            title: `${companionProfile.header.name} ${companionCas}`,
          });
        } catch (error) {
          heavyGasFallbackReason = `The DEGADIS heavy-gas run did not complete (${error instanceof Error ? error.message : "unknown error"}).`;
          return c.json({
            error: "Dense-gas dispersion is blocked because the required DEGADIS solver did not complete. Use the independent ERG isolation guidance and field monitoring until an approved heavy-gas model is available.",
            display: "Model Blocked — Dense-Gas Solver Unavailable",
            plumeCapabilities: workflowCapabilities,
            heavyGas: { selection: heavyGasSelection, applied: false, fallbackReason: heavyGasFallbackReason },
            ...plumeBlockedFields("Model Blocked — Dense-Gas Solver Unavailable"),
            plumeStatus: "Not Independently Validated",
          }, 422);
        }
      }
    }
    if (degadis) {
      const byKey = new Map(degadis.footprints.map((footprint) => [footprint.key, footprint]));
      result.isopleths = thresholds.map((band) => {
        const footprint = byKey.get(`${band.kind}-${band.level}`);
        return {
          thresholdKind: band.kind,
          thresholdLevel: band.level,
          polygon: footprint?.polygon ?? [],
          maxDownwindM: footprint?.maxDownwindM ?? 0,
          maxCrosswindM: footprint?.maxCrosswindM ?? 0,
          rangeTruncated: footprint?.rangeTruncated ?? false,
        };
      });
      result.centerline = degadis.centerline;
      result.modelName = `${DEGADIS_MODEL_VERSION} heavy-gas dispersion (ALOHA 4.4 method)`;
      result.limitations = [
        ...result.limitations.filter((item) => !/Neutrally buoyant gas only|Does not model dense-gas slumping|Threat zones use the maximum ground-level concentration over time/i.test(item)),
        "Heavy-gas footprint from EPA DEGADIS 2.1: gravity slumping, the source gas blanket, upwind and crosswind spreading, and stable-layer entrainment are modeled.",
        `The release is treated as an isothermal, ground-level area source at ambient temperature with a ${DEGADIS_PRIMARY_SOURCE_RADIUS_M} m primary radius; DEGADIS forms the gas blanket. Cold, flashing or aerosol releases (for example liquefied chlorine or ammonia) are colder and denser than modeled and can travel farther near the ground.`,
        "Jet momentum, elevated releases, terrain, buildings, pooling in low areas and chemical reactions are not modeled by DEGADIS.",
        `Threat zones use the maximum concentration over time from DEGADIS sorted transient output, with a ${DEGADIS_TOXIC_AVERAGING_TIME_SEC / 60}-minute averaging time for toxic levels (ALOHA 4.4.4).`,
        ...(inputs.releaseHeightM > 0 ? [`Release height ${inputs.releaseHeightM} m was entered; DEGADIS treats every dense-gas release as ground level.`] : []),
      ];
    }
    // ALOHA Technical Documentation 4.5.3 gives alpha = arctan(2 sigma-y / 300 U3).
    // Read with Briggs sigma-y, that angle barely changes with wind speed, while
    // the ALOHA User's Manual states the lines widen as wind drops and form a
    // circle near 1 m/s. The wider of the two is used so light-wind uncertainty
    // is never understated.
    const documentedAngle = plumeConfidenceHalfAngleDeg(inputs);
    const lightWindAngle = windShiftHalfAngleDeg(inputs.windSpeedMps);
    const windShift = {
      halfAngleDeg: Number(Math.max(documentedAngle, lightWindAngle).toFixed(1)),
      documentedHalfAngleDeg: Number(documentedAngle.toFixed(1)),
      lightWindHalfAngleDeg: lightWindAngle,
      basis: "Wind-direction confidence lines (about 95%): the wider of alpha = arctan(2 sigma-y / 300 U3) (ALOHA 5.4.4 Technical Documentation 4.5.3) and a light-wind widening that reflects the ALOHA User's Manual (lines widen as wind drops and form a circle near 1 m/s).",
      source: ALOHA_TECH_DOC_REFERENCE,
    };
    const stability = stabilityDetermination
      ? { mode: "auto", method: "ALOHA 5.4.4 Technical Documentation 4.2.1, Table 10", ...stabilityDetermination }
      : { mode: "manual", stabilityClass: inputs.stabilityClass, method: "Operator-selected stability class" };
    const denseGas = !degadis && heavyGasSelection.model === "heavy-gas" && inputs.releaseKind === "plume" && inputs.releaseRateKgPerSec
      ? denseGasScreen({
        releaseRateKgPerSec: inputs.releaseRateKgPerSec,
        molecularWeight: inputs.molecularWeight ?? numericValue(companionProfile.properties.molecularWeight) ?? 0,
        windSpeedMps: inputs.windSpeedMps,
        ambientTempC: inputs.tempC,
        releaseDurationSec: numericValue(bodyRecord.releaseDurationSec) ?? undefined,
        levels: denseGasLevelsFor(companionProfile.properties.lelUel),
      })
      : null;
    const heavyGas = {
      selection: heavyGasSelection,
      applied: Boolean(degadis),
      model: degadis ? DEGADIS_MODEL_VERSION : null,
      reference: DEGADIS_REFERENCE,
      fallbackReason: heavyGasFallbackReason,
      sourceBlanketRadiusM: degadis?.sourceBlanketRadiusM ?? null,
      frictionVelocityMps: degadis?.frictionVelocityMps ?? heavyGasSelection.frictionVelocityMps,
      moninObukhovLengthM: degadis?.moninObukhovLengthM ?? null,
      releaseDurationSec: heavyGasDurationSec,
      inputsUsed: degadis?.inputsUsed ?? null,
      buildValidation: "This DEGADIS build reproduces the EPA reference outputs for the Burro 9 LNG field trial (steady-state and transient) and the Enid, Oklahoma ammonia example (server/vendor/degadis/testcases).",
    };
    const effectiveSelection = degadis
      ? {
        ...modelSelection,
        modelFamily: "Heavy gas / dense gas" as const,
        calculationApproach: `Heavy-gas dispersion with ${DEGADIS_MODEL_VERSION} (critical Richardson number ${heavyGasSelection.richardsonNumber?.toFixed(1)}; ALOHA 4.4.1)`,
        status: "Planning Estimate" as const,
        supported: true,
        assumptions: [
          `Critical Richardson number ${heavyGasSelection.richardsonNumber?.toFixed(1)} (at least 1): the Heavy Gas model applies (ALOHA 4.4.1).`,
          "Isothermal ground-level release at ambient temperature; DEGADIS computes the source gas blanket, slumping and dense-cloud dispersion.",
        ],
        limitations: [],
      }
      : heavyGasSelection.denserThanAir && heavyGasSelection.model === "gaussian"
        ? {
          ...modelSelection,
          modelFamily: (inputs.releaseKind === "puff" ? "Instantaneous / puff release" : "Gaussian neutral gas") as typeof modelSelection.modelFamily,
          calculationApproach: "Gaussian dispersion (ALOHA 4.3); the gas is heavier than air but passive at this release rate and wind",
          status: "Planning Estimate" as const,
          supported: true,
          assumptions: [heavyGasSelection.reason],
          limitations: [],
        }
        : !heavyGasSelection.denserThanAir
          ? {
            ...modelSelection,
            modelFamily: (inputs.releaseKind === "puff" ? "Instantaneous / puff release" : "Gaussian neutral gas") as typeof modelSelection.modelFamily,
            calculationApproach: "Gaussian dispersion (ALOHA 4.3); gas is not denser than air",
            status: "Planning Estimate" as const,
            supported: true,
            assumptions: [heavyGasSelection.reason, "Buoyant plume rise is not modeled; ground-level concentrations from a lighter-than-air gas are conservative (ALOHA does the same)."],
            limitations: [],
          }
          : modelSelection;
    const confidenceLevel = weather.status === "Requires Review" || effectiveSelection.status === "Requires Review"
      ? "Requires Review"
      : "Planning Only";
    const assumptions = [...new Set([
      ...effectiveSelection.assumptions,
      "Chemical identity and AEGL endpoint are linked by exact Chemical Companion master record and CAS number.",
      "Constant wind, stability, and roughness are applied across the displayed footprint.",
      "Terrain elevation, buildings, chemical reactions, deposition, and topographic channeling are not calculated.",
    ])];
    const limitations = [...new Set([
      ...result.limitations,
      ...effectiveSelection.limitations,
      ...sourceStrength.sourceStrengthLimitations,
      ...weather.limitations,
    ])];
    const fieldVerificationRequirements = [
      "Confirm chemical identity, CAS number, release phase, container, and source strength.",
      "Verify wind speed, wind direction, observation source, and observation time at the incident.",
      "Use field monitoring to establish and continuously reassess actual hot, warm, and cold zone boundaries.",
      "Do not use this output alone to downgrade PPE or authorize offensive tactics.",
    ];
    return c.json({
      ...result,
      id: `plume-${masterChemicalId}-${Date.parse(result.computedAt)}`,
      generatedAt: result.computedAt,
      mode: "aegl-plume",
      modelMode: planningModelMode,
      modelModeLabel: plumeModelModeLabel(planningModelMode),
      modelFamily: effectiveSelection.modelFamily,
      releaseScenario: sourceStrength.releaseScenario,
      chemical: {
        masterChemicalId,
        canonicalChemicalId: canonicalChemical.id,
        chemicalName: companionProfile.header.name,
        casNumber: companionCas,
        physicalState: workflowCapabilities.physicalState,
        identityStatus: "Verified Chemical Companion Master Record",
      },
      plumeCapabilities: workflowCapabilities,
      sourceStrength,
      weather,
      windShift,
      stability,
      denseGas,
      heavyGas,
      terrain: {
        status: "Flat-ground assumption",
        elevationM: numericValue(bodyRecord.terrainElevationM),
        terrainAppliedToDispersion: false,
        surfaceRoughness: inputs.surfaceRoughness,
        limitations: ["Elevation and topographic effects are recorded when available but are not applied to dispersion."],
      },
      threatZones: result.isopleths,
      zones: result.isopleths,
      mapOverlay: null,
      validation: {
        validationStatus: "Not independently validated",
        alohaComparisonCasesPassed: false,
        officialAlohaReferenceAvailable: false,
        regressionStatus: "Run automated regression tests before release",
      },
      confidenceLevel,
      assumptions,
      limitations,
      fieldVerificationRequirements,
      disclaimers: [result.disclaimer, "Planning estimate only; verify with official modeling, field monitoring, agency SOPs, and Incident Command."],
      liveMonitoring: {
        configured: false,
        behavior: "Recalculate after a material weather-input change; preserve prior result with timestamps.",
        autoApplyTacticalChanges: false,
      },
      plumeStatus: determinePlumeStatus({
        hasChemicalLink: true,
        hasAeglEndpoint: true,
        hasWeather: true,
        hasReleaseInputs: true,
        validationCasesPassed: false,
      }),
      masterChemicalId,
      chemicalIdentity: {
        chemicalName: companionProfile.header.name,
        casNumber: companionCas,
        physicalState: workflowCapabilities.physicalState,
        sourceStatus: "Verified Chemical Companion Master Record",
      },
      endpoint,
      textSummary: `${companionProfile.header.name} (${companionCas}) — ${sourceStrength.releaseScenario}; ${effectiveSelection.modelFamily}; EPA AEGL ${endpoint.selectedDurationMinutes}-minute endpoints. Output: ${plumeModelModeLabel(planningModelMode)} (${confidenceLevel}). Verify source strength and weather, and use field monitoring to establish actual boundaries.`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "plume calculation blocked";
    const missingRelease = /release rate|total mass|evaluation time/i.test(message);
    return c.json({
      error: message,
      display: "No Current Data Exists",
      ...plumeBlockedFields(),
      plumeStatus: missingRelease
        ? determinePlumeStatus({ hasChemicalLink: true, hasAeglEndpoint: true, hasWeather: true, hasReleaseInputs: false })
        : "Not Independently Validated",
    }, 422);
  }
});

// The optional Tactical 3D renderer receives its browser key from deployment
// configuration; no provider credential is embedded in the static UI bundle.
app.get("/api/map/config", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    googleMapsTileApiKey: process.env.GOOGLE_MAPS_TILE_API_KEY?.trim() ?? "",
  });
});

function wildfireBounds(c: Context) {
  return parseMapBounds({
    west: c.req.query("west"),
    south: c.req.query("south"),
    east: c.req.query("east"),
    north: c.req.query("north"),
  });
}

// Wildfire feeds are proxied server-side so the FIRMS MAP_KEY never reaches browser code.
app.get("/api/wildfire/firms", async (c) => {
  const bounds = wildfireBounds(c);
  if (!bounds) return c.json({ error: "valid west, south, east, and north bounds are required" }, 400);
  const hours = Number(c.req.query("hours") || "24");
  c.header("Cache-Control", "no-store");
  return c.json(await queryFirms(bounds, hours));
});

app.get("/api/wildfire/perimeters", async (c) => {
  const bounds = wildfireBounds(c);
  if (!bounds) return c.json({ error: "valid west, south, east, and north bounds are required" }, 400);
  c.header("Cache-Control", "no-store");
  return c.json(await queryWfigs(bounds));
});

app.get("/api/wildfire/smoke", async (c) => {
  const bounds = wildfireBounds(c);
  if (!bounds) return c.json({ error: "valid west, south, east, and north bounds are required" }, 400);
  c.header("Cache-Control", "no-store");
  return c.json(await queryHms(bounds));
});

app.get("/api/wildfire/status", async (c) => {
  const bounds = wildfireBounds(c);
  if (!bounds) return c.json({ error: "valid west, south, east, and north bounds are required" }, 400);
  c.header("Cache-Control", "no-store");
  const [firms, perimeters, smoke] = await Promise.all([
    queryFirms(bounds),
    queryWfigs(bounds),
    queryHms(bounds),
  ]);
  return c.json({ firms, perimeters, smoke });
});

// Live Map exposes one visual primary and one official fallback.
app.get("/api/radar/providers", (c) => {
  const config = radarProviderConfiguration();
  c.header("Cache-Control", "no-store");
  return c.json({
    defaultProviderId: config.rainViewerEnabled
      ? "RAINVIEWER_VISUAL_PROTOTYPE"
      : "NOAA_MRMS_OFFICIAL_FALLBACK",
    providers: {
      NOAA_MRMS_OFFICIAL_FALLBACK: { status: "Official Fallback", configured: true },
      RAINVIEWER_VISUAL_PROTOTYPE: {
        status: config.rainViewerEnabled ? "Visual Prototype" : "Disabled",
        configured: config.rainViewerEnabled,
      },
    },
  });
});

// Proxy live weather so browser CORS rules cannot block plume inputs.
app.get("/api/weather/current", async (c) => {
  const lat = Number(c.req.query("lat"));
  const lon = Number(c.req.query("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon))
    return c.json({ error: "valid lat and lon are required" }, 400);

  const openMeteoUrl = new URL("https://api.open-meteo.com/v1/forecast");
  openMeteoUrl.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current:
      "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,surface_pressure,visibility,dew_point_2m",
    hourly:
      "temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    forecast_days: "2",
    temperature_unit: "fahrenheit",
    wind_speed_unit: "mph",
    precipitation_unit: "inch",
    timezone: "auto",
    timeformat: "unixtime",
  }).toString();

  const getJson = async (url: string, headers?: Record<string, string>, signal?: AbortSignal) => {
    const response = await fetch(url, { headers, signal });
    if (!response.ok) throw new Error(`Weather request failed (${response.status})`);
    return response.json() as Promise<Record<string, unknown>>;
  };
  const fetchNws = async (signal: AbortSignal) => {
    const headers = { "User-Agent": "HazMatIQ/0.1 (weather support)" };
    const points = await getJson(
      `https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`,
      headers,
      signal,
    );
    const pointProperties = points.properties as Record<string, unknown> | undefined;
    const stationUrl = pointProperties?.observationStations;
    if (typeof stationUrl !== "string") throw new Error("NWS station lookup unavailable");
    const stations = await getJson(stationUrl, headers, signal);
    const features = stations.features as
      | Array<{ properties?: Record<string, unknown> }>
      | undefined;
    for (const feature of features?.slice(0, 8) ?? []) {
      const station = feature.properties;
      const stationId = station?.stationIdentifier;
      if (typeof stationId !== "string") continue;
      try {
        const observation = await getJson(
          `https://api.weather.gov/stations/${encodeURIComponent(stationId)}/observations/latest`,
          headers,
          signal,
        );
        const values = observation.properties as Record<string, { value?: unknown }> | undefined;
        const temperature = values?.temperature?.value;
        const relativeHumidity = values?.relativeHumidity?.value;
        const windSpeed = values?.windSpeed?.value;
        const windDirection = values?.windDirection?.value;
        const isComplete =
          typeof temperature === "number" &&
          Number.isFinite(temperature) &&
          typeof relativeHumidity === "number" &&
          Number.isFinite(relativeHumidity) &&
          typeof windSpeed === "number" &&
          Number.isFinite(windSpeed) &&
          typeof windDirection === "number" &&
          Number.isFinite(windDirection);
        if (isComplete)
          return { office: pointProperties?.gridId, station, observation: observation.properties };
      } catch {
        // Try the next-nearest reporting station.
      }
    }
    throw new Error("No nearby NWS station has complete plume weather data");
  };

  const openMeteoController = new AbortController();
  const nwsController = new AbortController();
  const openMeteoTimeout = setTimeout(() => openMeteoController.abort(), 8000);
  const nwsTimeout = setTimeout(() => nwsController.abort(), 8000);
  const [openMeteoResult, nwsResult] = await Promise.allSettled([
    getJson(openMeteoUrl.toString(), undefined, openMeteoController.signal),
    fetchNws(nwsController.signal),
  ]);
  clearTimeout(openMeteoTimeout);
  clearTimeout(nwsTimeout);
  const openMeteo = openMeteoResult.status === "fulfilled" ? openMeteoResult.value : null;
  const nws = nwsResult.status === "fulfilled" ? nwsResult.value : null;
  if (!openMeteo && !nws) return c.json({ error: "live weather feeds unavailable" }, 502);
  c.header("Cache-Control", "no-store");
  return c.json({ openMeteo, nws });
});

// NWS active alerts are kept separate from current observations so the
// Weather Intelligence workspace can remain location-driven and incident-free.
app.get("/api/weather/alerts", async (c) => {
  const lat = Number(c.req.query("lat"));
  const lon = Number(c.req.query("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return c.json({ error: "valid lat and lon are required" }, 400);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const headers = { "User-Agent": "HazMatIQ/0.1 (weather support)" };
    const getJson = async (url: string) => {
      const response = await fetch(url, { headers, signal: controller.signal });
      if (!response.ok) throw new Error(`NWS alerts request failed (${response.status})`);
      return response.json() as Promise<{ features?: unknown[]; properties?: Record<string, unknown> }>;
    };
    const pointPayload = await getJson(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`);
    let features = Array.isArray(pointPayload.features) ? pointPayload.features : [];
    // The point query can omit a newly issued zone alert while the NWS point
    // metadata is still catching up. Query the forecast zone as a narrow,
    // location-relevant fallback before reporting a clear status.
    if (!features.length) {
      try {
        const point = await getJson(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
        const properties = point.properties || {};
        const zone = typeof properties.forecastZone === "string" ? properties.forecastZone.split("/").pop() : "";
        if (zone) {
          const zonePayload = await getJson(`https://api.weather.gov/alerts/active?zone=${encodeURIComponent(zone)}`);
          features = Array.isArray(zonePayload.features) ? zonePayload.features : [];
        }
      } catch {
        // Keep the successful point response and its transparent empty result.
      }
    }
    const uniqueFeatures = [...new Map(features.map((feature, index) => {
      const item = feature as { id?: string };
      return [item.id || `nws-alert-${index}`, feature] as const;
    })).values()];
    c.header("Cache-Control", "no-store");
    return c.json({ source: "NWS / NOAA", location: { lat, lon }, features: uniqueFeatures, status: "connected", retrievedAt: new Date().toISOString() });
  } catch {
    return c.json({ source: "NWS", features: [], status: "unavailable" }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

function weatherLayerBounds(c: Context) {
  return parseMapBounds({
    west: c.req.query("west"),
    south: c.req.query("south"),
    east: c.req.query("east"),
    north: c.req.query("north"),
  });
}

function boundedWeatherLayer(bounds: ReturnType<typeof weatherLayerBounds>) {
  return bounds && bounds.east - bounds.west <= 24 && bounds.north - bounds.south <= 18 ? bounds : null;
}

app.get("/api/weather/wind", async (c) => {
  const bounds = boundedWeatherLayer(weatherLayerBounds(c));
  const zoom = Number(c.req.query("zoom"));
  if (!bounds) return c.json({ error: "zoom in to load detailed wind vectors" }, 422);
  if (Number.isFinite(zoom) && zoom < 6) return c.json({ error: "zoom in to load detailed wind vectors" }, 422);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    c.header("Cache-Control", "public, max-age=300");
    return c.json(await queryWeatherWind(bounds, controller.signal));
  } catch {
    return c.json({ source: "Open-Meteo", points: [], status: "unavailable", retrievedAt: new Date().toISOString() }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

app.get("/api/hydrology/health", async (c) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    return c.json(await queryNwpsHealth(controller.signal));
  } catch {
    return c.json(getWeatherFloodHealth());
  } finally {
    clearTimeout(timeout);
  }
});

app.get("/api/hydrology/gauges", async (c) => {
  const bounds = boundedWeatherLayer(weatherLayerBounds(c));
  if (!bounds) return c.json({ error: "valid nearby gauge bounds are required" }, 422);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const gauges = await queryNwpsGaugeMetadata(bounds, controller.signal);
    return c.json({ source: "NOAA NWPS", gauges, health: getWeatherFloodHealth(), retrievedAt: new Date().toISOString() });
  } catch {
    return c.json({ source: "NOAA NWPS", gauges: [], health: getWeatherFloodHealth(), status: "unavailable", retrievedAt: new Date().toISOString() }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

app.get("/api/hydrology/gauges/:id/stageflow", async (c) => {
  const id = c.req.param("id");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const metadata = await queryNwpsGauge(id, controller.signal);
    if (!metadata) return c.json({ error: "gauge metadata unavailable" }, 404);
    const stageflow = await queryNwpsStageflow(id, c.req.query("product"), controller.signal);
    return c.json({ gauge: normalizeNwpsStageflow(metadata, stageflow), source: "NOAA NWPS", retrievedAt: new Date().toISOString() });
  } catch {
    return c.json({ error: "gauge stageflow temporarily unavailable", source: "NOAA NWPS" }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

app.get("/api/hydrology/gauges/:id", async (c) => {
  const id = c.req.param("id");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const gauge = await queryNwpsGauge(id, controller.signal);
    if (!gauge) return c.json({ error: "gauge metadata unavailable" }, 404);
    return c.json({ gauge, source: "NOAA NWPS", retrievedAt: new Date().toISOString() });
  } catch {
    return c.json({ error: "gauge metadata temporarily unavailable", source: "NOAA NWPS" }, 502);
  } finally {
    clearTimeout(timeout);
  }
});
app.get("/api/hydrology/flood", async (c) => {
  const bounds = boundedWeatherLayer(weatherLayerBounds(c));
  const zoom = Number(c.req.query("zoom"));
  if (!bounds) return c.json({ error: "zoom in to load nearby flood gauges" }, 422);
  if (Number.isFinite(zoom) && zoom < 7) return c.json({ error: "zoom in to load nearby flood gauges" }, 422);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    c.header("Cache-Control", "public, max-age=300");
    return c.json(await queryWeatherFlood(bounds, controller.signal));
  } catch {
    return c.json({ gauges: [], sources: ["NOAA NWPS unavailable", "USGS unavailable"], status: "unavailable", nwpsHealth: getWeatherFloodHealth(), retrievedAt: new Date().toISOString() }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

// ─── Facilities ─────────────────────────────────────────────────────────
function tier2FacilityMapFields(
  row: schema.Tier2FacilityRow,
  counts: { chemicalCount: number; ehsCount: number; contactCount: number } = { chemicalCount: 0, ehsCount: 0, contactCount: 0 },
) {
  const name = row.facilityName || row.companyName || `Facility ${row.sourceFacilityId}`;
  const address = [row.street, row.city, row.state, row.zip].filter(Boolean).join(", ");
  return {
    id: row.id,
    name,
    address,
    source: row.sourceSystem,
    lastUpdated: row.lastModifiedDate || row.filingYear || row.importedAt,
    aliases: [row.companyName, row.stateFacilityId, row.sourceFacilityId].filter((value): value is string => Boolean(value && value.trim() && value.trim() !== name)),
    sourceFacilityId: row.sourceFacilityId,
    stateFacilityId: row.stateFacilityId,
    facilityName: row.facilityName,
    companyName: row.companyName,
    street: row.street,
    city: row.city,
    county: row.county,
    state: row.state,
    zip: row.zip,
    latitude: row.latitude,
    longitude: row.longitude,
    coordinateSource: row.coordinateSource,
    filingYear: row.filingYear,
    filingType: row.filingType,
    maximumOccupants: row.maximumOccupants,
    manned: row.manned,
    sicCode: row.sicCode,
    naicsCode: row.naicsCode,
    sourceSystem: row.sourceSystem,
    chemicalCount: counts.chemicalCount,
    ehsCount: counts.ehsCount,
    contactCount: counts.contactCount,
  };
}

function normalizeFacilitySearchText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function facilityMatchesQuery(values: unknown[], query: string): boolean {
  const normalizedQuery = normalizeFacilitySearchText(query);
  if (!normalizedQuery) return true;
  const combined = values.map(normalizeFacilitySearchText).join(" ");
  return normalizedQuery.split(" ").every((term) => combined.includes(term));
}

function commandChemicalFromTier2(row: schema.Tier2ChemicalRow, facility: schema.Tier2FacilityRow) {
  return {
    id: row.id,
    facilityId: row.facilityId || facility.id,
    chemicalId: row.id,
    chemicalName: row.chemicalName,
    cas: row.casNumber,
    un: null,
    ergGuide: null,
    hazardClass: null,
    ehsStatus: row.ehsStatus,
    maxDailyAmountValue: row.maximumQuantity,
    maxDailyAmountUnit: null,
    averageDailyQuantity: row.averageDailyQuantity,
    maximumAmountLargestContainer: row.maximumAmountLargestContainer,
    physicalState: row.physicalState,
    hazardFlags: row.hazardFlags,
    storageInformation: row.storageInformation,
    container: null,
    conditions: null,
    lastReportedYear: row.importedAt?.slice(0, 4) || null,
    reportingDate: row.importedAt,
    source: row.sourceSystem,
    sourceSystem: row.sourceSystem,
    importedAt: row.importedAt,
  };
}

function commandChemicalFromLegacy(row: {
  id?: number;
  facilityId: string;
  chemicalId: string;
  maxDailyAmountValue?: string | null;
  maxDailyAmountUnit?: string | null;
  container?: string | null;
  conditions?: string | null;
  lastReportedYear?: number | null;
  updatedAt?: string | null;
  chemicalName: string | null;
  cas: string | null;
  un: string | null;
  ergGuide: string | null;
  hazardClass?: string | null;
}) {
  return {
    ...row,
    source: "Legacy facility inventory",
    sourceSystem: "Legacy facility inventory",
    reportingDate: row.lastReportedYear ? String(row.lastReportedYear) : row.updatedAt,
  };
}

function legacyFacilityMapFields(row: schema.FacilityRow) {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    city: null,
    state: null,
    zip: null,
    latitude: row.lat ? Number(row.lat) : null,
    longitude: row.lng ? Number(row.lng) : null,
    lat: row.lat,
    lng: row.lng,
    source: row.source,
    sourceSystem: row.source,
    lastUpdated: row.lastUpdated,
    aliases: [],
    dunn: row.dunn,
    ehsFlag: row.ehsFlag,
  };
}

app.get("/api/tier2/facilities", async (c) => {
  const requestedBounds = {
    west: c.req.query("west"),
    east: c.req.query("east"),
    south: c.req.query("south"),
    north: c.req.query("north"),
  };
  if (Object.values(requestedBounds).some((value) => value == null)) {
    return c.json({ error: "west, east, south, and north map bounds are required" }, 400);
  }
  const bounds = validateMapBounds(requestedBounds);
  if (!bounds) return c.json({ error: "invalid map bounds" }, 400);
  const db = getDb();
  const rows = await findTier2FacilitiesInBounds(db, bounds);
  const sourceFacilityIds = rows.map((row) => row.sourceFacilityId);
  const chemicals = sourceFacilityIds.length
    ? await db.select().from(schema.tier2Chemicals).where(inArray(schema.tier2Chemicals.sourceFacilityId, sourceFacilityIds))
    : [];
  const contacts = sourceFacilityIds.length
    ? await db.select().from(schema.tier2FacilityContacts).where(inArray(schema.tier2FacilityContacts.sourceFacilityId, sourceFacilityIds))
    : [];
  return c.json({
    facilities: rows.map((row) => tier2FacilityMapFields(row, tier2ChildCounts(row, chemicals, contacts))),
    bounds,
    sourceSystem: TIER2_SOURCE_SYSTEM,
  });
});

app.get("/api/tier2/facilities/:id", async (c) => {
  const db = getDb();
  const rows = await db.select().from(schema.tier2Facilities).where(eq(schema.tier2Facilities.id, c.req.param("id")));
  if (!rows.length) return c.json({ error: "not found" }, 404);
  const chemicals = await db.select({
    id: schema.tier2Chemicals.id,
    chemicalName: schema.tier2Chemicals.chemicalName,
    casNumber: schema.tier2Chemicals.casNumber,
    ehsStatus: schema.tier2Chemicals.ehsStatus,
    maximumQuantity: schema.tier2Chemicals.maximumQuantity,
    averageDailyQuantity: schema.tier2Chemicals.averageDailyQuantity,
    maximumAmountLargestContainer: schema.tier2Chemicals.maximumAmountLargestContainer,
    physicalState: schema.tier2Chemicals.physicalState,
    hazardFlags: schema.tier2Chemicals.hazardFlags,
    storageInformation: schema.tier2Chemicals.storageInformation,
  }).from(schema.tier2Chemicals).where(or(
    eq(schema.tier2Chemicals.facilityId, rows[0].id),
    eq(schema.tier2Chemicals.sourceFacilityId, rows[0].sourceFacilityId),
  ));
  const contacts = await db.select({
    id: schema.tier2FacilityContacts.id,
    contactType: schema.tier2FacilityContacts.contactType,
    name: schema.tier2FacilityContacts.name,
    email: schema.tier2FacilityContacts.email,
    phone24Hour: schema.tier2FacilityContacts.phone24Hour,
    workPhone: schema.tier2FacilityContacts.workPhone,
  }).from(schema.tier2FacilityContacts).where(or(
    eq(schema.tier2FacilityContacts.facilityId, rows[0].id),
    eq(schema.tier2FacilityContacts.sourceFacilityId, rows[0].sourceFacilityId),
  ));
  return c.json({
    facility: {
      ...tier2FacilityMapFields(rows[0], { chemicalCount: chemicals.length, ehsCount: chemicals.filter((chemical) => /^(y|yes|true|1)$/i.test(chemical.ehsStatus?.trim() ?? "")).length, contactCount: contacts.length }),
      lastModifiedDate: rows[0].lastModifiedDate,
      firstSubmitDate: rows[0].firstSubmitDate,
      deRegistrationDate: rows[0].deRegistrationDate,
      hasDocuments: rows[0].hasDocuments,
      facilityNote: rows[0].facilityNote,
    },
    chemicals,
    contacts,
  });
});

app.get("/api/facilities", async (c) => {
  const db = getDb();
  const q = c.req.query("q")?.trim() || "";
  const normalizedQuery = normalizeFacilitySearchText(q);
  const requestedLimit = Number(c.req.query("limit") || 100);
  const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(200, Math.floor(requestedLimit))) : 100;
  const requestedOffset = Number(c.req.query("offset") || 0);
  const offset = Number.isFinite(requestedOffset) ? Math.max(0, Math.floor(requestedOffset)) : 0;

  const legacyRows = await db.select().from(schema.facilities);
  const tier2Rows = await db.select().from(schema.tier2Facilities);
  const legacyMatches = !normalizedQuery || normalizedQuery.length < 2
    ? (normalizedQuery ? [] : legacyRows)
    : legacyRows.filter((row) => facilityMatchesQuery([row.name, row.address, row.dunn], q));
  const tier2Matches = !normalizedQuery || normalizedQuery.length < 2
    ? (normalizedQuery ? [] : tier2Rows)
    : tier2Rows.filter((row) => facilityMatchesQuery([
      row.facilityName,
      row.companyName,
      row.street,
      row.city,
      row.county,
      row.state,
      row.zip,
      row.sourceFacilityId,
      row.stateFacilityId,
    ], q));

  const legacyIds = legacyMatches.map((facility) => facility.id);
  const legacyChemicalRows = legacyIds.length
    ? await db
      .select({
        facilityId: schema.facilityChemicals.facilityId,
        chemicalId: schema.facilityChemicals.chemicalId,
        chemicalName: schema.chemicals.name,
        cas: schema.chemicals.cas,
        un: schema.chemicals.un,
        ergGuide: schema.chemicals.ergGuide,
        hazardClass: schema.chemicals.hazardClass,
      })
      .from(schema.facilityChemicals)
      .leftJoin(schema.chemicals, eq(schema.facilityChemicals.chemicalId, schema.chemicals.id))
      .where(inArray(schema.facilityChemicals.facilityId, legacyIds))
    : [];
  const legacyChemicalsByFacility = new Map<string, typeof legacyChemicalRows>();
  legacyChemicalRows.forEach((chemical) => {
    const existing = legacyChemicalsByFacility.get(chemical.facilityId) || [];
    existing.push(chemical);
    legacyChemicalsByFacility.set(chemical.facilityId, existing);
  });

  const tier2SourceIds = tier2Matches.map((facility) => facility.sourceFacilityId);
  const tier2ChemicalRows = tier2SourceIds.length
    ? await db.select().from(schema.tier2Chemicals).where(inArray(schema.tier2Chemicals.sourceFacilityId, tier2SourceIds))
    : [];
  const tier2ChemicalsBySource = new Map<string, typeof tier2ChemicalRows>();
  tier2ChemicalRows.forEach((chemical) => {
    const existing = tier2ChemicalsBySource.get(chemical.sourceFacilityId) || [];
    existing.push(chemical);
    tier2ChemicalsBySource.set(chemical.sourceFacilityId, existing);
  });

  const combined = [
    ...legacyMatches.map((facility) => ({
      ...legacyFacilityMapFields(facility),
      chemicals: (legacyChemicalsByFacility.get(facility.id) || []).map(commandChemicalFromLegacy),
    })),
    ...tier2Matches.map((facility) => ({
      ...tier2FacilityMapFields(facility, {
        chemicalCount: tier2ChemicalsBySource.get(facility.sourceFacilityId)?.length || 0,
        ehsCount: (tier2ChemicalsBySource.get(facility.sourceFacilityId) || []).filter((chemical) => /^(y|yes|true|1)$/i.test(chemical.ehsStatus?.trim() ?? "")).length,
        contactCount: 0,
      }),
      chemicals: (tier2ChemicalsBySource.get(facility.sourceFacilityId) || []).map((chemical) => commandChemicalFromTier2(chemical, facility)),
    })),
  ];
  const sorted = combined.sort((left, right) => {
    if (!normalizedQuery) return String(left.name).localeCompare(String(right.name));
    const leftName = normalizeFacilitySearchText(left.name);
    const rightName = normalizeFacilitySearchText(right.name);
    return Number(!leftName.startsWith(normalizedQuery)) - Number(!rightName.startsWith(normalizedQuery))
      || String(left.name).localeCompare(String(right.name));
  });
  const paged = sorted.slice(offset, offset + limit);
  return c.json({
    facilities: paged,
    total: sorted.length,
    limit,
    offset,
    query: q,
    coverage: { legacyRecords: legacyRows.length, tier2Records: tier2Rows.length },
    sourceCounts: {
      legacy: legacyMatches.length,
      tier2: tier2Matches.length,
    },
  });
});

app.get("/api/facilities/:id", async (c) => {
  const db = getDb();
  const id = c.req.param("id");
  const facilityRows = await db
    .select()
    .from(schema.facilities)
    .where(eq(schema.facilities.id, id));
  if (facilityRows.length === 0) {
    const tier2Rows = await db.select().from(schema.tier2Facilities).where(eq(schema.tier2Facilities.id, id));
    if (tier2Rows.length === 0) return c.json({ error: "not found" }, 404);
    const facility = tier2Rows[0];
    const chemicals = await db.select().from(schema.tier2Chemicals).where(or(
      eq(schema.tier2Chemicals.facilityId, facility.id),
      eq(schema.tier2Chemicals.sourceFacilityId, facility.sourceFacilityId),
    ));
    const contacts = await db.select().from(schema.tier2FacilityContacts).where(or(
      eq(schema.tier2FacilityContacts.facilityId, facility.id),
      eq(schema.tier2FacilityContacts.sourceFacilityId, facility.sourceFacilityId),
    ));
    const mappedFacility = {
      ...tier2FacilityMapFields(facility, { chemicalCount: chemicals.length, ehsCount: chemicals.filter((chemical) => /^(y|yes|true|1)$/i.test(chemical.ehsStatus?.trim() ?? "")).length, contactCount: contacts.length }),
      lastModifiedDate: facility.lastModifiedDate,
      firstSubmitDate: facility.firstSubmitDate,
      deRegistrationDate: facility.deRegistrationDate,
      hasDocuments: facility.hasDocuments,
      facilityNote: facility.facilityNote,
    };
    return c.json({
      ...mappedFacility,
      facility: mappedFacility,
      chemicals: chemicals.map((chemical) => commandChemicalFromTier2(chemical, facility)),
      contacts,
    });
  }
  const chemRows = await db
    .select({
      id: schema.facilityChemicals.id,
      facilityId: schema.facilityChemicals.facilityId,
      chemicalId: schema.facilityChemicals.chemicalId,
      maxDailyAmountValue: schema.facilityChemicals.maxDailyAmountValue,
      maxDailyAmountUnit: schema.facilityChemicals.maxDailyAmountUnit,
      container: schema.facilityChemicals.container,
      conditions: schema.facilityChemicals.conditions,
      lastReportedYear: schema.facilityChemicals.lastReportedYear,
      updatedAt: schema.facilityChemicals.updatedAt,
      chemicalName: schema.chemicals.name,
      cas: schema.chemicals.cas,
      un: schema.chemicals.un,
      ergGuide: schema.chemicals.ergGuide,
    })
    .from(schema.facilityChemicals)
    .leftJoin(schema.chemicals, eq(schema.facilityChemicals.chemicalId, schema.chemicals.id))
    .where(eq(schema.facilityChemicals.facilityId, id));
  const facility = { ...legacyFacilityMapFields(facilityRows[0]), ...facilityRows[0] };
  return c.json({ ...facility, facility, chemicals: chemRows.map(commandChemicalFromLegacy) });
});

app.post("/api/threat-zones/facilities", async (c) => {
  const body = await c.req.json().catch(() => null) as { zones?: unknown } | null;
  const zones = Array.isArray(body?.zones)
    ? body.zones as ThreatZoneFeature[]
    : Array.isArray((body?.zones as { features?: unknown[] } | undefined)?.features)
      ? (body?.zones as { features: ThreatZoneFeature[] }).features
      : [];
  if (!zones.length || zones.some((zone) => zone?.type !== "Feature" || !zone.geometry)) {
    return c.json({ error: "threat-zone polygon geometry is required", status: "error" }, 400);
  }
  try {
    const [result, structures] = await Promise.all([
      lookupCriticalInfrastructure(zones),
      Promise.allSettled(zones.map(zone => lookupStructures(zone))),
    ]);
    // Tier II follows the existing account restriction; do not return contacts,
    // inventory quantities, or other private filing fields here.
    const account = accountForRequest(c);
    let tier2Available = false;
    let tier2: CriticalFacility[] = [];
    if (account && account.plan !== "commander_trial") {
      try {
        const rows = await getDb().select().from(schema.tier2Facilities);
        tier2 = rows.filter(row => row.latitude != null && row.longitude != null
          && Number.isFinite(row.latitude) && Number.isFinite(row.longitude)
          && Math.abs(row.latitude) <= 90 && Math.abs(row.longitude) <= 180
          && !row.deRegistrationDate).map(row => ({
          id: `tier2:${row.id}`, name: row.facilityName || row.companyName || "Unnamed Tier II facility",
          category: "tier2", latitude: row.latitude!, longitude: row.longitude!,
          source: "EMERGENZ imported Tier II", sourceUpdatedAt: row.lastModifiedDate || row.filingYear,
          retrievedAt: row.importedAt, metadata: { filingYear: row.filingYear, coordinateSource: row.coordinateSource },
        }));
        tier2Available = true;
      } catch { /* Keep external results available when local inventory is unavailable. */ }
    }
    const local = classifyFacilitiesByThreatZone(zones, tier2);
    const enriched = result.zones.map((zone, index) => {
      const structureResult = structures[index];
      return { ...zone, structures: structureResult?.status === "fulfilled" ? structureResult.value : null,
        structureStatus: structureResult?.status === "fulfilled" ? "available" : "unavailable",
        tier2Count: tier2Available ? local.zones[index].facilities.length : null,
        facilities: [...zone.facilities, ...local.zones[index].facilities],
        facilityCounts: { ...zone.facilityCounts, tier2: local.zones[index].facilities.length },
      };
    });
    const partial = result.status !== "available" || structures.some(row => row.status === "rejected") || !tier2Available;
    const anyAvailable = result.status !== "error" || structures.some(row => row.status === "fulfilled") || tier2Available;
    return c.json({ ...result, status: anyAvailable ? partial ? "stale" : "available" : "error", zones: enriched,
      affectedFacilities: [...result.affectedFacilities, ...local.affectedFacilities],
      coverageGaps: ["Building footprint counts are cumulative within each contour; smaller or unmapped structures may be absent.", "Tier II counts cover only authorized imported records with valid coordinates.", ...result.coverageGaps],
    }, anyAvailable ? 200 : 502);
  } catch (error) {
    return c.json({
      status: "error",
      error: error instanceof Error ? error.message : "Threat-zone facility lookup failed",
    }, 502);
  }
});

// Keep Census geography queries on the server so browser CORS, provider
// headers, and transient ArcGIS failures do not leave the Threat Zone card in
// an indefinite loading state. The returned totals are intersecting Census
// geography context, not clipped population estimates.
app.post("/api/threat-zones/census", async (c) => {
  const body = await c.req.json().catch(() => null) as { ring?: unknown } | null;
  const ring = Array.isArray(body?.ring)
    ? body.ring.filter((point): point is [number, number] => Array.isArray(point)
      && point.length >= 2
      && Number.isFinite(Number(point[0]))
      && Number.isFinite(Number(point[1]))
      && Math.abs(Number(point[0])) <= 180
      && Math.abs(Number(point[1])) <= 90)
      .map(([longitude, latitude]) => [Number(longitude), Number(latitude)] as [number, number])
    : [];
  if (ring.length < 4) return c.json({ error: "a closed threat-zone ring is required", status: "error" }, 400);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) {
    return c.json({ error: "the threat-zone ring must be closed", status: "error" }, 400);
  }
  const statistics = JSON.stringify([
    { statisticType: "sum", onStatisticField: "POP100", outStatisticFieldName: "population" },
    { statisticType: "sum", onStatisticField: "HU100", outStatisticFieldName: "housing" },
    { statisticType: "count", onStatisticField: "OBJECTID", outStatisticFieldName: "blocks" },
  ]);
  const parameters = new URLSearchParams({
    f: "json",
    where: "1=1",
    geometry: JSON.stringify({ rings: [ring] }),
    geometryType: "esriGeometryPolygon",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outStatistics: statistics,
    returnGeometry: "false",
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const endpoint = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/10/query";
    const response = await fetch(`${endpoint}?${parameters}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`Census request failed (${response.status})`);
    const payload = await response.json() as { error?: { message?: string }; features?: Array<{ attributes?: Record<string, unknown> }> };
    if (payload.error) throw new Error(payload.error.message || "Census query failed");
    const attributes = payload.features?.[0]?.attributes || {};
    const numeric = (value: unknown) => value === null || value === undefined || value === ""
      ? null
      : Number.isFinite(Number(value)) ? Number(value) : null;
    c.header("Cache-Control", "no-store");
    return c.json({
      source: "2020 Census blocks",
      status: "available",
      population: numeric(attributes.population),
      housing: numeric(attributes.housing),
      blocks: numeric(attributes.blocks),
      retrievedAt: new Date().toISOString(),
    });
  } catch (error) {
    return c.json({
      source: "2020 Census blocks",
      status: "unavailable",
      error: error instanceof Error ? error.message : "Census query unavailable",
    }, 502);
  } finally {
    clearTimeout(timeout);
  }
});

// ─── Incident-owned FEMA ICS form drafts ──────────────────────────────
app.get("/api/ics-forms", (c) =>
  c.json({
    forms: icsForms.map(([id, title]) => ({ id, title })),
  }),
);

app.get("/api/ics-forms/:formId/blank", async (c) => {
  const loaded = await loadIcsPdf(c.req.param("formId"));
  if (!loaded) return c.json({ error: "ICS form not found" }, 404);
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `inline; filename="ICS-${loaded.definition[0]}-blank.pdf"`);
  return c.body(new Uint8Array(await fillIcsPdf(loaded.pdf, loaded.definition[0], {}, () => '')));
});

app.get("/api/ics-forms/:formId/original", async (c) => {
  const definition = getIcsForm(c.req.param("formId"));
  if (!definition) return c.json({ error: "ICS form not found" }, 404);
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `inline; filename="${definition[2]}"`);
  return c.body(new Uint8Array(await readFile(path.join(icsFormDirectory, definition[2]))));
});

app.post("/api/ics-forms/:formId/prepare", async (c) => {
  const loaded = await loadIcsPdf(c.req.param("formId"));
  if (!loaded) return c.json({ error: "ICS form not found" }, 404);
  const incident = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!incident || typeof incident !== "object")
    return c.json({ error: "incident is required" }, 400);
  const account = accountForRequest(c);
  if (account && typeof incident.incidentId === "string") {
    const owned = getDb().select({ id: schema.incidents.id }).from(schema.incidents)
      .where(and(eq(schema.incidents.id, incident.incidentId), eq(schema.incidents.organizationId, account.organizationId))).get();
    if (!owned) return c.json({ error: "Incident is not available to this organization" }, 404);
  }
  const savedFields =
    (incident.icsForms as Record<string, { fields?: Record<string, unknown> }> | undefined)?.[
      loaded.definition[0]
    ]?.fields || {};
  const fields = loaded.pdf
    .getForm()
    .getFields()
    .filter((field): field is PDFTextField => field instanceof PDFTextField)
    .map((field) => {
      const hasSaved = Object.prototype.hasOwnProperty.call(savedFields, field.getName());
      const saved = textValue(savedFields[field.getName()]);
      const automatic = automaticIcsValue(field.getName(), incident, loaded.definition[0]);
      const widget = field.acroField.getWidgets()[0];
      const pageIndex = widget
        ? loaded.pdf.getPages().findIndex((page) => page.ref === widget.P())
        : -1;
      const rect = widget?.getRectangle();
      const page = pageIndex >= 0 ? loaded.pdf.getPages()[pageIndex] : undefined;
      return {
        name: field.getName(),
        value: hasSaved ? saved : automatic,
        source: hasSaved ? "manual" : automatic ? "automatic" : "blank",
        multiline: field.isMultiline(),
        // Coordinates keep the editor and PDF evidence tied to the original
        // FEMA field placement; the browser UI can use them for direct-form
        // overlays without guessing from field names.
        page: pageIndex >= 0 ? pageIndex + 1 : 1,
        rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
        pageSize: page ? { width: page.getWidth(), height: page.getHeight() } : null,
      };
    });
  return c.json({ id: loaded.definition[0], title: loaded.definition[1], pages: loaded.pdf.getPageCount(),
    format: loaded.definition[0] === "NOTES" ? 'EMERGENZ notes worksheet' : 'Incident worksheet mapped to original FEMA form', fields, continuations: recordedIcsContinuations(loaded.definition[0],incident) });
});

app.post("/api/ics-forms/:formId/pdf", async (c) => {
  const loaded = await loadIcsPdf(c.req.param("formId"));
  if (!loaded) return c.json({ error: "ICS form not found" }, 404);
  const incident = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!incident || typeof incident !== "object")
    return c.json({ error: "incident is required" }, 400);
  const account = accountForRequest(c);
  if (account && typeof incident.incidentId === "string") {
    const owned = getDb().select({ id: schema.incidents.id }).from(schema.incidents)
      .where(and(eq(schema.incidents.id, incident.incidentId), eq(schema.incidents.organizationId, account.organizationId))).get();
    if (!owned) return c.json({ error: "Incident is not available to this organization" }, 404);
  }
  const bytes = await fillIcsPdf(loaded.pdf, loaded.definition[0], incident,
    (name) => automaticIcsValue(name, incident, loaded.definition[0]));
  const safeName =
    `${textValue(incident.incidentName) || "incident"}-${loaded.definition[0]}`.replace(
      /[^a-z0-9-]+/gi,
      "-",
    );
  c.header("Content-Type", "application/pdf");
  c.header("Content-Disposition", `inline; filename="${safeName}.pdf"`);
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return c.body(body);
});

// ─── Durable incident reports ──────────────────────────────────────────
app.get("/api/incidents", async (c) => {
  const account = accountForRequest(c);
  const db = getDb();
  const rows = await db.select().from(schema.incidents)
    .where(eq(schema.incidents.organizationId, account?.organizationId || "default-org"));
  const members = rows.length ? await db.select().from(schema.incidentMembers).where(eq(schema.incidentMembers.organizationId, account?.organizationId || "default-org")) : [];
  const memberIncidentIds = new Set(members.filter((member) => member.username === account?.username).map((member) => member.incidentId));
  const restrictedIncidentIds = new Set(members.map((member) => member.incidentId));
  const creatorIncidentIds = new Set(rows.flatMap((row) => {
    try { return account && JSON.parse(row.report).createdBy === account.username ? [row.id] : []; } catch { return []; }
  }));
  const incidents = rows.filter((row) => row.status !== "Deleted" && (!account || account.role === "owner" || !restrictedIncidentIds.has(row.id) || memberIncidentIds.has(row.id) || creatorIncidentIds.has(row.id))).flatMap((row) => {
    try {
      const report = JSON.parse(row.report) as Record<string, unknown>;
      const isCreator = account && report.createdBy === account.username;
      if (account && account.role !== "owner" && restrictedIncidentIds.has(row.id) && !memberIncidentIds.has(row.id) && !isCreator) return [];
      return [{ ...Object.fromEntries(Object.entries(report).filter(([key]) => !["_syncFingerprint", "_syncMutation"].includes(key))), incidentId: row.id, status: row.status, _syncRevision: row.revision, _syncUpdatedAt: row.updatedAt }];
    } catch {
      return [];
    }
  });
  return c.json({ incidents, deletedIds: rows.filter((row) => row.status === "Deleted").map((row) => row.id) });
});

app.post("/api/incidents", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { incidents?: unknown[] } | null;
  if (!body || !Array.isArray(body.incidents))
    return c.json({ error: "incidents must be an array" }, 400);

  const incidents = body.incidents.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).incidentId === "string",
  );
  const accepted: Array<{ incidentId: string; revision: number }> = [];
  const conflicts: Array<{ incidentId: string; reason: string; server: Record<string, unknown> }> = [];
  let ignored = 0;
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  getDb().transaction((tx) => {
    for (const incident of incidents) {
      const id = incident.incidentId as string;
      const existing = tx.select().from(schema.incidents).where(eq(schema.incidents.id, id)).get();
      const {
        _syncRevision: _baseRevision,
        _syncFingerprint: _oldFingerprint,
        _syncMutation: mutation,
        _syncUpdatedAt: _updatedAt,
        ...incomingContent
      } = incident;
      void _baseRevision; void _oldFingerprint; void _updatedAt;
      const canonicalIncoming = JSON.stringify(canonicalIncidentContent(incomingContent));
      const fingerprint = createHash('sha256').update(canonicalIncoming).digest('hex');
      if (existing && existing.organizationId !== organizationId) {
        conflicts.push({ incidentId: id, reason: 'not-authorized', server: { incidentId: id, status: 'Unavailable', _syncRevision: existing.revision, authorization: 'tenant', recoverable: true } });
        ignored += 1;
        continue;
      }
      if (existing) {
        let previous: Record<string, unknown> = {};
        try { previous = JSON.parse(existing.report); } catch { /* retain recoverable record */ }
        if (account && account.role !== "owner") {
          const memberships = tx.select().from(schema.incidentMembers).where(eq(schema.incidentMembers.incidentId, id)).all();
          const isMember = memberships.some((member) => member.username === account.username);
          const isCreator = previous.createdBy === account.username;
          const isOwner = account.role === 'owner';
          // Legacy records without an explicit creator or membership cannot
          // be claimed by the next authenticated user. An owner or an
          // already recorded creator may reconcile the missing membership.
          if (!isMember && !isCreator && !isOwner) {
            conflicts.push({ incidentId: id, reason: 'not-authorized', server: { incidentId: id, status: 'Unavailable', _syncRevision: existing.revision, authorization: memberships.length ? 'membership' : 'legacy-ownership', recoverable: true } });
            ignored += 1;
            continue;
          }
        }
        const storedContent = Object.fromEntries(Object.entries(previous).filter(([key]) => !['_syncFingerprint', '_syncMutation', '_syncUpdatedAt'].includes(key)));
        if (existing.status !== 'Deleted' && canonicalIncoming === JSON.stringify(canonicalIncidentContent(storedContent))) {
          accepted.push({ incidentId: id, revision: existing.revision });
          continue;
        }
        if (existing.status !== 'Deleted' && typeof mutation === 'string'
          && mutation === previous._syncMutation && fingerprint === previous._syncFingerprint) {
          accepted.push({ incidentId: id, revision: existing.revision });
          continue;
        }
        if (existing.status === "Deleted" || (existing.status === "Completed" && incident.status !== "Completed")
          || incident._syncRevision !== existing.revision) {
          conflicts.push({ incidentId: id, reason: existing.status === 'Deleted' ? 'deleted' : 'revision-changed',
            server: { ...Object.fromEntries(Object.entries(previous).filter(([key]) => !["_syncFingerprint", "_syncMutation"].includes(key))), incidentId: id, status: existing.status, _syncRevision: existing.revision, _syncUpdatedAt: existing.updatedAt } });
          ignored += 1;
          continue;
        }
      }
      const revision = (existing?.revision || 0) + 1;
      const record = { ...incomingContent };
      if (Array.isArray(record.weatherBriefs)) {
        const submittedBy = account ? { username: account.username, displayName: account.displayName } : { username: "local-user", displayName: "Local operator" };
        const weatherBriefs = record.weatherBriefs.filter((item) => item && typeof item === "object").map((item) => {
          const brief = item as Record<string, unknown>;
          return brief.deliveryStatus === "pending-offline"
            ? { ...brief, deliveryStatus: "confirmed", submittedAt: brief.submittedAt || new Date().toISOString(), submittedBy: brief.submittedBy || submittedBy }
            : brief;
        });
        record.weatherBriefs = weatherBriefs;
        const latestId = record.latestCommandWeatherBrief && typeof record.latestCommandWeatherBrief === "object" ? (record.latestCommandWeatherBrief as Record<string, unknown>).id : null;
        if (latestId) record.latestCommandWeatherBrief = weatherBriefs.find((brief) => brief.id === latestId) || record.latestCommandWeatherBrief;
      }
      if (typeof mutation === 'string') record._syncMutation = mutation;
      record._syncFingerprint = fingerprint;
      if (account) {
        record.lastSavedBy = { username: account.username, displayName: account.displayName, at: new Date().toISOString() };
        if (!record.preparedBy) { record.preparedBy = account.displayName; record.preparedByUserId = account.username; record.preparedBySource = 'account-profile'; }
        if (!existing) record.createdBy = account.username;
      }
      const status = typeof record.status === "string" ? record.status : "Active";
      tx.insert(schema.incidents).values({ id, organizationId, status, report: JSON.stringify(record), revision })
        .onConflictDoUpdate({ target: schema.incidents.id,
          set: { organizationId, status, report: JSON.stringify(record), revision, updatedAt: sql`(datetime('now'))` } }).run();
      if (!existing && account) tx.insert(schema.incidentMembers).values({ incidentId: id, organizationId, username: account.username, role: account.role === 'owner' ? 'owner' : 'creator' }).onConflictDoNothing().run();
      if (existing && account && account.role !== 'owner') tx.insert(schema.incidentMembers).values({ incidentId: id, organizationId, username: account.username, role: 'creator' }).onConflictDoNothing().run();
      accepted.push({ incidentId: id, revision });
    }
  });
  return c.json({ saved: accepted.length, ignored, accepted, conflicts }, conflicts.length ? 409 : 200);
});

// Weather assessments are incident events, not a client-only notification.
// Persist them through the same tenant and membership boundary as the parent
// incident, and make retries idempotent so a lost response cannot duplicate a
// chronological Weather Log entry.
app.post("/api/incidents/:incidentId/weather-briefs", async (c) => {
  const account = accountForRequest(c);
  const organizationId = account?.organizationId || "default-org";
  const incidentId = c.req.param("incidentId");
  const body = await c.req.json().catch(() => null) as { brief?: unknown } | null;
  const submitted = body?.brief && typeof body.brief === "object" ? body.brief as Record<string, unknown> : null;
  if (!submitted || submitted.incidentId !== incidentId || typeof submitted.id !== "string") {
    return c.json({ ok: false, error: "A valid incident-bound weather brief is required" }, 400);
  }
  const result = getDb().transaction((tx) => {
    const row = tx.select().from(schema.incidents).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId))).get();
    if (!row) return { error: "Incident is not available to this organization", status: 404 } as const;
    let previous: Record<string, unknown>;
    try { previous = JSON.parse(row.report) as Record<string, unknown>; } catch { return { error: "Incident record is unreadable", status: 409 } as const; }
    if (!eligibleWeatherIncident(row, previous)) return { error: "A valid active incident is required before sending weather to Command", status: 409 } as const;
    if (account && account.role !== "owner") {
      const members = tx.select().from(schema.incidentMembers).where(and(eq(schema.incidentMembers.incidentId, incidentId), eq(schema.incidentMembers.organizationId, organizationId))).all();
      if (members.length && !members.some((member) => member.username === account.username) && previous.createdBy !== account.username) {
        return { error: "Incident membership approval is required before sending weather to Command", status: 403 } as const;
      }
    }
    const dedupeKey = weatherBriefDedupeKey(submitted, incidentId);
    const briefs = Array.isArray(previous.weatherBriefs) ? previous.weatherBriefs.filter((item) => item && typeof item === "object") as Record<string, unknown>[] : [];
    const duplicate = briefs.find((brief) => brief.dedupeKey === dedupeKey);
    if (duplicate) {
      return { ok: true, duplicate: true, revision: row.revision, incident: { ...previous, incidentId, status: row.status, _syncRevision: row.revision, _syncUpdatedAt: row.updatedAt }, brief: duplicate } as const;
    }
    const submittedAt = new Date().toISOString();
    const submittedBy = { username: account?.username || "local-user", displayName: account?.displayName || "Local operator" };
    const record: Record<string, unknown> = { ...submitted, dedupeKey, incidentId, createdAt: submittedAt, submittedAt, submittedBy, deliveryStatus: "confirmed", acknowledgedAt: null };
    const observation = weatherObservationFromBrief(record, submittedBy, submittedAt, dedupeKey);
    const observations = Array.isArray(previous.weatherObservations) ? previous.weatherObservations.filter((item) => item && typeof item === "object") as Record<string, unknown>[] : [];
    const notes = Array.isArray(previous.incidentNotes) ? previous.incidentNotes : [];
    const top = Array.isArray(record.operationalImpacts) ? record.operationalImpacts[0] as Record<string, unknown> | undefined : undefined;
    const noteText = [`WEATHER BRIEF · ${new Date(observation.observedAt as string).toLocaleString()}`, top?.title ? `${top.title}: ${top.summary || ""}` : "No significant operational weather impacts identified.", `Source: ${observation.source}`].join("\n");
    const next = {
      ...previous,
      incidentId,
      weatherBriefs: [...briefs, record],
      weatherObservations: [...observations, observation].sort((left, right) => Date.parse(String(left.observedAt || "")) - Date.parse(String(right.observedAt || ""))),
      weatherSnapshot: { ...(previous.weatherSnapshot && typeof previous.weatherSnapshot === "object" ? previous.weatherSnapshot as Record<string, unknown> : {}), ...observation, source: observation.source },
      weather: observation.atmosphericConditions || previous.weather || "",
      weatherSource: observation.source,
      weatherObservationTime: observation.observedAt,
      latestCommandWeatherBrief: record,
      incidentNotes: [...notes, { createdAt: submittedAt, text: noteText, source: "Weather Intelligence", weatherBriefId: record.id, submittedBy }],
      updatedAt: submittedAt,
    };
    const revision = row.revision + 1;
    tx.update(schema.incidents).set({ report: JSON.stringify(next), revision, updatedAt: submittedAt }).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId), eq(schema.incidents.revision, row.revision))).run();
    return { ok: true, duplicate: false, persisted: true, revision, incident: { ...next, status: row.status, _syncRevision: revision, _syncUpdatedAt: submittedAt }, brief: record } as const;
  });
  if ("error" in result) return c.json({ ok: false, error: result.error }, result.status as 400 | 403 | 404 | 409);
  return c.json(result, result.duplicate ? 200 : 201);
});

app.delete("/api/incidents/:incidentId", async (c) => {
  const incidentId = c.req.param("incidentId");
  const organizationId = accountForRequest(c)?.organizationId || "default-org";
  const [incident] = await getDb().select().from(schema.incidents).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId)));
  if (!incident) return c.json({ error: "Incident report not found" }, 404);
  if (incident.status !== "Completed") return c.json({ error: "Active incident reports cannot be deleted" }, 409);
  await getDb().update(schema.incidents).set({
    status: "Deleted",
    revision: sql`${schema.incidents.revision} + 1`,
    report: JSON.stringify({ incidentId, status: "Deleted" }),
    updatedAt: sql`(datetime('now'))`,
  }).where(and(eq(schema.incidents.id, incidentId), eq(schema.incidents.organizationId, organizationId)));
  return c.json({ deleted: incidentId });
});

// ─── Sync (delta since last sync) ───────────────────────────────────────
app.get("/api/sync/:clientId", async (c) => {
  const db = getDb();
  const clientId = c.req.param("clientId");
  const organizationId = accountForRequest(c)?.organizationId || "default-org";
  const _since = c.req.query("since"); // ISO timestamp (reserved for future delta sync)
  void _since;

  // Update sync state
  await db
    .insert(schema.syncState)
    .values({ clientId: `${organizationId}:${clientId}` })
    .onConflictDoUpdate({
      target: schema.syncState.clientId,
      set: { lastSyncAt: sql`(datetime('now'))` },
    });

  const manifest = await db.select().from(schema.dataSources);
  const chemicals = await db.select().from(schema.chemicals);
  const npg = await db.select().from(schema.npgRecords);
  const erg = await db.select().from(schema.ergTable1);
  const thresholds = await db.select().from(schema.thresholds);
  const facilities = await db.select().from(schema.facilities);
  const facilityChemicals = await db.select().from(schema.facilityChemicals);

  return c.json({
    version: new Date().toISOString().slice(0, 10),
    syncedAt: new Date().toISOString(),
    manifest: manifest.map((r) => ({
      key: r.key,
      edition: r.edition,
      license: r.license,
      recordCount: r.recordCount,
    })),
    chemicals,
    npg,
    erg,
    thresholds,
    facilities,
    facilityChemicals,
  });
});

// ─── Health ─────────────────────────────────────────────────────────────
app.get("/health", (c) => c.json({ ok: true, ts: new Date().toISOString() }));

export default app;

