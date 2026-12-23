// Diario dettagliato dell'app (D-117): cosa fa l'utente con i valori delle serie, console, tempi, log nativi di
// Android, scritture raggruppate su localStorage; mai token né password.
import test from "node:test";
import assert from "node:assert/strict";
import { deferredFetch, fakeBrowser, settle } from "./helpers.mjs";

const stored = fakeBrowser();
const net = deferredFetch();
globalThis.setInterval = () => 0; // nessun invio periodico durante il test
const { net: hooks } = await import("../../static/js/api.js");
const { initAppLog, log, logEntries, markFirstView, scrub } = await import("../../static/js/applog.js");
const { describeStateChange, describeWrite, stateParts, tapLabel } = await import("../../static/js/logdescribe.js");
const { drainNative, nativeEntry } = await import("../../static/js/nativelog.js");
initAppLog({ platform: "app" });
const last = () => logEntries().at(-1);
const names = { b1: "Panca piana", c2: "Lat machine" };
const nameOf = (id) => names[id] || null;

test("segreti tolti da messaggi e dettagli: token, password, credenziali negli indirizzi", () => {
  assert.equal(scrub("Authorization: Bearer abc.DEF-123"), "Authorization: Bearer ***");
  assert.equal(scrub('{"password":"segreta","client":"app"}'), '{"password":***,"client":"app"}');
  assert.equal(scrub("token=xyz&a=1"), "token=***&a=1");
  assert.equal(scrub("GET /x?token=abc&b=2"), "GET /x?token=***&b=2");
  assert.equal(scrub("http://user:pw@192.168.1.2:8088/api"), "http://192.168.1.2:8088/api");
  assert.equal(scrub("Password errata"), "Password errata", "un messaggio senza valore resta leggibile");
  log("warn", "test", "errore con Bearer s3greto", '{"token": "s3greto"}');
  assert.doesNotMatch(JSON.stringify(last()), /s3greto/);
});

