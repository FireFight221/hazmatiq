import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import type { MiddlewareHandler, Context } from 'hono';

const derive = promisify(scrypt);
const cookieName = 'emergenz_session';
const sessionMs = 8 * 60 * 60 * 1000;
const defaultOrganizationId = 'default-org';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const required = () => process.env.EMERGENZ_AUTH_MODE === 'required';
const failures = new Map<string, { count: number; until: number }>();

function database() {
  const filename = process.env.SQLITE_PATH || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../local.db');
  const db = new Database(filename);
  db.pragma('busy_timeout = 5000');
  db.exec(`CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'pilot',
    status TEXT NOT NULL DEFAULT 'active', trial_ends_at INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS app_users (
    username TEXT PRIMARY KEY, display_name TEXT NOT NULL, password_hash TEXT NOT NULL,
    organization_id TEXT NOT NULL DEFAULT 'default-org', role TEXT NOT NULL DEFAULT 'commander',
    plan TEXT NOT NULL DEFAULT 'pilot', status TEXT NOT NULL DEFAULT 'active', trial_ends_at INTEGER,
    enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS app_sessions (
    token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS account_activation_tokens (
    token_hash TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
    organization_id TEXT NOT NULL, display_name TEXT NOT NULL, trial_ends_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, used_at INTEGER);`);
  const ensureColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((entry) => entry.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  };
  ensureColumn('app_users', 'organization_id', `TEXT NOT NULL DEFAULT '${defaultOrganizationId}'`);
  ensureColumn('app_users', 'role', `TEXT NOT NULL DEFAULT 'commander'`);
  ensureColumn('app_users', 'plan', `TEXT NOT NULL DEFAULT 'pilot'`);
  ensureColumn('app_users', 'status', `TEXT NOT NULL DEFAULT 'active'`);
  ensureColumn('app_users', 'trial_ends_at', 'INTEGER');
  db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status) VALUES(?,?,?,?)').run(defaultOrganizationId, 'Default organization', 'pilot', 'active');
  return db;
}

export type ProvisionUserOptions = {
  organizationId?: string;
  organizationName?: string;
  role?: 'owner' | 'commander';
  plan?: 'pilot' | 'commander_trial' | 'commander';
  trialEndsAt?: number | null;
};

export async function provisionUser(username: string, displayName: string, password: string, options: ProvisionUserOptions = {}) {
  username = username.trim().toLowerCase();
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
  try {
    db.transaction(() => {
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,?)')
        .run(organizationId, organizationName, plan, 'active', options.trialEndsAt ?? null);
      db.prepare(`INSERT INTO app_users(username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(username) DO UPDATE SET display_name=excluded.display_name,password_hash=excluded.password_hash,
        organization_id=excluded.organization_id,role=excluded.role,plan=excluded.plan,status='active',trial_ends_at=excluded.trial_ends_at,enabled=1`)
        .run(username, displayName.trim(), `${salt}:${key.toString('hex')}`, organizationId, role, plan, 'active', options.trialEndsAt ?? null);
      db.prepare('DELETE FROM app_sessions WHERE username=?').run(username);
    })();
  } finally { db.close(); }
}

