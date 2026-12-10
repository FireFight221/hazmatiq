import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function trackerFixture() {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL('../server/public/incident-sync.js', import.meta.url), 'utf8'), context);
  const create = () => context.EMERGENZSync.createTracker(storage);
  return { create, storage, context };
}
describe('durable incident outbox', () => {
  it('restores pending writes after a page restart', () => {
    const { create } = trackerFixture(); const first = create();
    first.observe('incident', 4); first.enqueue('incident');
    const restored = create();
    expect(restored.count()).toBe(1);
    expect(restored.batch()[0]).toMatchObject({ id: 'incident', base: 4 });
  });
  it('does not clear a newer edit while acknowledging an older in-flight write', () => {
    const { create } = trackerFixture(); const tracker = create();
    tracker.observe('incident', 1); tracker.enqueue('incident'); const sent = tracker.batch()[0];
    tracker.enqueue('incident'); tracker.acknowledge('incident', sent.mutation, 2);
    expect(tracker.count()).toBe(1); expect(tracker.batch()[0].base).toBe(2);
  });
  it('keeps the original base when a newer server revision is observed', () => {
    const { create } = trackerFixture(); const tracker = create();
    tracker.observe('incident', 1); tracker.enqueue('incident'); tracker.observe('incident', 2);
    expect(tracker.batch()[0].base).toBe(1);
    tracker.resolve('incident', 2, true);
    expect(tracker.batch()[0].base).toBe(2);
    tracker.resolve('incident', 3, false); expect(tracker.count()).toBe(0);
  });
  it('requires conflict review for a legacy edit with an unknown server base', () => {
    const { create } = trackerFixture(); const tracker = create();
    tracker.observe('incident', 8); tracker.enqueue('incident', true);
    expect(tracker.batch()[0].base).toBeNull();
  });
  it('prunes queue entries that have no sendable local record and keeps real ones', () => {
    const { create } = trackerFixture(); const tracker = create();
    ['kept', 'deleted', 'orphan'].forEach((id) => tracker.enqueue(id));
    const removed = tracker.prune((id: string) => id === 'kept');
    expect(removed.sort()).toEqual(['deleted', 'orphan']);
    expect(tracker.count()).toBe(1);
    expect(create().batch().map((item: { id: string }) => item.id)).toEqual(['kept']);
  });
  it('persists a resolution so restore cannot recreate the same conflict', () => {
    const { create } = trackerFixture(); const tracker = create();
    tracker.observe('incident', 12); tracker.enqueue('incident', true);
    tracker.resolve('incident', 12, false);
    const restored = create();
    expect(restored.count()).toBe(0);
    expect(restored.wasResolved('incident', 12)).toBe(true);
    expect(restored.wasResolved('incident', 13)).toBe(false);
  });
  it('keeps queue state independent when a separate scoped tracker is used', () => {
    const { create, context, storage } = trackerFixture(); const agencyA = create();
    agencyA.enqueue('incident-a');
    const agencyB = context.EMERGENZSync.createTracker(storage, 'emergenz.incident-outbox.v2:agency-b');
    expect(agencyB.count()).toBe(0);
    expect(agencyA.count()).toBe(1);
  });
  it('migrates the legacy queue once into the scoped v2 key', () => {
    const { context, storage } = trackerFixture();
    const legacy = context.EMERGENZSync.createTracker(storage);
    legacy.enqueue('legacy-incident');
    const migrated = context.EMERGENZSync.createTracker(storage, 'emergenz.incident-outbox.v2:default-org', 'emergenz.incident-outbox.v1');
    expect(migrated.batch().map((item: { id: string }) => item.id)).toEqual(['legacy-incident']);
    expect(storage.getItem('emergenz.incident-outbox.v1')).toBeTruthy();
  });
  it('can read multiple legacy queue scopes without deleting their durable data', () => {
    const { context, storage } = trackerFixture();
    const legacy = context.EMERGENZSync.createTracker(storage, 'legacy-source');
    legacy.enqueue('legacy-incident');
    const migrated = context.EMERGENZSync.createTracker(storage, 'new-scope', ['missing-scope', 'legacy-source']);
    expect(migrated.batch().map((item: { id: string }) => item.id)).toEqual(['legacy-incident']);
    expect(storage.getItem('legacy-source')).toBeTruthy();
  });
});

