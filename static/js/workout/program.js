// La scheda come dato modificabile: funzioni pure sullo stato (testate in tests/js/program.test.mjs).
// La scheda del PDF resta la fonte autorevole: l'app non la cambia mai da sola. Le modifiche le fa l'utente
// dall'editor, e l'originale (`GET /api/v1/program/original`) serve a mostrare cosa è cambiato e a ripristinare.
// Un esercizio tolto o sostituito finisce in `exerciseArchive`: lo storico delle sedute continua ad avere un
// nome e l'esercizio si può riprendere quando se ne aggiunge uno.

import { dayLabel, weekSets } from "../constants.js";

export const MUSCLES = ["Petto", "Dorsali", "Spalle", "Bicipiti", "Tricipiti", "Quadricipiti", "Femorali", "Glutei", "Polpacci", "Lombari", "Addome", "Altro"];
// Gruppo principale degli esercizi della scheda, usato finché l'utente non ne sceglie uno nell'editor.
// È una classificazione dell'app (il PDF non la riporta): serve solo al conteggio delle serie per gruppo.
const DEFAULT_MUSCLE = {
  a1: "Dorsali", a2: "Spalle", a3: "Spalle", a4: "Femorali", a5: "Lombari", a6: "Tricipiti", a7: "Tricipiti",
  b1: "Petto", b2: "Petto", b3: "Spalle", b4: "Quadricipiti", b5: "Quadricipiti", b6: "Bicipiti", b7: "Bicipiti",
  c1: "Petto", c2: "Dorsali", c3: "Quadricipiti", c4: "Bicipiti", c5: "Polpacci",
};
export const muscleOf = (ex) => ex?.muscle || DEFAULT_MUSCLE[ex?.id] || "";

// Gli esercizi dei programmi messi da parte (D-060) contano come archiviati: lo storico conserva i nomi.
const archiveOf = (state) => [...(state.exerciseArchive || []), ...(state.programs || []).flatMap((p) => Object.values(p.routines).flat())];
const inRoutines = (state) => Object.values(state.routines).flat();

/** Un esercizio per id: prima nelle giornate, poi tra quelli archiviati. */
export const findExercise = (state, id) => inRoutines(state).find((e) => e.id === id) || archiveOf(state).find((e) => e.id === id) || null;

/** Video scelto per un esercizio (P2.11), ovunque compaia: giornate, archivio, altri programmi. "" = torna alla ricerca. */
export function setVideo(state, id, video) {
  const fix = (list) => list.map((e) => (e.id === id ? { ...e, video } : e));
  const routines = (r) => Object.fromEntries(Object.entries(r).map(([k, list]) => [k, fix(list)]));
  return {
    ...state,
    routines: routines(state.routines),
    ...(state.exerciseArchive ? { exerciseArchive: fix(state.exerciseArchive) } : {}),
    ...(state.programs ? { programs: state.programs.map((p) => ({ ...p, routines: routines(p.routines) })) } : {}),
  };
}

/** Esercizi tra cui scegliere quando se ne aggiunge o sostituisce uno: quelli delle giornate e gli archiviati,
 *  senza doppioni e senza quelli già presenti (`exclude` = id). */
export function library(state, exclude = []) {
  const seen = new Set(exclude);
  return [...inRoutines(state), ...archiveOf(state)].filter((e) => !seen.has(e.id) && seen.add(e.id));
}

const shape = (e) => JSON.stringify([e.name, e.reps, e.sets, e.video || "", e.rest ?? null, e.muscle || "", e.step ?? null, e.notes || "", e.group || "", e.load || null, e.perSide || null, e.progression || null]);

/** Come si leggono le serie di un esercizio (piano §7.3, D-091): unità del carico e delle ripetizioni. Solo
 *  etichette: i numeri registrati non vengono mai raddoppiati né convertiti. */
export const unitsOf = (ex) => ({
  kg: ex?.load === "perDumbbell" ? "kg per manubrio" : "kg",
  reps: ex?.perSide ? "rip. per lato" : "rip.",
  note: [ex?.load === "perDumbbell" ? "carico di un manubrio" : "", ex?.perSide ? "ripetizioni per lato" : ""].filter(Boolean).join(" · "), // per la storia dell'esercizio
});
export const sameExercise = (a, b) => shape(a) === shape(b);

