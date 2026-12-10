// Primo avvio guidato (D-104): modello e operazioni della bozza, senza interfaccia (la disegna la fase grafica).
// Quattro passi con id stabili; la schermata di benvenuto ("Inizia", "Ripristina backup", collegamento a un server)
// sta fuori dai passi e il server non è mai un passo obbligatorio.
//
// Bozza: { id, version, status: open|completed|abandoned|unrecoverable, createdAt, updatedAt, lastValid, data, result? }
//   data.preferences = { units: "kg"|"lb", theme?: "auto"|"dark"|"light" }  (nessun dato corporeo)
//   data.program     = { mode: "create"|"import"|"free"|"later", name?, day?, text?, exercise?: {id, name, isNew}, pdf? }
//                      (day = nome della prima giornata; exercise = primo esercizio del libero, solo una bozza;
//                       pdf = conversione del PDF con una chat in corso: "Riprendi importazione" dopo)
//   data.rhythm      = { mode: "fixed"|"rotation", weekdays?: [0..6] } (solo per "create" e "import")
// Regole: tornare indietro non cancella gli altri passi; finché non si completa, lo stato dell'app non cambia;
// completare due volte non crea due programmi né due sedute (id derivati dall'id della bozza).
import { FREE_ROUTINE } from "./constants.js";
import { activateProgram } from "./workout/program.js";
import { readProgramFile, toSavedProgram } from "./workout/programfile.js";
import { hasDurableOutbox, metaGet, metaPut } from "./archive.js";
import { storage } from "./util.js";

export const WIZARD_VERSION = 1;
export const STEPS = ["preferences", "program", "rhythm", "summary"];
const PROGRAM_MODES = ["create", "import", "free", "later"];
const RHYTHM_MODES = ["fixed", "rotation"];

export const newDraft = (id, now) => ({ id, version: WIZARD_VERSION, status: "open", createdAt: now, updatedAt: now, lastValid: null, data: {} });

/** I passi pertinenti: senza un programma da creare o importare il ritmo non c'è. */
export function stepsFor(draft) {
  const mode = draft.data.program?.mode;
  return STEPS.filter((s) => s !== "rhythm" || mode === "create" || mode === "import");
}

/** Errori di un passo (testi da mostrare), [] se è valido. */
export function validateStep(draft, step) {
  const d = draft.data;
  if (step === "preferences") return ["kg", "lb"].includes(d.preferences?.units) ? [] : ["Scegli kg o lb"];
  if (step === "program") {
    const p = d.program;
    if (!PROGRAM_MODES.includes(p?.mode)) return ["Scegli come cominciare"];
    if (p.mode === "create" && !(typeof p.name === "string" && p.name.trim().length >= 1 && p.name.trim().length <= 60)) return ["Dai un nome al programma (al massimo 60 caratteri)"];
    if (p.mode === "import") {
      const read = readProgramFile(p.text || "");
      if (read.errors) return read.errors.map((e) => e.message || String(e));
    }
    return [];
  }
  if (step === "rhythm") {
    const r = d.rhythm;
    if (!RHYTHM_MODES.includes(r?.mode)) return ["Scegli giorni fissi o rotazione"];
    if (r.mode === "fixed" && !(Array.isArray(r.weekdays) && r.weekdays.length && r.weekdays.every((w) => Number.isInteger(w) && w >= 0 && w <= 6) && new Set(r.weekdays).size === r.weekdays.length)) return ["Scegli almeno un giorno"];
    return [];
  }
  if (step === "summary") return stepsFor(draft).filter((s) => s !== "summary").flatMap((s) => validateStep(draft, s));
  return [`Passo sconosciuto: ${step}`];
}

/** Ultimo passo valido in fila (da qui si riprende la bozza), null se nemmeno il primo. */
function lastValidOf(draft) {
  let last = null;
  for (const s of stepsFor(draft).filter((x) => x !== "summary")) {
    if (validateStep(draft, s).length) break;
    last = s;
  }
  return last;
}

