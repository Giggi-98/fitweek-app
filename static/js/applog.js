// Diario dell'app (1.25.9, D-067; dettagliato dalla 1.40.0, D-117): errori, eccezioni, eventi, cosa fa l'utente
// (viste, finestre, sedute, serie con i valori, programma, preferenze), console, tempi lenti e log nativi di Android.
// Tenuto sul dispositivo e mandato solo al server a cui l'app è collegata, che lo conserva per la diagnosi
// (`scripts/app-logs.sh`); senza server resta sul telefono. Mai token, password o segreti (`scrub`). L'invio non
// registra i propri errori (niente giri): le voci restano sul dispositivo e ripartono al prossimo tentativo.
import { clientId, net, request } from "./api.js";
import { localOnly, standalone, token } from "./platform.js";
import { tapLabel } from "./logdescribe.js";
import { storage } from "./util.js";

const KEY = "fitweek.applog.v1";
const MAX_ENTRIES = 1000; // sul dispositivo: le più vecchie escono
const BATCH = 500; // come ClientLogBatch in app/schemas.py
const SEND_EVERY_MS = 60_000;
const SAVE_AFTER_MS = 2000; // le scritture su localStorage si raggruppano: il diario non rallenta la seduta
const SLOW_MS = 1000; // una richiesta più lenta entra nel diario
const LOG_PATH = "/api/v1/client-logs";
const cut = (text, n) => String(text ?? "").slice(0, n);

// Segreti che non devono mai uscire dal telefono, anche se finissero in un messaggio d'errore o nella console.
const SECRETS = [
  [/(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 ***"],
  [/("?(?:password|token|authorization|secret|session_secret|cookie)"?\s*[:=]\s*)(?!(?:Bearer|Basic)\s)("[^"]*"|[^\s,;&}]+)/gi, "$1***"],
  [/([?&](?:token|password|key)=)[^&\s]+/gi, "$1***"],
  [/\/\/[^/@\s]*@/g, "//"],
];
/** Toglie token, password e credenziali dagli indirizzi da un testo del diario. */
export const scrub = (text) => SECRETS.reduce((t, [re, to]) => t.replace(re, to), String(text ?? ""));

let entries = [storage.get(KEY, [])].flat().filter((e) => e?.level); // un valore rovinato non blocca l'app
let sending = false;
let saveTimer = null;
const context = { version: "?", platform: "web" };

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  storage.set(KEY, entries);
}
function saveSoon() {
  saveTimer ??= setTimeout(save, SAVE_AFTER_MS);
}

/** Una voce nel diario. Uguale all'ultima ancora da mandare (livello, origine, messaggio): si conta, non si ripete.
 *  @param level "debug" | "info" | "warn" | "error" @param count voci uguali già contate (log nativi) */
export function log(level, source, message, detail = "", at = new Date().toISOString(), count = 1) {
  const text = cut(scrub(message), 500);
  const last = entries.at(-1);
  if (last && !last.sent && last.level === level && last.source === source && last.message === text) {
    Object.assign(last, { at, count: last.count + count });
  } else {
    entries.push({ at, level, source: cut(source, 40), message: text, detail: cut(scrub(detail), 4000), count, sent: false });
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  }
  if (level === "error") save(); // potrebbe seguire una chiusura: subito
  else saveSoon();
}

export const logEntries = () => entries;
/** All'uscita (store.js `clearLocalState`): il diario resta dell'account, non del telefono. */
export function clearAppLog() {
  entries = [];
  clearTimeout(saveTimer);
  saveTimer = null;
  storage.remove(KEY);
}
/** Versione dell'app nota al diario ("?" prima dell'avvio). */
export const appVersion = () => context.version;

/** Testo di diagnostica da incollare in una richiesta di aiuto (piano §13): versioni, stato dei dati e ultimi eventi.
 *  Niente dettagli (pile di chiamate, user agent completo), indirizzo del server senza credenziali. */
export function diagnosticText(given, list = entries, limit = 40) {
  const info = { ...context, ...given };
  const host = (url) => String(url || "").replace(/\/\/[^/@]*@/, "//");
  const head = [
    `Adnixus ${info.version || "?"} · ${info.platform || "?"}`,
    `Server: ${host(info.server) || "stessa origine"} · ${info.serverVersion || "versione non nota"}`,
    `Modifiche in attesa: ${info.pending ?? 0} · rifiutate: ${info.rejected ?? 0}`,
    `Generato: ${info.at || new Date().toISOString()}`,
  ];
  const lines = list.filter((e) => e.level !== "debug").slice(-limit).map((e) => `${e.at} ${e.level} ${e.source} ${e.message}${e.count > 1 ? ` ×${e.count}` : ""}`);
  return [...head, "", `Ultimi eventi (${lines.length}):`, ...lines].join("\n");
}
export const unsentCount = () => entries.filter((e) => !e.sent).length;

/** Manda le voci non ancora inviate. @returns true se non resta nulla da mandare */
export async function sendLogs() {
  const batch = entries.filter((e) => !e.sent).slice(0, BATCH);
  if (!batch.length || sending) return !batch.length;
  if (standalone && (localOnly() || !token())) return false; // senza server (o prima dell'accesso) il diario resta qui
  sending = true;
  try {
    await request(LOG_PATH, {
      method: "POST",
      body: { client_id: clientId, app_version: cut(context.version, 20), platform: context.platform, entries: batch.map(({ sent: _s, ...e }) => e) },
    });
    for (const e of batch) e.sent = true;
    save();
    return unsentCount() === 0;
  } catch {
    return false; // senza rete o server: restano sul dispositivo
  } finally {
    sending = false;
  }
}

function errorText(e) {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e) ?? String(e);
  } catch {
    return String(e); // oggetto circolare
  }
}
const stackOf = (e) => (e instanceof Error ? e.stack || "" : "");