test("serie registrata ed eliminata: esercizio con id e nome, numero, kg, ripetizioni, tipo, RIR", () => {
  const path = "/api/v1/workout-sessions/s1/sets/b1/2";
  const put = describeWrite("PUT", path, { kg: 80, reps: 8, rir: 2, completed: true, kind: "normal", set_id: "s-1" }, nameOf);
  assert.equal(put.source, "set");
  assert.equal(put.message, "Registrata serie 2 di Panca piana (b1): 80 kg × 8, normale, RIR 2");
  assert.match(put.detail, /seduta s1\n\{"kg":80/);
  assert.equal(describeWrite("PUT", path, { kg: null, reps: 10, kind: "warmup", completed: false }, nameOf).message, "Registrata serie 2 di Panca piana (b1): — kg × 10, riscaldamento, non confermata");
  assert.equal(describeWrite("DELETE", path, undefined, nameOf).message, "Eliminata serie 2 di Panca piana (b1)");
  assert.equal(describeWrite("DELETE", "/api/v1/workout-sessions/s1/sets/zz/1", undefined, nameOf).message, "Eliminata serie 1 di zz", "esercizio sconosciuto: resta l'id");
});

test("seduta iniziata, saltata, conclusa, eliminata e scelte del layout", () => {
  assert.equal(describeWrite("POST", "/api/v1/workout-sessions", { id: "s1", routine: "A", week: 3, date: "2026-12-23" }).message, "Seduta iniziata: giornata A, settimana 3, 2026-12-23");
  assert.equal(describeWrite("POST", "/api/v1/workout-sessions", { id: "s2", routine: "B", week: 3, date: "2026-12-22", status: "skipped" }).message, "Giornata B segnata saltata (2026-12-22)");
  assert.equal(describeWrite("PATCH", "/api/v1/workout-sessions/s1", { status: "done", ended_at: "x", duration_min: 61.6 }).message, "Seduta conclusa (62 min)");
  assert.equal(describeWrite("PATCH", "/api/v1/workout-sessions/s1", { notes: "ok" }).message, "Seduta modificata: notes");
  assert.equal(describeWrite("DELETE", "/api/v1/workout-sessions/s1").message, "Seduta eliminata");
  const layout = (changes) => describeWrite("PUT", "/api/v1/workout-sessions/s1/layout", { changes }, nameOf).message;
  assert.equal(layout({ "skipped.b1": true }), "Seduta: Panca piana (b1) saltato oggi");
  assert.equal(layout({ "swapped.b1": "c2" }), "Seduta: Panca piana (b1) sostituito con Lat machine (c2)");
  assert.equal(layout({ "extra.c2": 1 }), "Seduta: Lat machine (c2) serie in più: +1");
  assert.equal(layout({ "later.b1": null }), "Seduta: Panca piana (b1) dopo: annullato");
  assert.equal(layout({ order: ["c2", "b1"] }), "Seduta: nuovo ordine: c2, b1");
  assert.equal(describeWrite("PUT", "/api/v1/weights/2026-12-23", { weight: 81.4 }).message, "Pesata del 2026-12-23: 81.4 kg");
  assert.deepEqual(describeWrite("PUT", "/api/v1/health-days/2026-12-23", { steps: 1 }).source, "write");
});

test("stato: programma e preferenze cambiati, le versioni del programma scritte da persistState non contano", () => {
  const before = stateParts({ routines: { A: [] }, profile: { name: "" }, programRevisions: [] });
  assert.equal(describeStateChange(before, stateParts({ routines: { A: [] }, profile: { name: "" }, programRevisions: [] })), null);
  assert.deepEqual(describeStateChange(before, stateParts({ routines: { A: [{ id: "b1" }] }, profile: { name: "" }, programRevisions: [1] })), { source: "program", message: "Programma modificato: routines" });
  assert.deepEqual(describeStateChange(before, stateParts({ routines: { A: [] }, profile: { name: "G" }, features: {} })), { source: "prefs", message: "Dati modificati: features, profile" });
});

test("tocco: il testo del pulsante e i suoi data-*, mai il valore dei campi", () => {
  const el = { dataset: { m: "skip", ex: "b1" }, getAttribute: () => null, textContent: "  Salta\n oggi ", tagName: "BUTTON" };
  assert.equal(tapLabel(el), '"Salta oggi" m=skip ex=b1');
  assert.equal(tapLabel({ dataset: {}, getAttribute: () => "Chiudi", textContent: "x" }), '"Chiudi"');
});

test("console.log/info/debug entrano come debug", () => {
  console.log("render", 3);
  assert.deepEqual([last().level, last().source, last().message], ["debug", "console", "render 3"]);
  console.info({ a: 1 });
  assert.equal(last().message, '{"a":1}');
});

test("tempi: richieste lente e scritture dirette sì; letture veloci, coda, stato e diario no", () => {
  const before = logEntries().length;
  hooks.onTime("GET", "/api/v1/today?x=1", 200, 120, false);
  hooks.onTime("PUT", "/api/v1/workout-sessions/s1/sets/b1/0", 200, 80, true);
  hooks.onTime("PUT", "/api/state", 200, 90, false);
  hooks.onTime("POST", "/api/v1/client-logs", 200, 5000, false);
  hooks.onTime("POST", "/api/v1/restore", 422, 90, false); // rifiuto: lo registra già onFail
  assert.equal(logEntries().length, before);
  hooks.onTime("GET", "/api/v1/today", 200, 1534, false);
  assert.deepEqual([last().level, last().source, last().message], ["warn", "perf", "GET /api/v1/today → 200 in 1534 ms"]);
  hooks.onTime("POST", "/api/v1/restore", 200, 300, false);
  assert.deepEqual([last().level, last().source, last().message], ["info", "api", "POST /api/v1/restore → 200 in 300 ms"]);
  markFirstView("training");
  markFirstView("progress");
  assert.equal(logEntries().filter((e) => e.message.startsWith("Prima vista")).length, 1);
});

test("scritture su localStorage raggruppate; un errore si salva subito", async () => {
  const KEY = "fitweek.applog.v1";
  stored.delete(KEY);
  log("info", "test", "raggruppata");
  assert.equal(stored.get(KEY), undefined, "non subito");
  log("error", "test", "grave");
  assert.match(stored.get(KEY), /grave/);
});

test("log nativi: voci del plugin con origine android-<plugin>, conteggio e orario; senza plugin nulla", async () => {
  assert.deepEqual(nativeEntry({ plugin: "update", level: "strano", message: "m", at: "T" }), ["info", "android-update", "m", "", "T", 1]);
  await drainNative(); // nessun Capacitor: nessun errore
  const items = [
    { at: "2026-12-23T10:00:00Z", plugin: "logcat", level: "warn", message: "chromium: lento", count: 4 },
    { at: "2026-12-23T10:00:01Z", plugin: "crash", level: "error", message: "Chiusura per errore", detail: "at X" },
  ];
  globalThis.Capacitor = { Plugins: { NativeLog: { drain: async () => ({ items: items.splice(0) }) } } };
  await drainNative();
  const [a, b] = logEntries().slice(-2);
  assert.deepEqual([a.source, a.level, a.count, a.at], ["android-logcat", "warn", 4, "2026-12-23T10:00:00Z"]);
  assert.deepEqual([b.source, b.level, b.detail], ["android-crash", "error", "at X"]);
  await drainNative();
  assert.equal(logEntries().at(-1), b, "le voci già lette non tornano");
  delete globalThis.Capacitor;
});

test("enqueue: ogni scrittura in coda entra nel diario con i valori, prima dell'invio", async () => {
  const { app } = await import("../../static/js/store.js");
  const { enqueue } = await import("../../static/js/workout/queue.js");
  app.state = { routines: { A: [{ id: "b1", name: "Panca piana" }] } };
  await enqueue("PUT", "/api/v1/workout-sessions/s9/sets/b1/1", { kg: 60, reps: 10, rir: null, completed: true, kind: "normal", set_id: "s-9", logged_at: "2026-12-23T10:00:00.000Z", performed_at: null, time_basis: "logged", note: "" }, "set:b1:1:s9");
  const entry = logEntries().find((e) => e.source === "set");
  assert.equal(entry.message, "Registrata serie 1 di Panca piana (b1): 60 kg × 10, normale");
  await settle();
  assert.ok(net.calls.some((c) => c.url.includes("/sets/b1/1")));
});

test("persistState: entra cosa è cambiato nello stato, una volta; un nuovo tentativo senza modifiche no", async () => {
  const { app, persistState } = await import("../../static/js/store.js");
  app.state = { routines: { A: [{ id: "b1", name: "Panca piana", sets: [3] }] } };
  persistState();
  assert.deepEqual([last().source, last().message], ["program", "Programma modificato: routines"]);
  const before = logEntries().length;
  persistState({ quiet: true });
  assert.equal(logEntries().length, before);
});
