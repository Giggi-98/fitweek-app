// Ripristino da backup JSON: cosa viene sostituito e cosa resta (regole pure, FW-ARCH-001).
// Il server sostituisce sempre stato e sedute; gli altri domini solo se il file li contiene
// (stesso elenco e stesso ordine di BACKUP_OPTIONAL_DOMAINS in app/schemas.py). I backup più vecchi non li
// hanno tutti: quei dati restano come sono ora, e l'utente lo deve leggere PRIMA di confermare.
const ALWAYS = ["state", "workouts"];
const OPTIONAL = ["meal_templates", "meal_logs", "reminders", "foods", "sleep_logs", "exercise_notes", "grocery_spend", "health_days", "weight_logs"];
export const DOMAIN_LABELS = {
  state: "profilo, scheda, piano pasti, lista della spesa e dispensa",
  workouts: "sedute e serie di allenamento",
  meal_templates: "pasti abituali",
  meal_logs: "diario dei pasti",
  reminders: "promemoria",
  foods: "catalogo degli alimenti",
  sleep_logs: "sonno",
  exercise_notes: "note degli esercizi",
  grocery_spend: "spese settimanali",
  health_days: "passi, battito a riposo, HRV e SpO2 dall'orologio",
  weight_logs: "pesate",
};

export const isBackup = (obj) => /^fitweek-backup-v[1-6]$/.test(obj?.format || "");
// fino al v5 le pesate stanno nello stato (data.weights) e il ripristino le sostituisce comunque (D-116)
const hasDomain = (obj, d) => obj?.[d] != null || (d === "weight_logs" && obj?.format !== "fitweek-backup-v6");

/** @returns {{replaced: string[], kept: string[]}} chiavi dei domini, come nella risposta di /api/v1/restore */
export function restorePlan(obj) {
  const present = OPTIONAL.filter((d) => hasDomain(obj, d));
  return { replaced: [...ALWAYS, ...present], kept: OPTIONAL.filter((d) => !present.includes(d)) };
}

const list = (keys) => keys.map((k) => `• ${DOMAIN_LABELS[k] || k}`).join("\n");

/** Testo della conferma prima del ripristino. @param local senza server (D-100): nessuno ne salva una copia */
export function restoreConfirmText(obj, { local = false } = {}) {
  const { replaced, kept } = restorePlan(obj);
  return `Il ripristino SOSTITUISCE con il contenuto del backup:\n${list(replaced)}\n\n`
    + (kept.length
      ? `RESTANO come sono ora, perché questo backup non li contiene:\n${list(kept)}\n\n`
      : "")
    + (local
      ? "Prima di procedere il telefono mette da parte una copia dei dati attuali: dopo puoi tornarci da Impostazioni → Dati e accesso. Continuare?"
      : "Prima di procedere il server salva una copia di tutti i dati attuali. Continuare?");
}

/** Messaggio dopo il ripristino, dalla risposta del server. */
export function restoreDoneText(out) {
  const kept = out.kept || [];
  return `Backup ripristinato (${out.sessions} sedute)`
    + (kept.length ? `. Non toccati: ${kept.map((k) => DOMAIN_LABELS[k] || k).join(", ")}` : "");
}
