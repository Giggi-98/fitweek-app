// Stato condiviso dell'app. Le viste leggono da `app` e chiamano le funzioni di scrittura qui.
import { net, request } from "./api.js";
import { clearAppLog, log } from "./applog.js";
import { describeStateChange, stateParts } from "./logdescribe.js";
import { refreshArchive, saveWindow, SESSIONS_LIMIT, withArchive } from "./archive.js";
import * as cache from "./cache.js";
import { activeReminder, dayPlan } from "./constants.js";
import { deviceId, localOnly, standalone } from "./platform.js";
import { ownSession } from "./workout/session.js";
import { mondayOf } from "./stats.js";
import { applyWrite, normalizeDb, readLocal, withPending } from "./local.js";
import { localAgenda, localToday, mergeState } from "./sync.js";
import { toast } from "./ui.js";
import { $, isoDate, storage, uid } from "./util.js";
import { withRevision } from "./workout/program.js";

const SESSIONS_PATH = `/api/v1/workout-sessions?limit=${SESSIONS_LIMIT}`;
const MIRROR_PATH = "/api/v1/sync/snapshot";
const STATE_PENDING = "fitweek.statePending.v1"; // modifiche allo stato non ancora arrivate al server
const STATE_REJECTED = "fitweek.stateRejected.v1"; // modifiche rifiutate dal server (422), tenute da parte

export const app = {
  state: null, // blob v1: profile, routines… (meals, groceries, inventory: dati legacy, D-049; weights congelato, D-116)
  version: 0,
  today: null, // /api/v1/today
  sessions: [], // sedute recenti (API v1), più recenti prima
  agenda: [], // promemoria di oggi con stato (/api/v1/agenda)
  weekly: null, // /api/v1/weekly-summary
  sleep: { items: [], summary: null }, // ultime 60 notti (/api/v1/sleep)
  weights: [], // tutte le pesate, dalla più vecchia (/api/v1/weights, D-116)
  health: [], // passi e battito a riposo degli ultimi 60 giorni, dall'orologio (/api/v1/health-days)
  exNotes: {}, // note per esercizio: id → testo
  view: "training",
  render: () => {}, // impostata da main.js
  onUnauthorized: () => {}, // impostata da main.js
};

// ---- indicatore di sincronizzazione ---------------------------------------------------------
let pendingOps = 0;
let lastError = false;
export const newProgramId = () => `p-${uid().slice(0, 12)}`; // ≤ 20 caratteri (Key)
let baseState = null; // JSON dell'ultimo stato confermato dal server: base per la fusione
const statePending = () => storage.get(STATE_PENDING, null);

let warnedFull = 0;
/** Salva sul dispositivo ciò che non è ancora sul server. Se lo spazio è finito lo dice, invece di tacere. */
export function keep(key, value) {
  if (storage.set(key, value)) return true;
  if (Date.now() - warnedFull > 60_000) {
    warnedFull = Date.now();
    toast("Memoria del dispositivo piena: questa modifica resta solo finché l'app è aperta. Non chiuderla prima dell'invio.", { timeout: 8000 });
  }
  setSync("error");
  return false;
}
const clockOf = (ms) => new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

const HOLD_KEY = "fitweek.replicationHold.v1"; // come in workout/queue.js (replicationHold), che importa questo modulo
let localError = false; // il telefono non ha salvato una modifica (D-103): non è "offline" né un rifiuto del server
export function setSync(kind) {
  if (kind === "error") lastError = true;
  if (kind === "local") localError = true;
  if (kind === "ok") lastError = localError = false;
  const el = $("#sync");
  if (!el) return;
  const waiting = pendingOps + (statePending() ? 1 : 0);
  const offline = net.offlineSince != null;
  const hold = storage.get(HOLD_KEY, null);
  el.dataset.state = lastError || localError ? "error" : offline || hold ? "offline" : waiting ? "saving" : "ok";
  const text = localError
    ? "Non salvato sul telefono"
    : hold
    ? `Invio sospeso${waiting ? ` · ${waiting} da inviare` : ""}`
    : lastError
    ? "Non salvato"
    : offline
      ? `Offline · dati delle ${clockOf(net.offlineSince)}${waiting ? ` · ${waiting} da inviare` : ""}`
      : waiting ? `Salvataggio (${waiting})` : "Sincronizzato";
  el.querySelector(".sync-text").textContent = text;
  el.title = text;
}
export function setPending(n) {
  pendingOps = n;
  snapshot();
  setSync(n ? "saving" : lastError ? "error" : localError ? "local" : "ok");
}
net.onChange = () => setSync();

