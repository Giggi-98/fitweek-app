// Coda persistente delle scritture di allenamento. Ogni operazione è idempotente (PUT/PATCH/POST
// con id del client), quindi può essere ripetuta senza duplicati. Se la rete manca, resta nel
// telefono e viene inviata appena possibile: in palestra non si perde nessuna serie.
// Nessuna operazione viene mai buttata: gli errori passeggeri (rete, 5xx, 429) si ritentano senza limite;
// i rifiuti definitivi (4xx) finiscono in un elenco visibile in Impostazioni, da riprovare o scartare.
import { request } from "../api.js";
import { log } from "../applog.js";
import { keep, mirrorSettled, mirrorWrite, refreshDaily, setPending, setSync, watchQueue, app } from "../store.js";
import { toast } from "../ui.js";
import { isTransient } from "../stats.js";
import { storage } from "../util.js";

const KEY = "fitweek.workoutQueue.v1";
let ops = storage.get(KEY, []);
watchQueue(() => ops);

let retrying = false; // c'è un errore mostrato che un invio riuscito deve cancellare
const REJECTED_KEY = "fitweek.rejected.v1";
const MAX_REJECTED = 50;

const save = () => {
  setPending(ops.length);
  keep(KEY, ops);
};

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

/** Accoda. `key` deduplica: una nuova operazione con la stessa chiave sostituisce quella vecchia
 *  (es. modifiche ripetute alla stessa serie), mantenendo l'ordine della prima. Se quella vecchia è in volo
 *  in questo momento, la nuova resta in coda e parte subito dopo (vedi `settled`). */
export function enqueue(method, path, body, key = `${method} ${path}`) {
  const i = ops.findIndex((o) => o.key === key);
  const op = { method, path, body, key, at: new Date().toISOString() };
  if (i >= 0) ops[i] = op;
  else ops.push(op);
  mirrorWrite(op);
  save();
  flush();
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
}

/** Toglie dalla coda l'operazione di cui è arrivata la risposta, e solo quella. Se nel frattempo è stata
 *  sostituita da una modifica più recente con la stessa chiave (o la coda è stata svuotata), non c'è più:
 *  la nuova resta al suo posto e viene inviata al giro successivo. @returns false se non era più in coda */
function settled(op) {
  const i = ops.indexOf(op);
  if (i < 0) return false;
  ops.splice(i, 1);
  save();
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
  while (ops.length) {
    const op = ops[0];
    try {
      await request(op.path, { method: op.method, body: op.body, editedAt: op.at });
    } catch (e) {
      if (!ops.includes(op)) continue; // superata mentre era in volo: l'esito di questa non conta più
      if (e.status === 401) {
        app.onUnauthorized();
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

export function startQueue() {
  setPending(ops.length);
  window.addEventListener("online", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && flush());
  setInterval(flush, 15000);
  flush();
}
