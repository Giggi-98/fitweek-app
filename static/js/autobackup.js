// Copia automatica del backup nell'uso senza server (P0.4): una volta a settimana, all'apertura dell'app, il
// backup completo va in Download/Adnixus con il plugin nativo FileSave.autoSave, che tiene solo le ultime KEEP
// copie scritte dall'app. Nessun permesso: su Android 10+ l'app scrive nella cartella Download con MediaStore;
// sui telefoni più vecchi il plugin risponde `saved: false` e resta l'esportazione a mano.
import { log } from "./applog.js";
import { storage } from "./util.js";

export const AUTO_BACKUP_KEY = "fitweek.autoBackup.v1";
export const AUTO_BACKUP_DAYS = 7;
export const AUTO_BACKUP_KEEP = 4;
export const AUTO_BACKUP_FOLDER = "Download/Adnixus";
const DAY_MS = 86_400_000;
let running = false; // avvio e ritorno sull'app possono arrivare insieme: una copia sola

/** Ultimo esito: { at, name } dell'ultima copia riuscita e, se l'ultimo tentativo è fallito, { failedAt, error }. */
export const lastAutoBackup = () => storage.get(AUTO_BACKUP_KEY, null);

/** Serve una copia nuova? Sì senza copie o se l'ultima ha almeno AUTO_BACKUP_DAYS giorni; dopo un tentativo
 *  fallito si riprova il giorno dopo, non a ogni apertura. */
export const autoBackupDue = (last, now) =>
  (!last?.at || now - Date.parse(last.at) >= AUTO_BACKUP_DAYS * DAY_MS) && !(now - Date.parse(last?.failedAt) < DAY_MS);

export const autoBackupName = (now) => `adnixus-backup-${now.toISOString().slice(0, 10).replaceAll("-", "")}.json`;

/** Scrive la copia se è il momento. `request` è quella dell'API (senza server risponde il telefono).
 *  @returns true se ha scritto una copia, false se non serviva o non è riuscita */
export async function runAutoBackup({ request, plugin = globalThis.Capacitor?.Plugins?.FileSave, now = new Date() }) {
  if (!plugin?.autoSave) return false;
  const last = lastAutoBackup();
  if (running || !autoBackupDue(last, now)) return false;
  const fail = (error) => {
    storage.set(AUTO_BACKUP_KEY, { ...last, failedAt: now.toISOString(), error });
    log("warn", "backup", "Copia automatica del backup non riuscita", error);
    return false;
  };
  running = true;
  try {
    const file = await request("/api/backup");
    const name = autoBackupName(now);
    const r = await plugin.autoSave({ name, text: JSON.stringify(file), keep: AUTO_BACKUP_KEEP });
    if (!r?.saved) return fail(r?.reason || "non scritta");
    storage.set(AUTO_BACKUP_KEY, { at: now.toISOString(), name });
    log("info", "backup", "Copia automatica del backup scritta", `${AUTO_BACKUP_FOLDER}/${name}`);
    return true;
  } catch (e) {
    return fail(e?.message || String(e));
  } finally {
    running = false;
  }
}
