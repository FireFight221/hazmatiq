import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { parse } from "acorn";

type Storage = {
  getItem(key: string): string | undefined;
  setItem(key: string, value: string): void;
};

function fixture(storage: Storage = new MapStorage()) {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(new URL("../server/public/incident-sync.js", import.meta.url), "utf8"), context);
  return {
    create: (key = "emergenz.incident-outbox.v3:org:wade", legacy = "") => context.EMERGENZSync.createTracker(storage, key, legacy),
    recovery: (key: string) => context.EMERGENZSync.createRecoveryStore(storage, key),
  };
}

class MapStorage implements Storage {
  private readonly values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("incident authorization reconciliation", () => {
  it("quarantines eight legacy unauthorized records without losing their local recovery copies", () => {
    const storage = new MapStorage();
    const first = fixture(storage);
    const legacy = first.create("emergenz.incident-outbox.v1", "");
    for (let index = 1; index <= 8; index += 1) legacy.enqueue(`legacy-${index}`, true);

    const scoped = first.create(undefined, "emergenz.incident-outbox.v1");
    const recovery = first.recovery("emergenz.incident-recovery.v1:org:wade");
    for (let index = 1; index <= 8; index += 1) {
      const id = `legacy-${index}`;
      const local = { incidentId: id, incidentName: `Wade local incident ${index}`, notes: "complete local payload" };
      expect(recovery.save(id, local, { reason: "not-authorized" })).toBe(true);
      expect(scoped.block(id, { reason: "not-authorized", server: { incidentId: id, status: "Unavailable", recoverable: true } })).toBe(true);
    }

    expect(scoped.count()).toBe(0);
    expect(scoped.blocked()).toHaveLength(8);
    expect(recovery.all().map((entry: { id: string }) => entry.id)).toHaveLength(8);
    expect(recovery.get("legacy-1").incident).toEqual(expect.objectContaining({ incidentName: "Wade local incident 1" }));
  });

  it("explicitly discards only selected scoped recovery entries and prevents legacy resurrection", () => {
    const storage = new MapStorage();
    const first = fixture(storage);
    const legacy = first.create("legacy");
    legacy.block("orphan");
    legacy.block("disposable");
    const tracker = first.create(undefined, "legacy");
    const other = first.create("emergenz.incident-outbox.v3:org:other-user");
    other.block("disposable");
    tracker.enqueue("valid");
    const recovery = first.recovery("recovery:wade");
    recovery.save("disposable", { incidentId: "disposable" });
    recovery.save("unrelated", { incidentId: "unrelated" });
    expect(tracker.discardBlocked(["valid"])).toBe(false);
    expect(recovery.removeMany(["orphan", "disposable"])).toBe(true);
    expect(tracker.discardBlocked(["orphan", "disposable"])).toBe(true);
    const reloaded = fixture(storage).create(undefined, "legacy");
    expect(reloaded.blocked()).toEqual([]);
    expect(reloaded.batch().map((item: { id: string }) => item.id)).toEqual(["valid"]);
    expect(first.recovery("recovery:wade").all().map((item: { id: string }) => item.id)).toEqual(["unrelated"]);
    expect(other.blocked()).toHaveLength(1);
  });

  it("retains the recovery index and copies in memory if local persistence fails", () => {
    const data = new MapStorage();
    let fail = false;
    const storage: Storage = {
      getItem: key => data.getItem(key),
      setItem: (key, value) => { if (fail) throw new Error("storage unavailable"); data.setItem(key, value); },
    };
    const { create, recovery: makeRecovery } = fixture(storage);
    const tracker = create();
    const recovery = makeRecovery("recovery");
    tracker.block("blocked");
    recovery.save("blocked", { incidentId: "blocked" });
    fail = true;
    expect(tracker.discardBlocked(["blocked"])).toBe(false);
    expect(recovery.removeMany(["blocked"])).toBe(false);
    expect(tracker.isBlocked("blocked")).toBe(true);
    expect(recovery.get("blocked").incident.incidentId).toBe("blocked");
  });

  it("does not retry blocked records on repeated sync or reload, while an independent valid record remains sendable", () => {
    const storage = new MapStorage();
    const first = fixture(storage).create();
    first.block("blocked", { reason: "not-authorized", server: { incidentId: "blocked", status: "Unavailable" } });
    first.enqueue("valid");
    const sent = first.batch().find((item: { id: string }) => item.id === "valid");
    expect(first.batch().map((item: { id: string }) => item.id)).toEqual(["valid"]);
    expect(sent).toBeTruthy();

    const reloaded = fixture(storage).create();
    expect(reloaded.blocked().map((item: { id: string }) => item.id)).toEqual(["blocked"]);
    expect(reloaded.batch().map((item: { id: string }) => item.id)).toEqual(["valid"]);
    reloaded.acknowledge("valid", sent.mutation, 4);
    expect(reloaded.count()).toBe(0);
    expect(reloaded.blocked()).toHaveLength(1);
  });

  it("keeps account scopes isolated across switching and reload", () => {
    const storage = new MapStorage();
    const accountA = fixture(storage).create("emergenz.incident-outbox.v3:org:wade");
    accountA.block("wade-local", { reason: "not-authorized" });
    const accountB = fixture(storage).create("emergenz.incident-outbox.v3:org:other-user");
    expect(accountB.blocked()).toEqual([]);
    expect(fixture(storage).create("emergenz.incident-outbox.v3:org:wade").blocked()).toHaveLength(1);
  });

  it("retains the local record and reports a recoverable failure when storage quota prevents indexing", () => {
    const quotaStorage: Storage = {
      getItem: () => undefined,
      setItem: () => { const error = new Error("quota exceeded"); error.name = "QuotaExceededError"; throw error; },
    };
    const { create, recovery: createRecovery } = fixture(quotaStorage);
    const recovery = createRecovery("emergenz.incident-recovery.v1:org:wade");
    const local = { incidentId: "quota-record", incidentName: "Complete local record" };
    expect(recovery.save(local.incidentId, local, { reason: "not-authorized" })).toBe(false);
    const tracker = create();
    expect(tracker.block(local.incidentId, { reason: "not-authorized" })).toBe(false);
    expect(local).toEqual({ incidentId: "quota-record", incidentName: "Complete local record" });
    expect(tracker.blocked()).toHaveLength(1);
  });

  it("leaves genuine revision conflicts pending until an explicit resolution and acknowledges successful sends", () => {
    const tracker = fixture().create();
    tracker.observe("revision-conflict", 2);
    tracker.enqueue("revision-conflict");
    const pending = tracker.batch()[0];
    expect(tracker.count()).toBe(1);
    expect(tracker.count()).toBe(1);
    tracker.acknowledge("revision-conflict", pending.mutation, 3);
    expect(tracker.count()).toBe(0);
    expect(tracker.blocked()).toEqual([]);
  });

  it("advances a newer pending mutation when an older in-flight mutation is acknowledged", () => {
    const tracker = fixture().create();
    tracker.observe("plume-incident", 7);
    tracker.enqueue("plume-incident");
    const older = tracker.batch()[0];
    tracker.enqueue("plume-incident");
    const newer = tracker.batch()[0];

    tracker.acknowledge("plume-incident", older.mutation, 8);

    expect(tracker.batch()).toEqual([{ ...newer, base: 8 }]);
    expect(tracker.count()).toBe(1);
  });
});

describe("client authorization safeguards", () => {
  const script = readFileSync(new URL("../server/public/script.js", import.meta.url), "utf8");
  const platform = readFileSync(new URL("../server/public/platform.js", import.meta.url), "utf8");
  const server = readFileSync(new URL("../server/src/app.ts", import.meta.url), "utf8");

  it("preserves local identity, blocks server-copy replacement, and exposes recovery actions", () => {
    expect(script).toContain("incidentRecoveryPrefix = 'emergenz.incident-recovery.v1:'");
    expect(script).toContain("incidentOutbox.block(conflict.incidentId");
    expect(script).toContain("incidentOutbox.isBlocked(local.incidentId)");
    expect(platform).toContain("conflict.reason === 'not-authorized'");
    expect(platform).toContain("Download Local Copy");
    expect(platform).toContain("Retry After Access Is Restored");
    expect(platform).toMatch(/demonstrationConflicts = conflicts\.filter\(\(conflict\) => conflict\.reason !== 'not-authorized'/);
    expect(script).toContain("const actionableConflicts = (result.conflicts || []).filter");
    expect(script).toContain("incidentOutbox.acknowledge(conflict.incidentId, sent.mutation, serverRevision)");
  });

  it("confirms only an identical, authorized server record and retains the recovery backup", () => {
    const source = parse(script, { ecmaVersion: "latest" });
    const names = ["incidentSyncComparable", "incidentContentMatches", "reconcileIdenticalBlockedRecord"];
    const helpers = names.map(name => {
      const node = source.body.find(n => n.type === "FunctionDeclaration" && n.id?.name === name);
      if (!node) throw new Error(`Missing ${name}`);
      return script.slice(node.start, node.end);
    }).join("\n");
    const { create, recovery } = fixture();
    const outbox = create();
    const store = recovery("recovery");
    const local = { incidentId: "blocked", incidentName: "Recovery", notes: "local payload" };
    outbox.block(local.incidentId, { reason: "not-authorized" });
    store.save(local.incidentId, local);
    const context = vm.createContext({ incidentOutbox: outbox, incidentRecoveryStore: store, local });
    vm.runInContext(helpers, context);
    const tryRemote = (remote: unknown) => {
      context.remote = remote;
      return vm.runInContext("reconcileIdenticalBlockedRecord(local, remote)", context);
    };
    expect(tryRemote(undefined)).toBe(false);
    expect(tryRemote({ ...local, notes: "different", _syncRevision: 3 })).toBe(false);
    expect(outbox.isBlocked(local.incidentId)).toBe(true);
    store.save(local.incidentId, { ...local, notes: "different recovery backup" });
    expect(tryRemote({ ...local, _syncRevision: 3 })).toBe(false);
    expect(outbox.isBlocked(local.incidentId)).toBe(true);
    store.save(local.incidentId, local);
    expect(tryRemote({ ...local, _syncRevision: 3 })).toBe(true);
    expect(outbox.isBlocked(local.incidentId)).toBe(false);
    expect(store.get(local.incidentId).incident).toEqual(local);
  });
  it("keeps tenant and membership authorization fail-closed while allowing valid queue entries in the same request", () => {
    expect(server).toContain("authorization: 'tenant'");
    expect(server).toContain("authorization: memberships.length ? 'membership' : 'legacy-ownership'");
    expect(server).toContain("const isOwner = account.role === 'owner'");
    expect(server).toContain("if (!isMember && !isCreator && !isOwner)");
    expect(server).toContain("accepted.push({ incidentId: id, revision });");
  });
});