/** Salva i valori di un passo; gli altri restano come sono. */
export function setStep(draft, step, values, now) {
  if (draft.status !== "open" || !STEPS.includes(step) || step === "summary") return draft;
  const next = { ...draft, updatedAt: now, data: { ...draft.data, [step]: structuredClone(values) } };
  return { ...next, lastValid: lastValidOf(next) };
}

/** Il passo da mostrare quando si riprende: quello dopo l'ultimo valido. */
export function resumeStep(draft) {
  const steps = stepsFor(draft);
  return draft.lastValid ? steps[Math.min(steps.indexOf(draft.lastValid) + 1, steps.length - 1)] : steps[0];
}

export const abandon = (draft, now) => (draft.status === "open" ? { ...draft, status: "abandoned", updatedAt: now } : draft);

const programIdOf = (draft) => `p-${draft.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}`;
export const freeSessionIdOf = (draft) => `w-${draft.id}`.slice(0, 64);

/** Giornate del programma sui giorni scelti, in ordine e a giro. */
const scheduleFor = (routines, weekdays) => Object.fromEntries([...weekdays].sort((a, b) => a - b).map((w, i) => [w, Object.keys(routines)[i % Object.keys(routines).length]]));

/** Cosa cambierebbe completando la bozza (per il riepilogo): righe {what, value}. */
export function summaryOf(draft) {
  const d = draft.data;
  const rows = [{ what: "Unità", value: d.preferences?.units === "lb" ? "libbre (lb)" : "chilogrammi (kg)" }];
  const p = d.program;
  if (p?.mode === "create") rows.push({ what: "Programma", value: `nuovo: ${p.name.trim()}` });
  if (p?.mode === "import") rows.push({ what: "Programma", value: `importato: ${readProgramFile(p.text).file?.program.title || "—"}` });
  if (p?.mode === "free") rows.push({ what: "Programma", value: "nessuno: comincia un allenamento libero" });
  if (p?.mode === "later") rows.push({ what: "Programma", value: "lo scegli più tardi" });
  if (stepsFor(draft).includes("rhythm")) rows.push({ what: "Ritmo", value: d.rhythm?.mode === "fixed" ? `giorni fissi (${d.rhythm.weekdays.length} a settimana)` : "rotazione: la giornata dopo l'ultima fatta" });
  return rows;
}

/**
 * Completa la bozza: un'azione sola, da ripetere senza effetti.
 * @param ctx { newId, today (ISO giorno), now (ISO) }
 * @returns { draft, state, prefs: {massUnit}|null, session: {id, routine, week, date}|null, already }
 *   `state` è lo stato da salvare (uguale a quello ricevuto se non c'è nulla da cambiare); `session` la seduta di
 *   allenamento libero da creare, con id fisso: una seconda creazione con lo stesso id non ne fa un'altra.
 */
export function complete(draft, state, { newId, today, now }) {
  if (draft.status === "completed") return { draft, state, prefs: null, session: null, already: true };
  const errors = draft.status === "open" ? validateStep(draft, "summary") : ["Bozza non più aperta"];
  if (errors.length) return { draft, state, prefs: null, session: null, already: false, errors };
  const { program: p, rhythm: r, preferences } = draft.data;
  const id = programIdOf(draft);
  let next = state;
  const exists = state.programId === id || (state.programs || []).some((x) => x.id === id);
  if (!exists && (p.mode === "create" || p.mode === "import")) {
    const read = p.mode === "import" ? readProgramFile(p.text) : null;
    const day = typeof p.day === "string" && p.day.trim() ? { A: p.day.trim().slice(0, 40) } : {};
    const base = read ? toSavedProgram(read.file, read.checks, newId, () => id, today) : { id, name: p.name.trim(), routines: { A: [] }, dayNames: day, authorProgram: false };
    const rhythm = r.mode === "fixed" ? { rotation: false, schedule: scheduleFor(base.routines, r.weekdays) } : { rotation: true, schedule: {} };
    next = withoutEmptyStart(state, activateProgram(state, { ...base, ...rhythm }, newId, today));
  }
  const ex = p.mode === "free" && p.exercise?.id ? { exercise: { id: p.exercise.id, name: String(p.exercise.name || "").slice(0, 120), isNew: Boolean(p.exercise.isNew) } } : {};
  const session = p.mode === "free" ? { id: freeSessionIdOf(draft), routine: FREE_ROUTINE, week: 1, date: today, ...ex } : null;
  const done = { ...draft, status: "completed", updatedAt: now, result: { programId: exists || p.mode === "create" || p.mode === "import" ? id : null, sessionId: session?.id || null } };
  return { draft: done, state: next, prefs: { massUnit: preferences.units, theme: preferences.theme || "auto" }, session, already: false };
}

