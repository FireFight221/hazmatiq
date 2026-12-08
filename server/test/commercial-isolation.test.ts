import { beforeAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { provisionUser } from '../src/access.js';

let app: Hono;
let dbPath = '';
let ownerCookie = '';
let ownerCsrf = '';
let trialCookie = '';
let trialCsrf = '';
let requestId = '';
let activationToken = '';

const owner = { username: 'commercial-owner', password: 'owner-test-password-strong' };
const teammate = { username: 'commercial-teammate', password: 'teammate-test-password-strong' };
const customer = { username: 'customer@example.test', password: 'customer-test-password-strong' };

async function login(credentials: { username: string; password: string }) {
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  expect(response.status).toBe(200);
  const body = await response.json() as { user: { csrf: string } };
  return { cookie: response.headers.get('Set-Cookie')!.split(';')[0], csrf: body.user.csrf };
}

function headers(cookie: string, csrf = '') {
  return { Cookie: cookie, ...(csrf ? { 'X-EMERGENZ-CSRF': csrf } : {}) };
}

beforeAll(async () => {
  dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'emergenz-commercial-')), 'test.db');
  process.env.SQLITE_PATH = dbPath;
  process.env.EMERGENZ_AUTH_MODE = 'required';
  delete process.env.RESEND_API_KEY;
  execFileSync(process.execPath, ['--import', 'tsx', 'src/init-sqlite.ts'], { cwd: path.resolve(__dirname, '..'), env: process.env, stdio: 'pipe' });
  await provisionUser(owner.username, 'Commercial Owner', owner.password, { organizationId: 'org-owner', organizationName: 'Owner Agency', role: 'owner', plan: 'commander' });
  await provisionUser(teammate.username, 'Field Teammate', teammate.password, { organizationId: 'org-owner', organizationName: 'Owner Agency', role: 'commander', plan: 'commander' });
  app = (await import('../src/app.js')).default;
  ({ cookie: ownerCookie, csrf: ownerCsrf } = await login(owner));
});

