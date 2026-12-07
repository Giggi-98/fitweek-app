// Prova di storage (fase F0): @capacitor-community/sqlite 6.0.2 su Capacitor 6.2.3.
// Usa il plugin nativo dal bridge (window.Capacitor.Plugins), senza bundler né CDN.
// Il registro resta in localStorage, così i risultati sopravvivono alla chiusura forzata dell'app.

const DB = "fitweek_probe";
const RESTORE_DB = "fitweek_probe_restore";
const TABLES = { workout_session: "id", set_entry: "id", schema_version: "version" };
const LOG_KEY = "probe.log";
const LOG_MAX = 400;
const BULK_SESSIONS = 50;
const BULK_PER_SESSION = 1000;
const BATCH = 1000;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS workout_session (id TEXT PRIMARY KEY, started_at TEXT, local_date TEXT);
CREATE TABLE IF NOT EXISTS set_entry (id TEXT PRIMARY KEY, session_id TEXT, occurrence_id TEXT,
  position INT, reps INT, load_kg REAL, kind TEXT);`;

const SQL = window.Capacitor?.Plugins?.CapacitorSQLite;
const opened = new Set();
let lastExport = null;
let busy = false;

// ---- registro ------------------------------------------------------------------------------

const logEl = document.getElementById("log");

function readLog() {
  try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; }
}

function log(line) {
  const lines = readLog();
  lines.push(`${new Date().toISOString().slice(11, 23)} ${line}`);
  const kept = lines.slice(-LOG_MAX);
  localStorage.setItem(LOG_KEY, JSON.stringify(kept));
  logEl.textContent = kept.slice().reverse().join("\n");
}

const verdict = (ok) => (ok ? "PASS" : "FAIL");
const ms = (t0) => `${Math.round(performance.now() - t0)} ms`;

// ---- accesso al plugin ---------------------------------------------------------------------

async function openDb(name) {
  if (opened.has(name)) return;
  try {
    await SQL.createConnection({ database: name, version: 1, encrypted: false, mode: "no-encryption", readonly: false });
  } catch (e) {
    if (!/already exists/i.test(e.message)) throw e;
  }
  await SQL.open({ database: name, readonly: false });
  opened.add(name);
}

async function q(db, statement, values = []) {
  const res = await SQL.query({ database: db, statement, values, readonly: false });
  return res.values || [];
}

const exec = (db, statements) => SQL.execute({ database: db, statements, transaction: false, readonly: false });
const run = (db, statement, values) => SQL.run({ database: db, statement, values, transaction: false, readonly: false });
const execSet = (db, set, transaction = false) => SQL.executeSet({ database: db, set, transaction, readonly: false });

// Transazione esplicita: tutto quello che fa fn() viene confermato insieme o annullato insieme.
async function tx(db, fn) {
  await SQL.beginTransaction({ database: db });
  try {
    const out = await fn();
    await SQL.commitTransaction({ database: db });
    return out;
  } catch (e) {
    await SQL.rollbackTransaction({ database: db });
    throw e;
  }
}

async function ensureSchema() {
  await openDb(DB);
  await exec(DB, SCHEMA_V1);
}

async function count(db, table) {
  const [row] = await q(db, `SELECT COUNT(*) AS n FROM ${table}`);
  return row.n;
}

async function tableExists(db, table) {
  const rows = await q(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]);
  return rows.length === 1;
}

async function counts(db) {
  return `sessioni=${await count(db, "workout_session")} serie=${await count(db, "set_entry")}`;
}

const setRow = (id, sessionId, position, reps, load) =>
  [id, sessionId, `occ-${position}`, position, reps, load, "normal"];
const INSERT_SET = "INSERT INTO set_entry (id, session_id, occurrence_id, position, reps, load_kg, kind) VALUES (?, ?, ?, ?, ?, ?, ?)";

// ---- passi della prova ---------------------------------------------------------------------

const steps = {
  // 1. Una seduta e 5 serie in UNA transazione, poi rilettura.
  async write() {
    await ensureSchema();
    const stamp = Date.now();
    const sessionId = `S-${stamp}`;
    const now = new Date();
    await tx(DB, async () => {
      await run(DB, "INSERT INTO workout_session (id, started_at, local_date) VALUES (?, ?, ?)",
        [sessionId, now.toISOString(), now.toISOString().slice(0, 10)]);
      const set = [1, 2, 3, 4, 5].map((p) => ({
        statement: INSERT_SET, values: setRow(`${sessionId}-${p}`, sessionId, p, 8 + p, 40 + p * 2.5),
      }));
      await execSet(DB, set);
    });
    const mine = (await q(DB, "SELECT id FROM set_entry WHERE session_id = ?", [sessionId])).length;
    log(`Scrivi: seduta ${sessionId} con ${mine} serie; totale ${await counts(DB)} -> ${verdict(mine === 5)}`);
  },

  // 2. Transazione con violazione della chiave primaria: niente deve restare.
  async failedTx() {
    await ensureSchema();
    const before = await count(DB, "set_entry");
    const id = `F-${Date.now()}`;
    let thrown = "";
    try {
      await tx(DB, async () => {
        await run(DB, INSERT_SET, setRow(`${id}-1`, id, 1, 10, 50));
        await run(DB, INSERT_SET, setRow(`${id}-2`, id, 2, 10, 50));
        await run(DB, INSERT_SET, setRow(`${id}-1`, id, 3, 10, 50)); // stessa chiave della prima
      });
    } catch (e) {
      thrown = e.message;
    }
    const afterA = await count(DB, "set_entry");
    const okA = Boolean(thrown) && afterA === before;
    log(`Transazione fallita (begin/commit): prima=${before} dopo=${afterA} errore="${thrown.slice(0, 120)}" -> ${verdict(okA)}`);

    // Variante: executeSet con transaction=true, che il plugin apre e annulla da solo.
    let thrownB = "";
    try {
      await execSet(DB, [
        { statement: INSERT_SET, values: setRow(`${id}-b1`, id, 1, 10, 50) },
        { statement: INSERT_SET, values: setRow(`${id}-b2`, id, 2, 10, 50) },
        { statement: INSERT_SET, values: setRow(`${id}-b1`, id, 3, 10, 50) },
      ], true);
    } catch (e) {
      thrownB = e.message;
    }
    const afterB = await count(DB, "set_entry");
    const active = (await SQL.isTransactionActive({ database: DB })).result;
    const okB = Boolean(thrownB) && afterB === before && !active;
    log(`Transazione fallita (executeSet): dopo=${afterB} transazione attiva=${active} errore="${thrownB.slice(0, 120)}" -> ${verdict(okB)}`);
  },

  // 3. Da usare dopo la chiusura forzata: riapre e mostra cosa c'è.
  async read() {
    await ensureSchema();
    log(`Leggi: ${await counts(DB)}`);
    const sessions = await q(DB, "SELECT * FROM workout_session ORDER BY started_at DESC LIMIT 5");
    sessions.forEach((s) => log(`  seduta ${JSON.stringify(s)}`));
    const sets = await q(DB, "SELECT * FROM set_entry WHERE session_id NOT LIKE 'BULK-%' ORDER BY id DESC LIMIT 10");
    sets.forEach((s) => log(`  serie ${JSON.stringify(s)}`));
    if (await tableExists(DB, "schema_version")) {
      log(`  schema_version ${JSON.stringify(await q(DB, "SELECT * FROM schema_version ORDER BY version"))}`);
    }
  },

  // 4. Migrazione additiva e idempotente, eseguita due volte.
  async migrate() {
    await ensureSchema();
    const first = await migrateV2();
    const second = await migrateV2();
    const cols = await q(DB, "SELECT name FROM pragma_table_info('set_entry') WHERE name = 'rir'");
    const versions = await q(DB, "SELECT version FROM schema_version ORDER BY version");
    const ok = cols.length === 1 && !second && versions.map((v) => v.version).join(",") === "1,2";
    log(`Migra a v2: prima esecuzione=${first ? "applicata" : "già fatta"}, seconda=${second ? "applicata" : "nessun cambio"}, colonne rir=${cols.length}, versioni=${JSON.stringify(versions)} -> ${verdict(ok)}`);
  },

  // 5. Esportazione: JSON fatto da noi + exportToJson del plugin.
  async exportAll() {
    await ensureSchema();
    let t0 = performance.now();
    lastExport = await dumpDb(DB);
    const json = JSON.stringify(lastExport);
    const bytes = new TextEncoder().encode(json).length;
    const rows = Object.values(lastExport.tables).reduce((n, t) => n + t.length, 0);
    log(`Esporta (JSON nostro): ${rows} righe, ${bytes} byte, ${ms(t0)}`);
    t0 = performance.now();
    try {
      const res = await SQL.exportToJson({ database: DB, jsonexportmode: "full", readonly: false, encrypted: false });
      const pluginBytes = new TextEncoder().encode(JSON.stringify(res.export)).length;
      const tables = (res.export?.tables || []).map((t) => `${t.name}:${t.values?.length ?? 0}`).join(" ");
      log(`Esporta (exportToJson del plugin): ${pluginBytes} byte, tabelle ${tables}, ${ms(t0)}`);
    } catch (e) {
      log(`Esporta (exportToJson del plugin): ERRORE "${e.message}" dopo ${ms(t0)}`);
    }
  },

  // 6. Ripristino in un secondo database e confronto riga per riga.
  async restore() {
    if (!lastExport) await steps.exportAll();
    await openDb(RESTORE_DB);
    const src = lastExport;
    const t0 = performance.now();
    await tx(RESTORE_DB, async () => {
      for (const table of Object.keys(TABLES)) await exec(RESTORE_DB, `DROP TABLE IF EXISTS ${table};`);
      for (const ddl of src.schema) await exec(RESTORE_DB, `${ddl};`);
      for (const [table, rows] of Object.entries(src.tables)) await insertRows(RESTORE_DB, table, rows);
    });
    const restored = await dumpDb(RESTORE_DB);
    const problems = [];
    for (const [table, rows] of Object.entries(src.tables)) {
      const other = restored.tables[table] || [];
      if (other.length !== rows.length) problems.push(`${table}: ${rows.length} contro ${other.length} righe`);
      const bad = rows.findIndex((r, i) => JSON.stringify(r) !== JSON.stringify(other[i]));
      if (bad >= 0) problems.push(`${table} riga ${bad}: ${JSON.stringify(rows[bad])} contro ${JSON.stringify(other[bad])}`);
    }
    log(`Ripristina in ${RESTORE_DB}: ${ms(t0)}, ${problems.length ? problems.join("; ") : "tutte le righe uguali"} -> ${verdict(!problems.length)}`);
  },

  // 7. 50 000 serie a blocchi, ogni blocco in una transazione, poi lettura con indice.
  async bulk() {
    await ensureSchema();
    await exec(DB, "CREATE INDEX IF NOT EXISTS idx_set_entry_session ON set_entry(session_id);");
    const stamp = Date.now();
    const sessionIds = Array.from({ length: BULK_SESSIONS }, (_, i) => `BULK-${stamp}-${i}`);
    await execSet(DB, sessionIds.map((id) => ({
      statement: "INSERT INTO workout_session (id, started_at, local_date) VALUES (?, ?, ?)",
      values: [id, new Date().toISOString(), "2026-01-01"],
    })), true);
    const rows = [];
    sessionIds.forEach((sid) => {
      for (let p = 0; p < BULK_PER_SESSION; p += 1) rows.push(setRow(`${sid}-${p}`, sid, p, 10, 60.5));
    });
    let t0 = performance.now();
    for (let i = 0; i < rows.length; i += BATCH) {
      await execSet(DB, [{ statement: INSERT_SET, values: rows.slice(i, i + BATCH) }], true);
    }
    const insertMs = ms(t0);
    const target = sessionIds[BULK_SESSIONS - 1];
    t0 = performance.now();
    const found = await q(DB, "SELECT * FROM set_entry WHERE session_id = ?", [target]);
    const queryMs = ms(t0);
    let plan = "";
    try {
      plan = (await q(DB, "EXPLAIN QUERY PLAN SELECT * FROM set_entry WHERE session_id = ?", [target]))
        .map((r) => r.detail).join(" | ");
    } catch (e) {
      plan = `non disponibile (${e.message})`;
    }
    log(`Bulk: ${rows.length} serie in blocchi da ${BATCH} -> ${insertMs}; SELECT per session_id: ${found.length} righe in ${queryMs}; piano: ${plan}; totale ${await counts(DB)} -> ${verdict(found.length === BULK_PER_SESSION)}`);
  },

  async reset() {
    for (const name of [DB, RESTORE_DB]) {
      await openDb(name);
      await SQL.deleteDatabase({ database: name, readonly: false });
      await SQL.closeConnection({ database: name, readonly: false });
      opened.delete(name);
    }
    lastExport = null;
    log("Azzera tutto: database eliminati");
  },

  async clearLog() {
    localStorage.removeItem(LOG_KEY);
    logEl.textContent = "";
  },
};

async function migrateV2() {
  return tx(DB, async () => {
    await exec(DB, "CREATE TABLE IF NOT EXISTS schema_version (version INT PRIMARY KEY, applied_at TEXT);");
    await run(DB, "INSERT OR IGNORE INTO schema_version (version, applied_at) VALUES (1, ?)", [new Date().toISOString()]);
    const [{ v }] = await q(DB, "SELECT MAX(version) AS v FROM schema_version");
    if (v >= 2) return false;
    await exec(DB, "ALTER TABLE set_entry ADD COLUMN rir INT;");
    await run(DB, "INSERT INTO schema_version (version, applied_at) VALUES (2, ?)", [new Date().toISOString()]);
    return true;
  });
}

async function dumpDb(db) {
  const names = Object.keys(TABLES);
  const placeholders = names.map(() => "?").join(", ");
  const schema = (await q(db,
    `SELECT sql FROM sqlite_master WHERE tbl_name IN (${placeholders}) AND sql IS NOT NULL
     ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`, names)).map((r) => r.sql);
  const tables = {};
  for (const [table, pk] of Object.entries(TABLES)) {
    if (await tableExists(db, table)) tables[table] = await q(db, `SELECT * FROM ${table} ORDER BY ${pk}`);
  }
  return { database: db, exportedAt: new Date().toISOString(), schema, tables };
}

async function insertRows(db, table, rows) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const statement = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
  for (let i = 0; i < rows.length; i += BATCH) {
    const values = rows.slice(i, i + BATCH).map((r) => cols.map((c) => r[c] ?? null));
    await execSet(db, [{ statement, values }]);
  }
}

// ---- avvio ---------------------------------------------------------------------------------

document.addEventListener("click", async (event) => {
  const name = event.target.closest("[data-step]")?.dataset.step;
  if (!name || busy) return;
  busy = true;
  try {
    await steps[name]();
  } catch (e) {
    log(`${name}: ERRORE "${e.message}"`);
  } finally {
    busy = false;
  }
});

log(`--- avvio processo; piattaforma ${window.Capacitor?.getPlatform?.() ?? "nessuna"}; ${navigator.userAgent}`);
if (!SQL) {
  log("Plugin CapacitorSQLite non trovato: questa pagina funziona solo dentro l'APK.");
} else {
  // Dopo un ricaricamento della WebView le connessioni native possono essere rimaste aperte: le chiude tutte.
  busy = true;
  SQL.checkConnectionsConsistency({ dbNames: [], openModes: [] })
    .catch((e) => log(`checkConnectionsConsistency: ${e.message}`))
    .finally(() => { busy = false; });
}
