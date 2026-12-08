// SQLite database connection — zero-config local dev.
// The DB is a single file at ./local.db (or SQLITE_PATH).
// Back up by copying the file. No server process needed.

import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Resolve the server-local environment file from this module instead of the
// process working directory. The root `npm run dev` script starts the server
// from the repository root, while the documented secrets live in server/.env.
dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.env") });

import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import * as schema from "./schema.js";
import { reconcileNpgProjection } from "./npg-projection.js";

const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlitePath = () => process.env.SQLITE_PATH ?? path.join(serverDirectory, "local.db");

export type DbClient = ReturnType<typeof drizzle<typeof schema>>;

let _client: DbClient | null = null;
let _clientPath: string | null = null;

export function getDb(): DbClient {
  const databasePath = sqlitePath();
  if (_client && _clientPath === databasePath) return _client;

  const conn = new Database(databasePath);
  conn.pragma("journal_mode = WAL");
  conn.pragma("foreign_keys = ON");
  conn.exec(`
    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      report TEXT NOT NULL,
      organization_id TEXT NOT NULL DEFAULT 'default-org',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'pilot',
      status TEXT NOT NULL DEFAULT 'active',
      trial_ends_at INTEGER,
      seat_limit INTEGER NOT NULL DEFAULT 25,
      agency_id TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT OR IGNORE INTO organizations(id,name,plan,status,agency_id) VALUES ('default-org','Default organization','pilot','active','DEFAULTORG');
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, user_id TEXT, expires_at INTEGER NOT NULL, used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS security_audit_events (
      id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS pre_incident_plans (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL DEFAULT 'default-org',
      owner_username TEXT,
      name TEXT NOT NULL,
      plan_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      payload TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_preplans_organization ON pre_incident_plans(organization_id);
    CREATE TABLE IF NOT EXISTS planning_exercises (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL DEFAULT 'default-org',
      owner_username TEXT,
      name TEXT NOT NULL,
      plan_type TEXT NOT NULL DEFAULT 'Tabletop Readiness Exercise',
      status TEXT NOT NULL DEFAULT 'Draft',
      payload TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_exercises_organization ON planning_exercises(organization_id);
    CREATE TABLE IF NOT EXISTS planning_maps (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL DEFAULT 'default-org',
      owner_username TEXT,
      name TEXT NOT NULL,
      plan_type TEXT NOT NULL DEFAULT 'Planning Map',
      status TEXT NOT NULL DEFAULT 'Draft',
      payload TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_planning_maps_organization ON planning_maps(organization_id);
    CREATE TABLE IF NOT EXISTS incident_members (
      incident_id TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      username TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (incident_id, username)
    );
    CREATE INDEX IF NOT EXISTS idx_incident_members_organization ON incident_members(organization_id);
    CREATE TABLE IF NOT EXISTS incident_join_requests (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      requester_username TEXT NOT NULL,
      requester_name TEXT NOT NULL,
      incident_name TEXT NOT NULL,
      address TEXT NOT NULL,
      incident_number TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_incident_join_requests_incident ON incident_join_requests(incident_id);
    CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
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
    CREATE INDEX IF NOT EXISTS idx_tier2_chemicals_source_facility ON tier2_chemicals(source_facility_id);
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
    CREATE TABLE IF NOT EXISTS support_messages (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      author_type TEXT NOT NULL,
      author_user_id TEXT,
      body TEXT NOT NULL,
      private_note INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_support_messages_request ON support_messages(request_id);
    CREATE INDEX IF NOT EXISTS idx_support_messages_created ON support_messages(created_at);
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
    const columns = conn.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((entry) => entry.name === column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  ensureColumn("incidents", "organization_id", "TEXT NOT NULL DEFAULT 'default-org'");
  ensureColumn("organizations", "seat_limit", "INTEGER NOT NULL DEFAULT 25");
  ensureColumn("planning_exercises", "plan_type", "TEXT NOT NULL DEFAULT 'Tabletop Readiness Exercise'");
  ensureColumn("planning_maps", "plan_type", "TEXT NOT NULL DEFAULT 'Planning Map'");
  ensureColumn("planning_maps", "status", "TEXT NOT NULL DEFAULT 'Draft'");
  ensureColumn("customer_requests", "organization_id", "TEXT");
  ensureColumn("customer_requests", "reviewed_by", "TEXT");
  ensureColumn("customer_requests", "reviewed_at", "TEXT");
  ensureColumn("customer_requests", "denial_reason", "TEXT");
  ensureColumn("customer_requests", "trial_ends_at", "INTEGER");
  ensureColumn("customer_requests", "activation_username", "TEXT");
  ensureColumn("customer_requests", "requester_user_id", "TEXT");
  ensureColumn("customer_requests", "priority", "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn("customer_requests", "unread", "INTEGER NOT NULL DEFAULT 1");
  // SQLite ALTER TABLE only accepts constant defaults for a newly added
  // column. The CREATE TABLE path can use datetime('now'), but legacy
  // customer_requests tables need a safe constant followed by a backfill.
  ensureColumn("customer_requests", "updated_at", "TEXT NOT NULL DEFAULT ''");
  conn.prepare("UPDATE customer_requests SET updated_at = COALESCE(NULLIF(updated_at, ''), created_at, datetime('now')) WHERE updated_at IS NULL OR updated_at = ''").run();
  const chemicalColumns = conn.prepare("PRAGMA table_info(tier2_chemicals)").all() as Array<{ name: string }>;
  if (!chemicalColumns.some((column) => column.name === "facility_id")) {
    conn.exec("ALTER TABLE tier2_chemicals ADD COLUMN facility_id TEXT REFERENCES tier2_facilities(id) ON DELETE CASCADE");
  }
  const chemicalColumnMigrations: Array<[string, string]> = [
    ["average_daily_quantity", "TEXT"],
    ["maximum_amount_largest_container", "TEXT"],
    ["hazard_flags", "TEXT"],
  ];
  for (const [column, type] of chemicalColumnMigrations) {
    const columns = conn.prepare("PRAGMA table_info(tier2_chemicals)").all() as Array<{ name: string }>;
    if (!columns.some((entry) => entry.name === column)) conn.exec(`ALTER TABLE tier2_chemicals ADD COLUMN ${column} ${type}`);
  }
  conn.exec("CREATE INDEX IF NOT EXISTS idx_tier2_chemicals_facility ON tier2_chemicals(facility_id)");
  conn.exec(`
    UPDATE tier2_chemicals
    SET facility_id = (
      SELECT facilities.id
      FROM tier2_facilities AS facilities
      WHERE facilities.source_facility_id = tier2_chemicals.source_facility_id
        AND facilities.source_system = tier2_chemicals.source_system
      LIMIT 1
    )
    WHERE facility_id IS NULL;
  `);
  const incidentColumns = conn.prepare('PRAGMA table_info(incidents)').all() as Array<{ name: string }>;
  if (!incidentColumns.some((column) => column.name === 'revision')) {
    conn.exec('ALTER TABLE incidents ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
  }
  _client = drizzle(conn, { schema });
  _clientPath = databasePath;
  const count = reconcileNpgProjection(_client);
  console.log(`[db] npg projection reconciled: ${count} records`);
  console.log(`[db] SQLite at ${databasePath}`);
  return _client;
}

export function getRawConnection(): Database.Database {
  // Used by init-sqlite.ts for raw DDL.
  return new Database(sqlitePath());
}
