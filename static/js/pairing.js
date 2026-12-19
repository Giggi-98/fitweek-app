// Collegare a un server vuoto un telefono usato senza server (D-105). Il server riceve il backup del telefono
// (`POST /api/v1/sync/import`), poi ciò che è cambiato sul telefono mentre il trasferimento era in corso
// (`.../catch-up`). Ogni passo si può ripetere: l'importazione ha un id salvato sul telefono prima dell'invio, e i
// dati del telefono non vengono mai cancellati, nemmeno a trasferimento riuscito.
import { storage } from "./util.js";
import { currentProgram } from "./workout/program.js";

export const PROTOCOL = 1; // come PROTOCOL in app/sync.py
const PROGRESS_KEY = "fitweek.pairing.v1";
const LINK_KEY = "fitweek.serverLink.v1";
const MAX_CATCH_UP = 3; // giri di recupero: ognuno manda solo ciò che è cambiato durante il precedente

/** Cosa si trasferisce (per l'anteprima e l'esito): righe {what, count}, senza le categorie vuote. */
export function categoriesOf(backup) {
  const state = backup.data;
  const rows = [
    ["Sedute", backup.workout_sessions.length],
    ["Serie", backup.workout_sessions.reduce((n, s) => n + s.sets.length, 0)],
    ["Programmi", (Object.values(state.routines || {}).some((l) => l.length) ? 1 : 0) + (state.programs || []).length],
    ["Pesate", (backup.weight_logs || state.weights || []).length], // fino al v5 nello stato (D-116)
    ["Notti", (backup.sleep_logs || []).length],
    ["Note sugli esercizi", (backup.exercise_notes || []).length],
    ["Promemoria", (backup.reminders || []).length],
  ];
  return rows.filter(([, n]) => n > 0).map(([what, count]) => ({ what, count }));
}

/** Si può collegare questo server? @returns null se sì, altrimenti il motivo da mostrare. Un server con dati si
 *  collega solo unendo (D-106): `merge` = l'utente l'ha scelto dopo averlo letto nell'anteprima. */
export function refusalOf(info, merge = false) {
  if (info.protocol !== PROTOCOL) return "Il server ha una versione diversa dell'app: aggiorna il server o l'app prima di collegarli.";
  if (!info.empty && !merge) return `Il server contiene già dei dati (${info.contains.join(", ")}).`;
  return null;
}

/** Messaggio per un errore durante il collegamento: un server senza /sync/info è di prima della 1.30.0. */
export const pairingError = (e, path) =>
  e.status === 404 && path === "/api/v1/sync/info" ? "Il server è di una versione precedente alla 1.30.0: aggiornalo prima di collegare il telefono." : e.message;

/** Programmi del telefono da aggiungere tra i salvati del server quando si unisce: quello in uso (se ha esercizi)
 *  e quelli salvati. */
export function programsOf(state, today) {
  const active = Object.values(state.routines || {}).some((l) => l.length) ? [currentProgram(state, () => `p-${today.replaceAll("-", "")}`, today)] : [];
  return [...active, ...(state.programs || [])];
}

/** Fotografia di ciò che è stato mandato: id → {rev, updated_at} e lo stato come testo. */
export const sentOf = (backup) => ({
  sessions: Object.fromEntries(backup.workout_sessions.map((s) => [s.id, { rev: s.rev ?? 1, at: s.updated_at }])),
  state: JSON.stringify(backup.data),
});

/** Cosa mandare al recupero: sedute nuove o cambiate (revisione O orario diverso: l'orologio non basta da solo),
 *  sedute eliminate, stato se è cambiato. null se non è cambiato nulla. */