/** Confronto di una giornata con quella del PDF.
 *  @returns {{modified, status: Map id → "changed"|"added", removed: [esercizi del PDF assenti], reordered}} */
export function routineChanges(list, original) {
  const byId = new Map(original.map((e) => [e.id, e]));
  const status = new Map();
  for (const e of list) {
    if (!byId.has(e.id)) status.set(e.id, "added");
    else if (!sameExercise(e, byId.get(e.id))) status.set(e.id, "changed");
  }
  const kept = list.filter((e) => byId.has(e.id)).map((e) => e.id);
  const removed = original.filter((e) => !kept.includes(e.id));
  const reordered = kept.join() !== original.filter((e) => kept.includes(e.id)).map((e) => e.id).join();
  return { modified: status.size > 0 || removed.length > 0 || reordered, status, removed, reordered };
}

/** Nuovo stato con la giornata `routine` sostituita da `list`; gli esercizi usciti dalle giornate vanno in
 *  archivio, quelli rientrati ne escono. */
export const DAY_KEYS = "ABCDEFGHIJKLMNOPQRST"; // 20 giornate, come `days.maxItems` del formato e `routines` in app/schemas.py
/** Prima lettera libera per una giornata nuova, o null se ce ne sono già 20. */
export const freeDayKey = (state) => [...DAY_KEYS].find((k) => !state.routines[k]) || null;

/** Copia di una giornata in una giornata nuova (piano §7.7, D-083): stessi esercizi (stesso id: lo storico è
 *  unico), stesse serie, superserie e istruzioni; nome "… (copia)". @returns {{state, key}} o null se ci sono già
 *  20 giornate. */
export function duplicateDay(state, routine) {
  const key = freeDayKey(state);
  if (!key) return null;
  const list = (state.routines[routine] || []).map((e) => ({ ...e, sets: [...e.sets] }));
  const named = withRoutine(state, key, list);
  return { state: { ...named, dayNames: { ...(state.dayNames || {}), [key]: `${dayLabel(state, routine)} (copia)`.slice(0, 40) } }, key };
}

/** Una seduta (di solito l'allenamento libero) diventa una giornata nuova del programma (piano §7.1, D-077): gli
 *  esercizi nell'ordine della seduta, con le serie fatte (confermate, senza riscaldamento) uguali in ogni settimana.
 *  Gli esercizi restano gli stessi (stesso id): lo storico continua. @returns {{state, key}} o null. */
export function dayFromSession(state, exercises, sets, weeks) {
  const key = freeDayKey(state);
  const done = (id) => sets.filter((s) => s.exercise_id === id && s.completed && s.kind !== "warmup").length;
  const list = exercises
    .map((ex) => ({ ex: findExercise(state, ex.id), count: done(ex.id) }))
    .filter((x) => x.ex && x.count)
    .map(({ ex, count }) => ({ ...ex, sets: Array(weeks).fill(count) }));
  return key && list.length ? { state: withRoutine(state, key, list), key } : null;
}

const withRoutine = (state, routine, list) => withRoutines(state, { ...state.routines, [routine]: list });
function withRoutines(state, routines) {
  const active = new Set(Object.values(routines).flat().map((e) => e.id));
  const dropped = Object.values(state.routines).flat().filter((e) => !active.has(e.id));
  const archive = [...archiveOf(state).filter((e) => !active.has(e.id) && !dropped.some((d) => d.id === e.id)), ...dropped];
  return { ...state, routines, exerciseArchive: archive };
}

