// Drizzle ORM schema — SQLite.
// Defines all tables for the Hazmat Response Support backend.

import { sqliteTable, text, integer, real, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

// ─── Legacy application source-layer cache (not the identity master) ─────
export const chemicals = sqliteTable(
  "chemicals",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    synonyms: text("synonyms").notNull().default("'[]'"),
    cas: text("cas"),
    un: text("un"),
    na: text("na"),
    hazardClass: text("hazard_class").notNull().default("'[]'"),
    packingGroup: text("packing_group"),
    ergGuide: text("erg_guide"),
    placard: text("placard"),
    ppe: text("ppe").notNull().default("'[]'"),
    isolation: text("isolation").notNull().default("'{}'"),
    firstAid: text("first_aid").notNull().default("'[]'"),
    reactivity: text("reactivity").notNull().default("'[]'"),
    incompatibilities: text("incompatibilities").notNull().default("'[]'"),
    sdsUrl: text("sds_url"),
    sources: text("sources").notNull().default("'[]'"),
    molecularWeight: text("molecular_weight"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    nameIdx: index("idx_chemicals_name").on(t.name),
    casIdx: index("idx_chemicals_cas").on(t.cas),
    unIdx: index("idx_chemicals_un").on(t.un),
    ergIdx: index("idx_chemicals_erg").on(t.ergGuide),
  }),
);

// Chemical Companion is the master identity store. These operational tables retain
// source-layer records and reviewed links without copying them into the master table.
export const transportationIdentifiers = sqliteTable(
  "transportation_identifier",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    identifierType: text("identifier_type").notNull(),
    identifierValue: text("identifier_value").notNull(),
    normalizedIdentifierValue: text("normalized_identifier_value").notNull(),
    properShippingName: text("proper_shipping_name"),
    hazardClass: text("hazard_class"),
    packingGroup: text("packing_group"),
    ergGuide: text("erg_guide"),
    source: text("source").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    sourceStatus: text("source_status").notNull(),
    reviewStatus: text("review_status").notNull().default("requires_review"),
    notes: text("notes"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    identifierIdx: index("idx_transport_identifier_value").on(t.normalizedIdentifierValue),
    sourceRecordIdx: uniqueIndex("uq_transport_source_record").on(t.source, t.sourceRecordId),
  }),
);

export const chemicalTransportLinks = sqliteTable(
  "chemical_transport_link",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    masterChemicalId: integer("master_chemical_id").notNull(),
    transportationIdentifierId: integer("transportation_identifier_id").notNull(),
    linkType: text("link_type").notNull(),
    confidence: text("confidence"),
    reviewStatus: text("review_status").notNull().default("requires_review"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    notes: text("notes"),
  },
  (t) => ({
    masterIdx: index("idx_transport_link_master").on(t.masterChemicalId),
    transportIdx: index("idx_transport_link_identifier").on(t.transportationIdentifierId),
    linkIdx: uniqueIndex("uq_chemical_transport_link").on(t.masterChemicalId, t.transportationIdentifierId),
  }),
);

export const chemicalSourceLinks = sqliteTable(
  "chemical_source_link",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    masterChemicalId: integer("master_chemical_id").notNull(),
    sourceName: text("source_name").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    sourceIdentifierType: text("source_identifier_type"),
    sourceIdentifierValue: text("source_identifier_value"),
    matchBasis: text("match_basis").notNull(),
    confidence: text("confidence"),
    reviewStatus: text("review_status").notNull().default("requires_review"),
    sourceVersion: text("source_version"),
    importedAt: text("imported_at").notNull().default(sql`(datetime('now'))`),
    notes: text("notes"),
  },
  (t) => ({
    masterIdx: index("idx_source_link_master").on(t.masterChemicalId),
    sourceIdx: uniqueIndex("uq_chemical_source_link").on(t.masterChemicalId, t.sourceName, t.sourceRecordId),
  }),
);

