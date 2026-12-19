import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDb, handle } from "../../static/js/localserver.js";
import { fakeBrowser, fakeSqlite } from "./helpers.mjs";

const now = new Date(2026, 11, 10, 19, 0); // giovedì 10 dicembre 2026, ora del telefono
const at = (min) => new Date(now.getTime() + min * 60_000).toISOString();
const call = (db, method, path, body, when = at(0)) => handle(db, { method, path, body, at: when, now });
const ok = (res) => (assert.equal(res.status, 200, JSON.stringify(res.data)), res.data);
const program = { A: [{ id: "a1", name: "Panca", sets: [3], reps: "8-10" }], B: [{ id: "b1", name: "Squat", sets: [3], reps: "5" }] };

function withProgram() {
  const db = emptyDb("2026-12-07");
  const { version, data } = ok(call(db, "GET", "/api/state"));
  ok(call(db, "PUT", "/api/state", { version, data: { ...data, routines: program } }));
  return db;
}

test("senza server: installazione nuova come initial_state del server, e lo stato rifiuta una versione superata", () => {
  const db = emptyDb("2026-12-10");
  const s = ok(call(db, "GET", "/api/state"));
  assert.deepEqual([s.version, s.data.routines, s.data.authorProgram, s.data.rotation], [1, { A: [] }, false, true]);
  const put = call(db, "PUT", "/api/state", { version: 1, data: { ...s.data, profile: { ...s.data.profile, name: "Io" } } });
  assert.deepEqual([put.status, put.saved], [200, { state: true }]);
  assert.equal(call(db, "PUT", "/api/state", { version: 1, data: s.data }).status, 409);
  assert.equal(ok(call(db, "GET", "/api/state")).data.profile.name, "Io");
});

test("senza server: una seduta dall'avvio alla fine, con rotazione, durata e serie", () => {
  const db = withProgram();
  assert.equal(ok(call(db, "GET", "/api/v1/today")).routine, "A");
  const s = ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 1, date: "2026-12-10" }));
  assert.deepEqual([s.status, s.started_at, s.sets], ["in_progress", at(0), []]);
  assert.equal(ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "B", week: 1, date: "2026-12-10" })).routine, "A", "idempotente");
  assert.equal(ok(call(db, "GET", "/api/v1/today")).active_session.id, "s1");
  const set = call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/1", { kg: 60, reps: 10, rir: null, completed: true, kind: "normal" }, at(5));
  assert.deepEqual(set.saved, { sessions: ["s1"] });
  ok(call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/2", { kg: 60, reps: 9 }, at(8)));
  ok(call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/1", { kg: 62.5, reps: 8 }, at(9)));
  const done = ok(call(db, "PATCH", "/api/v1/workout-sessions/s1", { status: "done", cardio_min: 10 }, at(70)));
  assert.deepEqual([done.ended_at, done.duration_min], [at(70), 70]);
  // D-101: la correzione cambia carico e revisione, non il momento in cui la serie è stata segnata
  assert.deepEqual(done.sets.map((x) => [x.set_index, x.kg, x.logged_at, x.updated_at, x.rev]), [[1, 62.5, at(5), at(9), 2], [2, 60, at(8), at(8), 1]]);
  const t = ok(call(db, "GET", "/api/v1/today"));
  assert.deepEqual([t.routine, t.active_session, t.done_today.map((x) => x.id)], ["A", null, ["s1"]], "oggi resta la giornata fatta");
  ok(call(db, "DELETE", "/api/v1/workout-sessions/s1/sets/a1/2"));
  assert.equal(ok(call(db, "GET", "/api/v1/workout-sessions/s1")).sets.length, 1);
  assert.ok(!("deleted_at" in done), "deleted_at non esce, come dal server");
});

test("senza server: la seduta eliminata esce dagli elenchi, il battito non la riporta, e un'altra giornata segue nella rotazione", () => {
  const db = withProgram();
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "old", routine: "A", week: 1, date: "2026-12-08" }));
  ok(call(db, "PATCH", "/api/v1/workout-sessions/old", { status: "done" }));
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "gone", routine: "B", week: 1, date: "2026-12-09" }));
  ok(call(db, "DELETE", "/api/v1/workout-sessions/gone"));
  assert.deepEqual(ok(call(db, "GET", "/api/v1/workout-sessions?status=done&limit=10")).items.map((x) => x.id), ["old"]);
  assert.equal(call(db, "GET", "/api/v1/workout-sessions/gone").status, 404);
  assert.deepEqual(ok(call(db, "PUT", "/api/v1/workout-heart/gone", { avg_bpm: 100, max_bpm: 130, samples: 10, curve: null })), { ok: true, kept: true });
  assert.equal(ok(call(db, "GET", "/api/v1/today")).routine, "B", "dopo A viene B");
});

