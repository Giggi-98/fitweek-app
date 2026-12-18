// App pubblica (P3.21, D-115): aggiornamenti dalle release di GitHub (static/js/update.js).
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
globalThis.FITWEEK_APP = { server: "", public: true };
globalThis.location = { origin: "http://localhost" };
const SHA = "c".repeat(64);
const release = (tag, extra = {}) => ({
  tag_name: tag, draft: false, prerelease: false,
  assets: [{ name: `adnixus-${tag.slice(9)}.apk`, size: 10_500_000, digest: `sha256:${SHA}`, browser_download_url: `https://github.com/Giggi-98/fitweek-app/releases/download/${tag}/adnixus-${tag.slice(9)}.apk` }],
  ...extra,
});
const gh = { calls: 0, status: 200, body: release("adnixus-v1.38.0") };
globalThis.fetch = async (url) => {
  assert.equal(String(url), "https://api.github.com/repos/Giggi-98/fitweek-app/releases/latest");
  gh.calls++;
  return { ok: gh.status === 200, status: gh.status, json: async () => gh.body };
};
const installs = [];
globalThis.Capacitor = {
  isNativePlatform: () => true,
  Plugins: { App: { getInfo: async () => ({ id: "app.adnixus", version: "1.37.0", build: "13700" }) }, AppUpdate: { install: async (a) => (installs.push(a), { started: true }) } },
};
const { pickGithubUpdate, checkForUpdate, installUpdate, setGithubChecks } = await import("../../static/js/update.js");
const installed = { id: "app.adnixus", build: "13700" };

test("release più recente con il file e la sua impronta → aggiornamento da GitHub", () => {
  const up = pickGithubUpdate(installed, release("adnixus-v1.38.0"));
  assert.deepEqual(up, { version: "1.38.0", version_code: 13800, size: 10_500_000, sha256: SHA, url: "https://github.com/Giggi-98/fitweek-app/releases/download/adnixus-v1.38.0/adnixus-1.38.0.apk", channel: "public" });
});

test("niente aggiornamento: stessa versione, bozza, pre-release, tag diverso, senza impronta, file fuori da github.com", () => {
  assert.equal(pickGithubUpdate(installed, release("adnixus-v1.37.0")), null);
  assert.equal(pickGithubUpdate(installed, release("adnixus-v1.38.0", { draft: true })), null);
  assert.equal(pickGithubUpdate(installed, release("adnixus-v1.38.0", { prerelease: true })), null);
  assert.equal(pickGithubUpdate(installed, release("v1.38.0")), null);
  const noDigest = release("adnixus-v1.38.0"); delete noDigest.assets[0].digest;
  assert.equal(pickGithubUpdate(installed, noDigest), null);
  const elsewhere = release("adnixus-v1.38.0"); elsewhere.assets[0].browser_download_url = "https://example.com/adnixus.apk";
  assert.equal(pickGithubUpdate(installed, elsewhere), null);
});

test("al massimo una volta al giorno, salvo richiesta dell'utente; installa dal file della release senza credenziali", async () => {
  const up = await checkForUpdate({ force: true });
  assert.equal(up.version, "1.38.0");
  assert.equal(gh.calls, 1);
  assert.equal((await checkForUpdate({ force: true })).version, "1.38.0"); // risposta ricordata, nessuna chiamata
  assert.equal(gh.calls, 1);
  await checkForUpdate({ user: true });
  assert.equal(gh.calls, 2);
  assert.equal(await installUpdate(), true);
  assert.deepEqual(installs.at(-1), { url: up.url, authorization: "", sha256: SHA });
});

test("spento dall'utente: nessuna chiamata automatica; nessuna release (404): nessun aggiornamento", async () => {
  setGithubChecks(false);
  assert.equal(await checkForUpdate({ force: true }), null);
  assert.equal(gh.calls, 2);
  gh.status = 404;
  assert.equal(await checkForUpdate({ user: true }), null);
  assert.equal(gh.calls, 3);
});
