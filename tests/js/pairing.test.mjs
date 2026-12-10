// Collegare a un server vuoto un telefono usato senza server (D-105): anteprima, risposta persa, modifiche durante
// il trasferimento, conflitti, identità e generazione del server.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

const store = fakeBrowser();
const { categoriesOf, changesSince, linkStatus, pair, pairingError, programsOf, refusalOf, savedLink, sentOf } = await import("../../static/js/pairing.js");

const session = (id, rev = 1, at = "2026-12-01T19:00:00.000Z") => ({ id, rev, updated_at: at, sets: [{ set_id: `${id}-1` }] });
const backupOf = (sessions, state = { routines: { A: [{ id: "a1" }] }, weights: [] }) => ({ format: "fitweek-backup-v5", data: state, workout_sessions: sessions, sleep_logs: [] });

/** Server finto con le stesse regole di app/sync.py: vuoto finché non importa, import_id ripetuto = stesso esito. */
function fakeServer({ loseFirstImportReply = false } = {}) {
  const srv = { id: "srv-1", generation: 1, sessions: new Map(), version: 1, imports: new Map(), calls: [] };
  srv.remote = async (path, { method = "GET", body } = {}) => {
    srv.calls.push(`${method} ${path}`);
    if (path === "/api/v1/sync/info") return { server_id: srv.id, generation: srv.generation, protocol: 1, empty: !srv.sessions.size && !srv.imports.size, contains: srv.sessions.size ? ["sedute"] : [] };
    if (path === "/api/v1/sync/import") {
      if (srv.imports.has(body.import_id)) return { ok: true, already: true, version: srv.imports.get(body.import_id) };
      if (srv.sessions.size && !body.merge) throw Object.assign(new Error("non vuoto"), { status: 409 });
      srv.lastImport = body;
      for (const s of body.backup.workout_sessions) srv.sessions.set(s.id, structuredClone(s));
      srv.version += 1;
      srv.imports.set(body.import_id, srv.version);
      if (loseFirstImportReply && srv.imports.size === 1 && !srv.lost) throw Object.assign(new Error("rete"), { status: 0 }, (srv.lost = true));
      return { ok: true, already: false, version: srv.version };
    }
    const m = path.match(/^\/api\/v1\/sync\/import\/(.+)\/catch-up$/);
    if (m) {
      const applied = [], conflicts = [];
      for (const s of body.sessions) {
        const cur = srv.sessions.get(s.id);
        if (cur && cur.rev !== body.base_revs[s.id]) conflicts.push(s.id);
        else srv.sessions.set(s.id, structuredClone(s)), applied.push(s.id);
      }
      for (const id of body.deleted) srv.sessions.delete(id), applied.push(id);
      let state = "unchanged";
      if (body.state) state = srv.version === body.state_base ? ((srv.version += 1), "applied") : "conflict";
      return { ok: true, applied, conflicts, state };
    }
    throw new Error(`inatteso ${path}`);
  };
  return srv;
}

let n = 0;
const newId = () => `imp-${++n}`;

test.beforeEach(() => store.clear());

test("anteprima: categorie non vuote; un server con dati o di un'altra versione si rifiuta", () => {
  assert.deepEqual(categoriesOf(backupOf([session("a"), session("b")])), [{ what: "Sedute", count: 2 }, { what: "Serie", count: 2 }, { what: "Programmi", count: 1 }]);
  assert.match(refusalOf({ protocol: 1, empty: false, contains: ["sedute"] }), /contiene già dei dati \(sedute\)/);
  assert.match(refusalOf({ protocol: 2, empty: true, contains: [] }), /versione diversa/);
  assert.equal(refusalOf({ protocol: 1, empty: true, contains: [] }), null);
});

test("ciò che è cambiato: revisione o orario, nuove, eliminate, stato", () => {
  const sent = sentOf(backupOf([session("a", 2), session("b", 1), session("c", 1)]));
  const now = backupOf([session("a", 2, "2026-12-02T10:00:00.000Z"), session("b", 1), session("d", 1)], { routines: {}, weights: [] });
  const c = changesSince(sent, now, 7);
  assert.deepEqual(c.sessions.map((s) => s.id), ["a", "d"], "a: stessa revisione ma orario diverso");
  assert.deepEqual([c.deleted, c.base_revs, c.state_base], [["c"], { a: 2, c: 1 }, 7]);
  assert.equal(changesSince(sent, backupOf([session("a", 2), session("b", 1), session("c", 1)]), 7), null);
});

