// Aggiornamento in background dell'app autonoma (D-066): update.js passa al lavoro nativo gli indirizzi del server,
// chiede lo scaricamento quando vede una versione nuova, e legge/installa l'APK già pronto.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const SERVER = "http://192.168.1.10:8088";
globalThis.FITWEEK_APP = { server: SERVER }; // app autonoma: pagine nell'APK, token Bearer
globalThis.location = { origin: "https://localhost" };
localStorage.setItem("fitweek.token.v1", JSON.stringify("tok"));
const next = { version: "1.25.8", version_code: 12508, size: 5100000, sha256: "b".repeat(64), app_id: "app.fitweek.personal.next" };
const server = { info: { available: false, next } };
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => server.info });
const calls = [];
const native = { ready: {}, installFails: null };
const updater = {
  schedule: async (args) => void calls.push(["schedule", args]),
  downloadSoon: async () => void calls.push(["downloadSoon"]),
  ready: async () => native.ready,
  installReady: async () => {
    if (native.installFails) throw new Error(native.installFails);
    calls.push(["installReady"]);
  },
};
globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { App: { getInfo: async () => ({ id: "app.fitweek.personal.next", version: "1.25.7", build: "12507" }) }, AppUpdate: updater } };

const { checkForUpdate, installReady, readyUpdate, updateStatus } = await import("../../static/js/update.js");
const named = (name) => calls.filter((c) => c[0] === name);

test("versione nuova vista con l'app aperta: indirizzi del server al lavoro in background (una volta) e scaricamento chiesto", async () => {
  await checkForUpdate();
  await checkForUpdate();
  assert.deepEqual(named("schedule"), [["schedule", { infoUrl: `${SERVER}/api/v1/app/android`, downloadUrl: `${SERVER}/api/v1/app/android/download?channel=next` }]]);
  assert.equal(named("downloadSoon").length, 2);
});

test("nessuna versione nuova: nessuno scaricamento chiesto", async () => {
  server.info = { available: false, next: { ...next, version_code: 12507 } };
  const before = named("downloadSoon").length;
  assert.equal(await checkForUpdate(), null);
  assert.equal(named("downloadSoon").length, before);
  server.info = { available: false, next };
});

test("APK pronto: si legge dal plugin e si installa; senza, niente", async () => {
  assert.equal(await readyUpdate(), null);
  native.ready = { version: "1.25.8", version_code: 12508 };
  assert.deepEqual(await readyUpdate(), { version: "1.25.8", version_code: 12508 });
  assert.equal(await installReady(), true);
  assert.equal(named("installReady").length, 1);
  native.installFails = "Nessun aggiornamento pronto";
  assert.equal(await installReady(), false);
  assert.match(updateStatus.error, /pronto/);
});