export const chemicalSourceFacts = sqliteTable(
  "chemical_source_fact",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    masterChemicalId: integer("master_chemical_id").notNull(),
    sourceName: text("source_name").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    factCategory: text("fact_category").notNull(),
    factName: text("fact_name").notNull(),
    factValue: text("fact_value").notNull(),
    factUnits: text("fact_units"),
    sourceStatus: text("source_status").notNull(),
    sourceVersion: text("source_version"),
    limitations: text("limitations"),
    importedAt: text("imported_at").notNull().default(sql`(datetime('now'))`),
    notes: text("notes"),
  },
  (t) => ({
    masterIdx: index("idx_source_fact_master").on(t.masterChemicalId),
    categoryIdx: index("idx_source_fact_category").on(t.factCategory),
  }),
);

// ─── NIOSH Pocket Guide records ──────────────────────────────────────────
export const npgRecords = sqliteTable(
  "npg_records",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    synonyms: text("synonyms").notNull().default("'[]'"),
    cas: text("cas"),
    rtecs: text("rtecs"),
    formula: text("formula"),
    exposureLimits: text("exposure_limits").notNull().default("'{}'"),
    physical: text("physical").notNull().default("'{}'"),
    health: text("health").notNull().default("'{}'"),
    ppe: text("ppe").notNull().default("'{}'"),
    reactivity: text("reactivity").notNull().default("'{}'"),
    sources: text("sources").notNull().default("'[]'"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    nameIdx: index("idx_npg_name").on(t.name),
    casIdx: uniqueIndex("uq_npg_cas").on(t.cas),
  }),
);

// ─── ERG 2024 Table 1 distances ──────────────────────────────────────────
export const ergTable1 = sqliteTable(
  "erg_table_1",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    un: text("un").notNull(),
    name: text("name").notNull(),
    guide: text("guide").notNull(),
    smallInitialDayFt: integer("small_initial_day_ft").notNull(),
    smallProtectiveDayMi: text("small_protective_day_mi").notNull(),
    largeInitialDayFt: integer("large_initial_day_ft").notNull(),
    largeProtectiveDayMi: text("large_protective_day_mi").notNull(),
    smallInitialNightFt: integer("small_initial_night_ft").notNull(),
    smallProtectiveNightMi: text("small_protective_night_mi").notNull(),
    largeInitialNightFt: integer("large_initial_night_ft").notNull(),
    largeProtectiveNightMi: text("large_protective_night_mi").notNull(),
    isWaterReactive: integer("is_water_reactive").notNull().default(0),
    waterReactiveName: text("water_reactive_name"),
    tih: integer("tih").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    unIdx: index("idx_erg_un").on(t.un),
    guideIdx: index("idx_erg_guide").on(t.guide),
  }),
);

// ─── AEGL / ERPG / TEEL thresholds ───────────────────────────────────────
export const thresholds = sqliteTable(
  "thresholds",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    chemicalId: text("chemical_id").notNull(),
    kind: text("kind").notNull(),
    level: integer("level").notNull(),
    valuePpm: text("value_ppm").notNull(),
    notes: text("notes"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    chemIdx: index("idx_thresholds_chem").on(t.chemicalId),
    kindLevelIdx: uniqueIndex("uq_thresholds_chem_kind_level").on(t.chemicalId, t.kind, t.level),
  }),
);

// ─── Facilities (Tier II) ────────────────────────────────────────────────
export const facilities = sqliteTable(
  "facilities",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    address: text("address").notNull(),
    lat: text("lat"),
    lng: text("lng"),
    dunn: text("dunn"),
    ehsFlag: integer("ehs_flag").notNull().default(0),
    source: text("source").notNull(),
    lastUpdated: text("last_updated").notNull(),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    nameIdx: index("idx_facilities_name").on(t.name),
    dunnIdx: index("idx_facilities_dunn").on(t.dunn),
  }),
);

