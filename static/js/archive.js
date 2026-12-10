// Archivio delle sedute sul telefono (F2.1, D-097): SQLite nativo (@capacitor-community/sqlite, D-096) con lo
// storico completo. L'app scarica dal server, e tiene nella copia locale, solo le ultime SESSIONS_LIMIT sedute;
// quelle più vecchie arrivano da qui, così record, progressi e calendario non perdono gli anni passati.
// Solo app autonoma: nel browser il plugin non c'è e tutte le funzioni restituiscono la finestra così com'è.
// Il server resta quello che fa fede: l'archivio è riscritto dalle sue risposte, mai dalle modifiche locali.
import { log } from "./applog.js";

export const SESSIONS_LIMIT = 200; // come SESSIONS_PATH in store.js
const PAGE = 500; // massimo di GET /api/v1/workout-sessions
const FULL_PULL_MS = 24 * 3600 * 1000;
const DB = "fitweek";
// Migrazioni in coda, mai modificate: la posizione è la versione (1 = la prima).
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY, date TEXT NOT NULL, created_at TEXT, json TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS idx_session_date ON session(date);
   CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);`,
  // 2: i dati dell'uso senza server (D-100), separati dalla copia dello storico del server qui sopra
  `CREATE TABLE IF NOT EXISTS local_doc (key TEXT PRIMARY KEY, json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS local_session (id TEXT PRIMARY KEY, date TEXT NOT NULL, json TEXT NOT NULL);`,
  // 3: le scritture in attesa (D-103): una per chiave, con l'orario della modifica; sopravvivono all'arresto del processo
  `CREATE TABLE IF NOT EXISTS outbox (key TEXT PRIMARY KEY, at TEXT NOT NULL, json TEXT NOT NULL);`,
];

// ---- regole pure --------------------------------------------------------------------------------

const newestFirst = (a, b) => b.date.localeCompare(a.date) || String(b.created_at || "").localeCompare(String(a.created_at || ""));

/** Storico da mostrare: la finestra recente (dal server o dalla copia locale, con le sedute appena create) più le
 *  sedute dell'archivio più vecchie della finestra. Una finestra non piena è già tutto lo storico. */
export function mergeHistory(window, archived) {
  if (window.length < SESSIONS_LIMIT || !archived.length) return window;
  const ids = new Set(window.map((s) => s.id));
  const oldest = window.reduce((min, s) => (s.date < min ? s.date : min), window[0].date);
  const older = archived.filter((s) => !ids.has(s.id) && s.date <= oldest).sort(newestFirst);
  return [...window, ...older];
}

/** Pagine dello storico completo: si ferma all'ultima pagina corta o a una pagina senza sedute nuove (un server
 *  che non conosce `offset` risponde sempre la prima). */
export async function pullAll(fetchPage) {
  const all = new Map();
  for (let offset = 0; ; offset += PAGE) {
    const items = await fetchPage(offset, PAGE);
    const before = all.size;
    for (const s of items) all.set(s.id, s);
    if (items.length < PAGE || all.size === before) return [...all.values()];
  }
}

// ---- SQLite ---------------------------------------------------------------------------------------

const sql = () => globalThis.Capacitor?.Plugins?.CapacitorSQLite || null;
let opening = null;
let chain = Promise.resolve(); // una operazione alla volta: le transazioni del plugin non si annidano

/** Apre il database e applica le migrazioni mancanti, ognuna nella sua transazione. */
async function open(db) {
  try {
    await db.createConnection({ database: DB, version: 1, encrypted: false, mode: "no-encryption", readonly: false });
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
  await db.open({ database: DB, readonly: false });
  await db.execute({ database: DB, statements: "CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY);", transaction: false });
  const rows = (await db.query({ database: DB, statement: "SELECT MAX(version) AS v FROM schema_version", values: [] })).values || [];
  for (let v = (rows[0]?.v || 0) + 1; v <= MIGRATIONS.length; v++) {
    await tx(db, async () => {
      await db.execute({ database: DB, statements: MIGRATIONS[v - 1], transaction: false });
      await run(db, "INSERT INTO schema_version (version) VALUES (?)", [v]);
    });
  }
  const n = (await db.query({ database: DB, statement: "SELECT COUNT(*) AS n FROM session", values: [] })).values?.[0]?.n;
  log("info", "archive", `Archivio sul telefono aperto: schema ${MIGRATIONS.length}, ${n} sedute`);
  return db;
}

const run = (db, statement, values) => db.run({ database: DB, statement, values, transaction: false });

async function tx(db, fn) {
  await db.beginTransaction({ database: DB });
  try {
    await fn();
    await db.commitTransaction({ database: DB });
  } catch (e) {
    await db.rollbackTransaction({ database: DB });
    throw e;
  }
}

/** Esegue fn(db) in coda alle altre; l'errore è annotato nel diario e poi rilanciato. */
function queued(what, plugin, fn) {
  const job = chain.then(async () => {
    opening ||= open(plugin).catch((e) => ((opening = null), Promise.reject(e)));
    return fn(await opening);
  });
  chain = job.catch(() => {});
  return job.catch((e) => {
    log("error", "archive", `${what}: ${e.message || e}`);
    throw e;
  });
}

/** Come `queued`, ma senza plugin o con un errore restituisce `fallback`: l'archivio è solo una copia del server. */
function withDb(what, fn, fallback) {
  const plugin = sql();
  return plugin ? queued(what, plugin, fn).catch(() => fallback) : Promise.resolve(fallback);
}

async function insertAll(db, items) {
  for (const s of items) await run(db, "INSERT OR REPLACE INTO session (id, date, created_at, json) VALUES (?, ?, ?, ?)", [s.id, s.date, s.created_at || null, JSON.stringify(s)]);
}

/** Sedute dell'archivio più vecchie della finestra, unite alla finestra. */
export const withArchive = (window) =>
  window.length < SESSIONS_LIMIT
    ? Promise.resolve(window)
    : withDb("Lettura dell'archivio", async (db) => {
        const oldest = window.reduce((min, s) => (s.date < min ? s.date : min), window[0].date);
        const rows = (await db.query({ database: DB, statement: "SELECT json FROM session WHERE date <= ? ORDER BY date DESC", values: [oldest] })).values || [];
        return mergeHistory(window, rows.map((r) => JSON.parse(r.json)));
      }, window);

/** Risposta fresca del server: sostituisce nell'archivio il tratto di storico che copre. Una finestra non piena è
 *  tutto lo storico: l'archivio diventa quella. */
export const saveWindow = (window) =>
  withDb("Salvataggio dell'archivio", (db) =>
    tx(db, async () => {
      if (window.length < SESSIONS_LIMIT) await run(db, "DELETE FROM session", []);
      else {
        const oldest = window.reduce((min, s) => (s.date < min ? s.date : min), window[0].date);
        await run(db, "DELETE FROM session WHERE date > ?", [oldest]); // eliminate sul server dentro la finestra
      }
      await insertAll(db, window);
    }), null);

/** Al massimo una volta al giorno, con la finestra piena: riscarica tutto lo storico e lo sostituisce.
 *  @returns il numero di sedute archiviate, o null se non serviva o non è riuscito */
export const refreshArchive = (window, fetchPage, now = Date.now()) =>
  window.length < SESSIONS_LIMIT
    ? Promise.resolve(null)
    : withDb("Storico completo", async (db) => {
        const last = (await db.query({ database: DB, statement: "SELECT value FROM meta WHERE key = 'fullPull'", values: [] })).values?.[0]?.value;
        if (last && now - Number(last) < FULL_PULL_MS) return null;
        const all = await pullAll(fetchPage);
        await tx(db, async () => {
          await run(db, "DELETE FROM session", []);
          await insertAll(db, all);
          await run(db, "INSERT OR REPLACE INTO meta (key, value) VALUES ('fullPull', ?)", [String(now)]);
        });
        log("info", "archive", `Storico completo sul telefono: ${all.length} sedute`);
        return all.length;
      }, null);

/** Uscita: l'archivio è dell'account, non del telefono. */
export const clearArchive = () =>
  withDb("Pulizia dell'archivio", (db) => tx(db, async () => {
    await run(db, "DELETE FROM session", []);
    await run(db, "DELETE FROM meta", []);
  }), null);

// ---- uso senza server (D-100) ---------------------------------------------------------------------
// Qui i dati non sono una copia: sono gli unici. Un salvataggio fallito è quindi un errore che arriva all'app (la
// scrittura resta nella coda e viene ritentata), mai un valore di ripiego. Senza il plugin (pagine aperte nel browser
// per le prove) i dati stanno in localStorage.
const LOCAL_KEY = "fitweek.localdb.v1";
const query = async (db, statement) => (await db.query({ database: DB, statement, values: [] })).values || [];

/** I dati dell'uso senza server, o null se non ce ne sono ancora. */
export function loadLocal() {
  const plugin = sql();
  if (!plugin) {
    const raw = globalThis.localStorage?.getItem(LOCAL_KEY);
    return Promise.resolve(raw ? JSON.parse(raw) : null);
  }
  return queued("Lettura dei dati del telefono", plugin, async (db) => {
    const docs = Object.fromEntries((await query(db, "SELECT key, json FROM local_doc")).map((r) => [r.key, JSON.parse(r.json)]));
    if (!docs.state) return null;
    const sessions = (await query(db, "SELECT json FROM local_session")).map((r) => JSON.parse(r.json));
    log("info", "archive", `Dati del telefono aperti: ${sessions.length} sedute`);
    return { version: docs.state.version, state: docs.state.data, daily: docs.daily || {}, sessions };
  });
}

/** Salva ciò che una richiesta ha cambiato: `saved` = {state, daily, sessions: [id] | "all"}, in una transazione. */
export function saveLocal(local, saved) {
  const plugin = sql();
  if (!plugin) {
    globalThis.localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
    return Promise.resolve();
  }
  return queued("Salvataggio dei dati del telefono", plugin, (db) => tx(db, async () => {
    const doc = (key, value) => run(db, "INSERT OR REPLACE INTO local_doc (key, json) VALUES (?, ?)", [key, JSON.stringify(value)]);
    if (saved.state) await doc("state", { version: local.version, data: local.state });
    if (saved.daily) await doc("daily", local.daily);
    if (saved.sessions === "all") await run(db, "DELETE FROM local_session", []);
    const ids = saved.sessions === "all" ? local.sessions.map((s) => s.id) : saved.sessions || [];
    for (const s of local.sessions.filter((x) => ids.includes(x.id))) {
      await run(db, "INSERT OR REPLACE INTO local_session (id, date, json) VALUES (?, ?, ?)", [s.id, s.date, JSON.stringify(s)]);
    }
  }));
}

// ---- scritture in attesa (D-103) ------------------------------------------------------------------
// La coda (workout/queue.js) le tiene anche in localStorage, che la WebView scrive su disco in ritardo: qui ogni
// operazione è confermata da un commit SQLite prima di dirla salvata. Senza il plugin (browser) non c'è nulla da
// fare: `hasDurableOutbox()` è falso e vale solo localStorage.
export const hasDurableOutbox = () => Boolean(sql());

/** Operazioni salvate, dalla più vecchia. */
export const outboxLoad = () =>
  queued("Lettura delle modifiche in attesa", sql(), async (db) => (await query(db, "SELECT json FROM outbox ORDER BY rowid")).map((r) => JSON.parse(r.json)));

/** Salva (o sostituisce, stessa chiave) un'operazione; si risolve solo a commit avvenuto. */
export const outboxPut = (op) =>
  queued("Salvataggio di una modifica", sql(), (db) => tx(db, () => run(db, "INSERT OR REPLACE INTO outbox (key, at, json) VALUES (?, ?, ?)", [op.key, op.at, JSON.stringify(op)])));

/** Toglie l'operazione arrivata a destinazione, solo se è ancora quella (stessa chiave e stesso orario): una
 *  modifica più recente con la stessa chiave resta. */
export const outboxDrop = (op) =>
  queued("Pulizia di una modifica inviata", sql(), (db) => run(db, "DELETE FROM outbox WHERE key = ? AND at = ?", [op.key, op.at]));

export const outboxClear = () => queued("Pulizia delle modifiche in attesa", sql(), (db) => run(db, "DELETE FROM outbox", []));

// ---- piccoli documenti del telefono (D-104): es. la bozza del primo avvio ---------------------------
export const metaGet = (key) =>
  queued("Lettura dal telefono", sql(), async (db) => {
    const value = (await db.query({ database: DB, statement: "SELECT value FROM meta WHERE key = ?", values: [key] })).values?.[0]?.value;
    return value == null ? null : JSON.parse(value);
  });
export const metaPut = (key, value) =>
  queued("Salvataggio sul telefono", sql(), (db) => tx(db, () => run(db, "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [key, JSON.stringify(value)])));