function session(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const db = database();
  try {
    db.prepare('DELETE FROM app_sessions WHERE expires_at < ?').run(Date.now());
    return db.prepare(`SELECT u.username, u.display_name AS displayName, u.organization_id AS organizationId,
      u.role, u.plan, u.status, u.trial_ends_at AS trialEndsAt, s.csrf, s.expires_at AS expiresAt
      FROM app_sessions s JOIN app_users u ON u.username=s.username
      WHERE s.token_hash=? AND u.enabled=1 AND u.status='active' AND s.expires_at>?
        AND (u.trial_ends_at IS NULL OR u.trial_ends_at>?)`).get(hash(token), Date.now(), Date.now()) as
      { username: string; displayName: string; organizationId: string; role: string; plan: string; status: string; trialEndsAt: number | null; csrf: string; expiresAt: number } | undefined;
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
    username: account.username,
    displayName: account.displayName,
    organizationId: account.organizationId,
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
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (username.length > 120 || password.length > 256) return c.json({ error: 'Invalid credentials' }, 400);
  const now = Date.now();
  for (const [key, failure] of failures) if (failure.until < now) failures.delete(key);
  if (failures.size > 5000) return c.json({ error: 'Sign-in temporarily unavailable' }, 429);
  const attempt = failures.get(username);
  if (attempt && attempt.until > now && attempt.count >= 5) return c.json({ error: 'Too many attempts; try again in 15 minutes' }, 429);
  failures.set(username, { count: (attempt?.count || 0) + 1, until: attempt?.until || now + 15 * 60 * 1000 });
  const db = database();
  try {
    const row = db.prepare(`SELECT password_hash, status, trial_ends_at AS trialEndsAt
      FROM app_users WHERE username=? AND enabled=1`).get(username) as { password_hash: string; status: string; trialEndsAt: number | null } | undefined;
    // Derive even for unknown users to avoid a fast username-enumeration path.
    const [salt, expected] = row?.password_hash.split(':') || ['0'.repeat(64), '0'.repeat(128)];
    const actual = await derive(password, salt, 64) as Buffer;
    if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return c.json({ error: 'Invalid credentials' }, 401);
    if (row.status !== 'active') return c.json({ error: 'Account is not active', code: 'ACCOUNT_DISABLED' }, 403);
    if (row.trialEndsAt !== null && row.trialEndsAt <= now) return c.json({ error: 'Commander trial expired', code: 'TRIAL_EXPIRED' }, 403);
    failures.delete(username);
    const token = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO app_sessions VALUES(?,?,?,?)').run(hash(token), username, randomBytes(32).toString('hex'), now + sessionMs);
    setCookie(c, cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/api', maxAge: sessionMs / 1000 });
    return c.json({ user: safeAccount(session(token)) });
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
    const row = db.prepare('SELECT password_hash FROM app_users WHERE username=? AND enabled=1').get(account.username) as { password_hash: string } | undefined;
    const [salt, expected] = row?.password_hash.split(':') || ['0'.repeat(64), '0'.repeat(128)];
    const actual = await derive(currentPassword, salt, 64) as Buffer;
    if (!row || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) return c.json({ error: 'Current password is incorrect' }, 401);
    const nextSalt = randomBytes(32).toString('hex');
    const nextKey = await derive(newPassword, nextSalt, 64) as Buffer;
    db.transaction(() => {
      db.prepare('UPDATE app_users SET password_hash=? WHERE username=?').run(`${nextSalt}:${nextKey.toString('hex')}`, account.username);
      db.prepare('DELETE FROM app_sessions WHERE username=?').run(account.username);
    })();
    return c.json({ passwordChanged: true });
  } finally { db.close(); }
});

accessRoutes.post('/activate', async (c) => {
  const body = await c.req.json().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  const displayName = typeof body?.displayName === 'string' ? body.displayName.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[a-f0-9]{64}$/.test(token) || !displayName || displayName.length > 120 || password.length < 14 || password.length > 256) {
    return c.json({ error: 'A valid activation token, display name, and 14–256 character password are required.' }, 400);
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
    const salt = randomBytes(32).toString('hex');
    const key = await derive(password, salt, 64) as Buffer;
    db.transaction(() => {
      const existing = db.prepare('SELECT username FROM app_users WHERE username=?').get(activation.username);
      if (existing) throw new Error('ACCOUNT_EXISTS');
      db.prepare('INSERT OR IGNORE INTO organizations(id,name,plan,status,trial_ends_at) VALUES(?,?,?,?,?)')
        .run(activation.organizationId, activation.organizationId, 'commander_trial', 'active', activation.trialEndsAt);
      db.prepare(`INSERT INTO app_users(username,display_name,password_hash,organization_id,role,plan,status,trial_ends_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(activation.username, displayName || activation.requestedDisplayName, `${salt}:${key.toString('hex')}`,
        activation.organizationId, 'commander', 'commander_trial', 'active', activation.trialEndsAt);
      db.prepare('UPDATE account_activation_tokens SET used_at=? WHERE token_hash=?').run(now, activation.tokenHash);
      db.prepare(`UPDATE customer_requests SET status='account_activated', activation_username=? WHERE id=?`).run(activation.username, activation.requestId);
    })();
    return c.json({ activated: true, username: activation.username, trialEndsAt: activation.trialEndsAt });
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
    return { requestId: request.id, status: 'denied' } as const;
  } finally { db.close(); }
}

export function listOrganizationAccounts(organizationId: string) {
  const db = database();
  try {
    return db.prepare(`SELECT username, display_name AS displayName, role, plan, status,
      trial_ends_at AS trialEndsAt, enabled FROM app_users WHERE organization_id=? ORDER BY username`)
      .all(organizationId) as Array<{ username: string; displayName: string; role: string; plan: string; status: string; trialEndsAt: number | null; enabled: number }>;
  } finally { db.close(); }
}

export function updateOrganizationAccount(organizationId: string, username: string, status: 'active' | 'suspended' | 'revoked', trialEndsAt?: number | null) {
  const db = database();
  try {
    const result = db.prepare(`UPDATE app_users SET status=?, enabled=?, trial_ends_at=COALESCE(?, trial_ends_at)
      WHERE username=? AND organization_id=?`).run(status, status === 'revoked' ? 0 : 1, trialEndsAt ?? null, username, organizationId);
    if (!result.changes) return false;
    if (status !== 'active') db.prepare('DELETE FROM app_sessions WHERE username=?').run(username);
    return true;
  } finally { db.close(); }
}