export function changesSince(sent, backup, stateBase) {
  const now = new Map(backup.workout_sessions.map((s) => [s.id, s]));
  const sessions = backup.workout_sessions.filter((s) => {
    const was = sent.sessions[s.id];
    return !was || was.rev !== (s.rev ?? 1) || was.at !== s.updated_at;
  });
  const deleted = Object.keys(sent.sessions).filter((id) => !now.has(id));
  const stateChanged = JSON.stringify(backup.data) !== sent.state;
  if (!sessions.length && !deleted.length && !stateChanged) return null;
  const base_revs = Object.fromEntries([...sessions.map((s) => s.id), ...deleted].filter((id) => sent.sessions[id]).map((id) => [id, sent.sessions[id].rev]));
  return { sessions, deleted, base_revs, ...(stateChanged ? { state: backup.data, state_base: stateBase } : {}) };
}

/** Il server a cui il telefono è collegato è ancora lo stesso archivio? (D-105)
 *  @returns "ok" | "unlinked" | "other-server" (stesso indirizzo, altro archivio) | "restored" (ripristinato) */
export function linkStatus(link, info) {
  if (!link) return "unlinked";
  if (link.serverId !== info.server_id) return "other-server";
  if (link.generation !== info.generation) return "restored";
  return "ok";
}

export const savedLink = () => storage.get(LINK_KEY, null);
export const forgetLink = () => storage.remove(LINK_KEY); // scollegare: i dati restano sul telefono
/** L'utente ha scelto di inviare a questo server (ripristinato o diverso): da qui è quello giusto. */
export const acceptServer = (info) => storage.set(LINK_KEY, { ...savedLink(), serverId: info.server_id, generation: info.generation });

/**
 * Trasferisce i dati del telefono nel server vuoto.
 * @param deps { remote(path, {method, body}) → Promise<json> (lancia con .status), localBackup() → Promise<backup>,
 *               newId(), url, merge? (server con dati, D-106), today (giorno ISO), onStep?(nome) }
 * @returns { ok, sessions?, categories?, conflicts?, error? }
 */
export async function pair({ remote, localBackup, newId, url, merge = false, today, onStep = () => {} }) {
  onStep("info");
  const info = await remote("/api/v1/sync/info");
  let progress = storage.get(PROGRESS_KEY, null);
  if (progress && progress.serverId !== info.server_id) progress = null; // un altro server: si ricomincia
  if (!progress) {
    const refusal = refusalOf(info, merge);
    if (refusal) return { ok: false, error: refusal };
  }
  if (!progress?.version) { // da fare, o mandata senza risposta: lo stesso import_id non scrive due volte
    onStep("send");
    const backup = await localBackup();
    progress = { importId: progress?.importId || newId(), serverId: info.server_id, sent: sentOf(backup) };
    if (!storage.set(PROGRESS_KEY, progress)) return { ok: false, error: "Il telefono non riesce a salvare l'avanzamento: libera spazio e riprova." };
    const body = { import_id: progress.importId, backup, ...(merge ? { merge: true, extra_programs: programsOf(backup.data, today) } : {}) };
    const res = await remote("/api/v1/sync/import", { method: "POST", body });
    progress = { ...progress, version: res.version, categories: categoriesOf(backup), conflicts: (res.conflicts || []).map((x) => x.id) };
    storage.set(PROGRESS_KEY, progress);
  }
  onStep("catch-up");
  const conflicts = [...(progress.conflicts || [])];
  for (let i = 0; i < MAX_CATCH_UP; i++) {
    const backup = await localBackup();
    const changes = changesSince(progress.sent, backup, progress.version);
    if (!changes) break;
    const res = await remote(`/api/v1/sync/import/${progress.importId}/catch-up`, { method: "POST", body: changes });
    conflicts.push(...res.conflicts, ...(res.state === "conflict" ? ["state"] : []));
    // da qui la base è ciò che è appena arrivato al server (le sedute applicate tengono la revisione del telefono)
    progress = { ...progress, sent: sentOf(backup), version: res.state === "applied" ? progress.version + 1 : progress.version };
    storage.set(PROGRESS_KEY, progress);
  }
  const { generation } = await remote("/api/v1/sync/info");
  storage.set(LINK_KEY, { serverId: info.server_id, generation, url, linkedAt: new Date().toISOString() });
  storage.remove(PROGRESS_KEY);
  onStep("done");
  return { ok: true, categories: progress.categories, conflicts: [...new Set(conflicts)] };
}