test("senza server: elenco dalla più recente con limit e offset", () => {
  const db = withProgram();
  for (const d of ["2026-12-01", "2026-12-03", "2026-12-02"]) ok(call(db, "POST", "/api/v1/workout-sessions", { id: d, routine: "A", week: 1, date: d }));
  assert.deepEqual(ok(call(db, "GET", "/api/v1/workout-sessions?limit=2")).items.map((x) => x.id), ["2026-12-03", "2026-12-02"]);
  assert.deepEqual(ok(call(db, "GET", "/api/v1/workout-sessions?limit=2&offset=2")).items.map((x) => x.id), ["2026-12-01"]);
});

test("senza server: la settimana del programma sposta l'inizio al lunedì giusto, come start_date_for_week", () => {
  const db = withProgram();
  const out = ok(call(db, "PUT", "/api/v1/program-week", { week: 3 }));
  assert.equal(out.startDate, "2026-11-23");
  assert.equal(ok(call(db, "GET", "/api/v1/today")).program_week, 3);
});

test("senza server: promemoria, note e agenda passano dalle regole di local.js; il resto risponde 404", () => {
  const db = withProgram();
  const rem = { weekday: 3, time: "18:00", kind: "custom", slot: null, title: "Borsa", action: "none", enabled: true };
  assert.deepEqual(call(db, "PUT", "/api/v1/reminders/r1", rem).saved, { daily: true });
  ok(call(db, "PUT", "/api/v1/exercise-notes/a1", { note: "Sedile 4" }));
  assert.deepEqual(ok(call(db, "GET", "/api/v1/agenda?date=2026-12-10")).items.map((r) => [r.id, r.state, r.due]), [["r1", "pending", true]]);
  assert.deepEqual(ok(call(db, "GET", "/api/v1/exercise-notes")).items.map((n) => n.note), ["Sedile 4"]);
  assert.equal(call(db, "GET", "/api/v1/sessions").status, 404);
  assert.equal(call(db, "POST", "/api/logout").status, 404);
});

test("senza server: il backup si ripristina uguale, e un file non valido non cambia nulla", () => {
  const db = withProgram();
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 1, date: "2026-12-10" }));
  ok(call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/1", { kg: 60, reps: 10 }));
  ok(call(db, "PUT", "/api/v1/reminders/r1", { weekday: 3, time: "18:00", kind: "custom", slot: null, title: "Borsa", action: "none", enabled: true }));
  const file = ok(call(db, "GET", "/api/backup"));
  assert.equal(file.format, "fitweek-backup-v6");
  const other = emptyDb("2026-12-01");
  assert.equal(call(other, "POST", "/api/v1/restore", { format: "nope" }).status, 422);
  assert.equal(other.version, 1);
  const out = ok(call(other, "POST", "/api/v1/restore", file));
  assert.deepEqual([out.sessions, out.replaced.includes("reminders")], [1, true]);
  assert.deepEqual(ok(call(other, "GET", "/api/v1/workout-sessions/s1")).sets.map((x) => x.kg), [60]);
  assert.deepEqual(ok(call(other, "GET", "/api/state")).data.routines, program);
  assert.deepEqual(ok(call(other, "GET", "/api/v1/reminders")).items.map((r) => r.id), ["r1"]);
});

test("dati senza server su SQLite: si salvano per parti, si rileggono uguali, e un salvataggio fallito si annulla", async () => {
  fakeBrowser();
  const fake = await fakeSqlite();
  globalThis.Capacitor = { Plugins: { CapacitorSQLite: fake.plugin } };
  const a = await import(`../../static/js/archive.js?${Math.random()}`);
  assert.equal(await a.loadLocal(), null);
  const db = withProgram();
  await a.saveLocal(db, { state: true, daily: true });
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 1, date: "2026-12-10" }));
  await a.saveLocal(db, { sessions: ["s1"] });
  const back = await a.loadLocal();
  assert.deepEqual([back.version, back.state.routines, back.sessions.map((s) => s.id)], [db.version, program, ["s1"]]);
  ok(call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/1", { kg: 60, reps: 10 }));
  db.version += 1;
  fake.failOn(/INSERT OR REPLACE INTO local_session/);
  await assert.rejects(a.saveLocal(db, { state: true, sessions: ["s1"] }));
  const after = await a.loadLocal();
  assert.deepEqual([after.version, after.sessions[0].sets.length], [back.version, 0], "né lo stato né la serie: tutto annullato");
  globalThis.Capacitor = undefined;
});