/** App autonoma: la copia locale segue le modifiche fatte sul telefono, così sopravvivono a un riavvio senza rete. */
function snapshot() {
  if (!standalone || !app.state) return;
  cache.put("/api/v1/today", app.today);
  cache.put(SESSIONS_PATH, { items: app.sessions.slice(0, SESSIONS_LIMIT) }); // le più vecchie stanno nell'archivio
  cache.put("/api/state", { version: app.version, data: app.state });
}

function adoptState(s) {
  app.state = s.data;
  app.version = s.version;
  baseState = JSON.stringify(s.data);
  // Modifiche fatte offline in una sessione precedente: restano in primo piano finché non arrivano al server.
  const pending = statePending();
  if (pending) {
    app.state = pending.local;
    app.version = pending.version;
    baseState = pending.base;
  }
  loggedParts = stateParts(app.state);
}

// Stato come l'ha visto per ultimo il diario dell'app: a ogni salvataggio entra cosa l'utente ha cambiato (D-117).
let loggedParts = {};
function noteStateChange() {
  const parts = stateParts(app.state);
  const change = describeStateChange(loggedParts, parts);
  loggedParts = parts;
  if (change) log("info", change.source, change.message);
}

// ---- copia dei dati sul telefono (app autonoma) -----------------------------------------------
// `confirmed` = ciò che il server ha: l'ultima fotografia più le scritture che ha già accettato; è la parte
// salvata sul dispositivo. `mirror` = `confirmed` con sopra le scritture ancora in coda: senza rete risponde
// alle letture (`net.localRead`), così ciò che è stato fatto sul telefono si vede subito.
let confirmed = standalone ? cache.get(MIRROR_PATH)?.data ?? null : null;
let mirror = null; // ricalcolata quando serve
let queuedOps = () => []; // impostata dalla coda (workout/queue.js)
export function watchQueue(read) {
  queuedOps = read;
}
const currentMirror = () => (mirror ??= confirmed && withPending(confirmed, queuedOps()));
/** La copia dei dati sul telefono con le scritture in coda (solo app autonoma; null finché non è arrivata). */
export const localCopy = () => (standalone && confirmed ? currentMirror() : null);
/** Dalla coda, a ogni scrittura accodata. */
export function mirrorWrite(op) {
  if (mirror) mirror = applyWrite(mirror, op);
}
/** Dalla coda, quando il server ha accettato una scrittura: da qui in poi fa parte della sua copia. */
export function mirrorSettled(op) {
  if (!confirmed) return;
  confirmed = applyWrite(normalizeDb(confirmed), op);
  cache.put(MIRROR_PATH, confirmed);
}
/** Quante righe ha la copia dei dati, per il diario (D-090): "12 promemoria, 40 notti…", mai il contenuto. */
const copySize = (db) => Object.entries(normalizeDb(db)).filter(([, rows]) => Array.isArray(rows) && rows.length).map(([t, rows]) => `${t} ${rows.length}`).join(", ") || "vuota";
async function pullMirror() {
  confirmed = await request(MIRROR_PATH);
  mirror = null;
  if (net.offlineSince == null && !localOnly()) log("info", "local", "Copia dei dati sul telefono aggiornata dal server", copySize(confirmed)); // offline è la stessa copia
}
if (standalone) {
  net.localRead = (path) => {
    if (!app.state || !currentMirror()) return undefined;
    try {
      return readLocal(path, mirror, { state: app.state, sessions: app.sessions, now: new Date() });
    } catch (e) {
      log("error", "local", `Lettura dalla copia dei dati fallita: ${path.split("?")[0]}`, e?.stack || String(e)); // si ripiega sulla cache
      return undefined;
    }
  };
  if (!localOnly()) log("info", "local", confirmed ? "Avvio con la copia dei dati sul telefono" : "Avvio senza copia dei dati sul telefono", confirmed ? copySize(confirmed) : "");
}

// ---- caricamento ------------------------------------------------------------------------------
export async function loadAll() {
  const [s, today, sessions] = await Promise.all([request("/api/state"), request("/api/v1/today"), request(SESSIONS_PATH), refreshExtras()]);
  adoptState(s);
  app.today = ownSession(today, deviceId());
  app.sessions = await history(sessions.items);
  await refreshDaily();
  if (statePending()) syncState();
}

/** Note per esercizio. */
export async function refreshExtras() {
  const notes = await request("/api/v1/exercise-notes");
  app.exNotes = Object.fromEntries(notes.items.map((n) => [n.exercise_id, n.note]));
}