// Normalized E-Plan Tier II facility records. This is intentionally separate from
// the legacy facilities table so the national import can evolve without changing
// existing facility-search behavior.
export const tier2Facilities = sqliteTable(
  "tier2_facilities",
  {
    id: text("id").primaryKey(),
    sourceFacilityId: text("source_facility_id").notNull(),
    stateFacilityId: text("state_facility_id"),
    facilityName: text("facility_name"),
    companyName: text("company_name"),
    street: text("street"),
    city: text("city"),
    county: text("county"),
    state: text("state"),
    zip: text("zip"),
    latitude: real("latitude"),
    longitude: real("longitude"),
    coordinateSource: text("coordinate_source"),
    // E-Plan publishes labels such as "2025(Tier2)"; retain the source context.
    filingYear: text("filing_year"),
    filingType: text("filing_type"),
    maximumOccupants: integer("maximum_occupants"),
    manned: text("manned").notNull().default("unknown"),
    sicCode: text("sic_code"),
    naicsCode: text("naics_code"),
    lastModifiedDate: text("last_modified_date"),
    firstSubmitDate: text("first_submit_date"),
    deRegistrationDate: text("de_registration_date"),
    hasDocuments: integer("has_documents", { mode: "boolean" }),
    facilityNote: text("facility_note"),
    sourceSystem: text("source_system").notNull(),
    importedAt: text("imported_at").notNull(),
  },
  (t) => ({
    sourceFacilityIdx: uniqueIndex("uq_tier2_facility_source").on(t.sourceSystem, t.sourceFacilityId),
    coordinateIdx: index("idx_tier2_facilities_coordinates").on(t.latitude, t.longitude),
    stateIdx: index("idx_tier2_facilities_state").on(t.state),
  }),
);

// Future E-Plan chemical inventory import target. No chemical rows are created
// by the Facility Info importer; sourceFacilityId is the stable join key.
export const tier2Chemicals = sqliteTable(
  "tier2_chemicals",
  {
    id: text("id").primaryKey(),
    // Internal relationship to the normalized facility row. sourceFacilityId
    // remains for source-level traceability and backwards-compatible imports.
    facilityId: text("facility_id").references(() => tier2Facilities.id, { onDelete: "cascade" }),
    sourceFacilityId: text("source_facility_id").notNull(),
    chemicalName: text("chemical_name"),
    casNumber: text("cas_number"),
    ehsStatus: text("ehs_status"),
    maximumQuantity: text("maximum_quantity"),
    averageDailyQuantity: text("average_daily_quantity"),
    maximumAmountLargestContainer: text("maximum_amount_largest_container"),
    physicalState: text("physical_state"),
    hazardFlags: text("hazard_flags"),
    storageInformation: text("storage_information"),
    sourceSystem: text("source_system").notNull(),
    importedAt: text("imported_at").notNull(),
  },
  (t) => ({
    facilityIdx: index("idx_tier2_chemicals_facility").on(t.facilityId),
    sourceFacilityIdx: index("idx_tier2_chemicals_source_facility").on(t.sourceFacilityId),
  }),
);

export const tier2FacilityContacts = sqliteTable(
  "tier2_facility_contacts",
  {
    id: text("id").primaryKey(),
    facilityId: text("facility_id").references(() => tier2Facilities.id, { onDelete: "cascade" }),
    sourceFacilityId: text("source_facility_id").notNull(),
    contactType: text("contact_type"),
    name: text("name"),
    email: text("email"),
    phone24Hour: text("phone_24_hour"),
    workPhone: text("work_phone"),
    sourceSystem: text("source_system").notNull(),
    importedAt: text("imported_at").notNull(),
  },
  (t) => ({
    facilityIdx: index("idx_tier2_contacts_facility").on(t.facilityId),
    sourceFacilityIdx: index("idx_tier2_contacts_source_facility").on(t.sourceFacilityId),
  }),
);

// ─── Facility ↔ Chemical inventory ───────────────────────────────────────
export const facilityChemicals = sqliteTable(
  "facility_chemicals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    facilityId: text("facility_id").notNull(),
    chemicalId: text("chemical_id").notNull(),
    maxDailyAmountValue: text("max_daily_amount_value").notNull(),
    maxDailyAmountUnit: text("max_daily_amount_unit").notNull(),
    container: text("container"),
    conditions: text("conditions"),
    lastReportedYear: integer("last_reported_year").notNull(),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    facilityIdx: index("idx_fc_facility").on(t.facilityId),
    chemicalIdx: index("idx_fc_chemical").on(t.chemicalId),
  }),
);

