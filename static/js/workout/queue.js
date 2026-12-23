// Coda persistente delle scritture di allenamento. Ogni operazione è idempotente (PUT/PATCH/POST
// con id del client), quindi può essere ripetuta senza duplicati. Se la rete manca, resta nel
// telefono e viene inviata appena possibile: in palestra non si perde nessuna serie.
// Nessuna operazione viene mai buttata: gli errori passeggeri (rete, 5xx, 429) si ritentano senza limite;
// i rifiuti definitivi (4xx) finiscono in un elenco visibile in Impostazioni, da riprovare o scartare.
// D-103: azione → validazione (validate.js, le regole del server) → salvataggio sul telefono (localStorage e, nell'app
// Android, commit SQLite in archive.js) → invio. `enqueue` dice quando l'operazione è davvero salvata.
import { request } from "../api.js";
import { hasDurableOutbox, outboxClear, outboxDrop, outboxLoad, outboxPut } from "../archive.js";
import { invalidWrite } from "../validate.js";
import { log } from "../applog.js";
import { describeWrite } from "../logdescribe.js";
import { findExercise } from "./program.js";
import { keep, mirrorSettled, mirrorWrite, refreshDaily, setPending, setSync, watchQueue, app } from "../store.js";
import { toast } from "../ui.js";
import { isTransient } from "../stats.js";
import { storage } from "../util.js";

const KEY = "fitweek.workoutQueue.v1";
let ops = storage.get(KEY, []);
watchQueue(() => ops);

let retrying = false; // c'è un errore mostrato che un invio riuscito deve cancellare
let persisting = 0; // operazioni in corso di salvataggio su SQLite
let storageError = null; // ultimo salvataggio sul telefono non riuscito (non è "rete assente")
let lastPersistedAt = null; // orario dell'ultimo salvataggio sul telefono confermato
const REJECTED_KEY = "fitweek.rejected.v1";
const MAX_REJECTED = 50;

const save = () => {
  setPending(ops.length);
  return keep(KEY, ops);
};

const noted = (what) => (e) => log("error", "queue", what, e?.message || String(e));

/** Salva l'operazione sul telefono. @returns true a salvataggio confermato (commit SQLite, o localStorage nel
 *  browser), false se il telefono non l'ha salvata: resta in memoria e in coda, e l'indicatore lo dice. */
async function persist(op, inStorage) {
  if (!hasDurableOutbox()) {
    if (inStorage) lastPersistedAt = Date.now();
    return inStorage;
  }
  persisting++;
  try {
    await outboxPut(op);
    lastPersistedAt = Date.now();
    if (storageError) {
      storageError = null;
      setSync("ok");
    }
    return true;
  } catch (e) {
    storageError = e?.message || String(e);
    setSync("local");
    return false;
  } finally {
    persisting--;
  }
}

// Replica sospesa (D-105): "auth" (credenziali scadute), "restored" (server ripristinato), "other-server" (allo
// stesso indirizzo c'è un altro archivio). Le modifiche restano in coda e l'app continua a registrare; riparte
// solo con una scelta dell'utente (nuovo accesso, o "invia comunque" a un server ripristinato o diverso).
const HOLD_KEY = "fitweek.replicationHold.v1"; // letto anche da store.js (indicatore e salvataggio dello stato)
export const replicationHold = () => storage.get(HOLD_KEY, null);
export function holdReplication(reason) {
  const first = replicationHold() !== reason;
  storage.set(HOLD_KEY, reason);
  setPending(ops.length);
  if (first) log("warn", "queue", `Invio al server sospeso: ${reason}`);
  return first;
}
export function resumeReplication() {
  storage.remove(HOLD_KEY);
  return flush();
}

/** Stato delle scritture per l'interfaccia (contratto in docs/UI_HANDOFF.md): nulla qui è stimato. */
export const writeState = () => ({
  pending: ops.length, persisting, storageError, lastPersistedAt, rejected: rejected().length, durable: hasDurableOutbox(),
  hold: replicationHold(),
}); // per tipo: pendingSummary(pendingPaths()) in status.js

