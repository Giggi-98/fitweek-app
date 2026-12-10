// La coda nell'app Android (D-103): ogni operazione è confermata da un commit SQLite, sopravvive al riavvio, un
// salvataggio fallito sul telefono si vede e un dato non valido non entra in coda.
import test from "node:test";
import assert from "node:assert/strict";
import { deferredFetch, fakeBrowser, fakeSqlite, settle } from "./helpers.mjs";

const stored = fakeBrowser();
const toasts = [];
globalThis.document.querySelector = (sel) => (sel === "#toast" ? { replaceChildren: (n) => toasts.push(n.text), append() {}, classList: { add() {}, remove() {} } } : null);
globalThis.document.createTextNode = (text) => ({ text });
const fake = await fakeSqlite();
globalThis.Capacitor = { Plugins: { CapacitorSQLite: fake.plugin } };
const net = deferredFetch();
const archive = await import("../../static/js/archive.js");
const SET = "/api/v1/workout-sessions/s1/sets/a1/1";
const outbox = () => fake.raw("fitweek").prepare("SELECT key, at FROM outbox").all();

// Riavvio: un'operazione rimasta solo in SQLite (localStorage perso dalla WebView) torna in coda e parte.
await archive.outboxPut({ method: "PUT", path: SET, body: { kg: 40, reps: 8 }, key: "set:a1:1:s1", at: "2026-12-10T18:00:00.000Z" });
const { enqueue, pendingCount, restoreQueue, writeState } = await import("../../static/js/workout/queue.js");

test("al riavvio le operazioni salvate in SQLite tornano in coda e partono", async () => {
  await restoreQueue();
  assert.equal(pendingCount(), 1);
  assert.equal(JSON.parse(stored.get("fitweek.workoutQueue.v1")).length, 1, "anche in localStorage");
});

test("un'operazione è salvata sul telefono prima di dirla salvata; inviata, esce da SQLite", async () => {
  const from = net.calls.length;
  const result = await enqueue("PUT", SET, { kg: 42.5, reps: 8 }, "set:a1:1:s1");
  assert.deepEqual([result.ok, result.persisted], [true, true]);
  assert.deepEqual(outbox().map((o) => [o.key, o.at]), [["set:a1:1:s1", result.at]], "stessa chiave: la più recente sostituisce");
  await settle();
  net.reply(net.calls.length - 1);
  await settle();
  if (net.calls.length > from + 1) net.reply(net.calls.length - 1), await settle();
  assert.equal(pendingCount(), 0);
  assert.deepEqual(outbox(), []);
});

test("salvataggio sul telefono fallito: l'esito lo dice, l'operazione resta in coda", async () => {
  fake.failOn(/INSERT OR REPLACE INTO outbox/);
  const result = await enqueue("PUT", SET, { kg: 45, reps: 8 }, "set:a1:1:s1");
  assert.deepEqual([result.ok, result.persisted], [true, false]);
  assert.match(writeState().storageError, /fallita/);
  assert.equal(pendingCount(), 1);
  net.reply(net.calls.length - 1);
  await settle();
  const again = await enqueue("PUT", SET, { kg: 45, reps: 9 }, "set:a1:1:s1");
  assert.equal(again.persisted, true);
  assert.equal(writeState().storageError, null, "il salvataggio riuscito toglie l'errore");
});

test("un dato che il server rifiuterebbe non entra in coda e non parte", async () => {
  const calls = net.calls.length, pending = pendingCount();
  const result = await enqueue("PUT", SET, { kg: -5, reps: 8 }, "set:a1:1:s1");
  assert.deepEqual([result.ok, result.error], [false, "invalid"]);
  await settle();
  assert.deepEqual([net.calls.length, pendingCount()], [calls, pending]);
  assert.match(toasts.at(-1), /Dato non valido, non salvato/);
});
