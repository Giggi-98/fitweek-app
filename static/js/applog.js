// Diario dell'app (1.25.9, D-067): errori, eccezioni ed eventi importanti, tenuti sul dispositivo e mandati al
// server, che li conserva per la diagnosi (`scripts/app-logs.sh`). Mai token, password o dati dell'utente: solo
// cosa è successo, dove, e la pila dell'errore. L'invio non registra i propri errori (niente giri): le voci
// restano sul dispositivo e ripartono al prossimo tentativo.
import { clientId, net, request } from "./api.js";
import { standalone } from "./platform.js";
import { storage } from "./util.js";

const KEY = "fitweek.applog.v1";
const MAX_ENTRIES = 300; // sul dispositivo: le più vecchie escono
const BATCH = 200; // come ClientLogBatch in app/schemas.py
const SEND_EVERY_MS = 60_000;
const LOG_PATH = "/api/v1/client-logs";
const cut = (text, n) => String(text ?? "").slice(0, n);

let entries = storage.get(KEY, []);
let sending = false;
const context = { version: "?", platform: "web" };

const save = () => storage.set(KEY, entries);

/** Una voce nel diario. Uguale all'ultima ancora da mandare (livello, origine, messaggio): si conta, non si ripete. */
export function log(level, source, message, detail = "", at = new Date().toISOString()) {
  const last = entries.at(-1);
  if (last && !last.sent && last.level === level && last.source === source && last.message === cut(message, 500)) {
    Object.assign(last, { at, count: last.count + 1 });
  } else {
    entries.push({ at, level, source: cut(source, 40), message: cut(message, 500), detail: cut(detail, 4000), count: 1, sent: false });
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  }
  save();
}

export const logEntries = () => entries;
/** Versione dell'app nota al diario ("?" prima dell'avvio). */
export const appVersion = () => context.version;

/** Testo di diagnostica da incollare in una richiesta di aiuto (piano §13): versioni, stato dei dati e ultimi eventi.
 *  Niente dettagli (pile di chiamate, user agent completo), indirizzo del server senza credenziali. */
export function diagnosticText(given, list = entries, limit = 40) {
  const info = { ...context, ...given };
  const host = (url) => String(url || "").replace(/\/\/[^/@]*@/, "//");
  const head = [
    `FitWeek ${info.version || "?"} · ${info.platform || "?"}`,
    `Server: ${host(info.server) || "stessa origine"} · ${info.serverVersion || "versione non nota"}`,
    `Modifiche in attesa: ${info.pending ?? 0} · rifiutate: ${info.rejected ?? 0}`,
    `Generato: ${info.at || new Date().toISOString()}`,
  ];
  const lines = list.slice(-limit).map((e) => `${e.at} ${e.level} ${e.source} ${e.message}${e.count > 1 ? ` ×${e.count}` : ""}`);
  return [...head, "", `Ultimi eventi (${lines.length}):`, ...lines].join("\n");
}
export const unsentCount = () => entries.filter((e) => !e.sent).length;

/** Manda le voci non ancora inviate. @returns true se non resta nulla da mandare */
export async function sendLogs() {
  const batch = entries.filter((e) => !e.sent).slice(0, BATCH);
  if (!batch.length || sending) return !batch.length;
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
  for (const [level, name] of [["error", "error"], ["warn", "warn"]]) {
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
  setInterval(() => unsentCount() && sendLogs(), SEND_EVERY_MS);
  globalThis.document?.addEventListener?.("visibilitychange", () => document.visibilityState === "hidden" && sendLogs());
}

/** Versione dell'app (nota solo dopo l'avvio): segna l'avvio e fa il primo invio. */
export function setLogVersion(version) {
  context.version = String(version || "?");
  log("info", "app", `Avvio ${context.platform} ${context.version}`, globalThis.navigator?.userAgent || "");
  sendLogs();
}
