(function (global) {
  'use strict';
  // Persistent metadata only. Incident content stays in the existing incident store.
  function createTracker(storage, key = 'emergenz.incident-outbox.v1', legacyKey = '') {
    let state;
    try {
      const current = storage.getItem(key);
      const legacyKeys = Array.isArray(legacyKey) ? legacyKey : [legacyKey];
      const legacy = !current ? legacyKeys.filter(Boolean).map((candidate) => storage.getItem(candidate)).find(Boolean) : null;
      state = JSON.parse(current || legacy || '{}');
    } catch { state = {}; }
    if (!state || typeof state !== 'object' || Array.isArray(state)) state = {};
    state.pending = Object.assign(Object.create(null), state.pending || {});
    state.versions = Object.assign(Object.create(null), state.versions || {});
    state.resolved = Object.assign(Object.create(null), state.resolved || {});
    const persist = () => { try { storage.setItem(key, JSON.stringify(state)); return true; } catch { return false; } };
    return {
      enqueue(id, unknownBase = false, preserveResolution = false) {
        state.pending[id] = { mutation: global.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, base: unknownBase ? null : state.versions[id] };
        if (!preserveResolution) delete state.resolved[id];
        return persist();
      },
      batch() { return Object.entries(state.pending).map(([id, item]) => ({ id, ...item })); },
      acknowledge(id, mutation, revision) {
        state.versions[id] = revision;
        if (state.pending[id]?.mutation === mutation) delete state.pending[id];
        else if (state.pending[id]) state.pending[id].base = revision;
        if (state.resolved[id]?.revision <= revision) delete state.resolved[id];
        persist();
      },
      observe(id, revision) { state.versions[id] = revision; persist(); },
      has(id) { return Boolean(state.pending[id]); },
      wasResolved(id, revision, fingerprint) {
        const resolution = state.resolved[id];
        return Boolean(resolution && resolution.revision === revision && (!fingerprint || resolution.fingerprint === fingerprint));
      },
      resolve(id, revision, keepLocal, fingerprint) {
        state.versions[id] = revision;
        delete state.pending[id];
        state.resolved[id] = { revision, fingerprint: fingerprint || '', keepLocal: Boolean(keepLocal), resolvedAt: new Date().toISOString() };
        if (keepLocal) this.enqueue(id, false, true); else persist();
      },
      count() { return Object.keys(state.pending).length; },
      // Drop queue entries that no longer point at a sendable record (the
      // incident was deleted on this device or no longer exists locally).
      // Only queue metadata is removed; incident content is never touched.
      prune(isSendable) {
        const removed = Object.keys(state.pending).filter((id) => !isSendable(id));
        removed.forEach((id) => { delete state.pending[id]; });
        if (removed.length) persist();
        return removed;
      },
    };
  }
  global.EMERGENZSync = { createTracker };
})(typeof window === 'undefined' ? globalThis : window);
