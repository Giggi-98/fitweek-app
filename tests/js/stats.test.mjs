import test from "node:test";
import assert from "node:assert/strict";
import {
  consistency, exerciseHistory, isTransient, missedDays, mondayOf, movingAverage, niceTicks, loadRecords, weeklyLoad } from "../../static/js/stats.js";
import { DEFAULT_SCHEDULE, routineDays, scheduleOf } from "../../static/js/constants.js";

const set = (exercise_id, kg, reps, completed = true) => ({ exercise_id, set_index: 1, kg, reps, completed });
const session = (id, date, week, routine, sets, status = "done") => ({ id, date, week, routine, status, sets });

test("media mobile: finestra di 7 giorni di calendario, non le ultime 7 pesate", () => {
  const avg = movingAverage([
    { date: "2026-11-10", weight: 89 },
    { date: "2026-11-01", weight: 91 },
    { date: "2026-11-03", weight: 90 },
    { date: "2026-11-08", weight: 88 },
  ]);
  assert.deepEqual(avg.map((a) => a.date), ["2026-11-01", "2026-11-03", "2026-11-08", "2026-11-10"]);
  assert.equal(avg[0].value, 91);
  assert.equal(avg[1].value, 90.5);
  assert.equal(avg[2].value, 89); // l'1/11 è uscito dalla finestra (8 − 7 = 1): restano 3/11 e 8/11
  assert.equal(avg[3].n, 2); // 8/11 e 10/11
  assert.equal(avg[3].value, 88.5);
});

test("media mobile: ignora valori non validi e unisce le pesate dello stesso giorno", () => {
  const avg = movingAverage([
    { date: "2026-11-02", weight: 90 },
    { date: "2026-11-02", weight: 89 },
    { date: "2026-11-03", weight: "x" },
  ]);
  assert.equal(avg.length, 1);
  assert.equal(avg[0].value, 89.5);
});

test("media mobile: il cambio dell'ora non sposta i giorni", () => {
  const avg = movingAverage([{ date: "2026-10-24", weight: 90 }, { date: "2026-10-25", weight: 92 }, { date: "2026-10-31", weight: 88 }]);
  assert.equal(avg[2].n, 2); // 25/10 e 31/10; il 24/10 è a 7 giorni esatti, fuori
});

test("storia esercizio: serie più pesante e volume per seduta, in ordine di data", () => {
  const sessions = [
    session("s2", "2026-11-16", 2, "A", [set("a1", 42.5, 8), set("a1", 42.5, 10), set("a2", 20, 12)]),
    session("s1", "2026-11-09", 1, "A", [set("a1", 40, 10), set("a1", 35, 12), set("a1", 60, 5, false)]),
    session("s3", "2026-11-23", 3, "A", [set("a1", 45, 8)], "in_progress"),
    session("s4", "2026-11-11", 1, "B", [set("b1", 30, 10)]),
  ];
  const h = exerciseHistory(sessions, "a1");
  assert.deepEqual(h.map((x) => [x.date, x.kg, x.reps, x.sets]), [["2026-11-09", 40, 10, 2], ["2026-11-16", 42.5, 10, 2]]);
  assert.equal(h[0].volume, 40 * 10 + 35 * 12);
  assert.deepEqual(exerciseHistory(sessions, "zz"), []);
});

test("costanza: fatte, saltate, oggi e future; una seduta recuperata conta per la sua settimana", () => {
  const sessions = [
    session("s1", "2026-11-09", 1, "A", []),
    session("s2", "2026-11-14", 1, "C", []), // recuperata di sabato
    session("s3", "2026-11-16", 2, "A", [], "in_progress"),
  ];
  const c = consistency(sessions, "2026-11-11", "2026-11-18", 2, { 0: "A", 2: "B", 4: "C" });
  assert.deepEqual(c.cells.map((x) => `${x.week}${x.routine}:${x.state}`), [
    "1A:done", "1B:missed", "1C:done", "2A:missed", "2B:today", "2C:upcoming",
  ]);
  assert.equal(c.cells[0].date, "2026-11-09"); // l'inizio è riportato al lunedì
  assert.equal(c.done, 2);
  assert.equal(c.due, 5);
});

test("lunedì della settimana", () => {
  assert.equal(mondayOf("2026-11-15"), "2026-11-09");
  assert.equal(mondayOf("2026-11-09"), "2026-11-09");
});