describe('stuck unsynced-change cleanup', () => {
  const script = readFileSync(new URL('../server/public/script.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server/src/app.ts', import.meta.url), 'utf8');
  const platform = readFileSync(new URL('../server/public/platform.js', import.meta.url), 'utf8');
  it('prunes only ids that are missing locally or deletion-marked, before every sync and restore', () => {
    expect(script).toMatch(/incidentOutbox\.prune\(\(id\) => localIds\.has\(id\) && !isIncidentDeletionMarked\(id\)\)/);
    expect(script).toContain('if (!navigator.onLine) {');
    expect(script).toContain('pruneIncidentOutbox();');
    expect(script).toMatch(/incidentRestoreBusy = true;\n {2}pruneIncidentOutbox\(\);/);
  });
  it('Settings can sync on demand and Install Update syncs before deciding', () => {
    expect(platform).toContain("syncNowButton.id = 'platform-sync-now'");
    expect(platform).toMatch(/async function requestUpdate\(manual\) \{\n {4}if \(blockedByPendingWork\(\) && manual\) \{\n {6}stopCountdown\(\);\n {6}const result = await syncNow\(\);/);
    expect(platform).toMatch(/local save failed/);
  });
  it('reconciles stale local queue metadata only when content already matches the server', () => {
    expect(script).toContain('function incidentSyncComparable(value)');
    expect(script).toContain('incidentOutbox.has(local.incidentId) && remote && incidentContentMatches(local, remote)');
    expect(script).toContain('else if (incidentOutbox.has(local.incidentId)) merged.set(local.incidentId, local);');
    expect(script).toContain('else if (!remote || incidentModifiedAt(local) > incidentModifiedAt(remote))');
    expect(server).toContain('_syncUpdatedAt: _updatedAt');
    expect(server).toContain('canonicalIncidentContent(incomingContent)');
    expect(server).toContain('existing.status !== \'Deleted\' && canonicalIncoming');
    expect(script).toContain('await restoreIncidentsFromBackend({ syncPending: false })');
    expect(script).toContain('if (incidentOutbox.count() && syncPending) await syncIncidentsToBackend()');
    expect(script).toContain('incidentSyncPromise');
    expect(script).toContain('Synchronization failed:');
    expect(script).toContain("'createdBy', 'lastSavedBy'");
    expect(server).toContain("'createdBy', 'lastSavedBy'");
    expect(script).toContain('if (sync) localIncidents.forEach((incident) => incidentOutbox.enqueue(incident.incidentId));');
  });
  it('scopes incident content and queues to organization plus authenticated user while preserving migrations', () => {
    expect(script).toContain("const incidentStoragePrefix = 'hazmatiq_incidents.v3:'");
    expect(script).toContain("const incidentOutboxPrefix = 'emergenz.incident-outbox.v3:'");
    expect(script).toContain('function currentIncidentUserScope()');
    expect(script).toContain('return `${currentIncidentOrganizationScope()}:${currentIncidentUserScope()}`;');
    expect(script).toContain('function legacyIncidentOutboxKeys()');
    expect(script).toContain('function canMigrateLegacyIncidentScope()');
    expect(script).toContain('legacyIncidentScopeOwnerPrefix');
  });
});

describe('offline shell isolation', () => {
  function workerFixture(options: { cached?: Response; network?: Response } = {}) {
    const handlers: Record<string, (event: Record<string, unknown>) => void> = {};
    const deleted: string[] = [];
    let activated = false;
    const cached = options.cached || new Response('cached application shell', { headers: { 'Content-Type': 'text/html' } });
    const writes: Array<{ key: unknown; response: Response }> = [];
    const evicted: unknown[] = [];
    const requests: unknown[] = [];
    const context = vm.createContext({ URL, Request, setTimeout, clearTimeout,
      self: { location: { origin: 'https://emergenz.invalid' }, clients: { claim: () => Promise.resolve() },
        addEventListener: (name: string, callback: typeof handlers[string]) => { handlers[name] = callback; },
        skipWaiting: () => { activated = true; } },
      caches: { open: async () => ({ match: async () => cached,
        delete: async (key: unknown) => { evicted.push(key); return true; },
        put: async (key: unknown, response: Response) => { writes.push({ key, response }); } }),
        keys: async () => ['emergenz-shell-old', 'emergenz-shell-test', 'unrelated-cache'],
        delete: async (name: string) => { deleted.push(name); } },
      fetch: async (request: unknown) => {
        requests.push(request);
        if (options.network) return options.network.clone();
        throw new Error('Network unavailable');
      },
    });
    const source = readFileSync(new URL('../server/public/offline-worker.js', import.meta.url), 'utf8')
      .replace('__EMERGENZ_CACHE__', '"emergenz-shell-test"').replace('__EMERGENZ_CORE__', '["/","/platform.js?v=1","/assets/page-nav-icons.svg","/assets/emergenz-compass-tight.png?v=1"]');
    vm.runInContext(source, context);
    return { handlers, deleted, cached, writes, evicted, requests, activated: () => activated };
  }
  it('opens the cached shell without a network connection', async () => {
    const fixture = workerFixture(); let result: unknown;
    fixture.handlers.fetch({ request: { url: 'https://emergenz.invalid/', method: 'GET', mode: 'navigate' }, respondWith: (value: unknown) => { result = value; } });
    expect(await result).toEqual(fixture.cached);
  });
  it('never intercepts APIs, map-provider requests, or writes', () => {
    const fixture = workerFixture();
    for (const request of [
      { url: 'https://emergenz.invalid/api/incidents', method: 'GET' },
      { url: 'https://emergenz.invalid/api/auth/session', method: 'GET' },
      { url: 'https://emergenz.invalid/api/weather', method: 'GET' },
      { url: 'https://tiles.example.invalid/tile.png', method: 'GET' },
      { url: 'https://emergenz.invalid/', method: 'POST' },
    ]) {
      let intercepted = false;
      fixture.handlers.fetch({ request, respondWith: () => { intercepted = true; } });
      expect(intercepted).toBe(false);
    }
  });
  it('repairs cached sign-in HTML at logo and icon URLs using real images', async () => {
    for (const [path, type] of [['/assets/emergenz-compass-tight.png?v=1', 'image/png'], ['/assets/page-nav-icons.svg', 'image/svg+xml']]) {
      const fixture = workerFixture({ network: new Response('actual image', { headers: { 'Content-Type': type } }) });
      const request = new Request(`https://emergenz.invalid${path}`);
      let result!: Promise<Response>;
      fixture.handlers.fetch({ request, respondWith: (value: Promise<Response>) => { result = value; } });
      expect((await result).headers.get('Content-Type')).toBe(type);
      expect(fixture.evicted).toEqual([request]);
      expect(fixture.writes).toHaveLength(1);
      expect(fixture.requests).toHaveLength(1);
    }
  });
  it('rejects HTTP 200 sign-in HTML during shell installation before caching anything', async () => {
    const fixture = workerFixture({ network: new Response('Sign in to Codespaces', { headers: { 'Content-Type': 'text/html' } }) });
    let installation!: Promise<void>;
    fixture.handlers.install({ waitUntil: (value: Promise<void>) => { installation = value; } });
    await expect(installation).rejects.toThrow('Invalid offline asset:');
    expect(fixture.writes).toHaveLength(0);
    expect(fixture.deleted).toHaveLength(0);
  });
  it('does not replace a broken image cache entry with another HTTP 200 HTML response', async () => {
    const fixture = workerFixture({ network: new Response('Sign in', { headers: { 'Content-Type': 'text/html' } }) });
    let result!: Promise<Response>;
    fixture.handlers.fetch({ request: new Request('https://emergenz.invalid/assets/page-nav-icons.svg'), respondWith: (value: Promise<Response>) => { result = value; } });
    await expect(result).rejects.toThrow('Invalid offline asset:');
    expect(fixture.writes).toHaveLength(0);
  });
  it('activates updates only on request and cleans only its own old caches', async () => {
    const fixture = workerFixture(); expect(fixture.activated()).toBe(false);
    fixture.handlers.message({ data: { type: 'ACTIVATE_UPDATE' } });
    expect(fixture.activated()).toBe(true);
    let done: unknown;
    fixture.handlers.activate({ waitUntil: (value: unknown) => { done = value; } });
    await done;
    expect(fixture.deleted).toEqual(['emergenz-shell-old']);
  });
});
