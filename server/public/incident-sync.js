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
    state.blocked = Object.assign(Object.create(null), state.blocked || {});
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
        delete state.blocked[id];
        if (state.pending[id]?.mutation === mutation) delete state.pending[id];
        else if (state.pending[id]) state.pending[id].base = revision;
        if (state.resolved[id]?.revision <= revision) delete state.resolved[id];
        persist();
      },
      observe(id, revision) { state.versions[id] = revision; persist(); },
      has(id) { return Boolean(state.pending[id]); },
      isBlocked(id) { return Boolean(state.blocked[id]); },
      blocked() { return Object.entries(state.blocked).map(([id, details]) => ({ id, ...details })); },
      block(id, details = {}) {
        delete state.pending[id];
        state.blocked[id] = { ...details, blockedAt: details.blockedAt || new Date().toISOString() };
        return persist();
      },
      retryBlocked(id, base) {
        const details = state.blocked[id];
        if (!details) return false;
        delete state.blocked[id];
        if (base !== undefined) state.versions[id] = base;
        state.pending[id] = { mutation: global.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`, base: state.versions[id] };
        return persist();
      },
      // Explicit local discard only: never generates a server deletion.
      discardBlocked(ids) {
        if (!ids.every((id) => Object.hasOwn(state.blocked, id))) return false;
        const previous = state;
        state = { ...state };
        for (const field of ['pending', 'versions', 'resolved', 'blocked']) {
          state[field] = Object.assign(Object.create(null), previous[field]);
          ids.forEach((id) => { delete state[field][id]; });
        }
        if (persist()) return true;
        state = previous;
        return false;
      },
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
  function createRecoveryStore(storage, key) {
    let records = Object.create(null);
    try {
      const parsed = JSON.parse(storage.getItem(key) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) records = Object.assign(records, parsed);
    } catch { /* corrupt recovery metadata must not hide the incident store */ }
    const persist = () => { try { storage.setItem(key, JSON.stringify(records)); return true; } catch { return false; } };
    return {
      save(id, record, details = {}) {
        if (!id || !record || typeof record !== 'object') return false;
        records[id] = { incident: record, ...details, savedAt: new Date().toISOString() };
        return persist();
      },
      removeMany(ids) {
        const previous = records;
        records = Object.assign(Object.create(null), previous);
        ids.forEach((id) => { delete records[id]; });
        if (persist()) return true;
        records = previous;
        return false;
      },
      get(id) { return records[id] || null; },
      all() { return Object.entries(records).map(([id, value]) => ({ id, ...value })); },
    };
  }
  global.EMERGENZSync = { createTracker, createRecoveryStore };
})(typeof window === 'undefined' ? globalThis : window);