test("senza server: le scelte della seduta si salvano per voce, con revisione e scarto delle più vecchie (D-102)", () => {
  const db = withProgram();
  const s = ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 1, date: "2026-12-10" }));
  assert.deepEqual([s.layout, s.rev], [{ v: {}, at: {} }, 1]);
  const r = call(db, "PUT", "/api/v1/workout-sessions/s1/layout", { changes: { "closed.a1": true, "later.a2": true } }, at(5));
  assert.deepEqual([r.data, r.saved], [{ ok: true, rev: 2, stale: [] }, { sessions: ["s1"] }]);
  assert.deepEqual(ok(call(db, "PUT", "/api/v1/workout-sessions/s1/layout", { changes: { "closed.a1": null } }, at(1))).stale, ["closed.a1"]);
  assert.equal(call(db, "PUT", "/api/v1/workout-sessions/s1/layout", { changes: { "closed.a1": "sì" } }, at(6)).status, 422);
  ok(call(db, "PUT", "/api/v1/workout-sessions/s1/sets/a1/1", { kg: 60, reps: 10 }, at(7)));
  const after = ok(call(db, "GET", "/api/v1/workout-sessions/s1"));
  assert.deepEqual([after.layout.v, after.rev], [{ "closed.a1": true, "later.a2": true }, 3]);
});

test("senza server: il backup ha note e origine come il server, anche per sedute salvate dalla 1.28 con valori nulli", () => {
  const db = withProgram();
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 1, date: "2026-12-10" }));
  db.sessions.push({ ...db.sessions[0], id: "old", notes: null, source: null });
  const out = ok(call(db, "GET", "/api/backup")).workout_sessions;
  assert.deepEqual(out.map((s) => [s.id, s.notes, s.source]).sort(), [["old", "", "app"], ["s1", "", "app"]]);
});

test("senza server: due sedute aperte restano tutte e due, come in /today del server", () => {
  const db = withProgram();
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s-phone", routine: "A", week: 1, date: "2026-12-09" }));
  ok(call(db, "POST", "/api/v1/workout-sessions", { id: "s-pc", routine: "A", week: 1, date: "2026-12-10" }, at(1)));
  const today = ok(call(db, "GET", "/api/v1/today"));
  assert.equal(today.active_session.id, "s-pc");
  assert.deepEqual(today.other_open.map((x) => [x.id, x.sets, x.status, x.layout]), [["s-phone", [], "in_progress", { v: {}, at: {} }]]);
});

test("senza server (D-116): le pesate di prima della 1.39 passano nella tabella, il backup v5 le porta dallo stato", async () => {
  const { adoptWeightTable, backupWeights } = await import("../../static/js/localserver.js");
  const old = emptyDb("2026-12-01");
  old.state.weights = [{ id: "w1", date: "2026-12-01", weight: 80, waist: null, note: "" }, { id: "w2", date: "2026-12-01", weight: 70, waist: null, note: "" }];
  delete old.daily.weight_logs;
  assert.equal(adoptWeightTable(old), true);
  assert.equal(adoptWeightTable(old), false, "una volta sola");
  assert.deepEqual(ok(call(old, "GET", "/api/v1/weights")).items, [{ date: "2026-12-01", weight: 80, waist: null, note: "", source: "manual" }]);
  assert.equal(old.state.weights.length, 2, "lo stato resta com'era");

  const v5 = { format: "fitweek-backup-v5", data: old.state, workout_sessions: [] };
  assert.equal(backupWeights(v5).length, 1);
  assert.equal(backupWeights({ ...v5, format: "fitweek-backup-v6" }), null);
  const other = emptyDb("2026-12-01");
  ok(call(other, "PUT", "/api/v1/weights/2026-12-05", { weight: 99 }));
  const out = ok(call(other, "POST", "/api/v1/restore", v5));
  assert.ok(out.replaced.includes("weight_logs"));
  assert.deepEqual(ok(call(other, "GET", "/api/v1/weights")).items.map((w) => w.weight), [80]);
  assert.deepEqual(ok(call(other, "GET", "/api/backup")).weight_logs.map((w) => w.date), ["2026-12-01"]);
  assert.equal(call(other, "PUT", "/api/v1/weights/2026-12-06", { weight: 0 }).status, 422);
});
