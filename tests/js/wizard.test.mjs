// Bozza del primo avvio guidato (D-104): passi con id stabili, ripresa, validazione, completamento idempotente,
// abbandono, bozza di una versione che non si può proseguire.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const { EXAMPLE } = await import("../../static/js/workout/programformat.js");
const { abandon, complete, finishDraft, freeSessionIdOf, migrateDraft, newDraft, resumeStep, setStep, stepsFor, summaryOf, validateStep } = await import("../../static/js/wizard.js");
const { initialState } = await import("../../static/js/localserver.js");

const NOW = "2026-12-10T18:00:00.000Z";
let n = 0;
const ctx = { newId: () => `x${++n}`, today: "2026-12-10", now: NOW };
const fresh = () => newDraft("d-123", NOW);

test("i passi pertinenti seguono la scelta del programma; tornare indietro non cancella gli altri", () => {
  let d = setStep(fresh(), "preferences", { units: "kg" }, NOW);
  d = setStep(d, "program", { mode: "create", name: "Forza" }, NOW);
  assert.deepEqual(stepsFor(d), ["preferences", "program", "rhythm", "summary"]);
  d = setStep(d, "rhythm", { mode: "fixed", weekdays: [0, 2, 4] }, NOW);
  assert.equal(d.lastValid, "rhythm");
  d = setStep(d, "preferences", { units: "lb" }, NOW); // indietro, poi avanti
  assert.deepEqual(d.data.rhythm, { mode: "fixed", weekdays: [0, 2, 4] });
  const free = setStep(d, "program", { mode: "free" }, NOW);
  assert.deepEqual(stepsFor(free), ["preferences", "program", "summary"], "senza programma il ritmo non c'è");
  assert.deepEqual(free.data.rhythm, d.data.rhythm, "ma la scelta resta se si torna a crearne uno");
});

test("ripresa dal passo dopo l'ultimo valido; un passo non valido ferma la fila", () => {
  let d = setStep(fresh(), "preferences", { units: "kg" }, NOW);
  assert.equal(resumeStep(d), "program");
  d = setStep(d, "program", { mode: "create", name: "" }, NOW);
  assert.deepEqual([d.lastValid, resumeStep(d)], ["preferences", "program"]);
  assert.deepEqual(validateStep(d, "summary"), ["Dai un nome al programma (al massimo 60 caratteri)", "Scegli giorni fissi o rotazione"]);
  assert.equal(resumeStep(fresh()), "preferences");
});

test("completare crea e attiva il programma una volta sola, con i giorni scelti", () => {
  let d = setStep(fresh(), "preferences", { units: "lb" }, NOW);
  d = setStep(setStep(d, "program", { mode: "create", name: "Forza" }, NOW), "rhythm", { mode: "fixed", weekdays: [4, 0] }, NOW);
  const state = initialState("2026-12-01");
  const first = complete(d, state, ctx);
  assert.equal(first.state.programName, "Forza");
  assert.deepEqual([first.state.rotation, first.state.schedule], [false, { 0: "A", 4: "A" }]);
  assert.deepEqual(first.prefs, { massUnit: "lb", theme: "auto" });
  assert.deepEqual(first.state.programs || [], [], "il programma vuoto di partenza non resta tra quelli salvati");
  assert.equal(first.draft.status, "completed");
  const again = complete(first.draft, first.state, ctx);
  assert.equal(again.already, true);
  assert.equal(again.state, first.state, "nessun cambiamento");
  const replay = complete(d, first.state, ctx); // la stessa bozza completata due volte (doppio tocco prima del salvataggio)
  assert.equal(replay.state.programs.filter((p) => p.name === "Forza").length + (replay.state.programName === "Forza" ? 1 : 0), 1, "un solo programma");
});

test("crea: il nome della prima giornata entra nel programma; il tema scelto arriva alle preferenze", () => {
  let d = setStep(fresh(), "preferences", { units: "kg", theme: "light" }, NOW);
  d = setStep(setStep(d, "program", { mode: "create", name: "Forza", day: "  Spinta  " }, NOW), "rhythm", { mode: "rotation" }, NOW);
  const r = complete(d, initialState("2026-12-01"), ctx);
  assert.deepEqual([r.state.dayNames, r.state.routines], [{ A: "Spinta" }, { A: [] }]);
  assert.equal(r.prefs.theme, "light");
});

test("un programma già in uso con esercizi resta tra i salvati quando il primo avvio ne crea un altro", () => {
  const state = { ...initialState("2026-12-01"), routines: { A: [{ id: "e1", name: "Panca", sets: [3], reps: "8" }] } };
  let d = setStep(fresh(), "preferences", { units: "kg" }, NOW);
  d = setStep(setStep(d, "program", { mode: "create", name: "Nuovo" }, NOW), "rhythm", { mode: "rotation" }, NOW);
  const r = complete(d, state, ctx);
  assert.equal(r.state.programs.length, 1);
  assert.equal(r.state.programs[0].routines.A[0].id, "e1");
});

