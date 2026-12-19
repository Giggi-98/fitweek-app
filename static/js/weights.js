// Pesate (D-116): una per giorno, nella tabella del server (`/api/v1/weights`), scritte dalla coda come il sonno.
// `app.weights` si aggiorna subito, poi `commit()` rilegge dal server o dalla copia sul telefono.
import { app } from "./store.js";
import { commit, enqueue } from "./workout/queue.js";

const pathOf = (date) => `/api/v1/weights/${date}`;
const byDate = (a, b) => a.date.localeCompare(b.date);
export const weightOn = (date) => app.weights.find((w) => w.date === date);

/**
 * Registra o corregge una pesata. Senza `previous` una seconda misura nello stesso giorno corregge la prima, e
 * girovita e nota non scritti restano quelli di prima; con `previous` (modifica dalla lista) i valori sono
 * quelli del modulo, anche il giorno.
 * @returns true se quel giorno aveva già una pesata
 */
export function saveWeight({ date, weight, waist = null, note = "" }, previous = null) {
  const existing = weightOn(date);
  const row = previous ? { weight, waist, note } : { weight, waist: waist ?? existing?.waist ?? null, note: note || existing?.note || "" };
  if (previous && previous.date !== date) drop(previous.date);
  enqueue("PUT", pathOf(date), row, `weight:${date}`);
  app.weights = [...app.weights.filter((w) => w.date !== date), { ...row, date, source: "manual" }].sort(byDate);
  commit();
  return Boolean(existing);
}

function drop(date) {
  enqueue("DELETE", pathOf(date), undefined, `weight:${date}`);
  app.weights = app.weights.filter((w) => w.date !== date);
}

export function removeWeight(date) {
  drop(date);
  commit();
}