/** Salva un esercizio: se c'è già nella giornata lo aggiorna sul posto, altrimenti lo aggiunge in fondo. */
export function saveExercise(state, routine, ex) {
  const list = state.routines[routine] || [];
  return withRoutine(state, routine, list.some((e) => e.id === ex.id) ? list.map((e) => (e.id === ex.id ? ex : e)) : [...list, ex]);
}
export const removeExercise = (state, routine, id) => withRoutine(state, routine, state.routines[routine].filter((e) => e.id !== id));
/** Rimette nella giornata un esercizio appena tolto, alla posizione che aveva ("Annulla"). */
export function insertExercise(state, routine, ex, index) {
  const list = state.routines[routine].filter((e) => e.id !== ex.id);
  return withRoutine(state, routine, [...list.slice(0, index), ex, ...list.slice(index)]);
}
/** Cambia alcuni campi di un esercizio ovunque si trovi (giornate e archivio): es. il recupero scelto in seduta. */
export function patchExercise(state, id, fields) {
  const patch = (list) => list.map((e) => (e.id === id ? { ...e, ...fields } : e));
  return { ...state, routines: Object.fromEntries(Object.entries(state.routines).map(([r, list]) => [r, patch(list)])), exerciseArchive: patch(archiveOf(state)) };
}
/** Un esercizio usato solo in una seduta va in archivio, così lo storico ha il suo nome. */
export const archiveExercise = (state, ex) => (findExercise(state, ex.id) ? state : { ...state, exerciseArchive: [...archiveOf(state), ex] });
/** Mette `ex` al posto dell'esercizio `id`, nella stessa posizione. */
export const replaceExercise = (state, routine, id, ex) => withRoutine(state, routine, state.routines[routine].map((e) => (e.id === id ? ex : e)));
/** Sposta l'esercizio di un posto (`dir` −1 = su, +1 = giù); ai bordi non cambia nulla. */
// ---- superserie (piano §7.1, D-078) ----
// Un esercizio ha `group` quando fa parte di una superserie: la superserie è la fila di esercizi VICINI con lo stesso
// `group` nella giornata. Il campo sta nella copia dell'esercizio di quella giornata, non negli altri giorni.

/** Indici [primo, ultimo] della superserie che contiene la posizione `i` (solo `i` se non è in una superserie). */
export function groupRun(list, i) {
  const g = list[i]?.group;
  if (!g) return [i, i];
  let [a, b] = [i, i];
  while (a > 0 && list[a - 1].group === g) a--;
  while (b < list.length - 1 && list[b + 1].group === g) b++;
  return [a, b];
}

/** Lega (o slega) l'esercizio alla posizione `i` con il successivo. Un esercizio rimasto solo perde `group`. */
export function toggleSuperset(state, routine, i, newGroupId) {
  const list = state.routines[routine].map((e) => ({ ...e }));
  if (i < 0 || i >= list.length - 1) return state;
  const joined = list[i].group && list[i].group === list[i + 1].group;
  if (joined) {
    const [, end] = groupRun(list, i);
    const g = newGroupId; // la parte dopo il taglio diventa una superserie a sé
    for (let k = i + 1; k <= end; k++) list[k].group = g;
  } else {
    const g = list[i].group || newGroupId;
    const [, end] = groupRun(list, i + 1);
    for (let k = groupRun(list, i)[0]; k <= end; k++) list[k].group = g;
  }
  list.forEach((e, k) => {
    const [a, b] = groupRun(list, k);
    if (a === b) delete e.group;
  });
  return withRoutine(state, routine, list);
}

/** In seduta, dopo la serie `idx` di `exId`: il prossimo esercizio della superserie che non ha ancora fatto la serie
 *  `idx` (si alterna senza recupero), oppure null (recupero). `exs` = esercizi della seduta con `planned`. */
export function supersetNext(exs, sets, exId, idx) {
  const at = exs.findIndex((e) => e.id === exId);
  if (at < 0) return null;
  const [, end] = groupRun(exs, at);
  const done = (id) => sets.some((s) => s.exercise_id === id && s.set_index === idx && s.completed);
  return exs.slice(at + 1, end + 1).find((e) => e.planned >= idx && !done(e.id)) || null;
}

export function moveExercise(state, routine, id, dir) {
  const list = [...state.routines[routine]];
  const from = list.findIndex((e) => e.id === id), to = from + dir;
  if (from < 0 || to < 0 || to >= list.length) return state;
  [list[from], list[to]] = [list[to], list[from]];
  return withRoutine(state, routine, list);
}
/** Sposta una giornata prima (-1) o dopo (+1) nel programma (piano §5.2, D-086): l'ordine delle chiavi di
 *  `routines` è l'ordine della rotazione (`nextInRotation`, `next_in_rotation`) e quello delle scelte. */
export function moveDay(state, routine, dir) {
  const keys = Object.keys(state.routines);
  const from = keys.indexOf(routine), to = from + dir;
  if (from < 0 || to < 0 || to >= keys.length) return state;
  [keys[from], keys[to]] = [keys[to], keys[from]];
  return { ...state, routines: Object.fromEntries(keys.map((k) => [k, state.routines[k]])) };
}
/** Riporta la giornata a quella del PDF; gli esercizi aggiunti dall'utente restano in archivio. */
export const restoreRoutine = (state, routine, original) => withRoutine(state, routine, original.map((e) => ({ ...e })));