/** All'avvio, prima di tutto il resto: cattura errori ed eventi e manda il diario ogni minuto e quando l'app va in
 *  secondo piano. @param platform "web" (browser) | "app" (app autonoma) | "shell" (vecchio guscio) */
export function initAppLog({ platform }) {
  context.platform = platform;
  globalThis.addEventListener?.("error", (ev) => log("error", "js", ev.message || "Errore", `${ev.filename || ""}:${ev.lineno || ""}:${ev.colno || ""}\n${stackOf(ev.error)}`));
  globalThis.addEventListener?.("unhandledrejection", (ev) => log("error", "promise", errorText(ev.reason), stackOf(ev.reason)));
  for (const [level, name] of [["error", "error"], ["warn", "warn"], ["debug", "log"], ["debug", "info"], ["debug", "debug"]]) {
    const original = console[name].bind(console);
    console[name] = (...args) => {
      original(...args);
      log(level, "console", args.map(errorText).join(" "), args.map(stackOf).filter(Boolean).join("\n"));
    };
  }
  let unauthorized = false; // prima dell'accesso ogni lettura risponde 401: basta la prima per apertura
  net.onFail = (method, path, status, message) => {
    if (path === LOG_PATH || (status === 401 && unauthorized)) return;
    if (status === 401) unauthorized = true;
    log(status === 0 || status >= 500 ? "warn" : "info", "api", `${method} ${path.split("?")[0]} → ${status || "rete"}`, message || "");
  };
  net.onTime = timed;
  watchLocal();
  // Ogni tocco su un pulsante: cosa è stato toccato, mai il contenuto dei campi.
  globalThis.document?.addEventListener?.("click", (ev) => {
    const el = ev.target?.closest?.(TAPPABLE);
    if (el) log("debug", "tap", tapLabel(el));
  }, true);
  setInterval(() => unsentCount() && sendLogs(), SEND_EVERY_MS);
  globalThis.document?.addEventListener?.("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    save();
    sendLogs();
  });
}
const TAPPABLE = "button, a[href], [data-action], [role=button], [role=tab], [role=radio], [data-view]";

/** Tempi delle richieste (api.js): una lenta entra sempre; una scrittura fatta senza la coda (accesso, ripristino,
 *  collegamento) entra comunque, perché è un'azione dell'utente. Le scritture in coda le registra già `enqueue`,
 *  lo stato `persistState`. */
function timed(method, path, status, ms, queued) {
  const p = path.split("?")[0];
  if (p === LOG_PATH) return;
  const direct = method !== "GET" && !queued && p !== "/api/state" && status >= 200 && status < 300; // i rifiuti: onFail
  if (ms < SLOW_MS && !direct) return;
  log(ms >= SLOW_MS ? "warn" : "info", ms >= SLOW_MS ? "perf" : "api", `${method} ${p} → ${status || "rete"} in ${Math.round(ms)} ms`);
}

/** Durata dell'avvio fino alla prima vista disegnata (dall'apertura della pagina). Una volta per apertura. */
let firstView = false;
export function markFirstView(view) {
  if (firstView) return;
  firstView = true;
  log("info", "perf", `Prima vista (${view}) dopo ${Math.round(globalThis.performance?.now?.() ?? 0)} ms dall'apertura`);
}

/** Come lavora l'app senza server (D-090): quando la rete manca e torna, e quante letture hanno risposto dalla copia
 *  dei dati sul telefono, dalla cache delle letture o da nessuna delle due. Solo conteggi e percorsi. */
function watchLocal() {
  let since = null;
  let served = {};
  net.onLocal = (path, kind) => {
    const key = `${kind} ${path.split("?")[0]}`;
    served[key] = (served[key] ?? 0) + 1;
  };
  net.onState = (offlineSince) => {
    if (offlineSince != null && since == null) {
      since = Date.now();
      log("info", "local", "Senza rete: l'app risponde dal telefono");
    } else if (offlineSince == null && since != null) {
      const total = (kind) => Object.entries(served).filter(([k]) => k.startsWith(kind)).reduce((n, [, v]) => n + v, 0);
      const minutes = Math.round((Date.now() - since) / 60000);
      log(total("mancante") ? "warn" : "info", "local", `Rete tornata dopo ${minutes} min: ${total("copia")} letture dalla copia dei dati, ${total("cache")} dalla cache, ${total("mancante")} senza risposta`, Object.entries(served).map(([k, v]) => `${v}× ${k}`).join("\n"));
      since = null;
      served = {};
    }
  };
}

/** Versione dell'app (nota solo dopo l'avvio): segna l'avvio e fa il primo invio. */
export function setLogVersion(version) {
  context.version = String(version || "?");
  log("info", "app", `Avvio ${context.platform} ${context.version}`, globalThis.navigator?.userAgent || "");
  sendLogs();
}
