import test from "node:test";
import assert from "node:assert/strict";
import { applyWrite, normalizeDb, readLocal, withPending } from "../../static/js/local.js";

const MON = "2026-11-09"; // lunedì: giornata A
const reminder = (id, time, extra) => ({ id, weekday: 0, time, kind: "meal", slot: null, title: id, action: "none", enabled: true, ...extra });
const base = () => normalizeDb({
  reminders: [
    reminder("r-lunch", "13:00", { slot: "lunch", action: "log_meal" }),
    reminder("r-gym", "19:15", { kind: "workout", action: "start_workout" }),
    reminder("r-dinner", "22:30", { slot: "dinner", action: "log_meal" }),
    reminder("r-bed", "23:30", { kind: "sleep" }),
    reminder("r-off", "08:00", { enabled: false }),
    reminder("r-tue", "08:00", { weekday: 1 }),
  ],
  foods: [{ id: "f-pasta", category: "primo", name: "Pasta", kcal: 330, protein_g: 11, nutrition_source: "estimate", use_count: 2 }],
  meal_templates: [{ id: "t-banana", slot: "pre_workout", name: "Banana", kcal: 105, protein_g: 1, nutrition_source: "estimate", position: 0 }],
});
const ctx = (over = {}) => ({
  state: { profile: { startDate: "2026-11-02", proteinTarget: 130, kcalTarget: null }, weights: [], routines: { A: [{ id: "a1", sets: [3, 3, 4] }, { id: "a2", sets: [2, 2, 3] }] } },
  sessions: [], now: new Date(`${MON}T14:00:00`), ...over,
});
const put = (db, path, body, at = `${MON}T12:00:00.000Z`) => applyWrite(db, { method: "PUT", path, body, at });
const del = (db, path) => applyWrite(db, { method: "DELETE", path, at: `${MON}T12:30:00.000Z` });
const agenda = (db, c = ctx()) => Object.fromEntries(readLocal(`/api/v1/agenda?date=${MON}`, db, c).items.map((i) => [i.id, i]));
// Pasti come arrivano dalla copia del server (legacy, D-051): il telefono non li scrive più.
const meal = (id, date, slot, extra = {}) => ({ id, date, slot, status: "eaten", description: "", kcal: null, protein_g: null, logged_at: `${date}T12:00:00`, items: [], ...extra });
const withMeals = (db, ...meals) => ({ ...db, meal_logs: meals });

test("pasti, abituali, catalogo e spese non si scrivono più sulla copia: il server le rifiuta (410)", () => {
  const db = withMeals(base(), meal("m0", MON, "lunch"));
  for (const path of ["/api/v1/meal-logs/m1", "/api/v1/meal-templates/t1", "/api/v1/foods/f1", `/api/v1/grocery-spend/${MON}`]) {
    assert.equal(put(db, path, { date: MON, slot: "lunch", name: "x", amount: 1 }), db);
  }
  assert.equal(del(db, "/api/v1/meal-logs/m0"), db);
  assert.equal(readLocal(`/api/v1/meal-logs?from=${MON}&to=${MON}`, db, ctx()), undefined); // nessuna lettura locale
});

test("agenda locale: pasto, pasto saltato, conferme, posticipo, pesata e seduta chiudono il promemoria", () => {
  let db = base();
  assert.deepEqual(Object.keys(agenda(db)), ["r-lunch", "r-gym", "r-dinner", "r-bed"]); // solo oggi, solo attivi, per orario
  assert.equal(agenda(db)["r-lunch"].due, true); // 13:00 è passato alle 14:00
  assert.equal(agenda(db)["r-gym"].due, false);

  db = withMeals(db, meal("m1", MON, "lunch", { description: "Riso" }), meal("m2", MON, "dinner", { status: "skipped" }));
  db = put(db, "/api/v1/reminders/r-bed/ack", { date: MON, status: "dismissed" });
  let a = agenda(db);
  assert.deepEqual([a["r-lunch"].state, a["r-lunch"].detail, a["r-lunch"].meal_id], ["done", "Riso", "m1"]);
  assert.deepEqual([a["r-dinner"].state, a["r-dinner"].meal_id], ["skipped", "m2"]);
  assert.equal(a["r-bed"].state, "skipped");

  db = withMeals(db, meal("m2", MON, "dinner", { status: "skipped" }));
  assert.equal(agenda(db)["r-lunch"].state, "pending");
  db = put(db, "/api/v1/reminders/r-lunch/ack", { date: MON, status: "snoozed", snooze_minutes: 30 }, new Date(`${MON}T14:00:00`).toISOString());
  assert.deepEqual([agenda(db)["r-lunch"].state, agenda(db)["r-lunch"].due, agenda(db)["r-lunch"].due_at], ["snoozed", false, `${MON}T14:30`]);
  assert.equal(agenda(db, ctx({ now: new Date(`${MON}T14:31:00`) }))["r-lunch"].state, "pending"); // posticipo scaduto

  assert.equal(agenda(db, ctx({ sessions: [{ date: MON, status: "in_progress", sets: [] }] }))["r-gym"].state, "done");
});