/** Agenda di oggi, riepilogo settimanale, pesate, sonno e dati dell'orologio. */
export async function refreshDaily() {
  if (standalone) await pullMirror().catch(() => {}); // senza una copia valgono le vecchie risposte in memoria
  const [agenda, weekly, weights, sleep, health, reminders] = await Promise.all([
    request("/api/v1/agenda"),
    request("/api/v1/weekly-summary"),
    request("/api/v1/weights"),
    request("/api/v1/sleep"),
    request("/api/v1/health-days"),
    standalone ? request("/api/v1/reminders") : null, // nell'app serve per ricostruire l'agenda senza rete
  ]);
  app.agenda = agenda.items.filter((r) => activeReminder(r, app.state.features));
  app.weekly = weekly;
  app.weights = weights.items;
  app.sleep = sleep;
  app.health = health.items;
  if (net.offlineSince != null) adoptOfflineDay(agenda, reminders);
}

/** Senza rete la copia locale può essere di un altro giorno: data, giornata e agenda si ricalcolano qui. */
function adoptOfflineDay(agenda, reminders) {
  const day = isoDate();
  app.today = localToday(app.today, app.state.profile, day, dayPlan(app.state, app.sessions));
  if (agenda.date !== day && reminders) app.agenda = localAgenda(reminders.items.filter((r) => activeReminder(r, app.state.features)), day, new Date().toTimeString().slice(0, 5));
  if (app.weekly && app.weekly.week_start !== mondayOf(day)) app.weekly = null; // riepilogo di un'altra settimana
}

export async function refreshWorkouts() {
  const [today, sessions] = await Promise.all([request("/api/v1/today"), request(SESSIONS_PATH)]);
  app.today = ownSession(net.offlineSince == null ? today : localToday(today, app.state.profile, isoDate(), dayPlan(app.state, sessions.items)), deviceId());
  app.sessions = await history(sessions.items);
}

/** Ultime sedute più quelle dell'archivio del telefono (D-097). Con la risposta fresca del server l'archivio si
 *  aggiorna; lo storico completo si riscarica in secondo piano, al massimo una volta al giorno. */
async function history(window) {
  if (net.offlineSince == null && !localOnly()) { // senza server le sedute sono già tutte sul telefono
    await saveWindow(window);
    refreshArchive(window, (offset, limit) => request(`/api/v1/workout-sessions?limit=${limit}&offset=${offset}`).then((r) => r.items))
      .then((n) => n != null && withArchive(window).then((all) => app.sessions[0] === window[0] && (app.sessions = all)));
  }
  return withArchive(window);
}

/** Al rientro sull'app: prende dal server lo stato cambiato altrove, senza toccare modifiche locali non inviate. */
export async function refreshState() {
  const untouched = () => !statePending() && JSON.stringify(app.state) === baseState;
  await saveQueue;
  if (!untouched()) return;
  const fresh = await request("/api/state");
  if (untouched()) adoptState(fresh);
}

async function reloadState() {
  adoptState(await request("/api/state"));
  app.render();
}

// ---- salvataggio dello stato (blob) -----------------------------------------------------------
/** Il server ha rifiutato i dati (422): le modifiche locali non si buttano, si mettono da parte
 *  (Impostazioni → Dati e accesso) e si torna ai dati salvati. */
async function setAside(e) {
  keep(STATE_REJECTED, { at: new Date().toISOString(), field: e.field || "", base: baseState, local: app.state });
  storage.remove(STATE_PENDING);
  toast(`Modifica rifiutata, dati non validi${e.field ? ` (${e.field})` : ""}. Ne ho tenuta una copia in Impostazioni → Dati e accesso.`, { timeout: 7000 });
  setSync("error");
  try {
    await reloadState();
    setSync("ok");
  } catch {
    /* resta in errore, il prossimo salvataggio riprova */
  }
}

export const rejectedState = () => storage.get(STATE_REJECTED, null);
export function dropRejectedState() {
  storage.remove(STATE_REJECTED);
}
/** Riapplica le modifiche messe da parte sopra lo stato attuale e le invia di nuovo. */
export function retryRejectedState() {
  const r = rejectedState();
  if (!r) return Promise.resolve(false);
  app.state = mergeState(JSON.parse(r.base), r.local, app.state);
  dropRejectedState();
  return persistState();
}

async function putState() {
  const out = await request("/api/state", { method: "PUT", body: { version: app.version, data: app.state } });
  app.version = out.version;
  baseState = JSON.stringify(app.state);
  storage.remove(STATE_PENDING);
  snapshot();
  setSync("ok");
}

