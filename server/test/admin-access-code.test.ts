import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Hono } from 'hono';

let app: Hono;
let dbPath = '';
const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');

beforeAll(async () => {
  dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'emergenz-owner-code-')), 'test.db');
  process.env.SQLITE_PATH = dbPath;
  process.env.EMERGENZ_AUTH_MODE = 'required';
  delete process.env.RESEND_API_KEY;
  execFileSync(process.execPath, ['--import', 'tsx', 'src/init-sqlite.ts'], { cwd: path.resolve(__dirname, '..'), env: process.env, stdio: 'pipe' });
  app = (await import('../src/app.js')).default;
});

afterAll(() => { delete process.env.EMERGENZ_AUTH_MODE; });

describe('secure Platform Owner administrator access code', () => {
  it('activates the permanent owner without a customer password and stores only a derived code', async () => {
    const token = randomBytes(32).toString('hex');
    const db = new Database(dbPath);
    db.prepare('INSERT INTO account_activation_tokens(token_hash,request_id,username,organization_id,display_name,trial_ends_at,expires_at) VALUES(?,?,?,?,?,?,?)')
      .run(tokenHash(token), 'owner-bootstrap:getemergenz@gmail.com:fixture', 'getemergenz@gmail.com', 'platform-owner', 'Wade Simmons', 0, Date.now() + 30 * 60 * 1000);
    db.close();

    const info = await app.request(`/api/auth/activation-info?token=${token}`);
    expect(await info.json()).toEqual({ valid: true, owner: true });
    const activated = await app.request('/api/auth/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, displayName: 'Wade Simmons', accessCode: '0123456789', confirmAccessCode: '0123456789' }) });
    expect(activated.status).toBe(200);
    expect(await activated.json()).toMatchObject({ activated: true, role: 'owner', plan: 'commander', trialEndsAt: null });

    const accountDb = new Database(dbPath);
    const account = accountDb.prepare("SELECT admin_access_code_hash AS hash,password_hash AS passwordHash,trial_ends_at AS trialEndsAt,role,plan FROM app_users WHERE role='owner'").get() as { hash: string; passwordHash: string; trialEndsAt: number | null; role: string; plan: string };
    accountDb.close();
    expect(account).toMatchObject({ trialEndsAt: null, role: 'owner', plan: 'commander' });
    expect(account.hash).toBeTruthy();
    expect(account.hash).not.toContain('0123456789');
    expect(account.passwordHash).not.toBe('0123456789');
  });

  it('rejects invalid codes, enforces single-use recovery, and never discloses account existence', async () => {
    const bad = await app.request('/api/auth/admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessCode: '123' }) });
    expect(bad.status).toBe(401);
    const known = await app.request('/api/auth/admin-code/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'getemergenz@gmail.com' }) });
    const unknown = await app.request('/api/auth/admin-code/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'not-owner@example.test' }) });
    expect(known.status).toBe(202); expect(unknown.status).toBe(202);
    expect(await known.json()).toEqual(await unknown.json());

    const token = randomBytes(32).toString('hex');
    const db = new Database(dbPath);
    const owner = db.prepare("SELECT user_id AS userId FROM app_users WHERE role='owner'").get() as { userId: string };
    db.prepare('INSERT INTO admin_access_code_reset_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash(token), owner.userId, Date.now() + 30 * 60 * 1000);
    db.close();
    const recovered = await app.request('/api/auth/admin-code/recovery/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, accessCode: '9876543210', confirmAccessCode: '9876543210' }) });
    expect(recovered.status).toBe(200);
    expect((await app.request('/api/auth/admin-code/recovery/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, accessCode: '1111111111', confirmAccessCode: '1111111111' }) })).status).toBe(400);
    const trustedDevice = 'a'.repeat(64);
    const accountDb = new Database(dbPath);
    accountDb.prepare('UPDATE app_users SET admin_trusted_device_hash=?,admin_trusted_device_expires_at=? WHERE role=\'owner\'').run(tokenHash(trustedDevice), Date.now() + 30 * 24 * 60 * 60 * 1000);
    accountDb.close();
    const trustedLogin = await app.request('/api/auth/admin-code', { method: 'POST', headers: { Cookie: 'emergenz_admin_trusted=' + trustedDevice, 'Content-Type': 'application/json' }, body: JSON.stringify({ accessCode: '9876543210', remember: true }) });
    expect(trustedLogin.status).toBe(200);
    expect(await trustedLogin.json()).toMatchObject({ trustedDevice: true, user: { role: 'owner' } });
    const newDeviceLogin = await app.request('/api/auth/admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessCode: '9876543210' }) });
    expect(newDeviceLogin.status).toBe(200);
    const loginBody = await newDeviceLogin.json();
    expect(loginBody).toMatchObject({ trustedDevice: false, user: { role: 'owner' } });
    expect(loginBody).not.toHaveProperty('mfaRequired');
    expect(newDeviceLogin.headers.get('set-cookie')).toContain('emergenz_session=');
    expect(newDeviceLogin.headers.get('set-cookie')).toContain('HttpOnly');
    const rejected = await app.request('/api/auth/admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessCode: '0123456789' }) });
    expect(rejected.status).toBe(401);
    expect(rejected.headers.get('set-cookie')).toBeNull();
  });
});
