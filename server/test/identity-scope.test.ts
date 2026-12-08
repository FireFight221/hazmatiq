import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { provisionUser } from '../src/access.js';

let app: Hono;
let dbPath: string;
const passwordA = 'agency-a-password-strong';
const passwordB = 'agency-b-password-strong';

async function login(username: string, password: string, agencyId?: string) {
  const response = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agencyId, username, password }) });
  return { response, body: await response.json().catch(() => ({})) as { user?: { userId?: string; csrf?: string }; [key: string]: unknown } };
}

beforeAll(async () => {
  dbPath = path.join(mkdtempSync(path.join(tmpdir(), 'emergenz-identity-')), 'test.db');
  process.env.SQLITE_PATH = dbPath;
  process.env.EMERGENZ_AUTH_MODE = 'required';
  execFileSync(process.execPath, ['--import', 'tsx', 'src/init-sqlite.ts'], { cwd: path.resolve(__dirname, '..'), env: process.env, stdio: 'pipe' });
  await provisionUser('wsimmons', 'Wade Simmons', passwordA, { organizationId: 'org-pelham', organizationName: 'Pelham Fire Department', agencyId: 'PELHAMFD', verifiedEmail: 'wade@pelham.example' });
  await provisionUser('wsimmons', 'Wade Simmons', passwordB, { organizationId: 'org-lafd', organizationName: 'Los Angeles Fire Department', agencyId: 'LAFD', verifiedEmail: 'wade@lafd.example' });
  app = (await import('../src/app.js')).default;
});

afterAll(() => { delete process.env.EMERGENZ_AUTH_MODE; });

describe('organization-scoped usernames and agency authentication', () => {
  it('allows identical usernames in separate agencies and rejects ambiguous resolution', async () => {
    expect((await login('WSIMMONS', passwordA, 'pelhamfd')).response.status).toBe(200);
    expect((await login('wsimmons', passwordB, 'LAFD')).response.status).toBe(200);
    expect((await login('wsimmons', passwordA)).response.status).toBe(401);
    expect((await login('wsimmons', passwordA, 'LAFD')).response.status).toBe(401);
  });

  it('enforces case-insensitive uniqueness within an agency while preserving agency IDs', async () => {
    await expect(provisionUser('WSimmons', 'Duplicate', passwordA, { organizationId: 'org-pelham', organizationName: 'Pelham Fire Department' })).rejects.toThrow('USERNAME_ALREADY_IN_USE');
    const account = await app.request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agencyId: 'PELHAMFD', username: 'wsimmons', password: passwordA }) });
    const body = await account.json() as { user: { userId: string; agencyId: string; agencyName: string } };
    expect(body.user).toMatchObject({ agencyId: 'PELHAMFD', agencyName: 'Pelham Fire Department' });
    expect(body.user.userId).toMatch(/^usr-/);
  });

  it('supports scoped recovery and username changes without changing the account identity', async () => {
    const signedIn = await login('wsimmons', passwordA, 'PELHAMFD');
    const userId = signedIn.body.user!.userId as string;
    const csrf = signedIn.body.user!.csrf as string;
    const cookie = signedIn.response.headers.get('Set-Cookie')!.split(';')[0];
    const generic = await app.request('/api/auth/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agencyId: 'PELHAMFD', username: 'wsimmons' }) });
    expect(generic.status).toBe(202);
    const renamed = await app.request('/api/auth/username', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-EMERGENZ-CSRF': csrf }, body: JSON.stringify({ username: 'wade.simmons' }) });
    expect(renamed.status).toBe(200);
    const restored = await login('wade.simmons', passwordA, 'PELHAMFD');
    expect(restored.response.status).toBe(200);
    expect(restored.body.user!.userId).toBe(userId);
  });
});