// ─── Data sources manifest ───────────────────────────────────────────────
export const dataSources = sqliteTable(
  "data_sources",
  {
    key: text("key").primaryKey(),
    edition: text("edition"),
    license: text("license"),
    recordCount: integer("record_count").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
);

// ─── Sync state ──────────────────────────────────────────────────────────
export const syncState = sqliteTable(
  "sync_state",
  {
    clientId: text("client_id").primaryKey(),
    lastSyncAt: text("last_sync_at").notNull().default(sql`(datetime('now'))`),
    lastDataVersion: text("last_data_version"),
  },
);

// Public customer-interest submissions. Keep the request record separate from
// the operational incident database so a marketing form can never mutate field
// response data.
export const customerRequests = sqliteTable(
  "customer_requests",
  {
    id: text("id").primaryKey(),
    requestType: text("request_type").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    organization: text("organization").notNull(),
    phone: text("phone"),
    message: text("message"),
    source: text("source"),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull().default("received"),
    ipHash: text("ip_hash"),
    organizationId: text("organization_id"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    denialReason: text("denial_reason"),
    trialEndsAt: integer("trial_ends_at"),
    activationUsername: text("activation_username"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    requesterUserId: text("requester_user_id"),
    priority: text("priority").notNull().default("normal"),
    unread: integer("unread").notNull().default(1),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    emailIdx: index("idx_customer_requests_email").on(t.email),
    createdIdx: index("idx_customer_requests_created").on(t.createdAt),
    idempotencyIdx: uniqueIndex("uq_customer_requests_idempotency").on(t.idempotencyKey),
  }),
);

export const supportMessages = sqliteTable(
  "support_messages",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull(),
    authorType: text("author_type").notNull(),
    authorUserId: text("author_user_id"),
    body: text("body").notNull(),
    privateNote: integer("private_note").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ requestIdx: index("idx_support_messages_request").on(t.requestId), createdIdx: index("idx_support_messages_created").on(t.createdAt) }),
);

export const emailDeliveries = sqliteTable(
  "email_deliveries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    requestId: text("request_id").notNull(),
    emailType: text("email_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    resendId: text("resend_id"),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    requestTypeIdx: uniqueIndex("uq_email_delivery_request_type").on(t.requestId, t.emailType),
    idempotencyIdx: uniqueIndex("uq_email_delivery_idempotency").on(t.idempotencyKey),
  }),
);

export const emailEvents = sqliteTable(
  "email_events",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(),
    emailId: text("email_id"),
    payload: text("payload").notNull(),
    receivedAt: text("received_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({
    emailIdx: index("idx_email_events_email").on(t.emailId),
    typeIdx: index("idx_email_events_type").on(t.eventType),
  }),
);

// ─── Incident reports ───────────────────────────────────────────────────
export const incidents = sqliteTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    status: text("status").notNull(),
    report: text("report").notNull(),
    organizationId: text("organization_id").notNull().default("default-org"),
    revision: integer("revision").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ statusIdx: index("idx_incidents_status").on(t.status) }),
);

// Agency-owned preparedness records. The JSON payload keeps the existing
// offline-first editor extensible while the envelope provides tenant,
// authorization, revision, and audit boundaries on the server.
export const preIncidentPlans = sqliteTable(
  "pre_incident_plans",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().default("default-org"),
    ownerUsername: text("owner_username"),
    name: text("name").notNull(),
    planType: text("plan_type").notNull(),
    status: text("status").notNull().default("Draft"),
    payload: text("payload").notNull().default("{}"),
    revision: integer("revision").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ organizationIdx: index("idx_preplans_organization").on(t.organizationId), updatedIdx: index("idx_preplans_updated").on(t.updatedAt) }),
);

