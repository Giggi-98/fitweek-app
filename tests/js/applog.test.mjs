// Diario dell'app (static/js/applog.js, D-067; dettagli D-117 in applog-detail.test.mjs): voci uguali contate, limite sul dispositivo, invio che segna le voci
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

test("voci uguali di fila si contano in una; il dispositivo ne tiene al massimo 1000", () => {
  log("warn", "api", "GET /api/v1/today → rete");
  log("warn", "api", "GET /api/v1/today → rete");
  assert.equal(logEntries().at(-1).count, 2);
  for (let i = 0; i < 1200; i++) log("info", "test", `voce ${i}`);
  assert.equal(logEntries().length, 1000);
  assert.equal(logEntries().at(-1).message, "voce 1199");
});

test("invio: voci segnate come inviate, versione e piattaforma nel lotto, mai il campo interno `sent`", async () => {
  setLogVersion("1.25.9"); // fa già il primo invio, al massimo 500 voci: le altre al giro dopo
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

test("diagnostica da copiare: versioni, stato dei dati, ultimi eventi; niente dettagli né credenziali nell'indirizzo (§13)", async () => {
  const { diagnosticText } = await import("../../static/js/applog.js");
  const list = [
    { at: "2026-12-09T10:00:00Z", level: "error", source: "js", message: "TypeError: x", detail: "at f (main.js:1)\nsegreto", count: 3 },
    { at: "2026-12-09T10:01:00Z", level: "info", source: "app", message: "Avvio app 1.26.12", detail: "Mozilla/5.0 …" },
  ];
  const text = diagnosticText({ version: "1.26.12", platform: "app", server: "http://user:pw@192.168.1.2:8088", serverVersion: "1.26.12", pending: 2, rejected: 0, at: "T" }, list, 1);
  assert.match(text, /^Adnixus 1\.26\.12 · app\nServer: http:\/\/192\.168\.1\.2:8088 · 1\.26\.12\nModifiche in attesa: 2 · rifiutate: 0/);
  assert.match(text, /Ultimi eventi \(1\):\n2026-12-09T10:01:00Z info app Avvio app 1\.26\.12$/);
  assert.doesNotMatch(text, /pw@|segreto|Mozilla|TypeError/);
  assert.match(diagnosticText({}, list), /TypeError: x ×3/);
});