test("importare: il programma del file diventa quello in uso, a rotazione", () => {
  let d = setStep(fresh(), "preferences", { units: "kg" }, NOW);
  d = setStep(d, "program", { mode: "import", text: JSON.stringify(EXAMPLE) }, NOW);
  d = setStep(d, "rhythm", { mode: "rotation" }, NOW);
  assert.match(summaryOf(d).map((r) => r.value).join(" | "), new RegExp(`importato: ${EXAMPLE.program.title}`));
  const r = complete(d, initialState("2026-12-01"), ctx);
  assert.equal(r.state.programName, EXAMPLE.program.title);
  assert.ok(Object.values(r.state.routines).some((list) => list.length > 0));
  assert.equal(r.state.rotation, true);
  assert.deepEqual(validateStep(setStep(d, "program", { mode: "import", text: "{" }, NOW), "program").length > 0, true, "un file non leggibile non passa");
});

test("allenamento libero: nessun programma, una seduta con id fisso; più tardi: nulla cambia", () => {
  const d = setStep(setStep(fresh(), "preferences", { units: "kg" }, NOW), "program", { mode: "free" }, NOW);
  const state = initialState("2026-12-01");
  const r = complete(d, state, ctx);
  assert.equal(r.state, state);
  assert.deepEqual(r.session, { id: freeSessionIdOf(d), routine: "libero", week: 1, date: "2026-12-10" });
  assert.equal(complete(d, state, ctx).session.id, r.session.id, "stesso id a ogni completamento");
  const withEx = complete(setStep(d, "program", { mode: "free", exercise: { id: "x-panca", name: "Panca", isNew: true } }, NOW), state, ctx);
  assert.deepEqual(withEx.session.exercise, { id: "x-panca", name: "Panca", isNew: true }, "il primo esercizio arriva con la seduta, non prima");
  const later = complete(setStep(d, "program", { mode: "later" }, NOW), state, ctx);
  assert.deepEqual([later.state, later.session], [state, null]);
});

test("interrompere o abbandonare non cambia il programma in uso", () => {
  const d = setStep(setStep(fresh(), "preferences", { units: "kg" }, NOW), "program", { mode: "create", name: "X" }, NOW);
  const gone = abandon(d, NOW);
  assert.equal(gone.status, "abandoned");
  assert.equal(setStep(gone, "preferences", { units: "lb" }, NOW), gone, "una bozza abbandonata non si modifica");
  assert.deepEqual(complete(gone, initialState("2026-12-01"), ctx).errors, ["Bozza non più aperta"]);
});

test("bozza di un'altra versione: aggiornata se si può, altrimenti conservata intera", () => {
  const ok = setStep(fresh(), "preferences", { units: "kg" }, NOW);
  assert.equal(migrateDraft(ok, NOW), ok);
  const future = { ...ok, version: 9, data: { nuovo: 1 } };
  const kept = migrateDraft(future, NOW);
  assert.deepEqual([kept.status, kept.recovered], ["unrecoverable", future]);
  assert.equal(migrateDraft(null, NOW), null);
});

test("la bozza interrotta si ritrova dal telefono, anche se localStorage è più vecchio di SQLite", async () => {
  const { fakeSqlite } = await import("./helpers.mjs");
  const fake = await fakeSqlite();
  globalThis.Capacitor = { Plugins: { CapacitorSQLite: fake.plugin } };
  const { loadDraft, saveDraft } = await import(`../../static/js/wizard.js?durable`);
  const d1 = setStep(fresh(), "preferences", { units: "kg" }, "2026-12-10T18:00:00.000Z");
  assert.equal(await saveDraft(d1), true);
  const d2 = setStep(d1, "program", { mode: "free" }, "2026-12-10T18:05:00.000Z");
  await saveDraft(d2);
  localStorage.setItem("fitweek.setupDraft.v1", JSON.stringify(d1)); // la WebView ha perso l'ultima scrittura
  assert.deepEqual(await loadDraft(NOW), d2);
  globalThis.Capacitor = undefined;
});

test("azione finale: il doppio tocco crea una seduta e salva una volta; dopo, la bozza è completata", async () => {
  const d = setStep(setStep(fresh(), "preferences", { units: "kg" }, NOW), "program", { mode: "free" }, NOW);
  const created = [], prefs = [];
  const deps = { state: initialState("2026-12-01"), ctx, persistState: async () => true, createSession: async (x) => created.push(x.id), applyPrefs: (p) => prefs.push(p) };
  const [a, b] = await Promise.all([finishDraft(d, deps), finishDraft(d, deps)]);
  assert.equal(a, b, "lo stesso esito");
  assert.deepEqual(created, [freeSessionIdOf(d)]);
  assert.equal(a.draft.status, "completed");
  const again = await finishDraft(a.draft, deps); // terzo tocco a seduta già aperta
  assert.deepEqual([again.already, created.length, prefs.length], [true, 1, 1]);
});

test("azione finale: se il programma non si salva, la bozza resta aperta e si può riprovare", async () => {
  const d = setStep(setStep(setStep(fresh(), "preferences", { units: "kg" }, NOW), "program", { mode: "create", name: "Y" }, NOW), "rhythm", { mode: "rotation" }, NOW);
  const r = await finishDraft(d, { state: initialState("2026-12-01"), ctx, persistState: async () => false, createSession: async () => {}, applyPrefs: () => {} });
  assert.deepEqual([r.ok, r.draft.status], [false, "open"]);
});
