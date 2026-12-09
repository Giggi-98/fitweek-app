// Diario dell'app (static/js/applog.js, D-067): voci uguali contate, limite sul dispositivo, invio che segna le voci
// inviate, voci tenute se l'invio fallisce, errori dell'invio stesso mai registrati.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const server = { fail: false, bodies: [] };
globalThis.fetch = async (url, opts) => {
  if (server.fail) return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({ detail: "giù" }) };
  server.bodies.push(JSON.parse(opts.body));
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ stored: 1 }) };
};
globalThis.setInterval = () => 0; // nessun invio periodico durante il test
const { net } = await import("../../static/js/api.js");
const { initAppLog, log, logEntries, sendLogs, setLogVersion, unsentCount } = await import("../../static/js/applog.js");
initAppLog({ platform: "app" });

test("voci uguali di fila si contano in una; il dispositivo ne tiene al massimo 300", () => {
  log("warn", "api", "GET /api/v1/today → rete");
  log("warn", "api", "GET /api/v1/today → rete");
  assert.equal(logEntries().at(-1).count, 2);
  for (let i = 0; i < 400; i++) log("info", "test", `voce ${i}`);
  assert.equal(logEntries().length, 300);
  assert.equal(logEntries().at(-1).message, "voce 399");
});

test("invio: voci segnate come inviate, versione e piattaforma nel lotto, mai il campo interno `sent`", async () => {
  setLogVersion("1.25.9"); // fa già il primo invio, al massimo 200 voci: le altre al giro dopo
  let done = false;
  for (let i = 0; i < 5 && !done; i++) done = await sendLogs();
  assert.equal(unsentCount(), 0);
  assert.ok(server.bodies.length >= 2);
  const body = server.bodies.at(-1);
  assert.deepEqual([body.app_version, body.platform], ["1.25.9", "app"]);
  assert.ok(body.entries.every((e) => !("sent" in e)));
});

test("server giù: le voci restano da inviare e l'errore dell'invio non entra nel diario", async () => {
  log("error", "js", "x is undefined");
  server.fail = true;
  const before = logEntries().length;
  assert.equal(await sendLogs(), false);
  assert.equal(logEntries().length, before);
  assert.equal(unsentCount(), 1);
  server.fail = false;
  assert.equal(await sendLogs(), true);
});

test("console.error e richieste fallite finiscono nel diario", () => {
  console.error(new Error("rotto"));
  assert.equal(logEntries().at(-1).message, "rotto");
  net.onFail("PUT", "/api/state?x=1", 409, "Conflitto");
  assert.deepEqual([logEntries().at(-1).level, logEntries().at(-1).message], ["info", "PUT /api/state → 409"]);
  console.error({ a: 1, self: null, get loop() { return this; } }); // oggetto circolare: niente eccezione
  net.onFail("GET", "/api/v1/today", 401);
  net.onFail("GET", "/api/state", 401);
  assert.equal(logEntries().filter((e) => e.message.endsWith("→ 401")).length, 1, "prima dell'accesso: un solo 401 per apertura");
});