/** Su un'installazione nuova il programma vuoto di partenza non va tra i programmi salvati: completare il primo avvio
 *  non lascia un "Il mio programma" vuoto accanto a quello creato o importato. */
function withoutEmptyStart(before, after) {
  const empty = Object.values(before.routines || {}).every((l) => !l.length) && !before.programFile;
  if (!empty) return after;
  const startId = after.programs.at(-1)?.id;
  return { ...after, programs: after.programs.filter((x) => !(x.id === startId && Object.values(x.routines || {}).every((l) => !l.length))) };
}

/** Bozza letta dal telefono: della versione attuale, aggiornata da una precedente, oppure non più proseguibile in
 *  automatico (versione più nuova o forma sconosciuta): allora resta tutta in `recovered`, senza perdere nulla. */
const UPGRADES = {}; // versione → funzione che porta alla successiva; nessuna versione precedente pubblicata
export function migrateDraft(raw, now) {
  if (raw == null) return null;
  let d = raw;
  while (d && Number.isInteger(d.version) && d.version < WIZARD_VERSION && UPGRADES[d.version]) d = UPGRADES[d.version](d);
  const ok = d && d.version === WIZARD_VERSION && typeof d.id === "string" && d.data && typeof d.data === "object" && ["open", "completed", "abandoned"].includes(d.status);
  return ok ? d : { ...newDraft(String(raw?.id || "recuperata"), now), status: "unrecoverable", recovered: raw };
}

// ---- sul telefono -----------------------------------------------------------------------------------
// localStorage (scritto su disco dalla WebView in ritardo) e, nell'app Android, la tabella `meta` dell'archivio
// SQLite: vale la copia aggiornata più di recente. La persistenza non dipende dalle schermate.
const DRAFT_KEY = "fitweek.setupDraft.v1";

/** @returns la bozza salvata (aggiornata con `migrateDraft`) o null */
export async function loadDraft(now) {
  const local = storage.get(DRAFT_KEY, null);
  const durable = hasDurableOutbox() ? await metaGet("setupDraft").catch(() => null) : null;
  const newest = [local, durable].filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  return migrateDraft(newest, now);
}

/** @returns true se la bozza è salvata sul telefono (commit SQLite nell'app Android, localStorage nel browser) */
export async function saveDraft(draft) {
  const inStorage = storage.set(DRAFT_KEY, draft);
  if (!hasDurableOutbox()) return inStorage;
  return metaPut("setupDraft", draft).then(() => true, () => false);
}

let finishing = null;
/** L'azione finale del wizard (D-104): applica lo stato e le preferenze, crea la seduta libera con il suo id fisso e
 *  solo dopo salva la bozza come completata. Un secondo tocco mentre è in corso riceve lo stesso esito; dopo un
 *  arresto a metà si può ripetere (programma e seduta hanno id derivati dalla bozza: nessun doppione).
 *  @param deps { state, ctx, persistState(state) → Promise<bool>, createSession(s) → Promise, applyPrefs(p) }
 *  @returns Promise<{ok, draft, errors?, already?}> */
export function finishDraft(draft, deps) {
  finishing ||= (async () => {
    const r = complete(draft, deps.state, deps.ctx);
    if (r.errors) return { ok: false, draft, errors: r.errors };
    if (r.already) return { ok: true, draft, already: true };
    if (r.state !== deps.state && !(await deps.persistState(r.state))) return { ok: false, draft, errors: ["Programma non salvato sul telefono: riprova"] };
    deps.applyPrefs(r.prefs);
    if (r.session) await deps.createSession(r.session);
    await saveDraft(r.draft);
    return { ok: true, draft: r.draft };
  })().finally(() => (finishing = null));
  return finishing;
}
