// SQLite schema init — creates all tables for local dev.
// Run with: npm run db:init-sqlite
// Creates the database file if it doesn't exist.

import { getRawConnection } from "./db.js";

const db = getRawConnection();
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS chemicals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  synonyms TEXT NOT NULL DEFAULT '[]',
  cas TEXT,
  un TEXT,
  na TEXT,
  hazard_class TEXT NOT NULL DEFAULT '[]',
  packing_group TEXT,
  erg_guide TEXT,
  placard TEXT,
  ppe TEXT NOT NULL DEFAULT '[]',
  isolation TEXT NOT NULL DEFAULT '{}',
  first_aid TEXT NOT NULL DEFAULT '[]',
  reactivity TEXT NOT NULL DEFAULT '[]',
  incompatibilities TEXT NOT NULL DEFAULT '[]',
  sds_url TEXT,
  sources TEXT NOT NULL DEFAULT '[]',
  molecular_weight TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chemicals_name ON chemicals(name);
CREATE INDEX IF NOT EXISTS idx_chemicals_cas ON chemicals(cas);
CREATE INDEX IF NOT EXISTS idx_chemicals_un ON chemicals(un);
CREATE INDEX IF NOT EXISTS idx_chemicals_erg ON chemicals(erg_guide);

CREATE TABLE IF NOT EXISTS transportation_identifier (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier_type TEXT NOT NULL,
  identifier_value TEXT NOT NULL,
  normalized_identifier_value TEXT NOT NULL,
  proper_shipping_name TEXT,
  hazard_class TEXT,
  packing_group TEXT,
  erg_guide TEXT,
  source TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  source_status TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'requires_review',
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, source_record_id)
);
CREATE INDEX IF NOT EXISTS idx_transport_identifier_value ON transportation_identifier(normalized_identifier_value);

CREATE TABLE IF NOT EXISTS chemical_transport_link (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  master_chemical_id INTEGER NOT NULL,
  transportation_identifier_id INTEGER NOT NULL,
  link_type TEXT NOT NULL,
  confidence TEXT,
  review_status TEXT NOT NULL DEFAULT 'requires_review',
  reviewed_by TEXT,
  reviewed_at TEXT,
  notes TEXT,
  UNIQUE(master_chemical_id, transportation_identifier_id)
);
CREATE INDEX IF NOT EXISTS idx_transport_link_master ON chemical_transport_link(master_chemical_id);
CREATE INDEX IF NOT EXISTS idx_transport_link_identifier ON chemical_transport_link(transportation_identifier_id);

CREATE TABLE IF NOT EXISTS chemical_source_link (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  master_chemical_id INTEGER NOT NULL,
  source_name TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  source_identifier_type TEXT,
  source_identifier_value TEXT,
  match_basis TEXT NOT NULL,
  confidence TEXT,
  review_status TEXT NOT NULL DEFAULT 'requires_review',
  source_version TEXT,
  imported_at TEXT NOT NULL DEFAULT (datetime('now')),
  notes TEXT,
  UNIQUE(master_chemical_id, source_name, source_record_id)
);
CREATE INDEX IF NOT EXISTS idx_source_link_master ON chemical_source_link(master_chemical_id);

