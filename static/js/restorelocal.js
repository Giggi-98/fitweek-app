// Ripristino da file sul telefono senza server (D-107): prima si valida tutto, poi si mette da parte una copia
// recuperabile dei dati di adesso, poi si sostituisce (in un colpo: localserver.js) e si verifica il risultato. Se la
// verifica non torna si rimette la copia; "Torna ai dati di prima" la rimette su richiesta. Sul server lo stesso
// lavoro lo fanno la copia SQLite pre-ripristino e la transazione di /api/v1/restore.
import { hasDurableOutbox, metaGet, metaPut } from "./archive.js";
import { storage } from "./util.js";
import { invalidBackup } from "./validate.js";

const KEY = "fitweek.preRestore.v1";

async function keepCopy(copy) {
  if (hasDurableOutbox()) return metaPut("preRestore", copy).then(() => true, () => false);
  return storage.set(KEY, copy);
}
export async function savedCopy() {
  if (hasDurableOutbox()) return metaGet("preRestore").catch(() => null);
  return storage.get(KEY, null);
}
async function dropCopy() {
  if (hasDurableOutbox()) await metaPut("preRestore", null).catch(() => {});
  storage.remove(KEY);
}

const liveCount = (backup) => backup.workout_sessions.length;

/**
 * @param request(path, opts) l'API (senza server risponde il telefono)
 * @returns { ok, out?, error? }
 */
export async function restoreOnPhone(file, request) {
  const invalid = invalidBackup(file);
  if (invalid) return { ok: false, error: `File non valido, nulla è cambiato: ${invalid}` };
  const before = await request("/api/backup");
  if (!(await keepCopy({ at: new Date().toISOString(), backup: before }))) {
    return { ok: false, error: "Il telefono non riesce a mettere da parte una copia dei dati di adesso: nulla è cambiato. Esporta prima un backup." };
  }
  const out = await request("/api/v1/restore", { method: "POST", body: file });
  const after = await request("/api/backup");
  if (liveCount(after) !== liveCount(file)) {
    await request("/api/v1/restore", { method: "POST", body: before });
    return { ok: false, error: `Verifica non riuscita (${liveCount(after)} sedute invece di ${liveCount(file)}): rimessi i dati di prima.` };
  }
  return { ok: true, out };
}

/** Rimette i dati di prima dell'ultimo ripristino e scarta la copia. */
export async function undoRestore(request) {
  const copy = await savedCopy();
  if (!copy) return { ok: false, error: "Nessuna copia di prima del ripristino" };
  const out = await request("/api/v1/restore", { method: "POST", body: copy.backup });
  await dropCopy();
  return { ok: true, out };
}