/** Lo stesso movimento un'altra volta nella giornata (piano §5.1, D-063): copia di `ex` con un id suo, così
 *  serie, "ultima volta" e record restano separati; `of` dice di quale esercizio è un'altra occorrenza. */
export function repeatExercise(state, routine, ex, id) {
  const of = ex.of || ex.id;
  const n = (state.routines[routine] || []).filter((e) => (e.of || e.id) === of).length + 1;
  const base = findExercise(state, of)?.name || ex.name;
  return { ...ex, id, of, muscle: muscleOf(ex), name: `${base.slice(0, 112)} · ${n}ª` };
}

/** Serie per settimana con `n` dalla settimana `week` in poi (modifica "anche nel programma" dalla seduta, D-118);
 *  le settimane prima restano come sono, una colonna mancante prende il valore dell'ultima. */
export function setsFromWeek(sets, week, n) {
  const full = Array.from({ length: Math.max(sets.length, week) }, (_, i) => sets[Math.min(i, sets.length - 1)]);
  return full.map((v, i) => (i + 1 >= week ? n : v));
}

/** Serie previste per la settimana (oltre l'ultima colonna vale l'ultima). */
export const plannedSets = (ex, week) => Number(ex.sets[Math.min(Math.max(week, 1), ex.sets.length) - 1]) || 0;

/** Copia le serie della settimana `from` nelle settimane `first`–`last` delle giornate `days` (piano §5.2,
 *  D-089). @returns { state, changed: [{ routine, name, before, after }] }: `changed` è l'anteprima, vuota se
 *  non cambia nulla. Le altre settimane e le altre giornate restano come sono. */
export function copyWeek(state, days, from, first, last, weeks) {
  const changed = [];
  const routines = { ...state.routines };
  for (const r of days) {
    routines[r] = state.routines[r].map((ex) => {
      const sets = Array.from({ length: weeks }, (_, k) => plannedSets(ex, k + 1 >= first && k + 1 <= last ? from : k + 1));
      const before = Array.from({ length: weeks }, (_, k) => plannedSets(ex, k + 1));
      if (sets.join() === before.join()) return ex;
      changed.push({ routine: r, name: ex.name, before, after: sets });
      return { ...ex, sets };
    });
  }
  return { state: changed.length ? withRoutines(state, routines) : state, changed };
}

/**
 * Esercizi di UNA seduta: la giornata della scheda con le scelte fatte solo per oggi.
 * @param plan {skipped: {id: true}, swapped: {id: idSostituto}, added: [id], order: [id]} (tutto facoltativo)
 * @param loggedIds id degli esercizi con serie registrate nella seduta: compaiono sempre, anche se la scelta
 *                  è stata fatta su un altro dispositivo
 * @returns [{...esercizio, planned, swappedFor?: id dell'esercizio della scheda sostituito}]
 */
export function sessionExercises(state, routine, week, plan = {}, loggedIds = []) {
  const stub = (id) => findExercise(state, id) || { id, name: "Esercizio non più in scheda", reps: "", sets: [0], video: "" };
  const out = [];
  for (const ex of state.routines[routine] || []) {
    const swap = plan.swapped?.[ex.id];
    if (swap) out.push({ ...stub(swap), planned: weekSets(state, ex, week), swappedFor: ex.id });
    else if (!plan.skipped?.[ex.id] || loggedIds.includes(ex.id)) out.push({ ...ex, planned: weekSets(state, ex, week) });
  }
  for (const id of [...(plan.added || []), ...loggedIds]) {
    if (!out.some((e) => e.id === id)) out.push({ ...stub(id), planned: weekSets(state, stub(id), week), added: true });
  }
  const order = plan.order || [];
  const rank = (e) => (order.includes(e.id) ? order.indexOf(e.id) : order.length + out.indexOf(e));
  return order.length ? [...out].sort((a, b) => rank(a) - rank(b)) : out;
}

// ---- più programmi (D-060): uno attivo nelle parti di sempre dello stato, gli altri in `programs` ----
const PROGRAM_PARTS = ["routines", "dayNames", "schedule", "rotation", "programWeeks", "programFile", "deloadWeeks"];
export const EMPTY_PROGRAM = { routines: { A: [] }, authorProgram: false, rotation: true, schedule: {} };

