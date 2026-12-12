import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import { provisionUser } from '../src/access.js';
import { offlineWorker } from '../src/pwa.js';

let app: Hono;
let dbPath = '';
let cookie = '';
let csrf = '';
const credentials = { username: 'pilot-test', password: 'test-only-password-not-a-real-account' };
beforeAll(async () => {
  dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'emergenz-platform-')), 'test.db');
  process.env.SQLITE_PATH = dbPath;
  process.env.EMERGENZ_AUTH_MODE = 'required';
  execFileSync(process.execPath, ['--import', 'tsx', 'src/init-sqlite.ts'], { cwd: path.resolve(__dirname, '..'), env: process.env, stdio: 'pipe' });
  await provisionUser(credentials.username, 'Training Commander', credentials.password);
  app = (await import('../src/app.js')).default;
}, 30000);
afterAll(() => { delete process.env.EMERGENZ_AUTH_MODE; });
const post = (body: unknown, token = csrf) => app.request('/api/incidents', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-EMERGENZ-CSRF': token }, body: JSON.stringify(body),
});
async function loginAs(username: string, password: string) {
  const response = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  expect(response.status).toBe(200);
  return { cookie: response.headers.get('Set-Cookie')!.split(';')[0], csrf: (await response.json() as { user: { csrf: string } }).user.csrf };
}