test("riepilogo locale: pasti, proteine, sedute e serie previste della settimana del programma", () => {
  let db = withMeals(base(), meal("m1", MON, "lunch", { kcal: 330, protein_g: 11 }), meal("m2", MON, "pre_workout", { kcal: 105, protein_g: 1 }),
    meal("m3", MON, "other"), meal("m4", "2026-11-10", "lunch", { kcal: 434, protein_g: 0 }));
  db = put(db, `/api/v1/sleep/${MON}`, { bed_time: "23:30", wake_time: "07:00" });
  db = put(db, "/api/v1/sleep/2026-11-10", { bed_time: "00:30", wake_time: "07:30" });
  db = put(db, `/api/v1/weights/${MON}`, { weight: 90 });
  db = put(db, "/api/v1/weights/2026-11-10", { weight: 89.5 });
  const sessions = [{ date: MON, status: "done", routine: "A", sets: [{ completed: 1 }, { completed: 1 }, { completed: 0 }] }, { date: "2026-11-11", status: "in_progress", routine: "B", sets: [] }];
  const w = readLocal("/api/v1/weekly-summary", db, ctx({ sessions }));
  assert.equal(w.week_start, MON);
  assert.equal(w.program_week, 2);
  const mon = w.days[0];
  assert.deepEqual([mon.meals_eaten, mon.meals_expected, mon.meals_without_values, mon.kcal_estimate, mon.protein_estimate_g], [3, 2, 1, 435, 12]);
  assert.deepEqual(mon.workouts, [{ routine: "A", sets_done: 2, sets_planned: 5 }]);
  assert.equal(mon.sleep.duration_min, 450);
  assert.equal(w.totals.kcal_estimate_avg, 434); // (435 + 434) / 2 = 434,5 → verso il pari, come round() sul server
  assert.deepEqual([w.totals.workouts_done, w.totals.workouts_planned, w.totals.sets_done, w.totals.sets_planned], [1, 1, 2, 5]);
  assert.deepEqual(w.totals.sleep, { nights: 2, duration_avg_min: 435, bedtime_avg: "00:00" });
  assert.deepEqual([w.totals.weight_avg, w.totals.weigh_ins], [89.8, 2]);
  assert.deepEqual(w.targets, { protein_g: 130, kcal: null });
});

test("promemoria e note: scrivere ed eliminare offline si vede nelle letture", () => {
  let db = base();
  db = put(db, "/api/v1/reminders/r-new", { weekday: 0, time: "17:00", kind: "custom", title: "Acqua", action: "none", enabled: true });
  db = put(db, "/api/v1/reminders/r-lunch", { ...db.reminders[0], time: "13:30" });
  db = put(db, "/api/v1/exercise-notes/a1", { note: " sedile 4 " });
  const c = ctx();
  assert.deepEqual(readLocal("/api/v1/reminders", db, c).items.filter((r) => r.weekday === 0 && r.enabled).map((r) => `${r.time} ${r.id}`),
    ["13:30 r-lunch", "17:00 r-new", "19:15 r-gym", "22:30 r-dinner", "23:30 r-bed"]);
  assert.deepEqual(readLocal("/api/v1/exercise-notes", db, c).items.map((n) => n.note), ["sedile 4"]);

  db = put(db, "/api/v1/reminders/r-new/ack", { date: MON, status: "done" });
  db = del(db, "/api/v1/reminders/r-new");
  assert.equal(db.reminders.some((r) => r.id === "r-new"), false);
  assert.deepEqual(db.reminder_acks, []); // le conferme del promemoria eliminato spariscono con lui
});

test("la coda si riapplica in ordine sulla copia del server; percorsi di altri domini non la toccano", () => {
  const ops = [
    { method: "PUT", path: "/api/v1/reminders/r-x", body: { weekday: 0, time: "09:00", kind: "custom", title: "X" }, at: `${MON}T12:00:00.000Z` },
    { method: "PUT", path: "/api/v1/workout-sessions/s1/sets/a1/1", body: { kg: 40 }, at: `${MON}T12:01:00.000Z` },
    { method: "DELETE", path: "/api/v1/reminders/r-x", at: `${MON}T12:02:00.000Z` },
    { method: "PUT", path: "/api/v1/reminders/r-y", body: { weekday: 0, time: "10:00", kind: "custom", title: "Y" }, at: `${MON}T12:03:00.000Z` },
    { method: "PUT", path: "/api/v1/meal-logs/m2", body: { date: MON, slot: "dinner", description: "Pollo" }, at: `${MON}T12:04:00.000Z` },
  ];
  const db = withPending({ reminders: base().reminders }, ops);
  assert.deepEqual(db.reminders.filter((r) => r.id.length === 3).map((r) => r.id), ["r-y"]);
  assert.deepEqual(db.meal_logs, []); // un vecchio pasto in coda non entra nella copia
  assert.equal(readLocal("/api/v1/today", db, ctx()), undefined); // non ricostruibile qui: vale la vecchia risposta
});