export const programNameOf = (state) => state.programName || (state.authorProgram === false ? "Il mio programma" : "Programma del PDF");

/** Il programma attivo come voce di `programs`. */
export function currentProgram(state, newId, today) {
  const out = { id: state.programId || newId(), name: programNameOf(state), authorProgram: state.authorProgram !== false, savedAt: today };
  for (const k of PROGRAM_PARTS) if (state[k] != null) out[k] = state[k];
  return out;
}

/** Mette da parte il programma attivo e attiva `next` (una voce di `programs` o un programma nuovo con `name`).
 *  Il programma scelto riparte dalla prima settimana: inizio oggi, senza pausa né scelta di fine. */
export function activateProgram(state, next, newId, today) {
  const saved = currentProgram(state, newId, today);
  const { id, name, savedAt: _s, ...parts } = next;
  const out = { ...state, programs: [...(state.programs || []).filter((p) => p.id !== id), saved], programId: id || newId(), programName: name };
  for (const k of PROGRAM_PARTS) delete out[k];
  Object.assign(out, structuredClone(parts)); // mai lo stesso oggetto di EMPTY_PROGRAM o della voce salvata
  const { pausedSince: _p, keepLastWeek: _k, ...profile } = state.profile;
  out.profile = { ...profile, startDate: today, week: 1 };
  return out;
}

/** Copia del programma in uso tra i programmi salvati (piano §7.1), per un nuovo ciclo o una variante. Gli esercizi
 *  tengono gli stessi id: lo storico di un esercizio continua nella copia. Non è un programma importato. */
export function duplicateProgram(state, newId, today) {
  const { programFile: _f, ...copy } = structuredClone(currentProgram(state, newId, today));
  return { ...state, programs: [...(state.programs || []), { ...copy, id: newId(), name: `${copy.name.slice(0, 52)} (copia)` }] };
}

/** Elimina un programma messo da parte; i suoi esercizi passano nell'archivio, così lo storico conserva i nomi. */
export function dropProgram(state, id) {
  const gone = (state.programs || []).find((p) => p.id === id);
  if (!gone) return state;
  let out = { ...state, programs: state.programs.filter((p) => p !== gone) };
  for (const ex of Object.values(gone.routines).flat()) out = archiveExercise(out, ex);
  return out;
}

// ---- fotografia del programma nella seduta (D-061) ----
/** Cosa prevedeva il programma all'avvio della seduta: lo storico resta leggibile anche se il programma cambia. */
export function sessionPlan(state, routine, week) {
  return {
    program: programNameOf(state).slice(0, 60),
    day: dayLabel(state, routine).slice(0, 40),
    exercises: (state.routines[routine] || []).slice(0, 60).map((e) => ({
      id: e.id, name: e.name, reps: e.reps, sets: weekSets(state, e, week), rest: e.rest ?? null, muscle: muscleOf(e).slice(0, 30),
    })),
  };
}

/** Un esercizio come l'ha fissato la seduta più recente che lo contiene (per gli esercizi non più nel programma). */
export const planExercise = (sessions, id) => {
  for (const s of sessions || []) {
    const ex = s.plan?.exercises.find((e) => e.id === id);
    if (ex) return ex;
  }
  return null;
};

// ---- storico collegato tra esercizi (D-062) ----
// `exerciseLinks` = {id di prima: id di adesso}: l'utente dice che due esercizi sono lo stesso movimento.
// Nessuna serie registrata cambia: solo i calcoli dello storico leggono le serie di prima come di adesso.
const MAX_HOPS = 10;
export function linkTarget(links, id) {
  let out = id;
  for (let i = 0; i < MAX_HOPS && links?.[out]; i++) out = links[out];
  return out;
}

/** Collega lo storico di `from` a `to`; rifiutato se crea un giro (che `to` porti già a `from`) o è lo stesso. */
export function linkExercise(state, from, to) {
  if (from === to || linkTarget(state.exerciseLinks, to) === from) return state;
  return { ...state, exerciseLinks: { ...(state.exerciseLinks || {}), [from]: to } };
}

export function unlinkExercise(state, from) {
  const { [from]: _gone, ...rest } = state.exerciseLinks || {};
  return { ...state, exerciseLinks: rest };
}