describe('single-agency account and shared incident safeguards', () => {
  it('protects API data and rejects invalid credentials', async () => {
    expect((await app.request('/api/incidents')).status).toBe(401);
    const response = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...credentials, password: 'incorrect' }) });
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('issues an HttpOnly session, supplies identity, and requires CSRF for changes', async () => {
    const response = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) });
    expect(response.status).toBe(200);
    expect(response.headers.get('Set-Cookie')).toMatch(/HttpOnly/i);
    expect(response.headers.get('Set-Cookie')).toMatch(/SameSite=Strict/i);
    cookie = response.headers.get('Set-Cookie')!.split(';')[0];
    const data = await response.json() as { user: { csrf: string; displayName: string; password_hash?: string } }; csrf = data.user.csrf;
    expect(data.user.displayName).toBe('Training Commander');
    expect(data.user.password_hash).toBeUndefined();
    expect((await post({ incidents: [] }, 'incorrect')).status).toBe(403);
    const foreign = await app.request('/api/auth/login', { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) });
    expect(foreign.status).toBe(403);
  });
  it('uses a generic recovery response, single-use hashed tokens, and revokes existing sessions', async () => {
    const first = await app.request('/api/auth/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: credentials.username }) });
    const unknown = await app.request('/api/auth/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'missing@example.test' }) });
    expect(first.status).toBe(202); expect(unknown.status).toBe(202);
    expect(await first.json()).toEqual(await unknown.json());
    const token = randomBytes(32).toString('hex'); const db = new Database(dbPath); db.prepare('INSERT INTO password_reset_tokens(token_hash,username,expires_at) VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'), credentials.username, Date.now() + 30 * 60 * 1000); db.close();
    const reset = await app.request('/api/auth/recovery/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: 'new-test-password-strong' }) });
    expect(reset.status).toBe(200);
    expect((await app.request('/api/auth/recovery/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: 'another-test-password-strong' }) })).status).toBe(400);
    const relogin = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: credentials.username, password: 'new-test-password-strong' }) });
    expect(relogin.status).toBe(200); cookie = relogin.headers.get('Set-Cookie')!.split(';')[0]; csrf = (await relogin.json() as { user: { csrf: string } }).user.csrf;
    expect((await app.request('/api/auth/owner-bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EMERGENZ-Owner-Bootstrap': 'wrong' }, body: JSON.stringify({ email: 'getemergenz@gmail.com' }) })).status).toBe(404);
  });
  it('preserves saved records and rejects concurrent stale writes instead of overwriting', async () => {
    const original = { incidentId: 'shared-pilot', incidentName: 'Training', status: 'Active', assignments: [{ id: 'team-1', name: 'Recon' }] };
    const created = await post({ incidents: [original] });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ accepted: [{ incidentId: original.incidentId, revision: 1 }] });
    const updated = await post({ incidents: [{ ...original, incidentName: 'Commander edit', _syncRevision: 1 }] });
    expect(updated.status).toBe(200);
    const stale = await post({ incidents: [{ ...original, incidentName: 'Stale researcher edit', _syncRevision: 1 }] });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ conflicts: [{ incidentId: original.incidentId, server: { incidentName: 'Commander edit', _syncRevision: 2 } }] });
    const records = await (await app.request('/api/incidents', { headers: { Cookie: cookie } })).json() as { incidents: Array<Record<string, unknown>> };
    expect(records.incidents[0]).toMatchObject({ incidentName: 'Commander edit', assignments: original.assignments, preparedBy: 'Training Commander', lastSavedBy: { username: credentials.username } });
  });
  it('acknowledges a retried write once when the original response was lost', async () => {
    const incident = { incidentId: 'retry-fixture', status: 'Active', incidentName: 'Retry test', _syncMutation: 'unique-test-mutation' };
    expect((await post({ incidents: [incident] })).status).toBe(200);
    const retried = await post({ incidents: [incident] });
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ accepted: [{ incidentId: incident.incidentId, revision: 1 }] });
    const forgedRetry = await post({ incidents: [{ ...incident, incidentName: 'Different content' }] });
    expect(forgedRetry.status).toBe(409);
  });
  it('treats server hydration as a no-op instead of a new or stale edit', async () => {
    const original = { incidentId: 'hydration-fixture', status: 'Active', incidentName: 'Hydrated record', notes: { source: 'server' } };
    expect((await post({ incidents: [original] })).status).toBe(200);
    const restored = await app.request('/api/incidents', { headers: { Cookie: cookie } });
    const hydrated = (await restored.json() as { incidents: Array<Record<string, unknown>> }).incidents.find((item) => item.incidentId === original.incidentId)!;
    const replay = await post({ incidents: [{ ...hydrated, _syncRevision: undefined, _syncUpdatedAt: new Date().toISOString() }] });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ accepted: [{ incidentId: original.incidentId, revision: 1 }], conflicts: [] });
    const changed = await post({ incidents: [{ ...hydrated, incidentName: 'Unrelated local edit', _syncRevision: undefined }] });
    expect(changed.status).toBe(409);
  });
  it('accepts a lost-response replay without treating server-owned audit metadata as a local edit', async () => {
    const original = { incidentId: 'metadata-replay-fixture', status: 'Active', incidentName: 'Metadata replay', notes: { source: 'client' } };
    expect((await post({ incidents: [original] })).status).toBe(200);
    const replay = await post({ incidents: [{ ...original, _syncRevision: undefined, _syncMutation: 'replayed-after-response-loss' }] });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ accepted: [{ incidentId: original.incidentId, revision: 1 }], conflicts: [] });
    const records = await (await app.request('/api/incidents', { headers: { Cookie: cookie } })).json() as { incidents: Array<Record<string, unknown>> };
    expect(records.incidents.find((item) => item.incidentId === original.incidentId)).toMatchObject({ createdBy: credentials.username, lastSavedBy: { username: credentials.username }, preparedBySource: 'account-profile' });
  });
  it('persists idempotent weather briefs into the incident weather log and rejects uninitialized targets', async () => {
    const incidentId = 'weather-handoff-fixture';
    const startedAt = '2026-12-10T12:00:00.000Z';
    expect((await post({ incidents: [{ incidentId, incidentName: 'Weather Handoff', status: 'Active', startedAt, address: '1 Command Way' }] })).status).toBe(200);
    const brief = {
      id: 'weather-brief-retry-fixture', incidentId, observationTime: '2026-12-10T12:05:00.000Z',
      currentConditions: { temperatureF: 71, humidity: 64, pressureInHg: 30.01, windFromDeg: 225, windSpeedMph: 12, gustMph: 19, precipitation: 0, conditions: 'Clear', source: 'Open-Meteo' },
      operationalImpacts: [{ title: 'Wind review', summary: 'Secure loose materials.' }], activeAlerts: [{ event: 'Wind Advisory' }], sourceSummary: ['Open-Meteo forecast'],
    };
    const send = () => app.request(`/api/incidents/${incidentId}/weather-briefs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-EMERGENZ-CSRF': csrf }, body: JSON.stringify({ brief }) });
    const first = await send();
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ persisted: true, duplicate: false, revision: 2, incident: { weatherObservations: [{ observedAt: brief.observationTime, temperatureF: 71, windDirDeg: 225, gustMph: 19, submittedBy: { username: credentials.username } }] } });
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ duplicate: true, revision: 2 });
    const stored = await app.request('/api/incidents', { headers: { Cookie: cookie } });
    const record = (await stored.json() as { incidents: Array<Record<string, unknown>> }).incidents.find((item) => item.incidentId === incidentId)!;
    expect(record.weatherObservations).toHaveLength(1);
    expect(record.latestCommandWeatherBrief).toMatchObject({ id: brief.id, deliveryStatus: 'confirmed' });

    const draftId = 'weather-handoff-draft-fixture';
    expect((await post({ incidents: [{ incidentId: draftId, incidentName: 'New Incident', status: 'Active', initialized: false }] })).status).toBe(200);
    const blocked = await app.request(`/api/incidents/${draftId}/weather-briefs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-EMERGENZ-CSRF': csrf }, body: JSON.stringify({ brief: { ...brief, id: 'weather-brief-draft', incidentId: draftId } }) });
    expect(blocked.status).toBe(409);
  });
  it('keeps joinable incident summaries tenant-scoped and grants full access only after approval', async () => {
    const ownerPassword = 'owner-join-test-password';
    const requesterPassword = 'requester-join-test-password';
    const outsiderPassword = 'outsider-join-test-password';
    await provisionUser('agency-owner', 'Agency Owner', ownerPassword, { organizationId: 'default-org', role: 'owner', plan: 'pilot' });
    await provisionUser('agency-requester', 'Agency Requester', requesterPassword, { organizationId: 'default-org', role: 'commander', plan: 'pilot' });
    await provisionUser('other-agency-user', 'Other Agency User', outsiderPassword, { organizationId: 'other-join-org', organizationName: 'Other Join Agency', role: 'commander', plan: 'pilot' });

    const owner = await loginAs('agency-owner', ownerPassword);
    const incidentId = 'join-workflow-fixture';
    const create = await app.request('/api/incidents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf },
      body: JSON.stringify({ incidents: [{ incidentId, incidentName: 'North Plant Release', incidentNumber: 'INC-2042', status: 'Active', address: '1 North Plant Road', city: 'Pelham', state: 'NY' }] }),
    });
    expect(create.status).toBe(200);
    const ownerJoinable = await app.request('/api/incidents/joinable', { headers: { Cookie: owner.cookie } });
    expect((await ownerJoinable.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === incidentId)).toBe(false);
    const ownerSelfRequest = await app.request(`/api/incidents/${incidentId}/join-requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf },
      body: JSON.stringify({ requesterName: 'Agency Owner', incidentName: 'North Plant Release', address: '1 North Plant Road' }),
    });
    expect(ownerSelfRequest.status).toBe(409);
    const excluded = await app.request('/api/incidents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf },
      body: JSON.stringify({ incidents: [
        { incidentId: 'join-closed-fixture', incidentName: 'Closed Release', status: 'Completed', address: '2 Closed Road' },
        { incidentId: 'join-training-fixture', incidentName: 'Tabletop Exercise', status: 'Active', operationalMode: 'Training / Demo', address: '3 Exercise Road' },
        { incidentId: 'join-draft-fixture', incidentName: 'Uninitialized Draft', status: 'Active' },
      ] }),
    });
    expect(excluded.status).toBe(200);

    const requester = await loginAs('agency-requester', requesterPassword);
    const summaryResponse = await app.request('/api/incidents/joinable', { headers: { Cookie: requester.cookie } });
    expect(summaryResponse.status).toBe(200);
    const summaries = await summaryResponse.json() as { incidents: Array<Record<string, unknown>> };
    expect(summaries.incidents.find((item) => item.incidentId === incidentId)).toMatchObject({ incidentName: 'North Plant Release', incidentNumber: 'INC-2042', requestStatus: null });
    expect(summaries.incidents.some((item) => ['join-closed-fixture', 'join-training-fixture', 'join-draft-fixture'].includes(String(item.incidentId)))).toBe(false);
    const restrictedBefore = await app.request('/api/incidents', { headers: { Cookie: requester.cookie } });
    expect((await restrictedBefore.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === incidentId)).toBe(false);
    const request = await app.request(`/api/incidents/${incidentId}/join-requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: requester.cookie, 'X-EMERGENZ-CSRF': requester.csrf },
      body: JSON.stringify({ requesterName: 'Agency Requester', incidentName: 'North Plant Release', address: '1 North Plant Road', incidentNumber: 'INC-2042' }),
    });
    expect(request.status).toBe(201);
    const requestId = (await request.json() as { requestId: string }).requestId;

    const ownerRequests = await app.request(`/api/incidents/${incidentId}/join-requests`, { headers: { Cookie: owner.cookie } });
    expect(await ownerRequests.json()).toMatchObject({ requests: [{ id: requestId, requesterUsername: 'agency-requester', status: 'pending' }] });
    const approval = await app.request(`/api/incidents/${incidentId}/join-requests/${requestId}/approve`, { method: 'POST', headers: { Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf } });
    expect(approval.status).toBe(200);
    const accessible = await app.request('/api/incidents', { headers: { Cookie: requester.cookie } });
    expect((await accessible.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === incidentId)).toBe(true);
    const memberJoinable = await app.request('/api/incidents/joinable', { headers: { Cookie: requester.cookie } });
    expect((await memberJoinable.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === incidentId)).toBe(false);

    await provisionUser('agency-rejecter', 'Agency Rejecter', 'rejecter-join-test-password', { organizationId: 'default-org', role: 'commander', plan: 'pilot' });
    const rejectionIncidentId = 'join-rejection-fixture';
    const secondCreate = await app.request('/api/incidents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf },
      body: JSON.stringify({ incidents: [{ incidentId: rejectionIncidentId, incidentName: 'South Plant Release', status: 'Active', address: '2 South Plant Road' }] }),
    });
    expect(secondCreate.status).toBe(200);
    const rejecter = await loginAs('agency-rejecter', 'rejecter-join-test-password');
    const rejectionRequest = await app.request(`/api/incidents/${rejectionIncidentId}/join-requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: rejecter.cookie, 'X-EMERGENZ-CSRF': rejecter.csrf },
      body: JSON.stringify({ requesterName: 'Agency Rejecter', incidentName: 'South Plant Release', address: '2 South Plant Road' }),
    });
    expect(rejectionRequest.status).toBe(201);
    const rejectionRequestId = (await rejectionRequest.json() as { requestId: string }).requestId;
    const rejection = await app.request(`/api/incidents/${rejectionIncidentId}/join-requests/${rejectionRequestId}/deny`, { method: 'POST', headers: { Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf } });
    expect(rejection.status).toBe(200);
    expect(await rejection.json()).toMatchObject({ status: 'denied' });
    const rejectedAccess = await app.request('/api/incidents', { headers: { Cookie: rejecter.cookie } });
    expect((await rejectedAccess.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === rejectionIncidentId)).toBe(false);

    const close = await app.request('/api/incidents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf },
      body: JSON.stringify({ incidents: [{ incidentId, incidentName: 'North Plant Release', status: 'Completed', address: '1 North Plant Road', completedAt: new Date().toISOString(), _syncRevision: 1 }] }),
    });
    expect(close.status).toBe(200);
    const closedJoinable = await app.request('/api/incidents/joinable', { headers: { Cookie: rejecter.cookie } });
    expect((await closedJoinable.json() as { incidents: Array<{ incidentId: string }> }).incidents.some((item) => item.incidentId === incidentId)).toBe(false);
    const closedRequest = await app.request(`/api/incidents/${incidentId}/join-requests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: rejecter.cookie, 'X-EMERGENZ-CSRF': rejecter.csrf },
      body: JSON.stringify({ requesterName: 'Agency Rejecter', incidentName: 'North Plant Release', address: '1 North Plant Road' }),
    });
    expect(closedRequest.status).toBe(404);

    const outsider = await loginAs('other-agency-user', outsiderPassword);
    const outsiderJoinable = await app.request('/api/incidents/joinable', { headers: { Cookie: outsider.cookie } });
    expect((await outsiderJoinable.json() as { incidents: unknown[] }).incidents).toHaveLength(0);
    const crossTenantRequest = await app.request(`/api/incidents/${incidentId}/join-requests`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: outsider.cookie, 'X-EMERGENZ-CSRF': outsider.csrf }, body: JSON.stringify({ requesterName: 'Other Agency User', incidentName: 'North Plant Release', address: '1 North Plant Road' }) });
    expect(crossTenantRequest.status).toBe(404);
  });
  it('persists preparedness records with CSRF, revisions, and organization isolation', async () => {
    const ownerPassword = 'planning-owner-test-password';
    const outsiderPassword = 'planning-outsider-test-password';
    await provisionUser('planning-owner', 'Planning Owner', ownerPassword, { organizationId: 'planning-org', organizationName: 'Planning Agency', role: 'owner', plan: 'pilot' });
    await provisionUser('planning-outsider', 'Planning Outsider', outsiderPassword, { organizationId: 'planning-other-org', organizationName: 'Other Planning Agency', role: 'commander', plan: 'pilot' });
    const owner = await loginAs('planning-owner', ownerPassword);
    const record = { id: 'planning-isolation-fixture', name: 'North Plant Pre-Plan', planType: 'Facility Pre-Plan', status: 'Draft', facility: 'North Plant', attachments: [{ fileName: 'site-notes.txt', size: 12 }] };
    const missingCsrf = await app.request('/api/planning/plans', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie }, body: JSON.stringify(record) });
    expect(missingCsrf.status).toBe(403);
    const created = await app.request('/api/planning/plans', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf }, body: JSON.stringify(record) });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ plan: { id: record.id, revision: 1, facility: 'North Plant' } });
    const updated = await app.request('/api/planning/plans', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf }, body: JSON.stringify({ ...record, revision: 1, status: 'Ready for Review' }) });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ plan: { revision: 2, status: 'Ready for Review' } });
    const stale = await app.request('/api/planning/plans', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf }, body: JSON.stringify({ ...record, revision: 1, status: 'Approved' }) });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'REVISION_CONFLICT', server: { revision: 2 } });
    for (const collection of ['exercises', 'maps']) {
      const response = await app.request(`/api/planning/${collection}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: owner.cookie, 'X-EMERGENZ-CSRF': owner.csrf }, body: JSON.stringify({ id: `planning-${collection}-fixture`, name: `Planning ${collection}`, status: 'Draft' }) });
      expect(response.status).toBe(201);
    }
    const outsider = await loginAs('planning-outsider', outsiderPassword);
    const hidden = await app.request('/api/planning/plans', { headers: { Cookie: outsider.cookie } });
    expect((await hidden.json() as { plans: Array<{ id: string }> }).plans.some((item) => item.id === record.id)).toBe(false);
    const crossOrgWrite = await app.request('/api/planning/plans', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: outsider.cookie, 'X-EMERGENZ-CSRF': outsider.csrf }, body: JSON.stringify({ ...record, revision: 2 }) });
    expect(crossOrgWrite.status).toBe(404);
  });
  it('does not reopen completed incidents through sync', async () => {
    expect((await post({ incidents: [{ incidentId: 'shared-pilot', status: 'Completed', _syncRevision: 2 }] })).status).toBe(200);
    expect((await post({ incidents: [{ incidentId: 'shared-pilot', status: 'Active', _syncRevision: 3 }] })).status).toBe(409);
  });
  it('revokes sessions on sign-out', async () => {
    const result = await app.request('/api/auth/logout', { method: 'POST', headers: { Cookie: cookie, 'X-EMERGENZ-CSRF': csrf } });
    expect(result.status).toBe(200);
    expect((await app.request('/api/incidents', { headers: { Cookie: cookie } })).status).toBe(401);
  });
  it('serves an install manifest and content-versioned offline worker without caching APIs', async () => {
    const manifest = await app.request('/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toMatchObject({ name: 'EMERGENZ', display: 'standalone' });
    const source = await offlineWorker(path.resolve(__dirname, '../public'));
    expect(source).toMatch(/const CACHE = "emergenz-shell-[a-f0-9]{16}"/);
    expect(source).not.toContain('__EMERGENZ_');
    expect(source).toContain("url.pathname.startsWith('/api/')");
    const worker = await app.request('/service-worker.js');
    expect(worker.status).toBe(200);
    expect(worker.headers.get('Content-Type')).toContain('javascript');
    expect(worker.headers.get('Cache-Control')).toBe('no-cache');
  });
  it('stamps the page with its build and reports the deployed build for update checks', async () => {
    const version = await app.request('/app-version.json');
    expect(version.status).toBe(200);
    expect(version.headers.get('Cache-Control')).toBe('no-store');
    const body = await version.json() as { build: string; commit: string | null };
    expect(body.build).toMatch(/^[a-f0-9]{16}$/);
    // Same content hash that names the offline cache.
    expect(await offlineWorker(path.resolve(__dirname, '../public'))).toContain(`emergenz-shell-${body.build}`);
    for (const route of ['/', '/index.html', '/hazard-id']) {
      const page = await app.request(route);
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain(`<meta name="emergenz-build" content="${body.build}" />`);
      // The stamp must precede platform.js, which reads it synchronously.
      expect(html.indexOf('name="emergenz-build"')).toBeLessThan(html.indexOf('/platform.js'));
    }
  });
});