describe('commercial lifecycle and tenant isolation', () => {
  it('records a public demo request without granting access when Resend is unavailable', async () => {
    const response = await app.request('/api/customer-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'commercial-demo-001' },
      body: JSON.stringify({ requestType: 'demo', name: 'Demo Buyer', email: customer.username, organization: 'Trial Agency', message: 'Please demonstrate EMERGENZ.' }),
    });
    expect(response.status).toBe(503);
    requestId = (await response.json() as { requestId: string }).requestId;
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await app.request('/api/incidents', { headers: headers(ownerCookie) })).status).toBe(200);
  });

  it('restricts owner workflow and issues a one-time seven-day activation for a 30-day trial', async () => {
    const list = await app.request('/api/commercial/requests', { headers: headers(ownerCookie) });
    expect(list.status).toBe(200);
    expect((await list.json() as { requests: Array<{ id: string; status: string }> }).requests).toEqual(expect.arrayContaining([expect.objectContaining({ id: requestId, status: 'email_not_configured' })]));

    const approved = await app.request(`/api/commercial/requests/${requestId}/approve`, { method: 'POST', headers: headers(ownerCookie, ownerCsrf) });
    expect(approved.status).toBe(200);
    const approval = await approved.json() as { activationUrl: string; trialEndsAt: number; organizationId: string };
    expect(approval.organizationId).toMatch(/^org-/);
    expect(approval.trialEndsAt).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    activationToken = new URL(`https://app.getemergenz.com${approval.activationUrl}`).searchParams.get('token')!;
    expect(activationToken).toMatch(/^[a-f0-9]{64}$/);

    const activation = await app.request('/api/auth/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: activationToken, displayName: 'Trial Commander', password: customer.password }) });
    expect(activation.status).toBe(200);
    expect((await activation.json() as { trialEndsAt: number }).trialEndsAt).toBe(approval.trialEndsAt);
    expect((await app.request('/api/auth/activate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: activationToken, displayName: 'Replay', password: customer.password }) })).status).toBe(400);

    ({ cookie: trialCookie, csrf: trialCsrf } = await login(customer));
    const session = await app.request('/api/auth/session', { headers: headers(trialCookie) });
    expect(await session.json()).toMatchObject({ user: { plan: 'commander_trial', role: 'commander' } });
  });

  it('keeps records and exports organization-scoped, blocks Tier II for trials, and preserves optimistic concurrency', async () => {
    const created = await app.request('/api/incidents', { method: 'POST', headers: { ...headers(ownerCookie, ownerCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ incidents: [{ incidentId: 'org-owned-incident', incidentName: 'Owner record', status: 'Active' }] }) });
    expect(created.status).toBe(200);
    const trialList = await app.request('/api/incidents', { headers: headers(trialCookie) });
    expect(trialList.status).toBe(200);
    expect((await trialList.json() as { incidents: unknown[] }).incidents).toHaveLength(0);

    const crossOrgWrite = await app.request('/api/incidents', { method: 'POST', headers: { ...headers(trialCookie, trialCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ incidents: [{ incidentId: 'org-owned-incident', incidentName: 'Unauthorized overwrite', status: 'Active', _syncRevision: 1 }] }) });
    expect(crossOrgWrite.status).toBe(409);
    expect((await (await app.request('/api/incidents', { headers: headers(ownerCookie) })).json() as { incidents: Array<{ incidentName: string }> }).incidents[0].incidentName).toBe('Owner record');
    expect((await app.request('/api/tier2/facilities', { headers: headers(trialCookie) })).status).toBe(403);

    const ownerExport = await app.request('/api/ics-forms/201/prepare', { method: 'POST', headers: { ...headers(ownerCookie, ownerCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ incidentId: 'org-owned-incident', incidentName: 'Owner record' }) });
    expect(ownerExport.status).toBe(200);
    const trialExport = await app.request('/api/ics-forms/201/prepare', { method: 'POST', headers: { ...headers(trialCookie, trialCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ incidentId: 'org-owned-incident', incidentName: 'Owner record' }) });
    expect(trialExport.status).toBe(404);
    const pilotUpdate = await app.request(`/api/admin/accounts/${encodeURIComponent(teammate.username)}`, { method: 'PATCH', headers: { ...headers(ownerCookie, ownerCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'active', plan: 'pilot' }) });
    expect(pilotUpdate.status).toBe(200);
    expect((await (await app.request('/api/admin/accounts', { headers: headers(ownerCookie) })).json() as { accounts: Array<{ username: string; plan: string }> }).accounts.find((account) => account.username === teammate.username)?.plan).toBe('pilot');
  });

  it('supports owner denial and account revocation, and expires trials without deleting records', async () => {
    const deniedRequest = await app.request('/api/customer-requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'commercial-deny-001' }, body: JSON.stringify({ requestType: 'support', name: 'Denied Buyer', email: 'denied@example.test', organization: 'Denied Agency' }) });
    const deniedId = (await deniedRequest.json() as { requestId: string }).requestId;
    expect((await app.request(`/api/commercial/requests/${deniedId}/deny`, { method: 'POST', headers: { ...headers(ownerCookie, ownerCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Not an eligible organization.' }) })).status).toBe(200);

    const teammateLogin = await login(teammate);
    const revoked = await app.request(`/api/admin/accounts/${encodeURIComponent(teammate.username)}`, { method: 'PATCH', headers: { ...headers(ownerCookie, ownerCsrf), 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'revoked' }) });
    expect(revoked.status).toBe(200);
    expect((await app.request('/api/incidents', { headers: headers(teammateLogin.cookie) })).status).toBe(401);

    const db = new Database(dbPath);
    db.prepare('UPDATE app_users SET trial_ends_at=? WHERE username=?').run(Date.now() - 1, customer.username);
    db.close();
    const expired = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(customer) });
    expect(expired.status).toBe(403);
    expect(await expired.json()).toMatchObject({ code: 'TRIAL_EXPIRED' });
    expect((await app.request('/api/incidents', { headers: headers(ownerCookie) })).status).toBe(200);
  });
});