/** Esercizi il cui storico confluisce in `id`. */
export const linkedTo = (state, id) => Object.keys(state.exerciseLinks || {}).filter((k) => k !== id && linkTarget(state.exerciseLinks, k) === id);

let linkCache = { sessions: null, links: null, out: null };
/** Le sedute per i calcoli dello storico: nelle sedute concluse le serie degli esercizi collegati prendono l'id di adesso. */
export function linkedSessions(state, sessions) {
  const links = state.exerciseLinks;
  if (!links || !Object.keys(links).length) return sessions;
  if (linkCache.sessions === sessions && linkCache.links === links) return linkCache.out;
  const out = sessions.map((s) => (s.status !== "done" || !s.sets?.some((x) => links[x.exercise_id]) ? s
    : { ...s, sets: s.sets.map((x) => (links[x.exercise_id] ? { ...x, exercise_id: linkTarget(links, x.exercise_id) } : x)) }));
  linkCache = { sessions, links, out };
  return out;
}

export const norm = (name) => name.trim().toLowerCase().replace(/\s+/g, " ");
/** Un esercizio che hai già, con lo stesso nome (senza badare a maiuscole e spazi). */
export const sameName = (state, name) => library(state).find((e) => norm(e.name) === norm(name)) || null;

// ---- versioni del programma (D-064) ----
// `programRevisions` = [{id, programId, savedAt, routines, dayNames?, programWeeks?}]: com'era il programma prima
// delle modifiche di un giorno. Al massimo una per programma e giorno; il calendario non fa parte della versione.
const REVISION_PARTS = ["routines", "dayNames", "programWeeks"];
export const MAX_REVISIONS = 30; // come `programRevisions` in app/schemas.py
const partsOf = (s) => JSON.stringify(REVISION_PARTS.map((k) => s[k] ?? null));

function pushRevision(state, from, today, newId) {
  const programId = state.programId || newId();
  const revs = state.programRevisions || [];
  if (revs.some((r) => r.programId === programId && partsOf(r) === partsOf(from))) return { ...state, programId };
  const rev = { id: newId(), programId, savedAt: today };
  for (const k of REVISION_PARTS) if (from[k] != null) rev[k] = structuredClone(from[k]);
  return { ...state, programId, programRevisions: [...revs, rev].slice(-MAX_REVISIONS) };
}

/** Prima di un salvataggio: se il programma in uso è cambiato rispetto a `base` (lo stato confermato dal server),
 *  la versione di `base` resta in `programRevisions`, se oggi non ce n'è già una. Un cambio di programma no. */
export function withRevision(base, next, today, newId) {
  if (!base || (base.programId || null) !== (next.programId || null) || partsOf(base) === partsOf(next)) return next;
  const id = next.programId;
  if (id && (next.programRevisions || []).some((r) => r.programId === id && r.savedAt === today)) return next;
  return pushRevision(next, base, today, newId);
}

/** Versioni del programma in uso, dalla più recente. */
export const revisionsOf = (state) => (state.programRevisions || []).filter((r) => r.programId === state.programId).reverse();

/** Cosa cambierebbe tornando a `rev`: esercizi che tornano, che escono e che cambiano. */
export function revisionChanges(state, rev) {
  const now = new Map(inRoutines(state).map((e) => [e.id, e]));
  const then = Object.values(rev.routines).flat();
  return {
    back: then.filter((e) => !now.has(e.id)),
    gone: [...now.values()].filter((e) => !then.some((t) => t.id === e.id)),
    changed: then.filter((e) => now.has(e.id) && !sameExercise(e, now.get(e.id))),
  };
}

/** Torna alla versione `rev`; quella attuale diventa a sua volta una versione, così il ritorno si può annullare.
 *  Gli esercizi che escono vanno in archivio; il calendario perde solo le giornate che non esistono più. */
export function restoreRevision(state, rev, today, newId) {
  const out = withRoutines(pushRevision(state, state, today, newId), structuredClone(rev.routines));
  for (const k of ["dayNames", "programWeeks"]) {
    if (rev[k] != null) out[k] = structuredClone(rev[k]);
    else delete out[k];
  }
  if (out.schedule) out.schedule = Object.fromEntries(Object.entries(out.schedule).filter(([, r]) => r in out.routines));
  return out;
}
