// Ripristino da file sul telefono senza server (D-107): validazione di tutto il file, copia recuperabile, verifica,
// ritorno ai dati di prima.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const { emptyDb, handle } = await import("../../static/js/localserver.js");
const { restoreOnPhone, savedCopy, undoRestore } = await import("../../static/js/restorelocal.js");
const { invalidBackup } = await import("../../static/js/validate.js");

const now = new Date(2026, 11, 10, 19, 0);
function phone() {
  const db = emptyDb("2026-12-01");
  const request = async (path, { method = "GET", body } = {}) => {
    const r = handle(db, { method, path, body, at: now.toISOString(), now });
    if (r.status !== 200) throw Object.assign(new Error(r.data.detail), { status: r.status });
    return r.data;
  };
  return { db, request };
}
const session = (id, sets = []) => ({ id, routine: "A", week: 1, date: "2026-12-02", status: "done", sets, notes: "", source: "app" });
const set = (ex, i, extra = {}) => ({ exercise_id: ex, set_index: i, kg: 50, reps: 8, rir: null, completed: true, kind: "normal", logged_at: "2026-12-02T18:00:00.000Z", ...extra });

test("un file con una serie impossibile si rifiuta prima di toccare qualcosa", async () => {
  const p = phone();
  await p.request("/api/v1/workout-sessions", { method: "POST", body: { id: "mine", routine: "A", week: 1, date: "2026-12-09" } });
  const file = { ...(await p.request("/api/backup")), workout_sessions: [session("x", [set("a1", 1, { reps: 9000 })])] };
  const r = await restoreOnPhone(file, p.request);
  assert.equal(r.ok, false);
  assert.match(r.error, /seduta 1 \(x\), serie a1\/1: campo non valido: reps/);
  assert.deepEqual(p.db.sessions.map((s) => s.id), ["mine"]);
  assert.equal(await savedCopy(), null, "nessuna copia: non è cambiato nulla");
});

test("ripristino: copia dei dati di prima, sostituzione, e si può tornare indietro", async () => {
  const p = phone();
  await p.request("/api/v1/workout-sessions", { method: "POST", body: { id: "mine", routine: "A", week: 1, date: "2026-12-09" } });
  const file = { ...(await p.request("/api/backup")), workout_sessions: [session("f1", [set("a1", 1)]), session("f2")] };
  const r = await restoreOnPhone(file, p.request);
  assert.equal(r.ok, true);
  assert.deepEqual(p.db.sessions.map((s) => s.id).sort(), ["f1", "f2"]);
  assert.deepEqual((await savedCopy()).backup.workout_sessions.map((s) => s.id), ["mine"]);
  assert.equal((await undoRestore(p.request)).ok, true);
  assert.deepEqual(p.db.sessions.map((s) => s.id), ["mine"]);
  assert.equal(await savedCopy(), null);
});

test("doppioni che il DB del server rifiuterebbe", () => {
  assert.match(invalidBackup({ workout_sessions: [session("a"), session("a")] }), /presente due volte/);
  assert.match(invalidBackup({ workout_sessions: [session("a", [set("a1", 1), set("a1", 1)])] }), /serie a1\/1: presente due volte/);
  assert.match(invalidBackup({ workout_sessions: [{ ...session("a"), date: "2026-02-30" }] }), /campo non valido: date/);
  assert.equal(invalidBackup({ workout_sessions: [session("a", [set("a1", 1, { time_basis: "declared", performed_at: "2026-12-02T17:00:00.000Z" })])] }), null);
});