const listed = (names) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` e altri ${names.length - 3}` : ""}`;
/** Testo dell'avviso dopo una fusione: cosa ha prevalso e cosa è rimasto nonostante l'eliminazione locale. */
export function conflictNotice(conflicts) {
  const names = (kept) => [...new Set(conflicts.filter((c) => (c.kind === "kept") === kept).map((c) => c.what))];
  const mine = names(false), kept = names(true);
  return [
    mine.length ? `Modificato anche da un altro dispositivo: ${listed(mine)}. Ho tenuto la versione di questo dispositivo.` : "",
    kept.length ? `Eliminato qui ma modificato su un altro dispositivo: ${listed(kept)}. È rimasto: se non serve, eliminalo di nuovo.` : "",
  ].filter(Boolean).join(" ");
}

/** Il server ha una versione più nuova (altro dispositivo o modifiche offline): fusione e nuovo invio. */
async function mergeAndPut() {
  const server = await request("/api/state", { fresh: true });
  const conflicts = [];
  app.state = mergeState(JSON.parse(baseState), app.state, server.data, conflicts);
  app.version = server.version;
  log(conflicts.length ? "warn" : "info", "local", `Fusione con il server: ${conflicts.length} conflitti`, [...new Set(conflicts.map((c) => `${c.section}${c.kind ? ` (${c.kind})` : ""}`))].join(", "));
  await putState();
  app.render();
  const notice = conflictNotice(conflicts);
  if (notice) toast(notice, { timeout: 10000 });
}

let saveQueue = Promise.resolve(true);
/** Salva l'intero blob (domini non ancora migrati). Restituisce true se è al sicuro: sul server, oppure
 *  sul telefono in attesa di rete (verrà inviato da solo, fuso con ciò che nel frattempo è cambiato).
 *  Qualsiasi errore non definitivo (rete, 5xx, 429, sessione scaduta, secondo conflitto) lascia le modifiche
 *  in attesa sul dispositivo: sopravvivono a una ricarica e vengono ritentate da sole.
 *  @param quiet true = nuovo tentativo automatico: niente avvisi ripetuti */
export function persistState({ quiet = false } = {}) {
  if (!app.state) return Promise.resolve(false);
  noteStateChange();
  setSync("saving");
  saveQueue = saveQueue.then(async () => {
    try {
      // D-064: qualunque schermata abbia cambiato il programma, la versione di prima resta consultabile
      app.state = withRevision(baseState && JSON.parse(baseState), app.state, isoDate(), newProgramId);
      if (storage.get(HOLD_KEY, null)) { // invio sospeso (D-105): al sicuro sul telefono, parte alla ripresa
        keep(STATE_PENDING, { version: app.version, base: baseState, local: app.state });
        snapshot();
        setSync();
        return true;
      }
      await putState();
      return true;
    } catch (e) {
      if (e.status === 409) {
        try {
          await mergeAndPut();
          return true;
        } catch (again) {
          e = again;
        }
      }
      if (e.status === 422) {
        await setAside(e);
        return false;
      }
      keep(STATE_PENDING, { version: app.version, base: baseState, local: app.state });
      snapshot();
      if (e.status === 0) {
        setSync();
        return true;
      }
      setSync("error");
      if (e.status === 401) {
        toast("Sessione scaduta: accedi di nuovo. Le modifiche restano su questo dispositivo.");
        app.onUnauthorized();
      } else if (!quiet) {
        toast(`Salvataggio non riuscito (${e.message}). Le modifiche restano su questo dispositivo: riprovo da solo.`, { timeout: 6000 });
      }
      return false;
    }
  });
  return saveQueue;
}

/** Invia le modifiche allo stato rimaste in attesa (al ritorno della rete). */
export function syncState() {
  return statePending() ? persistState({ quiet: true }) : Promise.resolve(true);
}

/** Modifiche allo stato non arrivate al server (in attesa o rifiutate): 0, 1 o 2 blocchi. */
export const unsentStateCount = () => (statePending() ? 1 : 0) + (rejectedState() ? 1 : 0);

/** Cancella la copia locale e gli stati temporanei su questo dispositivo all'uscita. */
export function clearLocalState() {
  cache.clear();
  confirmed = mirror = null;
  storage.remove(STATE_PENDING);
  storage.remove(STATE_REJECTED);
  // Tutto ciò che viene dai dati dell'account (docs/PRIVACY.md): scelte "solo per oggi" e seduta in corso
  // (training.js), bozza dell'editor (exercise.js), recupero (timer.js), battito dall'orologio (wear.js),
  // importazione da Health Connect (watch.js), diario non ancora inviato (applog.js), collegamento al server e invio
  // sospeso (pairing.js, queue.js). Restano solo preferenze, tema, indirizzo del server, id del dispositivo e il
  // marcatore di uscita (platform.js), che non sono dati dell'account.
  for (const k of ["workoutEdits", "workoutDrafts", "exerciseDraft", "restTimer", "watchHeart", "healthImport", "setupDraft", "replicationHold", "serverLink", "pairing"]) storage.remove(`fitweek.${k}.v1`);
  clearAppLog();
}

export { reloadState };