test("tacche dell'asse: passi puliti che coprono i dati", () => {
  assert.deepEqual(niceTicks(88.6, 90.4), [88.5, 89, 89.5, 90, 90.5]);
  assert.deepEqual(niceTicks(40, 52.5), [40, 45, 50, 55]);
  assert.deepEqual(niceTicks(50, 50), [50, 50.5, 51]);
  assert.ok(niceTicks(0, 1000).length <= 6);
});

test("coda: errori passeggeri da ritentare, errori del client da scartare", () => {
  for (const s of [0, 408, 429, 500, 502, 503]) assert.equal(isTransient(s), true, String(s));
  for (const s of [400, 404, 409, 422]) assert.equal(isTransient(s), false, String(s));
});

test("cosa segue l'utente: senza scelta tutto attivo; promemoria di peso e sonno solo se li segue (D-052)", async () => {
  const { activeReminder, tracks } = await import("../../static/js/constants.js");
  assert.equal(tracks(undefined, "weight"), true);
  assert.equal(tracks(null, "sleep"), true);
  assert.equal(tracks({ weight: false }, "weight"), false);
  const off = { weight: false, sleep: false, watch: false };
  assert.deepEqual(["weigh_in", "sleep", "workout", "custom", "meal"].map((kind) => activeReminder({ kind }, off)), [false, false, true, true, false]);
  assert.deepEqual(["weigh_in", "sleep", "meal"].map((kind) => activeReminder({ kind })), [true, true, false]);
});

test("calendario: senza scelta vale quello dell'autore, una scelta (anche vuota) lo sostituisce (D-053)", () => {
  assert.deepEqual(scheduleOf({}), DEFAULT_SCHEDULE);
  assert.deepEqual(scheduleOf({ schedule: {} }), {});
  assert.deepEqual(scheduleOf({ schedule: { 1: "A", 3: "A", 5: "B" } }), { 1: "A", 3: "A", 5: "B" });
  assert.equal(routineDays({ 1: "A", 3: "A", 5: "B" }, "A"), "Mar · Gio");
  assert.equal(routineDays({ 1: "A" }, "C"), "");
});

test("costanza: una riga per giorno della settimana, anche con la stessa giornata due volte", () => {
  const c = consistency([], "2026-11-09", "2026-11-09", 1, { 1: "A", 3: "A" });
  assert.deepEqual(c.cells.map((x) => [x.weekday, x.routine, x.date]), [[1, "A", "2026-11-10"], [3, "A", "2026-11-12"]]);
});

test("rotazione: ogni giorno la giornata dopo l'ultima fatta, come il server (D-054)", async () => {
  const { dayPlan, nextInRotation } = await import("../../static/js/constants.js");
  const sessions = [{ status: "in_progress", routine: "C" }, { status: "done", routine: "B" }, { status: "done", routine: "A" }];
  assert.equal(nextInRotation(["A", "B", "C"], sessions), "C");
  assert.equal(nextInRotation(["A", "B", "C"], []), "A");
  assert.equal(nextInRotation(["A", "B"], [{ status: "done", routine: "Z" }]), "A");
  assert.equal(nextInRotation(["A", "B", "C"], [{ status: "done", routine: "libero" }, ...sessions]), "C", "una seduta libera non sposta la rotazione (D-071)");
  const plan = dayPlan({ rotation: true, routines: { A: [], B: [], C: [] } }, sessions);
  assert.deepEqual(Object.values(plan), Array(7).fill("C"));
  assert.deepEqual(dayPlan({ routines: { A: [] } }, sessions), DEFAULT_SCHEDULE);
});

test("durata del programma: senza scelta 8 settimane; senza rete la fine si ricalcola (D-055)", async () => {
  const { weeksOf } = await import("../../static/js/constants.js");
  const { localToday } = await import("../../static/js/sync.js");
  assert.equal(weeksOf({}), 8);
  assert.equal(weeksOf({ programWeeks: 5 }), 5);
  const cached = { date: "2026-11-29", program_weeks: 4, program_week: 4, program_over: false, done_today: [] };
  const t = localToday(cached, { startDate: "2026-11-02" }, "2026-11-30", {});
  assert.deepEqual([t.program_week, t.program_over], [4, true]);
});

test("nome della giornata: quello scelto, altrimenti la lettera (D-059)", async () => {
  const { dayLabel } = await import("../../static/js/constants.js");
  assert.equal(dayLabel({ dayNames: { A: "Spinta" } }, "A"), "Spinta");
  assert.equal(dayLabel({ dayNames: { A: "Spinta" } }, "B"), "Giorno B");
  assert.equal(dayLabel({}, "C"), "Giorno C");
});

