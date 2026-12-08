import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { provisionUser } from '../src/access.js';

let dbPath: string;

beforeAll(async () => {
  dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'emergenz-legacy-')), 'legacy.db');
  process.env.SQLITE_PATH = dbPath;
  process.env.EMERGENZ_AUTH_MODE = 'required';
  const db = new Database(dbPath);
  db.exec(`CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL, trial_ends_at INTEGER);
    INSERT INTO organizations VALUES ('legacy-org','Pelham Fire Department','pilot','active',NULL);
    CREATE TABLE app_users (username TEXT PRIMARY KEY, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, organization_id TEXT NOT NULL, role TEXT NOT NULL, plan TEXT NOT NULL, status TEXT NOT NULL, trial_ends_at INTEGER, enabled INTEGER NOT NULL DEFAULT 1);
    INSERT INTO app_users VALUES ('legacy-user','Legacy User','salt:00','legacy-org','commander','pilot','active',NULL,1);
    CREATE TABLE app_sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);`);
  db.close();
  await provisionUser('wsimmons', 'New User', 'legacy-migration-password', { organizationId: 'other-org', organizationName: 'Other Agency', agencyId: 'OTHERFD' });
});

afterAll(() => { delete process.env.EMERGENZ_AUTH_MODE; });

describe('non-destructive identity migration', () => {
  it('retains legacy records and replaces global username primary key with scoped identity', () => {
    const db = new Database(dbPath);
    const legacy = db.prepare('SELECT user_id,username,normalized_username,organization_id FROM app_users WHERE username=?').get('legacy-user') as { user_id: string; username: string; normalized_username: string; organization_id: string };
    const agency = db.prepare('SELECT agency_id FROM organizations WHERE id=?').get('legacy-org') as { agency_id: string };
    const indexes = db.prepare('PRAGMA index_list(app_users)').all() as Array<{ name: string }>;
    expect(legacy).toMatchObject({ username: 'legacy-user', normalized_username: 'legacy-user', organization_id: 'legacy-org' });
    expect(legacy.user_id).toMatch(/^usr-/);
    expect(agency.agency_id).toBe('PELHAMFIREDEPARTMENT');
    expect(indexes.some((index) => index.name.includes('uq_app_users_org_normalized_username'))).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS count FROM app_users').get()).toEqual({ count: 2 });
    db.close();
  });
});