test("orologio: la notte importata non tocca quelle scritte o eliminate dall'utente, come sul server", () => {
  const night = { bed_time: "00:20", wake_time: "07:40", source: "health_connect", note: "", deep_min: 80, light_min: 230, rem_min: 95, awake_min: 15 };
  let db = put(base(), `/api/v1/sleep/${MON}`, night);
  assert.equal(readLocal(`/api/v1/sleep?from=${MON}&to=${MON}`, db, ctx()).items[0].rem_min, 95);
  assert.deepEqual(db.sleep_owned, [], "una notte importata resta dell'orologio");
  db = put(db, `/api/v1/sleep/${MON}`, { bed_time: "23:50", wake_time: "07:40" });
  const hand = readLocal(`/api/v1/sleep?from=${MON}&to=${MON}`, db, ctx()).items[0];
  assert.deepEqual([hand.source, hand.deep_min], ["manual", null], "corretta a mano: diventa dell'utente e perde le fasi");
  assert.equal(put(db, `/api/v1/sleep/${MON}`, night), db, "l'importazione dopo non la cambia");
  db = del(put(db, "/api/v1/sleep/2026-11-10", night), "/api/v1/sleep/2026-11-10");
  assert.deepEqual(db.sleep_owned, [MON, "2026-11-10"]);
  assert.equal(put(db, "/api/v1/sleep/2026-11-10", night), db, "eliminata: non torna con l'importazione");
});

test("orologio: passi, battito a riposo, HRV e SpO2 per giorno, letti dalla copia come dal server", () => {
  let db = put(base(), `/api/v1/health-days/${MON}`, { steps: 8000 });
  db = put(db, "/api/v1/health-days/2026-11-08", { steps: null, resting_hr: 62 });
  db = put(db, `/api/v1/health-days/${MON}`, { steps: 9100, resting_hr: 60, hrv_ms: 44, spo2: 97 });
  assert.deepEqual(readLocal(`/api/v1/health-days?from=2026-11-01&to=${MON}`, db, ctx()).items,
    [{ date: "2026-11-08", steps: null, resting_hr: 62, hrv_ms: null, spo2: null }, { date: MON, steps: 9100, resting_hr: 60, hrv_ms: 44, spo2: 97 }]);
  assert.equal(applyWrite(db, { method: "PUT", path: "/api/v1/workout-heart/s1", body: { avg_bpm: 1 }, at: MON }), db, "il battito delle sedute non è nella copia");
});

test("una giornata registrata più volte lo stesso giorno conta una volta, con la seduta più completa (D-092)", async () => {
  const { onePerDay } = await import("../../static/js/stats.js");
  const s = (id, date, routine, n) => ({ id, date, routine, sets: Array.from({ length: n }, () => ({ completed: true })) });
  const setsDone = (x) => x.sets.filter((y) => y.completed).length;
  const out = onePerDay([s("r1", "2026-12-09", "B", 24), s("r2", "2026-12-09", "B", 0), s("r3", "2026-12-09", "B", 25), s("r4", "2026-12-09", "A", 3), s("r5", "2026-12-07", "B", 1)], setsDone);
  assert.deepEqual(out.map((x) => x.id).sort(), ["r3", "r4", "r5"]);
});

test("pesate sul telefono (D-116): una per giorno, la bilancia non scrive dove l'utente ha pesato o eliminato", () => {
  let db = put(base(), `/api/v1/weights/${MON}`, { weight: 90, waist: 95 });
  db = put(db, `/api/v1/weights/${MON}`, { weight: 89.6 }); // correzione: sostituisce tutta la riga, come il server
  db = put(db, "/api/v1/weights/2026-11-10", { weight: 89 });
  db = del(db, "/api/v1/weights/2026-11-10");
  const scale = { weight: 70, source: "health_connect" };
  db = put(db, `/api/v1/weights/${MON}`, scale);
  db = put(db, "/api/v1/weights/2026-11-10", scale);
  db = put(db, "/api/v1/weights/2026-11-11", scale);
  assert.deepEqual(readLocal("/api/v1/weights", db, ctx()).items, [
    { date: MON, weight: 89.6, waist: null, note: "", source: "manual" },
    { date: "2026-11-11", weight: 70, waist: null, note: "", source: "health_connect" },
  ]);
  db = put(db, "/api/v1/weights/2026-11-10", { weight: 88 }); // l'utente può riscrivere un giorno eliminato
  assert.deepEqual([db.weight_deleted, readLocal("/api/v1/weights", db, ctx()).items.length], [[], 3]);
});
