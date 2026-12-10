// Uso senza server (D-100): `request()` in api.js passa di qui invece che dalla rete. Una richiesta alla volta,
// come una transazione del server: si applica (localserver.js), si salva (archive.js) e solo dopo si risponde.
import { saveLocal, loadLocal } from "./archive.js";
import { emptyDb, handle } from "./localserver.js";
import { normalizeDb } from "./local.js";

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
let db = null;
let chain = Promise.resolve();

async function opened() {
  if (db) return db;
  const saved = await loadLocal();
  if (saved) return (db = { ...saved, daily: normalizeDb(saved.daily) });
  const fresh = emptyDb(isoOf(new Date()));
  await saveLocal(fresh, { state: true, daily: true });
  return (db = fresh);
}

/** @returns {{status, data, local?}}; un salvataggio fallito è un errore del telefono (507, `local`), non rete
 *  assente: la coda tiene l'operazione e lo dice (D-103). */
export function localRequest(path, { method = "GET", body, editedAt } = {}) {
  const job = chain.then(async () => {
    const local = await opened();
    const res = handle(local, { method, path, body, at: editedAt, now: new Date() });
    if (Object.keys(res.saved).length) {
      try {
        await saveLocal(local, res.saved);
      } catch (e) {
        db = null; // la memoria ha la modifica, il telefono no: alla prossima richiesta si riparte da ciò che è salvato
        return { status: 507, local: true, data: { detail: `Salvataggio sul telefono non riuscito (${e.message || e})` } };
      }
    }
    return res;
  });
  chain = job.catch(() => {});
  return job;
}