test("giornate non fatte (D-065): né seduta quel giorno né la stessa giornata dopo; mai prima dell'inizio", () => {
  const schedule = { 0: "A", 2: "B", 4: "C" }; // giovedì 10/12: guardati ven 4, lun 7, mer 9
  const sessions = [session("s1", "2026-12-08", 1, "A", []), session("s2", "2026-12-04", 1, "C", [], "skipped")];
  assert.deepEqual(missedDays(schedule, sessions, "2026-12-10", "2026-11-01"), [{ date: "2026-12-09", routine: "B" }]);
  assert.deepEqual(missedDays(schedule, [], "2026-12-10", "2026-12-08").map((m) => m.date), ["2026-12-09"]);
  assert.deepEqual(missedDays(schedule, [session("s3", "2026-12-09", 1, "C", [], "in_progress")], "2026-12-10", "2026-12-08"), []); // quel giorno ha fatto altro
});

test("confronto tra periodi: ultime 4 settimane contro le 4 prima; senza sedute è vuoto, non zero (§7.6)", async () => {
  const { periodCompare } = await import("../../static/js/stats.js");
  const set = (kg, reps, extra = {}) => ({ kg, reps, completed: true, kind: "normal", ...extra });
  const sessions = [
    { status: "done", date: "2026-12-09", duration_min: 50, sets: [set(40, 10), set(20, 12, { kind: "warmup" }), set(45, 8, { completed: false })] },
    { status: "done", date: "2026-11-12", duration_min: null, sets: [set(0, 15)] },
    { status: "skipped", date: "2026-12-01", sets: [] },
    { status: "done", date: "2026-11-11", duration_min: 40, sets: [set(30, 10), set(30, 10)] },
  ];
  const p = periodCompare(sessions, "2026-12-09");
  assert.deepEqual(p.current, { sessions: 2, sets: 2, volume: 400, minutes: 50, from: "2026-11-12", to: "2026-12-09" });
  assert.deepEqual(p.previous, { sessions: 1, sets: 2, volume: 600, minutes: 40, from: "2026-10-15", to: "2026-11-11" });
  assert.equal(periodCompare(sessions.slice(0, 1), "2026-12-09").previous, null);
});

test("calendario delle sedute: settimane da lunedì, celle vuote fuori dal mese, solo sedute concluse (§7.6)", async () => {
  const { monthGrid, shiftMonth } = await import("../../static/js/stats.js");
  const s = [{ status: "done", date: "2026-12-09", id: "a" }, { status: "skipped", date: "2026-12-10", id: "b" }, { status: "done", date: "2026-11-30", id: "c" }];
  const g = monthGrid("2026-12", s);
  assert.equal(g.length, 5); // 1 dicembre 2026 è martedì
  assert.equal(g[0][0], null);
  assert.equal(g[0][1].date, "2026-12-01");
  assert.deepEqual(g[1][2].sessions.map((x) => x.id), ["a"]);
  assert.deepEqual(g[1][3].sessions, [], "una seduta saltata non è un allenamento");
  assert.equal(g[4][3].date, "2026-12-31");
  assert.equal(g[4][4], null);
  assert.equal(monthGrid("2026-02", []).flat().filter(Boolean).length, 28);
  assert.deepEqual([shiftMonth("2026-12", 1), shiftMonth("2026-01", -1)], ["2027-01", "2025-12"]);
});

test("confronto tra periodi: le serie a corpo libero contano come serie di lavoro ma non aggiungono volume (§7.3)", async () => {
  const { periodCompare } = await import("../../static/js/stats.js");
  const sessions = [{ status: "done", date: "2026-12-09", duration_min: 30, sets: [
    { kg: null, reps: 8, completed: true, kind: "normal" }, // trazioni
    { kg: 20, reps: 10, completed: true, kind: "normal" },
    { kg: null, reps: null, completed: true, kind: "normal" }, // nulla di registrato
  ] }];
  const p = periodCompare(sessions, "2026-12-09");
  assert.equal(p.current.sets, 2);
  assert.equal(p.current.volume, 200);
});

test("confronto tra periodi: una giornata rifatta lo stesso giorno conta una seduta (D-092)", async () => {
  const { periodCompare } = await import("../../static/js/stats.js");
  const set = { kg: 20, reps: 10, completed: true, kind: "normal" };
  const p = periodCompare([
    { status: "done", date: "2026-12-09", routine: "B", duration_min: 60, sets: [set, set] },
    { status: "done", date: "2026-12-09", routine: "B", duration_min: 2, sets: [set, set, set] },
  ], "2026-12-09");
  assert.deepEqual([p.current.sessions, p.current.sets, p.current.minutes], [1, 3, 2]);
});