/** Operazioni rifiutate dal server, dalla più vecchia: [{at, message, method, path, body, key}]. */
export const rejected = () => storage.get(REJECTED_KEY, []);
function setAside(op, message) {
  const { method, path, body, key } = op;
  keep(REJECTED_KEY, [...rejected(), { at: new Date().toISOString(), message, method, path, body, key }].slice(-MAX_REJECTED));
}
export function dropRejected(index) {
  storage.set(REJECTED_KEY, rejected().filter((_, i) => i !== index));
}
export function retryRejected(index) {
  const op = rejected()[index];
  if (!op) return;
  dropRejected(index);
  retrying = true; // se questa volta va a buon fine, l'indicatore "Non salvato" si spegne
  enqueue(op.method, op.path, op.body, op.key);
}

/** Cosa ha fatto l'utente, con i valori (D-117). Il diario non deve mai impedire di salvare una serie. */
function noteWrite(method, path, body) {
  try {
    const { source, message, detail } = describeWrite(method, path, body, (id) => (app.state ? findExercise(app.state, id)?.name : null));
    log("info", source, message, detail);
  } catch (e) {
    log("warn", "applog", `Scrittura non descritta: ${method} ${path.split("?")[0]}`, e?.message || String(e));
  }
}

/** Accoda. `key` deduplica: una nuova operazione con la stessa chiave sostituisce quella vecchia
 *  (es. modifiche ripetute alla stessa serie), mantenendo l'ordine della prima. Se quella vecchia è in volo
 *  in questo momento, la nuova resta in coda e parte subito dopo (vedi `settled`).
 *  @returns Promise<{ok: true, key, at, persisted}> (persisted = salvata sul telefono) o
 *           {ok: false, error: "invalid", detail} per un dato che il server rifiuterebbe: non viene accodato. */
export function enqueue(method, path, body, key = `${method} ${path}`) {
  const invalid = invalidWrite(method, path, body);
  if (invalid) {
    log("warn", "queue", `Modifica non valida, non salvata: ${method} ${path.split("?")[0]}`, invalid);
    toast(`Dato non valido, non salvato (${invalid}).`, { timeout: 6000 });
    return Promise.resolve({ ok: false, error: "invalid", detail: invalid });
  }
  noteWrite(method, path, body);
  const i = ops.findIndex((o) => o.key === key);
  const op = { method, path, body, key, at: new Date().toISOString() };
  if (i >= 0) ops[i] = op;
  else ops.push(op);
  mirrorWrite(op);
  const done = persist(op, save()).then((persisted) => ({ ok: true, key, at: op.at, persisted }));
  flush();
  return done;
}

export const pendingCount = () => ops.length;
/** Percorsi delle operazioni in attesa, in ordine (per dire all'utente cosa non è ancora arrivato al server). */
export const pendingPaths = () => ops.map((o) => o.path);

/** Uscita dall'account: elimina DAVVERO tutto ciò che non è stato inviato (coda e scarti). Chi la chiama deve
 *  aver avvisato l'utente se `pendingCount()` o `rejected()` non sono vuoti (vedi logout.js). */
export function clearQueue() {
  ops = [];
  storage.remove(KEY);
  storage.remove(REJECTED_KEY);
  if (hasDurableOutbox()) return outboxClear().catch(noted("Pulizia delle modifiche in attesa non riuscita"));
}

/** Toglie dalla coda l'operazione di cui è arrivata la risposta, e solo quella. Se nel frattempo è stata
 *  sostituita da una modifica più recente con la stessa chiave (o la coda è stata svuotata), non c'è più:
 *  la nuova resta al suo posto e viene inviata al giro successivo. @returns false se non era più in coda */
