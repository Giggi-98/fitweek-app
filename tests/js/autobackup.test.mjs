// Copia automatica del backup senza server (static/js/autobackup.js): quando serve, cosa scrive, cosa ricorda.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const { AUTO_BACKUP_KEY, AUTO_BACKUP_KEEP, autoBackupDue, lastAutoBackup, runAutoBackup } = await import("../../static/js/autobackup.js");

const now = new Date("2026-12-18T10:00:00Z");
const file = { format: "fitweek-backup-v5", workout_sessions: [{ id: "s1" }] };
const request = async (path) => (assert.equal(path, "/api/backup"), file);
const plugin = (answer = { saved: true }) => {
  const calls = [];
  return { calls, autoSave: async (args) => (calls.push(args), answer) };
};

test("serve una copia senza copie precedenti o dopo 7 giorni, non prima", () => {
  assert.equal(autoBackupDue(null, now), true);
  assert.equal(autoBackupDue({ failedAt: "2026-12-17T10:00:00Z" }, now), true);
  assert.equal(autoBackupDue({ failedAt: "2026-12-18T08:00:00Z" }, now), false); // fallito oggi: si riprova domani
  assert.equal(autoBackupDue({ at: "2026-12-12T10:00:00Z" }, now), false);
  assert.equal(autoBackupDue({ at: "2026-12-11T10:00:00Z" }, now), true);
});

test("scrive il backup completo, tiene le ultime copie e ricorda la data; la settimana dopo non riscrive", async () => {
  localStorage.removeItem(AUTO_BACKUP_KEY);
  const p = plugin();
  assert.equal(await runAutoBackup({ request, plugin: p, now }), true);
  assert.deepEqual(p.calls, [{ name: "adnixus-backup-20261218.json", text: JSON.stringify(file), keep: AUTO_BACKUP_KEEP }]);
  assert.deepEqual(lastAutoBackup(), { at: now.toISOString(), name: "adnixus-backup-20261218.json" });
  assert.equal(await runAutoBackup({ request, plugin: p, now: new Date("2026-12-20T10:00:00Z") }), false);
  assert.equal(p.calls.length, 1);
});

test("un tentativo non riuscito tiene la data dell'ultima copia buona e riprova il giorno dopo", async () => {
  localStorage.setItem(AUTO_BACKUP_KEY, JSON.stringify({ at: "2026-12-01T10:00:00Z", name: "adnixus-backup-20261201.json" }));
  assert.equal(await runAutoBackup({ request, plugin: plugin({ saved: false, reason: "Android troppo vecchio" }), now }), false);
  assert.deepEqual(lastAutoBackup(), { at: "2026-12-01T10:00:00Z", name: "adnixus-backup-20261201.json", failedAt: now.toISOString(), error: "Android troppo vecchio" });
  assert.equal(await runAutoBackup({ request, plugin: plugin(), now }), false); // stesso giorno: niente
  const later = new Date("2026-12-19T10:00:00Z");
  const broken = async () => { throw new Error("archivio illeggibile"); };
  assert.equal(await runAutoBackup({ request: broken, plugin: plugin(), now: later }), false);
  assert.equal(lastAutoBackup().error, "archivio illeggibile");
  assert.equal(await runAutoBackup({ request, plugin: plugin(), now: new Date("2026-12-20T10:00:00Z") }), true);
  assert.equal(lastAutoBackup().error, undefined);
});

test("senza il plugin (webapp, APK vecchio) non fa nulla", async () => {
  localStorage.removeItem(AUTO_BACKUP_KEY);
  assert.equal(await runAutoBackup({ request, plugin: {}, now }), false);
  assert.equal(lastAutoBackup(), null);
});