export const planningExercises = sqliteTable(
  "planning_exercises",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().default("default-org"),
    ownerUsername: text("owner_username"),
    name: text("name").notNull(),
    planType: text("plan_type").notNull().default("Tabletop Readiness Exercise"),
    status: text("status").notNull().default("Draft"),
    payload: text("payload").notNull().default("{}"),
    revision: integer("revision").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ organizationIdx: index("idx_exercises_organization").on(t.organizationId), updatedIdx: index("idx_exercises_updated").on(t.updatedAt) }),
);

export const planningMaps = sqliteTable(
  "planning_maps",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().default("default-org"),
    ownerUsername: text("owner_username"),
    name: text("name").notNull(),
    planType: text("plan_type").notNull().default("Planning Map"),
    status: text("status").notNull().default("Draft"),
    payload: text("payload").notNull().default("{}"),
    revision: integer("revision").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
    updatedAt: text("updated_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ organizationIdx: index("idx_planning_maps_organization").on(t.organizationId), updatedIdx: index("idx_planning_maps_updated").on(t.updatedAt) }),
);

export const incidentMembers = sqliteTable(
  "incident_members",
  {
    incidentId: text("incident_id").notNull(),
    organizationId: text("organization_id").notNull(),
    username: text("username").notNull(),
    role: text("role").notNull().default("member"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ membershipIdx: uniqueIndex("uq_incident_member").on(t.incidentId, t.username), organizationIdx: index("idx_incident_members_organization").on(t.organizationId) }),
);

export const incidentJoinRequests = sqliteTable(
  "incident_join_requests",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id").notNull(),
    organizationId: text("organization_id").notNull(),
    requesterUsername: text("requester_username").notNull(),
    requesterName: text("requester_name").notNull(),
    incidentName: text("incident_name").notNull(),
    address: text("address").notNull(),
    incidentNumber: text("incident_number"),
    status: text("status").notNull().default("pending"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: text("reviewed_at"),
    createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
  },
  (t) => ({ incidentIdx: index("idx_incident_join_requests_incident").on(t.incidentId), organizationIdx: index("idx_incident_join_requests_organization").on(t.organizationId) }),
);

export type ChemicalRow = typeof chemicals.$inferSelect;
export type TransportationIdentifierRow = typeof transportationIdentifiers.$inferSelect;
export type ChemicalTransportLinkRow = typeof chemicalTransportLinks.$inferSelect;
export type ChemicalSourceLinkRow = typeof chemicalSourceLinks.$inferSelect;
export type ChemicalSourceFactRow = typeof chemicalSourceFacts.$inferSelect;
export type NpgRow = typeof npgRecords.$inferSelect;
export type ErgRow = typeof ergTable1.$inferSelect;
export type Tier2FacilityRow = typeof tier2Facilities.$inferSelect;
export type Tier2ChemicalRow = typeof tier2Chemicals.$inferSelect;
export type Tier2FacilityContactRow = typeof tier2FacilityContacts.$inferSelect;
export type ThresholdRow = typeof thresholds.$inferSelect;
export type FacilityRow = typeof facilities.$inferSelect;
export type FacilityChemicalRow = typeof facilityChemicals.$inferSelect;
export type DataSourceRow = typeof dataSources.$inferSelect;
export type SyncStateRow = typeof syncState.$inferSelect;
export type CustomerRequestRow = typeof customerRequests.$inferSelect;
export type SupportMessageRow = typeof supportMessages.$inferSelect;
export type EmailDeliveryRow = typeof emailDeliveries.$inferSelect;
export type EmailEventRow = typeof emailEvents.$inferSelect;
export type IncidentRow = typeof incidents.$inferSelect;
export type PreIncidentPlanRow = typeof preIncidentPlans.$inferSelect;
export type PlanningExerciseRow = typeof planningExercises.$inferSelect;
export type PlanningMapRow = typeof planningMaps.$inferSelect;
export type IncidentMemberRow = typeof incidentMembers.$inferSelect;
export type IncidentJoinRequestRow = typeof incidentJoinRequests.$inferSelect;