CREATE TABLE IF NOT EXISTS chemical_source_fact (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  master_chemical_id INTEGER NOT NULL,
  source_name TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fact_category TEXT NOT NULL,
  fact_name TEXT NOT NULL,
  fact_value TEXT NOT NULL,
  fact_units TEXT,
  source_status TEXT NOT NULL,
  source_version TEXT,
  limitations TEXT,
  imported_at TEXT NOT NULL DEFAULT (datetime('now')),
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_fact_master ON chemical_source_fact(master_chemical_id);
CREATE INDEX IF NOT EXISTS idx_source_fact_category ON chemical_source_fact(fact_category);

CREATE TABLE IF NOT EXISTS npg_records (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  synonyms TEXT NOT NULL DEFAULT '[]',
  cas TEXT,
  rtecs TEXT,
  formula TEXT,
  exposure_limits TEXT NOT NULL DEFAULT '{}',
  physical TEXT NOT NULL DEFAULT '{}',
  health TEXT NOT NULL DEFAULT '{}',
  ppe TEXT NOT NULL DEFAULT '{}',
  reactivity TEXT NOT NULL DEFAULT '{}',
  sources TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_npg_name ON npg_records(name);
CREATE UNIQUE INDEX IF NOT EXISTS uq_npg_cas ON npg_records(cas);

CREATE TABLE IF NOT EXISTS erg_table_1 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  un TEXT NOT NULL,
  name TEXT NOT NULL,
  guide TEXT NOT NULL,
  small_initial_day_ft INTEGER NOT NULL,
  small_protective_day_mi TEXT NOT NULL,
  large_initial_day_ft INTEGER NOT NULL,
  large_protective_day_mi TEXT NOT NULL,
  small_initial_night_ft INTEGER NOT NULL,
  small_protective_night_mi TEXT NOT NULL,
  large_initial_night_ft INTEGER NOT NULL,
  large_protective_night_mi TEXT NOT NULL,
  is_water_reactive INTEGER NOT NULL DEFAULT 0,
  water_reactive_name TEXT,
  tih INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_erg_un ON erg_table_1(un);
CREATE INDEX IF NOT EXISTS idx_erg_guide ON erg_table_1(guide);

CREATE TABLE IF NOT EXISTS thresholds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chemical_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  level INTEGER NOT NULL,
  value_ppm TEXT NOT NULL,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_thresholds_chem ON thresholds(chemical_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_thresholds_chem_kind_level ON thresholds(chemical_id, kind, level);

CREATE TABLE IF NOT EXISTS facilities (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  lat TEXT,
  lng TEXT,
  dunn TEXT,
  ehs_flag INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  last_updated TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_facilities_name ON facilities(name);
CREATE INDEX IF NOT EXISTS idx_facilities_dunn ON facilities(dunn);

CREATE TABLE IF NOT EXISTS tier2_facilities (
  id TEXT PRIMARY KEY,
  source_facility_id TEXT NOT NULL,
  state_facility_id TEXT,
  facility_name TEXT,
  company_name TEXT,
  street TEXT,
  city TEXT,
  county TEXT,
  state TEXT,
  zip TEXT,
  latitude REAL,
  longitude REAL,
  coordinate_source TEXT,
  filing_year TEXT,
  filing_type TEXT,
  maximum_occupants INTEGER,
  manned TEXT NOT NULL DEFAULT 'unknown',
  sic_code TEXT,
  naics_code TEXT,
  last_modified_date TEXT,
  first_submit_date TEXT,
  de_registration_date TEXT,
  has_documents INTEGER,
  facility_note TEXT,
  source_system TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE(source_system, source_facility_id)
);
CREATE INDEX IF NOT EXISTS idx_tier2_facilities_coordinates ON tier2_facilities(latitude, longitude);
CREATE INDEX IF NOT EXISTS idx_tier2_facilities_state ON tier2_facilities(state);

CREATE TABLE IF NOT EXISTS tier2_chemicals (
  id TEXT PRIMARY KEY,
  facility_id TEXT REFERENCES tier2_facilities(id) ON DELETE CASCADE,
  source_facility_id TEXT NOT NULL,
  chemical_name TEXT,
  cas_number TEXT,
  ehs_status TEXT,
  maximum_quantity TEXT,
  average_daily_quantity TEXT,
  maximum_amount_largest_container TEXT,
  physical_state TEXT,
  hazard_flags TEXT,
  storage_information TEXT,
  source_system TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tier2_chemicals_facility ON tier2_chemicals(facility_id);
CREATE INDEX IF NOT EXISTS idx_tier2_chemicals_source_facility ON tier2_chemicals(source_facility_id);

CREATE TABLE IF NOT EXISTS tier2_facility_contacts (
  id TEXT PRIMARY KEY,
  facility_id TEXT REFERENCES tier2_facilities(id) ON DELETE CASCADE,
  source_facility_id TEXT NOT NULL,
  contact_type TEXT,
  name TEXT,
  email TEXT,
  phone_24_hour TEXT,
  work_phone TEXT,
  source_system TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tier2_contacts_facility ON tier2_facility_contacts(facility_id);
CREATE INDEX IF NOT EXISTS idx_tier2_contacts_source_facility ON tier2_facility_contacts(source_facility_id);

CREATE TABLE IF NOT EXISTS facility_chemicals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  facility_id TEXT NOT NULL,
  chemical_id TEXT NOT NULL,
  max_daily_amount_value TEXT NOT NULL,
  max_daily_amount_unit TEXT NOT NULL,
  container TEXT,
  conditions TEXT,
  last_reported_year INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fc_facility ON facility_chemicals(facility_id);
CREATE INDEX IF NOT EXISTS idx_fc_chemical ON facility_chemicals(chemical_id);

CREATE TABLE IF NOT EXISTS data_sources (
  key TEXT PRIMARY KEY,
  edition TEXT,
  license TEXT,
  record_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_state (
  client_id TEXT PRIMARY KEY,
  last_sync_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_data_version TEXT
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  report TEXT NOT NULL,
  organization_id TEXT NOT NULL DEFAULT 'default-org',
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'pilot',
  status TEXT NOT NULL DEFAULT 'active',
  trial_ends_at INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO organizations(id, name, plan, status) VALUES ('default-org', 'Default organization', 'pilot', 'active');

CREATE TABLE IF NOT EXISTS app_users (
  username TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  organization_id TEXT NOT NULL DEFAULT 'default-org',
  role TEXT NOT NULL DEFAULT 'commander',
  plan TEXT NOT NULL DEFAULT 'pilot',
  status TEXT NOT NULL DEFAULT 'active',
  trial_ends_at INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  csrf TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_activation_tokens (
  token_hash TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  trial_ends_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS customer_requests (
  id TEXT PRIMARY KEY,
  request_type TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  organization TEXT NOT NULL,
  phone TEXT,
  message TEXT,
  source TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'received',
  ip_hash TEXT,
  organization_id TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  denial_reason TEXT,
  trial_ends_at INTEGER,
  activation_username TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_customer_requests_email ON customer_requests(email);
CREATE INDEX IF NOT EXISTS idx_customer_requests_created ON customer_requests(created_at);

CREATE TABLE IF NOT EXISTS email_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  email_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  resend_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(request_id, email_type)
);

CREATE TABLE IF NOT EXISTS email_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  email_id TEXT,
  payload TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_email_events_email ON email_events(email_id);
CREATE INDEX IF NOT EXISTS idx_email_events_type ON email_events(event_type);
`);

const ensureColumn = (table: string, column: string, definition: string) => {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((entry) => entry.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
};
ensureColumn("incidents", "organization_id", "TEXT NOT NULL DEFAULT 'default-org'");
ensureColumn("incidents", "revision", "INTEGER NOT NULL DEFAULT 0");
ensureColumn("customer_requests", "organization_id", "TEXT");
ensureColumn("customer_requests", "reviewed_by", "TEXT");
ensureColumn("customer_requests", "reviewed_at", "TEXT");
ensureColumn("customer_requests", "denial_reason", "TEXT");
ensureColumn("customer_requests", "trial_ends_at", "INTEGER");
ensureColumn("customer_requests", "activation_username", "TEXT");
db.exec("CREATE INDEX IF NOT EXISTS idx_incidents_organization ON incidents(organization_id)");

console.log("[init-sqlite] tables created");
db.close();
process.exit(0);
