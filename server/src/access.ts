import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import type { MiddlewareHandler, Context } from 'hono';
import { sendOwnerAccessCodeRecoveryEmail, sendOwnerActivationEmail, sendOwnerMfaCode, sendPasswordRecoveryEmail } from './email.js';

const derive = promisify(scrypt);
const cookieName = 'emergenz_session';
const trustedDeviceCookieName = 'emergenz_admin_trusted';
const sessionMs = 8 * 60 * 60 * 1000;
const persistentSessionMs = 30 * 24 * 60 * 60 * 1000;
const activationMs = 30 * 60 * 1000;
const defaultOrganizationId = 'default-org';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const required = () => process.env.EMERGENZ_AUTH_MODE === 'required';
const failures = new Map<string, { count: number; until: number }>();
const recoveryAttempts = new Map<string, { count: number; until: number }>();
const adminCodeFailures = new Map<string, { count: number; until: number }>();
const adminCodeRecoveryAttempts = new Map<string, { count: number; until: number }>();
const ownerMfaChallenges = new Map<string, { userId: string; codeHash: string; expiresAt: number; attempts: number }>();

const normalizedUsername = (value: string) => value.trim().toLowerCase();
const normalizedAgencyId = (value: string) => value.trim().toUpperCase();
const userIdFor = (organizationId: string, username: string) => `usr-${hash(`${organizationId}:${normalizedUsername(username)}`).slice(0, 32)}`;
const accessCodePattern = /^\d{10}$/;
export type AccountPlan = 'pilot' | 'commander_trial' | 'commander';
async function hashAccessCode(code: string) {
  const salt = randomBytes(32).toString('hex');
  const key = await derive(code, salt, 64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}
async function matchesAccessCode(code: string, stored: string | null | undefined) {
  const [salt, expected] = stored?.split(':') || ['0'.repeat(64), '0'.repeat(128)];
  const actual = await derive(code, salt, 64) as Buffer;
  const expectedBuffer = /^[a-f0-9]{128}$/.test(expected) ? Buffer.from(expected, 'hex') : Buffer.alloc(64);
  return timingSafeEqual(actual, expectedBuffer);
}
const agencyCandidate = (name: string, id: string) => {
  const candidate = normalizedAgencyId(name).replace(/[^A-Z0-9]/g, '').slice(0, 20);
  return candidate.length >= 3 ? candidate : `ORG${hash(id).slice(0, 8).toUpperCase()}`;
};

function ensureAgencyId(db: Database.Database, organizationId: string, organizationName: string, preferred?: string) {
  const existing = db.prepare('SELECT agency_id AS agencyId FROM organizations WHERE id=?').get(organizationId) as { agencyId: string | null } | undefined;
  if (existing?.agencyId) return existing.agencyId;
  let agencyId = normalizedAgencyId(preferred || agencyCandidate(organizationName, organizationId)).replace(/[^A-Z0-9]/g, '').slice(0, 20);
  if (agencyId.length < 3) agencyId = agencyCandidate(organizationName, organizationId);
  const conflict = db.prepare('SELECT id FROM organizations WHERE agency_id=? AND id<>?').get(agencyId, organizationId);
  if (conflict) agencyId = `${agencyId.slice(0, 14)}${hash(organizationId).slice(0, 6).toUpperCase()}`;
  db.prepare('UPDATE organizations SET agency_id=? WHERE id=?').run(agencyId, organizationId);
  return agencyId;
}

function migrateIdentitySchema(db: Database.Database) {
  const columns = (table: string) => db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; pk?: number }>;
  const userColumns = columns('app_users');
  if (!userColumns.some((entry) => entry.name === 'user_id')) {
    const legacyRows = db.prepare('SELECT username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at,enabled FROM app_users').all() as Array<{
      username: string; display_name: string; password_hash: string; organization_id: string; role: string; plan: string;
      status: string; trial_ends_at: number | null; enabled: number;
    }>;
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec('ALTER TABLE app_users RENAME TO app_users_legacy');
      db.exec(`CREATE TABLE app_users (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        normalized_username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        organization_id TEXT NOT NULL DEFAULT 'default-org',
        role TEXT NOT NULL DEFAULT 'commander',
        plan TEXT NOT NULL DEFAULT 'pilot',
        status TEXT NOT NULL DEFAULT 'active',
        trial_ends_at INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        verified_email TEXT,
        email_verified INTEGER NOT NULL DEFAULT 0,
        admin_access_code_hash TEXT,
        UNIQUE(organization_id, normalized_username)
      )`);
      const insert = db.prepare(`INSERT INTO app_users(user_id,username,normalized_username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at,enabled,verified_email,email_verified,admin_access_code_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const row of legacyRows) {
        const username = normalizedUsername(row.username);
        insert.run(userIdFor(row.organization_id, username), username, username, row.display_name, row.password_hash, row.organization_id,
          row.role, row.plan, row.status, row.trial_ends_at, row.enabled, username.includes('@') ? username : null, username.includes('@') ? 1 : 0, null);
      }
      db.exec('DROP TABLE app_users_legacy');
    })();
    db.pragma('foreign_keys = ON');
  }
}

function database() {
  const filename = process.env.SQLITE_PATH || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../local.db');
  const db = new Database(filename);
  db.pragma('busy_timeout = 5000');
  db.exec(`CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'pilot',
    status TEXT NOT NULL DEFAULT 'active', trial_ends_at INTEGER, seat_limit INTEGER NOT NULL DEFAULT 25, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS app_users (
    username TEXT PRIMARY KEY, display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
    organization_id TEXT NOT NULL DEFAULT 'default-org', role TEXT NOT NULL DEFAULT 'commander',
    plan TEXT NOT NULL DEFAULT 'pilot', status TEXT NOT NULL DEFAULT 'active', trial_ends_at INTEGER,
    enabled INTEGER NOT NULL DEFAULT 1, admin_access_code_hash TEXT);
    CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_activation_tokens (
    token_hash TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
    organization_id TEXT NOT NULL, display_name TEXT NOT NULL, trial_ends_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, used_at INTEGER);`);
  db.exec(`CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
    CREATE TABLE IF NOT EXISTS security_audit_events (
    id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  migrateIdentitySchema(db);
  const ensureColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((entry) => entry.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  ensureColumn('app_users', 'organization_id', `TEXT NOT NULL DEFAULT '${defaultOrganizationId}'`);
  ensureColumn('app_users', 'role', `TEXT NOT NULL DEFAULT 'commander'`);
  ensureColumn('app_users', 'plan', `TEXT NOT NULL DEFAULT 'pilot'`);
  ensureColumn('app_users', 'status', `TEXT NOT NULL DEFAULT 'active'`);
  ensureColumn('app_users', 'trial_ends_at', 'INTEGER');
  ensureColumn('app_users', 'user_id', 'TEXT');
  ensureColumn('app_users', 'normalized_username', 'TEXT');
  ensureColumn('app_users', 'verified_email', 'TEXT');
  ensureColumn('app_users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('app_users', 'admin_access_code_hash', 'TEXT');
  ensureColumn('app_users', 'admin_trusted_device_hash', 'TEXT');
  ensureColumn('app_users', 'admin_trusted_device_expires_at', 'INTEGER');
  ensureColumn('app_sessions', 'user_id', 'TEXT');
  ensureColumn('password_reset_tokens', 'user_id', 'TEXT');
  ensureColumn('organizations', 'agency_id', 'TEXT');
  ensureColumn('organizations', 'seat_limit', 'INTEGER NOT NULL DEFAULT 25');
  db.exec(`CREATE TABLE IF NOT EXISTS admin_access_code_reset_tokens (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
  );`);
  const usersMissingIdentity = db.prepare('SELECT username,organization_id FROM app_users WHERE user_id IS NULL OR normalized_username IS NULL').all() as Array<{ username: string; organization_id: string }>;
  for (const user of usersMissingIdentity) {
    const username = normalizedUsername(user.username);
    db.prepare('UPDATE app_users SET user_id=COALESCE(user_id,?), normalized_username=COALESCE(normalized_username,?), verified_email=COALESCE(verified_email,?), email_verified=CASE WHEN email_verified=0 AND instr(?,"@")>1 THEN 1 ELSE email_verified END WHERE username=? AND organization_id=?')
      .run(userIdFor(user.organization_id, username), username, username.includes('@') ? username : null, username, user.username, user.organization_id);
  }
  db.prepare('UPDATE app_sessions SET user_id=(SELECT user_id FROM app_users WHERE app_users.username=app_sessions.username) WHERE user_id IS NULL').run();
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_app_users_org_normalized_username ON app_users(organization_id, normalized_username);');
  db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status) VALUES(?,?,?,?)').run(defaultOrganizationId, 'Default organization', 'pilot', 'active');
  const organizations = db.prepare('SELECT id,name,agency_id AS agencyId FROM organizations ORDER BY id').all() as Array<{ id: string; name: string; agencyId: string | null }>;
  const usedAgencyIds = new Set<string>();
  for (const organization of organizations) {
    let agencyId = normalizedAgencyId(organization.agencyId || organization.name).replace(/[^A-Z0-9]/g, '').slice(0, 20);
    if (agencyId.length < 3) agencyId = `ORG${hash(organization.id).slice(0, 8).toUpperCase()}`;
    if (usedAgencyIds.has(agencyId)) agencyId = `${agencyId.slice(0, 15)}${hash(organization.id).slice(0, 5).toUpperCase()}`;
    usedAgencyIds.add(agencyId);
    if (organization.agencyId !== agencyId) db.prepare('UPDATE organizations SET agency_id=? WHERE id=?').run(agencyId, organization.id);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_organizations_agency_id ON organizations(agency_id);');
  return db;
}

export function auditEvent(actor: string, action: string, target: string, metadata: Record<string, unknown> = {}) {
  const db = database();
  try { db.prepare('INSERT INTO security_audit_events(id,actor,action,target,metadata) VALUES(?,?,?,?,?)').run(randomBytes(16).toString('hex'), actor.slice(0, 120), action.slice(0, 120), target.slice(0, 240), JSON.stringify(metadata)); }
  finally { db.close(); }
}

export type ProvisionUserOptions = {
  organizationId?: string;
  organizationName?: string;
  agencyId?: string;
  verifiedEmail?: string;
  role?: 'owner' | 'commander';
  plan?: 'pilot' | 'commander_trial' | 'commander';
  trialEndsAt?: number | null;
};

export async function provisionUser(username: string, displayName: string, password: string, options: ProvisionUserOptions = {}) {
  username = normalizedUsername(username);
  if (!/^[a-z0-9._@+-]{3,120}$/.test(username) || !displayName.trim() || displayName.length > 120 || password.length < 14 || password.length > 256) {
    throw new Error('Use a valid username, display name, and a password of 14–256 characters.');
  }
  const salt = randomBytes(32).toString('hex');
  const key = await derive(password, salt, 64) as Buffer;
  const db = database();
  const organizationId = options.organizationId?.trim() || defaultOrganizationId;
  const organizationName = options.organizationName?.trim() || organizationId;
  const role = options.role || 'commander';
  const plan = options.plan || 'pilot';
  const verifiedEmail = options.verifiedEmail ? normalizedUsername(options.verifiedEmail) : username.includes('@') ? username : null;
  try {
    db.transaction(() => {
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,?)')
        .run(organizationId, organizationName, plan, 'active', options.trialEndsAt ?? null);
      ensureAgencyId(db, organizationId, organizationName, options.agencyId);
      const existing = db.prepare('SELECT user_id AS userId FROM app_users WHERE organization_id=? AND normalized_username=?').get(organizationId, username) as { userId: string } | undefined;
      if (existing) throw new Error('USERNAME_ALREADY_IN_USE');
      db.prepare(`INSERT INTO app_users(user_id,username,normalized_username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at,verified_email,email_verified)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(userIdFor(organizationId, username), username, username, displayName.trim(), `${salt}:${key.toString('hex')}`, organizationId, role, plan, 'active', options.trialEndsAt ?? null, verifiedEmail, verifiedEmail ? 1 : 0);
    })();
  } finally { db.close(); }
}

function session(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const db = database();
  try {
    db.prepare('DELETE FROM app_sessions WHERE expires_at < ?').run(Date.now());
    return db.prepare(`SELECT u.user_id AS userId, u.username, u.display_name AS displayName, u.organization_id AS organizationId,
      o.name AS agencyName, o.agency_id AS agencyId, u.verified_email AS verifiedEmail, u.role, u.plan, u.status,
      u.trial_ends_at AS trialEndsAt, s.csrf, s.expires_at AS expiresAt
      FROM app_sessions s JOIN app_users u ON (u.user_id=s.user_id OR (s.user_id IS NULL AND u.username=s.username))
      LEFT JOIN organizations o ON o.id=u.organization_id
      WHERE s.token_hash=? AND u.enabled=1 AND u.status='active' AND s.expires_at>?
        AND (u.trial_ends_at IS NULL OR u.trial_ends_at>?)`).get(hash(token), Date.now(), Date.now()) as
      { userId: string; username: string; displayName: string; organizationId: string; agencyName: string; agencyId: string; verifiedEmail: string | null; role: string; plan: string; status: string; trialEndsAt: number | null; csrf: string; expiresAt: number } | undefined;
  } finally { db.close(); }
}

export const accessGuard: MiddlewareHandler = async (c, next) => {
  c.header('Cache-Control', 'no-store');
  // These are intentionally public entry points. They have their own strict
  // validation, rate limits, origin checks, and (for Resend) signature checks.
  // Keeping them outside the operator sign-in gate lets the marketing site
  // collect requests even when the field application is locked down.
  if (!required() || c.req.path.startsWith('/api/auth/') || c.req.path === '/api/customer-requests' || c.req.path === '/api/webhooks/resend') return next();
  const account = session(getCookie(c, cookieName));
  if (!account) return c.json({ error: 'Sign in required', code: 'SIGN_IN_REQUIRED' }, 401);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('X-EMERGENZ-CSRF') !== account.csrf) {
    return c.json({ error: 'Session verification required' }, 403);
  }
  await next();
};

export const accountForRequest = (c: Context) => required() ? session(getCookie(c, cookieName)) : null;

export const ownerForRequest = (c: Context) => {
  const account = accountForRequest(c);
  return account?.role === 'owner' ? account : null;
};

function safeAccount(account: ReturnType<typeof session>) {
  if (!account) return null;
  return {
    userId: account.userId,
    username: account.username,
    displayName: account.displayName,
    organizationId: account.organizationId,
    agencyName: account.agencyName,
    agencyId: account.agencyId,
    verifiedEmail: account.verifiedEmail,
    role: account.role,
    plan: account.plan,
    trialEndsAt: account.trialEndsAt,
    csrf: account.csrf,
    expiresAt: account.expiresAt,
  };
}

export const accessRoutes = new Hono();
accessRoutes.use('*', bodyLimit({ maxSize: 8192 }));
accessRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const origin = c.req.header('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: 'Same-origin request required' }, 403);
    } catch { return c.json({ error: 'Invalid origin' }, 403); }
  }
  await next();
});
accessRoutes.get('/session', (c) => {
  const account = required() ? session(getCookie(c, cookieName)) : null;
  return c.json({ required: required(), user: safeAccount(account) });
});
accessRoutes.get('/account', (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const account = session(getCookie(c, cookieName));
  if (!account) return c.json({ error: 'Sign in required', code: 'SIGN_IN_REQUIRED' }, 401);
  return c.json({ user: safeAccount(account) });
});
accessRoutes.post('/login', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const body = await c.req.json().catch(() => null);
  const username = typeof body?.username === 'string' ? normalizedUsername(body.username) : '';
  const email = typeof body?.email === 'string' ? normalizedUsername(body.email) : username.includes('@') ? username : '';
  const agencyId = typeof body?.agencyId === 'string' ? normalizedAgencyId(body.agencyId) : '';
  const administrative = body?.administrative === true;
  const password = typeof body?.password === 'string' ? body.password : '';
  const remember = body?.remember === true;
  if (username.length > 120 || password.length > 256) return c.json({ error: 'Invalid credentials' }, 400);
  const now = Date.now();
  for (const [key, failure] of failures) if (failure.until < now) failures.delete(key);
  if (failures.size > 5000) return c.json({ error: 'Sign-in temporarily unavailable' }, 429);
  const attemptKey = `${agencyId || 'any'}:${username}`;
  const attempt = failures.get(attemptKey);
  if (attempt && attempt.until > now && attempt.count >= 5) return c.json({ error: 'Too many attempts; try again in 15 minutes' }, 429);
  failures.set(attemptKey, { count: (attempt?.count || 0) + 1, until: attempt?.until || now + 15 * 60 * 1000 });
  const db = database();
  try {
    const candidates = agencyId
      ? db.prepare(`SELECT u.user_id AS userId,u.username,u.password_hash,u.status,u.role,u.display_name AS displayName,u.verified_email AS verifiedEmail,u.email_verified AS emailVerified,u.trial_ends_at AS trialEndsAt
          FROM app_users u JOIN organizations o ON o.id=u.organization_id
          WHERE o.agency_id=? AND u.normalized_username=? AND u.enabled=1`).all(agencyId, username)
      : db.prepare(`SELECT user_id AS userId,username,password_hash,status,role,display_name AS displayName,verified_email AS verifiedEmail,email_verified AS emailVerified,trial_ends_at AS trialEndsAt FROM app_users
          WHERE enabled=1 AND ((? <> '' AND verified_email=? AND email_verified=1) OR (? = '' AND normalized_username=?))`).all(email, email, email, username);
    const rows = candidates as Array<{ userId: string; username: string; password_hash: string; status: string; role: string; displayName: string; verifiedEmail: string | null; emailVerified: number; trialEndsAt: number | null }>;
    const row = rows.length === 1 ? rows[0] : undefined;
    // Derive even for unknown users to avoid a fast username-enumeration path.
    const [salt, expected] = row?.password_hash.split(':') || ['0'.repeat(64), '0'.repeat(128)];
    const actual = await derive(password, salt, 64) as Buffer;
    if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return c.json({ error: 'Invalid credentials' }, 401);
    if (row.status !== 'active') return c.json({ error: 'Account is not active', code: 'ACCOUNT_DISABLED' }, 403);
    if (row.trialEndsAt !== null && row.trialEndsAt <= now) return c.json({ error: 'Commander trial expired', code: 'TRIAL_EXPIRED' }, 403);
    failures.delete(attemptKey);
    if (administrative && row.role === 'owner') {
      if (!row.verifiedEmail || !row.emailVerified) return c.json({ error: 'A verified owner email is required for administrative access.' }, 403);
      const code = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
      const challengeId = randomBytes(32).toString('hex');
      ownerMfaChallenges.set(challengeId, { userId: row.userId, codeHash: hash(code), expiresAt: now + 10 * 60 * 1000, attempts: 0 });
      try { await sendOwnerMfaCode(row.verifiedEmail, row.displayName, code); }
      catch (error) { ownerMfaChallenges.delete(challengeId); console.error('[email] owner MFA failed', error instanceof Error ? error.message : 'unknown error'); return c.json({ error: 'Administrative verification could not be delivered.' }, 502); }
      auditEvent(row.username, 'owner-mfa-issued', row.userId);
      return c.json({ mfaRequired: true, challengeId });
    }
    const token = randomBytes(32).toString('hex');
    const expiresAt = now + (remember ? persistentSessionMs : sessionMs);
    const csrf = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO app_sessions(token_hash,username,user_id,csrf,expires_at) VALUES(?,?,?,?,?)').run(hash(token), row.username, row.userId, csrf, expiresAt);
    setCookie(c, cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/api', maxAge: (remember ? persistentSessionMs : sessionMs) / 1000 });
    return c.json({ user: safeAccount(session(token)) });
  } finally { db.close(); }
});

accessRoutes.post('/admin-mfa', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const body = await c.req.json().catch(() => null);
  const challengeId = typeof body?.challengeId === 'string' ? body.challengeId.trim().toLowerCase() : '';
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  const remember = body?.remember === true;
  const challenge = ownerMfaChallenges.get(challengeId);
  if (!/^[a-f0-9]{64}$/.test(challengeId) || !/^\d{6}$/.test(code) || !challenge || challenge.expiresAt <= Date.now() || challenge.attempts >= 5 || hash(code) !== challenge.codeHash) {
    if (challenge) challenge.attempts += 1;
    return c.json({ error: 'Administrative verification code is invalid or expired.' }, 401);
  }
  ownerMfaChallenges.delete(challengeId);
  const db = database();
  try {
    const row = db.prepare(`SELECT user_id AS userId,username,status,role,trial_ends_at AS trialEndsAt FROM app_users WHERE user_id=? AND role='owner' AND enabled=1`).get(challenge.userId) as { userId: string; username: string; status: string; role: string; trialEndsAt: number | null } | undefined;
    if (!row || row.status !== 'active' || (row.trialEndsAt !== null && row.trialEndsAt <= Date.now())) return c.json({ error: 'Administrative access is unavailable.' }, 403);
    const token = randomBytes(32).toString('hex'); const expiresAt = Date.now() + (remember ? persistentSessionMs : sessionMs); const csrf = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO app_sessions(token_hash,username,user_id,csrf,expires_at) VALUES(?,?,?,?,?)').run(hash(token), row.username, row.userId, csrf, expiresAt);
    setCookie(c, cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/api', maxAge: (remember ? persistentSessionMs : sessionMs) / 1000 });
    if (remember) {
      const trustedDeviceToken = randomBytes(32).toString('hex');
      db.prepare('UPDATE app_users SET admin_trusted_device_hash=?,admin_trusted_device_expires_at=? WHERE user_id=?').run(hash(trustedDeviceToken), Date.now() + persistentSessionMs, row.userId);
      setCookie(c, trustedDeviceCookieName, trustedDeviceToken, { httpOnly: true, secure: process.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/api', maxAge: persistentSessionMs / 1000 });
    }
    auditEvent(row.username, 'owner-mfa-completed', row.userId);
    return c.json({ user: safeAccount(session(token)) });
  } finally { db.close(); }
});

accessRoutes.post('/admin-code', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const body = await c.req.json().catch(() => null);
  const code = typeof body?.accessCode === 'string' ? body.accessCode.trim() : '';
  const remember = body?.remember === true;
  const key = c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || 'unknown';
  const now = Date.now();
  for (const [entry, failure] of adminCodeFailures) if (failure.until < now) adminCodeFailures.delete(entry);
  const prior = adminCodeFailures.get(key);
  if (prior && prior.until > now && prior.count >= 5) return c.json({ error: 'Too many attempts; try again in 15 minutes' }, 429);
  adminCodeFailures.set(key, { count: (prior?.count || 0) + 1, until: prior?.until || now + 15 * 60 * 1000 });
  const db = database();
  try {
    const owner = db.prepare(`SELECT user_id AS userId,username,display_name AS displayName,status,enabled,verified_email AS verifiedEmail,email_verified AS emailVerified,admin_access_code_hash AS adminAccessCodeHash,admin_trusted_device_hash AS trustedDeviceHash,admin_trusted_device_expires_at AS trustedDeviceExpiresAt
      FROM app_users WHERE organization_id='platform-owner' AND role='owner' AND enabled=1`).get() as {
      userId: string; username: string; displayName: string; status: string; enabled: number; verifiedEmail: string | null; emailVerified: number; adminAccessCodeHash: string | null; trustedDeviceHash: string | null; trustedDeviceExpiresAt: number | null;
    } | undefined;
    const validShape = accessCodePattern.test(code);
    const validCode = validShape && await matchesAccessCode(code, owner?.adminAccessCodeHash);
    if (!owner || owner.status !== 'active' || !owner.verifiedEmail || !owner.emailVerified || !owner.adminAccessCodeHash || !validCode) {
      return c.json({ error: 'Administrator access code is invalid.' }, 401);
    }
    adminCodeFailures.delete(key);
    const trustedToken = getCookie(c, trustedDeviceCookieName);
    const trustedHash = trustedToken ? hash(trustedToken) : '';
    const trustedDeviceValid = Boolean(trustedHash && owner.trustedDeviceHash && owner.trustedDeviceExpiresAt && owner.trustedDeviceExpiresAt > now
      && trustedHash === owner.trustedDeviceHash);
    if (trustedDeviceValid) {
      const token = randomBytes(32).toString('hex');
      const expiresAt = now + (remember ? persistentSessionMs : sessionMs);
      const csrf = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO app_sessions(token_hash,username,user_id,csrf,expires_at) VALUES(?,?,?,?,?)').run(hash(token), owner.username, owner.userId, csrf, expiresAt);
      setCookie(c, cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/api', maxAge: (remember ? persistentSessionMs : sessionMs) / 1000 });
      auditEvent(owner.username, 'owner-trusted-device-login', owner.userId);
      return c.json({ user: safeAccount(session(token)), trustedDevice: true });
    }
    const mfaCode = String(randomBytes(4).readUInt32BE(0) % 1000000).padStart(6, '0');
    const challengeId = randomBytes(32).toString('hex');
    ownerMfaChallenges.set(challengeId, { userId: owner.userId, codeHash: hash(mfaCode), expiresAt: now + 10 * 60 * 1000, attempts: 0 });
    try { await sendOwnerMfaCode(owner.verifiedEmail, owner.displayName, mfaCode); }
    catch (error) { ownerMfaChallenges.delete(challengeId); console.error('[email] owner MFA failed', error instanceof Error ? error.message : 'unknown error'); return c.json({ error: 'Administrative verification could not be delivered.' }, 502); }
    auditEvent(owner.username, 'owner-access-code-mfa-issued', owner.userId, { remember });
    return c.json({ mfaRequired: true, challengeId });
  } finally { db.close(); }
});

accessRoutes.post('/admin-code/recovery/request', async (c) => {
  const body = await c.req.json().catch(() => null);
  const email = typeof body?.email === 'string' ? normalizedUsername(body.email) : '';
  const generic = { accepted: true, message: 'If the Platform Owner account exists, an access-code recovery link has been sent.' };
  if (!/^[a-z0-9._@+-]{3,120}$/.test(email)) return c.json(generic, 202);
  const address = createHash('sha256').update(c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || 'unknown').digest('hex').slice(0, 32);
  const key = `${address}:${email}`; const now = Date.now(); const prior = adminCodeRecoveryAttempts.get(key);
  if (prior && prior.until > now && prior.count >= 3) return c.json(generic, 202);
  adminCodeRecoveryAttempts.set(key, { count: (prior?.count || 0) + 1, until: prior?.until || now + 15 * 60 * 1000 });
  const db = database();
  try {
    const owner = db.prepare(`SELECT user_id AS userId,display_name AS displayName,verified_email AS verifiedEmail,email_verified AS emailVerified,status,enabled
      FROM app_users WHERE organization_id='platform-owner' AND role='owner' AND verified_email=? AND email_verified=1`).get(email) as {
      userId: string; displayName: string; verifiedEmail: string | null; emailVerified: number; status: string; enabled: number;
    } | undefined;
    if (!owner || !owner.enabled || owner.status !== 'active' || !owner.verifiedEmail || !owner.emailVerified) return c.json(generic, 202);
    const token = randomBytes(32).toString('hex');
    db.prepare('UPDATE admin_access_code_reset_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL').run(now, owner.userId);
    db.prepare('INSERT INTO admin_access_code_reset_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token), owner.userId, now + activationMs);
    try { await sendOwnerAccessCodeRecoveryEmail(owner.verifiedEmail, owner.displayName, token); auditEvent('system-owner-recovery', 'owner-access-code-recovery-issued', owner.userId); }
    catch (error) { db.prepare('UPDATE admin_access_code_reset_tokens SET used_at=? WHERE token_hash=?').run(Date.now(), hash(token)); console.error('[email] owner access-code recovery failed', error instanceof Error ? error.message : 'unknown error'); }
    return c.json(generic, 202);
  } finally { db.close(); }
});

accessRoutes.post('/admin-code/recovery/complete', async (c) => {
  const body = await c.req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  const accessCode = typeof body?.accessCode === 'string' ? body.accessCode.trim() : '';
  const confirmAccessCode = typeof body?.confirmAccessCode === 'string' ? body.confirmAccessCode.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(token) || !accessCodePattern.test(accessCode) || accessCode !== confirmAccessCode) return c.json({ error: 'A valid matching 10-digit administrator access code is required.' }, 400);
  const db = database();
  try {
    const row = db.prepare('SELECT user_id AS userId,expires_at AS expiresAt,used_at AS usedAt FROM admin_access_code_reset_tokens WHERE token_hash=?').get(hash(token)) as { userId: string; expiresAt: number; usedAt: number | null } | undefined;
    if (!row || row.usedAt || row.expiresAt <= Date.now()) return c.json({ error: 'Recovery link is invalid or expired.' }, 400);
    const codeHash = await hashAccessCode(accessCode);
    db.transaction(() => {
      db.prepare("UPDATE app_users SET admin_access_code_hash=?,admin_trusted_device_hash=NULL,admin_trusted_device_expires_at=NULL,status='active',enabled=1 WHERE user_id=? AND organization_id='platform-owner' AND role='owner'").run(codeHash, row.userId);
      db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(row.userId);
      db.prepare('UPDATE admin_access_code_reset_tokens SET used_at=? WHERE token_hash=?').run(Date.now(), hash(token));
    })();
    auditEvent('system-owner-recovery', 'owner-access-code-recovery-completed', row.userId);
    return c.json({ accessCodeReset: true });
  } finally { db.close(); }
});

accessRoutes.post('/recovery/request', async (c) => {
  const body = await c.req.json().catch(() => null);
  const requestedEmail = typeof body?.email === 'string' ? normalizedUsername(body.email) : '';
  const requestedUsername = typeof body?.username === 'string' ? normalizedUsername(body.username) : '';
  const agencyId = typeof body?.agencyId === 'string' ? normalizedAgencyId(body.agencyId) : '';
  const lookup = requestedEmail || requestedUsername;
  const generic = { accepted: true, message: 'If that account exists, a password recovery link has been sent.' };
  if (!/^[a-z0-9._@+-]{3,120}$/.test(lookup)) return c.json(generic, 202);
  const address = createHash('sha256').update(c.req.header('x-forwarded-for') || c.req.header('x-real-ip') || 'unknown').digest('hex').slice(0, 32);
  const attemptKey = `${address}:${agencyId}:${lookup}`; const now = Date.now(); const priorAttempt = recoveryAttempts.get(attemptKey);
  if (priorAttempt && priorAttempt.until > now && priorAttempt.count >= 5) return c.json(generic, 202);
  recoveryAttempts.set(attemptKey, { count: (priorAttempt?.count || 0) + 1, until: priorAttempt?.until || now + 15 * 60 * 1000 });
  const db = database();
  try {
    const user = agencyId
      ? db.prepare(`SELECT u.user_id AS userId,u.username,u.display_name AS displayName,u.status,u.enabled,u.verified_email AS verifiedEmail,u.email_verified AS emailVerified
          FROM app_users u JOIN organizations o ON o.id=u.organization_id
          WHERE o.agency_id=? AND u.normalized_username=?`).get(agencyId, requestedUsername || requestedEmail)
      : db.prepare(`SELECT user_id AS userId,username,display_name AS displayName,status,enabled,verified_email AS verifiedEmail,email_verified AS emailVerified
          FROM app_users WHERE verified_email=? AND email_verified=1`).get(requestedEmail);
    const typedUser = user as { userId: string; username: string; displayName: string; status: string; enabled: number; verifiedEmail: string | null; emailVerified: number } | undefined;
    if (!typedUser || typedUser.status !== 'active' || !typedUser.enabled || !typedUser.verifiedEmail || !typedUser.emailVerified) return c.json(generic, 202);
    const token = randomBytes(32).toString('hex');
    db.prepare('UPDATE password_reset_tokens SET used_at=? WHERE user_id=? AND used_at IS NULL').run(Date.now(), typedUser.userId);
    db.prepare('INSERT INTO password_reset_tokens(token_hash,username,user_id,expires_at) VALUES(?,?,?,?)').run(hash(token), typedUser.username, typedUser.userId, Date.now() + activationMs);
    try { await sendPasswordRecoveryEmail(typedUser.verifiedEmail, typedUser.displayName, token); auditEvent(typedUser.username, 'password-recovery-issued', typedUser.userId); }
    catch (error) { db.prepare('UPDATE password_reset_tokens SET used_at=? WHERE token_hash=?').run(Date.now(), hash(token)); console.error('[email] password recovery failed', error instanceof Error ? error.message : 'unknown error'); }
    return c.json(generic, 202);
  } finally { db.close(); }
});

accessRoutes.post('/recovery/complete', async (c) => {
  const body = await c.req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-f0-9]{64}$/.test(token) || password.length < 14 || password.length > 256) return c.json({ error: 'A valid recovery token and 14–256 character password are required.' }, 400);
  const db = database();
  try {
    const row = db.prepare(`SELECT username,user_id AS userId,expires_at AS expiresAt,used_at AS usedAt FROM password_reset_tokens WHERE token_hash=?`).get(hash(token)) as { username: string; userId: string | null; expiresAt: number; usedAt: number | null } | undefined;
    if (!row || row.usedAt || row.expiresAt <= Date.now()) return c.json({ error: 'Recovery link is invalid or expired.' }, 400);
    const salt = randomBytes(32).toString('hex'); const key = await derive(password, salt, 64) as Buffer;
    db.transaction(() => { db.prepare('UPDATE app_users SET password_hash=?,status=\'active\',enabled=1 WHERE (? IS NOT NULL AND user_id=?) OR (? IS NULL AND username=?)').run(`${salt}:${key.toString('hex')}`, row.userId, row.userId, row.userId, row.username); db.prepare('DELETE FROM app_sessions WHERE (? IS NOT NULL AND user_id=?) OR (? IS NULL AND username=?)').run(row.userId, row.userId, row.userId, row.username); db.prepare('UPDATE password_reset_tokens SET used_at=? WHERE token_hash=?').run(Date.now(), hash(token)); })();
    auditEvent(row.username, 'password-recovery-completed', row.userId || row.username);
    return c.json({ passwordReset: true });
  } finally { db.close(); }
});

accessRoutes.post('/owner-bootstrap', async (c) => {
  const configuredSecret = process.env.EMERGENZ_OWNER_BOOTSTRAP_SECRET?.trim() || '';
  const suppliedSecret = c.req.header('X-EMERGENZ-Owner-Bootstrap') || '';
  if (!configuredSecret || suppliedSecret.length !== configuredSecret.length || !timingSafeEqual(Buffer.from(suppliedSecret), Buffer.from(configuredSecret))) return c.json({ error: 'Owner bootstrap is not available' }, 404);
  const body = await c.req.json().catch(() => null);
  const configuredEmail = (process.env.EMERGENZ_OWNER_EMAIL || 'getemergenz@gmail.com').trim().toLowerCase();
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : configuredEmail;
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim().slice(0, 120) : 'EMERGENZ Platform Owner';
  if (email !== configuredEmail || email !== 'getemergenz@gmail.com') return c.json({ error: 'Owner bootstrap address is not authorized' }, 403);
  const db = database();
  try {
    const existing = db.prepare(`SELECT user_id FROM app_users WHERE organization_id='platform-owner' AND normalized_username=?`).get(email);
    if (existing) return c.json({ error: 'The Platform Owner account is already established.' }, 409);
    const token = randomBytes(32).toString('hex');
    db.transaction(() => {
      db.prepare('UPDATE account_activation_tokens SET used_at=? WHERE username=? AND used_at IS NULL').run(Date.now(), email);
      db.prepare('INSERT INTO account_activation_tokens(token_hash,request_id,username,organization_id,display_name,trial_ends_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(hash(token), `owner-bootstrap:${email}:${Date.now()}`, email, 'platform-owner', displayName, 0, Date.now() + activationMs);
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,NULL)').run('platform-owner', 'EMERGENZ Platform', 'commander', 'active');
      ensureAgencyId(db, 'platform-owner', 'EMERGENZ Platform', 'EMERGENZ');
    })();
    try { const deliveryId = await sendOwnerActivationEmail(email, displayName, token); auditEvent('system-owner-bootstrap', 'owner-activation-issued', email, { deliveryId, expiresInMinutes: 30 }); return c.json({ accepted: true, delivered: true, expiresInMinutes: 30 }); }
    catch (error) { db.prepare('UPDATE account_activation_tokens SET used_at=? WHERE token_hash=?').run(Date.now(), hash(token)); console.error('[email] owner activation failed', error instanceof Error ? error.message : 'unknown error'); return c.json({ error: 'Owner activation could not be delivered.' }, 502); }
  } finally { db.close(); }
});
accessRoutes.post('/logout', (c) => {
  const token = getCookie(c, cookieName);
  const account = session(token);
  if (account && c.req.header('X-EMERGENZ-CSRF') !== account.csrf) return c.json({ error: 'Session verification required' }, 403);
  const db = database();
  try { if (token) db.prepare('DELETE FROM app_sessions WHERE token_hash=?').run(hash(token)); }
  finally { db.close(); }
  deleteCookie(c, cookieName, { path: '/api' });
  return c.json({ signedOut: true });
});

accessRoutes.post('/password', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const account = session(getCookie(c, cookieName));
  if (!account) return c.json({ error: 'Sign in required', code: 'SIGN_IN_REQUIRED' }, 401);
  if (c.req.header('X-EMERGENZ-CSRF') !== account.csrf) return c.json({ error: 'Session verification required' }, 403);
  const body = await c.req.json().catch(() => null);
  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 14 || newPassword.length > 256) return c.json({ error: 'Password must be 14–256 characters.' }, 400);
  const db = database();
  try {
    const row = db.prepare('SELECT password_hash FROM app_users WHERE user_id=? AND enabled=1').get(account.userId) as { password_hash: string } | undefined;
    const [salt, expected] = row?.password_hash.split(':') || ['0'.repeat(64), '0'.repeat(128)];
    const actual = await derive(currentPassword, salt, 64) as Buffer;
    if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return c.json({ error: 'Current password is incorrect' }, 401);
    const nextSalt = randomBytes(32).toString('hex');
    const nextKey = await derive(newPassword, nextSalt, 64) as Buffer;
    db.transaction(() => {
      db.prepare('UPDATE app_users SET password_hash=? WHERE user_id=?').run(`${nextSalt}:${nextKey.toString('hex')}`, account.userId);
      db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(account.userId);
    })();
    return c.json({ passwordChanged: true });
  } finally { db.close(); }
});

accessRoutes.post('/admin-code/change', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const account = session(getCookie(c, cookieName));
  if (!account || account.role !== 'owner' || account.organizationId !== 'platform-owner') return c.json({ error: 'Platform Owner authorization required' }, 403);
  if (c.req.header('X-EMERGENZ-CSRF') !== account.csrf) return c.json({ error: 'Session verification required' }, 403);
  const body = await c.req.json().catch(() => null);
  const currentCode = typeof body?.currentAccessCode === 'string' ? body.currentAccessCode.trim() : '';
  const nextCode = typeof body?.accessCode === 'string' ? body.accessCode.trim() : '';
  const confirmCode = typeof body?.confirmAccessCode === 'string' ? body.confirmAccessCode.trim() : '';
  if (!accessCodePattern.test(currentCode) || !accessCodePattern.test(nextCode) || nextCode !== confirmCode) return c.json({ error: 'Use matching 10-digit administrator access codes.' }, 400);
  const db = database();
  try {
    const row = db.prepare("SELECT admin_access_code_hash AS adminAccessCodeHash FROM app_users WHERE user_id=? AND role='owner' AND organization_id='platform-owner' AND enabled=1").get(account.userId) as { adminAccessCodeHash: string | null } | undefined;
    if (!row || !await matchesAccessCode(currentCode, row.adminAccessCodeHash)) return c.json({ error: 'Current administrator access code is incorrect.' }, 401);
    db.prepare('UPDATE app_users SET admin_access_code_hash=?,admin_trusted_device_hash=NULL,admin_trusted_device_expires_at=NULL WHERE user_id=?').run(await hashAccessCode(nextCode), account.userId);
    db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(account.userId);
    auditEvent(account.username, 'owner-access-code-changed', account.userId);
    deleteCookie(c, cookieName, { path: '/api' });
    return c.json({ accessCodeChanged: true, signedOut: true });
  } finally { db.close(); }
});

accessRoutes.patch('/username', async (c) => {
  if (!required()) return c.json({ error: 'Account access is not enabled on this deployment' }, 409);
  const account = session(getCookie(c, cookieName));
  if (!account) return c.json({ error: 'Sign in required', code: 'SIGN_IN_REQUIRED' }, 401);
  if (c.req.header('X-EMERGENZ-CSRF') !== account.csrf) return c.json({ error: 'Session verification required' }, 403);
  const body = await c.req.json().catch(() => null);
    const username = typeof body?.username === 'string' ? normalizedUsername(body.username) : '';
    if (!/^[a-z0-9._@+-]{3,120}$/.test(username)) return c.json({ error: 'Use 3–120 letters, numbers, or . _ @ + - characters.' }, 400);
    const db = database();
    try {
      const duplicate = db.prepare('SELECT user_id FROM app_users WHERE organization_id=? AND normalized_username=? AND user_id<>?').get(account.organizationId, username, account.userId);
      if (duplicate) return c.json({ error: 'That username is already in use by this agency.' }, 409);
      db.transaction(() => {
        db.prepare('UPDATE app_users SET username=?,normalized_username=? WHERE user_id=?').run(username, username, account.userId);
        db.prepare('UPDATE app_sessions SET username=? WHERE user_id=?').run(username, account.userId);
      })();
      auditEvent(account.username, 'username-changed', account.userId, { organizationId: account.organizationId });
      return c.json({ username });
    } finally { db.close(); }
});

accessRoutes.get('/activation-info', (c) => {
  const token = (c.req.query('token') || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(token)) return c.json({ valid: false }, 400);
  const db = database();
  try {
    const activation = db.prepare('SELECT request_id AS requestId,expires_at AS expiresAt,used_at AS usedAt FROM account_activation_tokens WHERE token_hash=?').get(hash(token)) as { requestId: string; expiresAt: number; usedAt: number | null } | undefined;
    if (!activation || activation.usedAt || activation.expiresAt <= Date.now()) return c.json({ valid: false }, 400);
    return c.json({ valid: true, owner: activation.requestId.startsWith('owner-bootstrap:') });
  } finally { db.close(); }
});

accessRoutes.post('/activate', async (c) => {
  const body = await c.req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const requestedUsername = typeof body?.username === 'string' ? normalizedUsername(body.username) : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const accessCode = typeof body?.accessCode === 'string' ? body.accessCode.trim() : '';
  const confirmAccessCode = typeof body?.confirmAccessCode === 'string' ? body.confirmAccessCode.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(token) || !displayName || displayName.length > 120) {
    return c.json({ error: 'A valid activation token and display name are required.' }, 400);
  }
  const db = database();
  try {
    const activation = db.prepare(`SELECT token_hash AS tokenHash, request_id AS requestId, username, organization_id AS organizationId,
      display_name AS requestedDisplayName, trial_ends_at AS trialEndsAt, expires_at AS expiresAt, used_at AS usedAt
      FROM account_activation_tokens WHERE token_hash=?`).get(hash(token)) as {
      tokenHash: string; requestId: string; username: string; organizationId: string; requestedDisplayName: string;
      trialEndsAt: number; expiresAt: number; usedAt: number | null;
    } | undefined;
    const now = Date.now();
    if (!activation || activation.usedAt || activation.expiresAt <= now) return c.json({ error: 'Activation link is invalid or expired.' }, 400);
    const isOwnerActivation = activation.requestId.startsWith('owner-bootstrap:');
    if (isOwnerActivation && (!accessCodePattern.test(accessCode) || accessCode !== confirmAccessCode)) {
      return c.json({ error: 'Choose and confirm a 10-digit administrator access code.' }, 400);
    }
    if (!isOwnerActivation && (password.length < 14 || password.length > 256)) {
      return c.json({ error: 'A 14–256 character password is required.' }, 400);
    }
    const activatedUsername = requestedUsername || normalizedUsername(activation.username);
    if (!/^[a-z0-9._@+-]{3,120}$/.test(activatedUsername)) return c.json({ error: 'Use a valid username for this agency.' }, 400);
    const passwordSalt = randomBytes(32).toString('hex');
    const passwordKey = await derive(isOwnerActivation ? randomBytes(32).toString('hex') : password, passwordSalt, 64) as Buffer;
    const adminAccessCodeHash = isOwnerActivation ? await hashAccessCode(accessCode) : null;
    db.transaction(() => {
      const existing = db.prepare('SELECT user_id FROM app_users WHERE organization_id=? AND normalized_username=?').get(activation.organizationId, activatedUsername);
      if (existing) throw new Error('ACCOUNT_EXISTS');
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,?)')
        .run(activation.organizationId, isOwnerActivation ? 'EMERGENZ Platform' : activation.organizationId, isOwnerActivation ? 'commander' : 'commander_trial', 'active', isOwnerActivation ? null : activation.trialEndsAt);
      ensureAgencyId(db, activation.organizationId, isOwnerActivation ? 'EMERGENZ Platform' : activation.organizationId);
      db.prepare(`INSERT INTO app_users(user_id,username,normalized_username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at,verified_email,email_verified,admin_access_code_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(userIdFor(activation.organizationId, activatedUsername), activatedUsername, activatedUsername, displayName || activation.requestedDisplayName, `${passwordSalt}:${passwordKey.toString('hex')}`,
        activation.organizationId, isOwnerActivation ? 'owner' : 'commander', isOwnerActivation ? 'commander' : 'commander_trial', 'active', isOwnerActivation ? null : activation.trialEndsAt,
        isOwnerActivation ? (activatedUsername.includes('@') ? activatedUsername : activation.username) : (activation.username.includes('@') ? normalizedUsername(activation.username) : null),
        isOwnerActivation || activation.username.includes('@') ? 1 : 0, adminAccessCodeHash);
      db.prepare('UPDATE account_activation_tokens SET used_at=? WHERE token_hash=?').run(now, activation.tokenHash);
      if (!isOwnerActivation) db.prepare(`UPDATE customer_requests SET status='account_activated', activation_username=? WHERE id=?`).run(activatedUsername, activation.requestId);
    })();
    auditEvent(activation.username, activation.requestId.startsWith('owner-bootstrap:') ? 'owner-account-activated' : 'account-activated', activation.username, { organizationId: activation.organizationId });
    return c.json({ activated: true, username: activatedUsername, role: isOwnerActivation ? 'owner' : 'commander', plan: isOwnerActivation ? 'commander' : 'commander_trial', trialEndsAt: isOwnerActivation ? null : activation.trialEndsAt });
  } catch (error) {
    if (error instanceof Error && error.message === 'ACCOUNT_EXISTS') return c.json({ error: 'An account already exists for this request.' }, 409);
    throw error;
  } finally { db.close(); }
});

export function approveCustomerRequest(requestId: string, reviewer: string) {
  const db = database();
  try {
    const request = db.prepare(`SELECT id, name, email, organization, status FROM customer_requests WHERE id=?`).get(requestId) as {
      id: string; name: string; email: string; organization: string; status: string;
    } | undefined;
    if (!request) return { error: 'Customer request not found', status: 404 } as const;
    if (request.status === 'account_activated') return { error: 'Account already activated', status: 409 } as const;
    if (request.status === 'denied') return { error: 'Denied requests must be resubmitted', status: 409 } as const;
    const organizationId = `org-${hash(request.organization.trim().toLowerCase()).slice(0, 24)}`;
    const trialEndsAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const token = randomBytes(32).toString('hex');
    db.transaction(() => {
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,?)')
        .run(organizationId, request.organization.trim(), 'commander_trial', 'active', trialEndsAt);
      db.prepare(`INSERT INTO account_activation_tokens(token_hash,request_id,username,organization_id,display_name,trial_ends_at,expires_at)
        VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(request_id) DO UPDATE SET token_hash=excluded.token_hash, username=excluded.username,
        organization_id=excluded.organization_id, display_name=excluded.display_name,
        trial_ends_at=excluded.trial_ends_at, expires_at=excluded.expires_at, used_at=NULL`)
        .run(hash(token), request.id, request.email.trim().toLowerCase(), organizationId, request.name.trim(), trialEndsAt, Date.now() + 7 * 24 * 60 * 60 * 1000);
      db.prepare(`UPDATE customer_requests SET status='approved', organization_id=?, reviewed_by=?, reviewed_at=?, denial_reason=NULL, trial_ends_at=?, activation_username=? WHERE id=?`)
        .run(organizationId, reviewer, new Date().toISOString(), trialEndsAt, request.email.trim().toLowerCase(), request.id);
    })();
    auditEvent(reviewer, 'customer-request-approved', request.id, { organizationId });
    return { requestId: request.id, status: 'approved', organizationId, activationUrl: `/activate?token=${token}`, trialEndsAt } as const;
  } finally { db.close(); }
}

export function denyCustomerRequest(requestId: string, reviewer: string, reason: string) {
  const db = database();
  try {
    const request = db.prepare('SELECT id,status FROM customer_requests WHERE id=?').get(requestId) as { id: string; status: string } | undefined;
    if (!request) return { error: 'Customer request not found', status: 404 } as const;
    if (request.status === 'account_activated') return { error: 'Activated accounts cannot be denied', status: 409 } as const;
    db.prepare(`UPDATE customer_requests SET status='denied', reviewed_by=?, reviewed_at=?, denial_reason=? WHERE id=?`)
      .run(reviewer, new Date().toISOString(), reason.trim().slice(0, 500) || 'Request denied by owner.', request.id);
    auditEvent(reviewer, 'customer-request-denied', request.id, { reason: reason.trim().slice(0, 500) });
    return { requestId: request.id, status: 'denied' } as const;
  } finally { db.close(); }
}

export function listOrganizationAccounts(organizationId: string) {
  const db = database();
  try {
    return db.prepare(`SELECT user_id AS userId, username, display_name AS displayName, role, plan, status,
      trial_ends_at AS trialEndsAt, enabled FROM app_users WHERE organization_id=? ORDER BY username`)
      .all(organizationId) as Array<{ userId: string; username: string; displayName: string; role: string; plan: string; status: string; trialEndsAt: number | null; enabled: number }>;
  } finally { db.close(); }
}

export function updateOrganizationAccount(organizationId: string, username: string, status: 'active' | 'suspended' | 'revoked', trialEndsAt?: number | null, plan?: AccountPlan) {
  const db = database();
  try {
    const result = db.prepare(`UPDATE app_users SET status=?, enabled=?, trial_ends_at=COALESCE(?, trial_ends_at), plan=COALESCE(?, plan)
      WHERE (user_id=? OR username=?) AND organization_id=?`).run(status, status === 'revoked' ? 0 : 1, trialEndsAt ?? null, plan ?? null, username, username, organizationId);
    if (!result.changes) return false;
    if (status !== 'active') db.prepare('DELETE FROM app_sessions WHERE user_id=(SELECT user_id FROM app_users WHERE (user_id=? OR username=?) AND organization_id=?) OR (user_id IS NULL AND username=?)').run(username, username, organizationId, username);
    auditEvent('owner', 'organization-account-updated', username, { organizationId, status, trialEndsAt: trialEndsAt ?? null, plan: plan ?? null });
    return true;
  } finally { db.close(); }
}

export function listAllOrganizationAccounts() {
  const db = database();
  try { return db.prepare(`SELECT user_id AS userId, username, display_name AS displayName, organization_id AS organizationId, role, plan, status, trial_ends_at AS trialEndsAt, enabled FROM app_users ORDER BY organization_id, username`).all(); }
  finally { db.close(); }
}

export function updateAnyOrganizationAccount(userId: string, status: 'active' | 'suspended' | 'revoked', trialEndsAt?: number | null, plan?: AccountPlan) {
  const db = database();
  try {
    const matches = userId.startsWith('usr-')
      ? db.prepare('SELECT user_id AS userId,username FROM app_users WHERE user_id=?').all(userId)
      : db.prepare('SELECT user_id AS userId,username FROM app_users WHERE username=?').all(userId);
    if (matches.length !== 1) return false;
    const target = matches[0] as { userId: string; username: string };
    const result = db.prepare(`UPDATE app_users SET status=?, enabled=?, trial_ends_at=COALESCE(?, trial_ends_at), plan=COALESCE(?, plan) WHERE user_id=?`).run(status, status === 'revoked' ? 0 : 1, trialEndsAt ?? null, plan ?? null, target.userId);
    if (!result.changes) return false;
    if (status !== 'active') db.prepare('DELETE FROM app_sessions WHERE user_id=?').run(target.userId);
    auditEvent('owner', 'platform-account-updated', target.userId, { status, trialEndsAt: trialEndsAt ?? null, plan: plan ?? null });
    return true;
  } finally { db.close(); }
}

export function listOrganizations() {
  const db = database();
  try { return db.prepare(`SELECT id,name,agency_id AS agencyId,plan,status,trial_ends_at AS trialEndsAt,seat_limit AS seatLimit,created_at AS createdAt FROM organizations ORDER BY name`).all(); }
  finally { db.close(); }
}

export function updateOrganizationRecord(id: string, values: { status?: 'active' | 'suspended'; plan?: 'pilot' | 'commander_trial' | 'commander'; seatLimit?: number; agencyId?: string }) {
  const db = database();
  try {
    if (!db.prepare('SELECT id FROM organizations WHERE id=?').get(id)) return false;
    const agencyId = values.agencyId ? normalizedAgencyId(values.agencyId).replace(/[^A-Z0-9]/g, '') : null;
    if (agencyId && !/^[A-Z0-9]{3,20}$/.test(agencyId)) return false;
    if (agencyId && db.prepare('SELECT id FROM organizations WHERE agency_id=? AND id<>?').get(agencyId, id)) return false;
    db.prepare(`UPDATE organizations SET status=COALESCE(?,status), plan=COALESCE(?,plan), seat_limit=COALESCE(?,seat_limit), agency_id=COALESCE(?,agency_id) WHERE id=?`).run(values.status ?? null, values.plan ?? null, values.seatLimit ?? null, agencyId, id);
    auditEvent('owner', 'organization-updated', id, { ...values, agencyId });
    return true;
  } finally { db.close(); }
}

export function listSecurityAuditEvents(limit = 200) {
  const db = database();
  try { return db.prepare('SELECT id,actor,action,target,metadata,created_at AS createdAt FROM security_audit_events ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(limit, 500))); }
  finally { db.close(); }
}