test("volume per settimana: dalla prima settimana con sedute, una giornata al giorno, senza riscaldamento", () => {
  const warm = { ...set("e1", 40, 10), kind: "warmup" };
  const sessions = [
    session("a", "2026-11-24", 1, "A", [set("e1", 50, 10), warm]), // martedì 24/11
    session("b", "2026-11-26", 1, "B", [set("e1", 60, 8), set("e2", null, 12)]),
    session("b2", "2026-11-26", 1, "B", [set("e1", 60, 8)]), // stessa giornata, meno serie: non conta (D-092)
    session("c", "2026-12-08", 3, "A", [set("e1", 55, 10)]),
    session("x", "2026-12-09", 3, "B", [set("e1", 99, 1)], "skipped"),
  ];
  const w = weeklyLoad(sessions, "2026-12-10", 12);
  assert.deepEqual(w.map((x) => x.monday), ["2026-11-23", "2026-11-30", "2026-12-07"]);
  assert.deepEqual(w.map((x) => [x.sessions, x.sets, x.volume]), [[2, 3, 980], [0, 0, 0], [1, 1, 550]]);
  assert.deepEqual(weeklyLoad([], "2026-12-10"), [], "nessuna seduta: nessuna settimana");
});

test("record di carico: serve un precedente; lo scarto è sul massimo di prima", () => {
  const hist = [{ date: "d1", kg: 50 }, { date: "d2", kg: 55 }, { date: "d3", kg: 52.5 }, { date: "d4", kg: 60 }];
  assert.deepEqual(loadRecords(hist).map((r) => [r.date, r.gain]), [["d2", 5], ["d4", 5]]);
  assert.deepEqual(loadRecords([{ date: "d1", kg: 80 }]), []);
});

test("riepilogo della settimana: domenica sera e lunedì, sedute una al giorno, record contro i giorni prima", async () => {
  const { recapMonday, weekRecap } = await import("../../static/js/stats.js");
  assert.equal(recapMonday("2026-12-20", 17), null, "domenica prima delle 18");
  assert.equal(recapMonday("2026-12-20", 18), "2026-12-14");
  assert.equal(recapMonday("2026-12-21", 8), "2026-12-14", "il lunedì: la settimana appena finita");
  assert.equal(recapMonday("2026-12-22", 20), null);
  const set = (exercise_id, kg, reps, kind = "normal") => ({ exercise_id, kg, reps, kind, completed: true });
  const sessions = [
    { id: "p", date: "2026-12-09", status: "done", sets: [set("a", 50, 8), set("b", 20, 10)] },
    { id: "1", date: "2026-12-14", status: "done", sets: [set("a", 20, 8, "warmup"), set("a", 52.5, 8), set("b", 20, 10)] },
    { id: "2", date: "2026-12-16", status: "done", sets: [set("b", 22.5, 10)] },
    { id: "x", date: "2026-12-17", status: "skipped", sets: [] },
    { id: "3", date: "2026-12-21", status: "done", sets: [set("a", 60, 5)] },
  ];
  const r = weekRecap(sessions, "2026-12-14");
  assert.deepEqual([r.sessions, r.sets, r.volume], [2, 3, 52.5 * 8 + 200 + 225], "riscaldamento e saltate non contano");
  assert.deepEqual(r.records, ["a", "b"]);
  assert.deepEqual(r.prev, { sessions: 1, sets: 2, volume: 600 });
  assert.equal(weekRecap(sessions, "2026-11-30").sessions, 0);
});

test("misure corporee: ultima per misura e scarto dalla prima, le misure mai prese non compaiono", async () => {
  const { measureSummary } = await import("../../static/js/stats.js");
  const r = measureSummary([
    { id: "2", date: "2026-12-10", arm: 38.5, chest: null, thigh: 60 },
    { id: "1", date: "2026-11-01", arm: 37, thigh: 61.2 },
    { id: "3", date: "2026-12-15", chest: 104 },
  ]);
  assert.deepEqual(r.map((m) => [m.key, m.value, m.change]), [["arm", 38.5, 1.5], ["chest", 104, null], ["thigh", 60, -1.2]]);
  assert.deepEqual(measureSummary(), []);
});