test("trasferimento in un server vuoto, con le modifiche fatte nel frattempo e il collegamento salvato", async () => {
  const srv = fakeServer();
  let reads = 0;
  const localBackup = async () => (++reads === 1 ? backupOf([session("a")]) : backupOf([session("a", 2, "2026-12-01T19:05:00.000Z"), session("b")]));
  const r = await pair({ remote: srv.remote, localBackup, newId, url: "http://srv" });
  assert.equal(r.ok, true);
  assert.deepEqual([...srv.sessions.keys()], ["a", "b"]);
  assert.equal(srv.sessions.get("a").rev, 2);
  assert.deepEqual(r.conflicts, []);
  assert.deepEqual(savedLink(), { ...savedLink(), serverId: "srv-1", generation: 1, url: "http://srv" });
});

test("risposta dell'importazione persa: il nuovo tentativo non duplica e finisce il lavoro", async () => {
  const srv = fakeServer({ loseFirstImportReply: true });
  const localBackup = async () => backupOf([session("a")]);
  await assert.rejects(pair({ remote: srv.remote, localBackup, newId, url: "u" }));
  assert.equal(srv.sessions.size, 1, "il server ha importato");
  const r = await pair({ remote: srv.remote, localBackup, newId, url: "u" });
  assert.equal(r.ok, true, "il server non è più vuoto, ma è la stessa importazione");
  assert.equal(srv.imports.size, 1);
});

test("una seduta cambiata anche sul server durante il trasferimento è un conflitto, non una sovrascrittura", async () => {
  const srv = fakeServer();
  let reads = 0;
  const localBackup = async () => {
    if (++reads === 2) srv.sessions.get("a").rev = 5; // modificata dal PC dopo l'importazione
    return reads === 1 ? backupOf([session("a")]) : backupOf([session("a", 2, "2026-12-01T19:05:00.000Z")]);
  };
  const r = await pair({ remote: srv.remote, localBackup, newId, url: "u" });
  assert.deepEqual(r.conflicts, ["a"]);
  assert.equal(srv.sessions.get("a").rev, 5);
});

test("un server con dati si rifiuta prima di mandare qualcosa", async () => {
  const srv = fakeServer();
  srv.sessions.set("x", session("x"));
  const r = await pair({ remote: srv.remote, localBackup: async () => backupOf([session("a")]), newId, url: "u" });
  assert.equal(r.ok, false);
  assert.deepEqual(srv.calls, ["GET /api/v1/sync/info"]);
});

test("identità e generazione: stesso archivio, altro archivio allo stesso indirizzo, ripristinato", () => {
  const link = { serverId: "s1", generation: 2 };
  assert.equal(linkStatus(link, { server_id: "s1", generation: 2 }), "ok");
  assert.equal(linkStatus(link, { server_id: "s2", generation: 2 }), "other-server");
  assert.equal(linkStatus(link, { server_id: "s1", generation: 3 }), "restored");
  assert.equal(linkStatus(null, { server_id: "s1", generation: 1 }), "unlinked");
});

test("server con dati: si collega solo scegliendo di unire, con i programmi del telefono tra i salvati", async () => {
  assert.equal(refusalOf({ protocol: 1, empty: false, contains: ["sedute"] }, true), null);
  const srv = fakeServer();
  srv.sessions.set("x", session("x"));
  const state = { routines: { A: [{ id: "a1" }] }, programs: [{ id: "old", name: "Vecchio", routines: { A: [] } }], programName: "Mio", weights: [] };
  const r = await pair({ remote: srv.remote, localBackup: async () => backupOf([session("a")], state), newId, url: "u", merge: true, today: "2026-12-10" });
  assert.equal(r.ok, true);
  assert.deepEqual(srv.lastImport.extra_programs.map((p) => [p.id, p.name]), [["p-20261210", "Mio"], ["old", "Vecchio"]]);
  assert.deepEqual([...srv.sessions.keys()].sort(), ["a", "x"]);
});

test("programmi del telefono: quello in uso solo se ha esercizi", () => {
  assert.deepEqual(programsOf({ routines: { A: [] }, programs: [] }, "2026-12-10"), []);
});

test("un server di prima della 1.30.0 (senza /sync/info) si riconosce", () => {
  assert.match(pairingError({ status: 404, message: "Not Found" }, "/api/v1/sync/info"), /precedente alla 1\.30\.0/);
  assert.equal(pairingError({ status: 0, message: "Server non raggiungibile" }, "/api/v1/sync/info"), "Server non raggiungibile");
});