function settled(op) {
  const i = ops.indexOf(op);
  if (i < 0) return false;
  ops.splice(i, 1);
  save();
  if (hasDurableOutbox()) outboxDrop(op).catch(noted("Pulizia di una modifica inviata non riuscita")); // al riavvio, riinviarla è innocuo
  return true;
}

let running = null;
/** Invia la coda; restituisce una promessa che si risolve quando la coda è vuota (o la rete manca).
 *  Chiamate concorrenti condividono lo stesso invio. */
export function flush() {
  if (!running) running = drain().finally(() => (running = null));
  return running;
}

async function drain() {
  let sent = 0;
  while (ops.length && !replicationHold()) {
    const op = ops[0];
    try {
      await request(op.path, { method: op.method, body: op.body, editedAt: op.at });
    } catch (e) {
      if (!ops.includes(op)) continue; // superata mentre era in volo: l'esito di questa non conta più
      if (e.status === 401) {
        app.onUnauthorized();
        break;
      }
      // Senza server: è il telefono che non ha salvato (D-103), non la rete che manca. Resta in coda.
      if (e.local) {
        storageError = e.message;
        setSync("local");
        break;
      }
      // Rete assente o errore passeggero del server (riavvio, DB occupato): resta in coda, si ritenta più tardi.
      if (isTransient(e.status)) {
        if (e.status !== 0) {
          retrying = true;
          setSync("error");
        }
        break;
      }
      // Eliminare qualcosa che sul server non c'è più: è già nello stato voluto.
      if (!(op.method === "DELETE" && e.status === 404)) {
        setAside(op, e.message);
        log("warn", "queue", `Modifica messa da parte: ${op.method} ${op.path.split("?")[0]} → ${e.status}`, e.message);
        toast(`Una modifica non è stata accettata dal server (${e.message}). La trovi in Impostazioni → Dati e accesso.`, { timeout: 6000 });
        setSync("error");
      }
      settled(op);
      continue;
    }
    mirrorSettled(op);
    settled(op);
    sent++;
    if (retrying) {
      retrying = false;
      setSync("ok"); // l'errore mostrato era solo il tentativo fallito, ora recuperato
    }
  }
  setPending(ops.length);
  if (sent > 1) log("info", "queue", `Inviate ${sent} modifiche rimaste sul telefono`, ops.length ? `${ops.length} ancora in attesa` : ""); // una sola = uso normale con la rete
}

/** Dopo una scrittura accodata: la invia se c'è rete e ricarica ciò che ne dipende (agenda, riepilogo,
 *  cataloghi), poi ridisegna. Senza rete l'app autonoma rilegge dalla copia sul telefono. */
export async function commit() {
  await flush();
  window.dispatchEvent(new Event("fitweek:changed"));
  try {
    await refreshDaily();
  } catch {
    /* webapp senza rete: resta ciò che è a schermo, la coda invierà al ritorno */
  }
  app.render();
}

/** Riavvio dell'app Android: le operazioni salvate in SQLite e quelle in localStorage (anche di un'app più vecchia,
 *  che usava solo localStorage) diventano una coda sola; per ogni chiave vale la modifica più recente. */
export async function restoreQueue() {
  if (!hasDurableOutbox()) return;
  const durable = await outboxLoad();
  for (const op of durable) {
    const i = ops.findIndex((o) => o.key === op.key);
    if (i < 0) ops.push(op);
    else if (op.at > ops[i].at) ops[i] = op;
  }
  save();
  const missing = ops.filter((o) => !durable.some((d) => d.key === o.key && d.at === o.at));
  for (const op of missing) await persist(op, true);
  if (durable.length || missing.length) log("info", "queue", `Modifiche in attesa sul telefono: ${ops.length}`, missing.length ? `${missing.length} salvate ora in SQLite` : "");
}

export function startQueue() {
  setPending(ops.length);
  restoreQueue().catch(noted("Lettura delle modifiche in attesa non riuscita")).then(flush);
  window.addEventListener("online", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && flush());
  setInterval(flush, 15000);
  flush();
}
