import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeHistory, pullAll, SESSIONS_LIMIT } from "../../static/js/archive.js";

const day = (i) => new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10);
const session = (i) => ({ id: `s${i}`, date: day(i), created_at: `${day(i)}T10:00:00Z` });
// finestra piena: le SESSIONS_LIMIT più recenti di 300 sedute, dalla più nuova
const all = Array.from({ length: 300 }, (_, i) => session(i)).reverse();
const window = all.slice(0, SESSIONS_LIMIT);

test("una finestra non piena è già tutto lo storico", () => {
  assert.deepEqual(mergeHistory(window.slice(0, 10), all), window.slice(0, 10));
});

test("la finestra piena si completa con le sedute più vecchie dell'archivio, senza doppioni", () => {
  const merged = mergeHistory(window, [...all].reverse());
  assert.equal(merged.length, 300);
  assert.deepEqual(merged.map((s) => s.id), all.map((s) => s.id));
});

test("una seduta nuova nella finestra (non ancora nell'archivio) resta, e le recenti dell'archivio non tornano", () => {
  const fresh = { id: "nuova", date: day(400), created_at: null };
  const merged = mergeHistory([fresh, ...window.slice(0, -1)], all);
  assert.equal(merged[0].id, "nuova");
  assert.equal(new Set(merged.map((s) => s.id)).size, merged.length);
  assert.equal(merged.length, 301);
});

test("pullAll legge le pagine fino all'ultima corta", async () => {
  const pages = [];
  const got = await pullAll(async (offset, limit) => (pages.push(offset), all.slice(offset, offset + limit)));
  assert.equal(got.length, 300);
  assert.deepEqual(pages, [0]);
});

test("pullAll si ferma se il server ignora offset e ripete la prima pagina", async () => {
  const big = Array.from({ length: 500 }, (_, i) => session(i));
  let calls = 0;
  const got = await pullAll(async () => (calls++, big));
  assert.equal(got.length, 500);
  assert.equal(calls, 2);
});

// ---- adattatore SQLite (plugin finto sopra node:sqlite) ----
import { fakeBrowser, fakeSqlite } from "./helpers.mjs";

async function setup() {
  fakeBrowser();
  const fake = await fakeSqlite();
  globalThis.Capacitor = { Plugins: { CapacitorSQLite: fake.plugin } };
  const mod = await import(`../../static/js/archive.js?${Math.random()}`);
  return { ...mod, fake, count: () => fake.raw("fitweek").prepare("SELECT COUNT(*) AS n FROM session").get().n };
}
const pages = (list) => async (offset, limit) => list.slice(offset, offset + limit);

test("archivio: storico completo una volta al giorno, poi la finestra unita alle sedute più vecchie", async () => {
  const a = await setup();
  assert.equal(await a.refreshArchive(window, pages(all), 1000), 300);
  assert.equal(await a.refreshArchive(window, pages(all), 2000), null, "non lo riscarica nello stesso giorno");
  assert.equal(a.count(), 300);
  const merged = await a.withArchive(window);
  assert.deepEqual(merged.map((s) => s.id), all.map((s) => s.id));
  const versions = a.fake.raw("fitweek").prepare("SELECT version FROM schema_version").all().map((r) => r.version);
  assert.deepEqual(versions, [1, 2, 3]);
});

test("archivio: una seduta eliminata sul server dentro la finestra sparisce, le vecchie restano", async () => {
  const a = await setup();
  await a.refreshArchive(window, pages(all), 1000);
  const fresh = window.filter((s) => s.id !== window[5].id).concat(all[SESSIONS_LIMIT]); // il server ne dà un'altra in fondo
  await a.saveWindow(fresh);
  assert.equal(a.count(), 299);
  const merged = await a.withArchive(fresh);
  assert.ok(!merged.some((s) => s.id === window[5].id));
  assert.equal(merged.length, 299);
});

test("archivio: una scrittura che fallisce annulla tutta la transazione e l'app riceve la finestra", async () => {
  const a = await setup();
  await a.refreshArchive(window, pages(all), 1000);
  a.fake.failOn(/INSERT OR REPLACE INTO session/);
  await a.saveWindow(window.slice(0, 10));
  assert.equal(a.count(), 300, "il DELETE della finestra corta è stato annullato");
  assert.equal((await a.withArchive(window)).length, 300);
});

test("archivio: l'uscita lo svuota, e senza plugin tutto restituisce la finestra", async () => {
  const a = await setup();
  await a.refreshArchive(window, pages(all), 1000);
  await a.clearArchive();
  assert.equal(a.count(), 0);
  globalThis.Capacitor = undefined;
  const b = await import(`../../static/js/archive.js?${Math.random()}`);
  assert.equal(await b.withArchive(window), window);
  assert.equal(await b.refreshArchive(window, () => assert.fail("nessuna richiesta nel browser")), null);
});
