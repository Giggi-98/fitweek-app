// La seduta come dato persistente (D-102): scelte valide solo per questa seduta e stato di ogni esercizio.
// Regole pure; il logger (views/training.js) le usa per mostrare e per scrivere, il server nel telefono
// (localserver.js) per salvare. Lato server: `merge_layout` in app/workouts.py e `SessionLayoutPut` in
// app/schemas.py, con le stesse voci.
//
// `session.layout` = { v: {voce: valore}, at: {voce: orario ISO dell'ultima modifica} }. Voci:
//   order               ordine della seduta (id degli esercizi), solo se riordinata esplicitamente
//   closed.<id>  true   esercizio confermato completato dall'utente (D-023)
//   later.<id>   true   "Dopo": lasciato da riprendere, serie e bozza restano
//   skipped.<id> true   "Salta oggi": il lavoro rimasto è chiuso, le serie già fatte restano
//   added.<id>   true   aggiunto solo oggi
//   swapped.<id> <id2>  esercizio della giornata sostituito da <id2> prima di iniziarlo
//   replaced.<id> <id2> sostituito dopo alcune serie: le sue serie restano sue, il lavoro dopo va a <id2>
//   extra.<id>   n      serie in più (o in meno) rispetto alle previste, solo oggi
//   reps.<id>    "8-10" ripetizioni di oggi al posto di quelle della scheda (1.41, D-118)
//   rest.<id>    s      recupero di oggi in secondi al posto di quello della scheda (1.41, D-118)
// Ogni voce vince se la sua modifica è la più recente: due dispositivi che cambiano voci diverse non si
// sovrascrivono, e la coda può ripetere una scrittura senza effetti.
export const EMPTY_LAYOUT = Object.freeze({ v: {}, at: {} });
const ENTRY = /^(order|owner|(closed|later|skipped|added|swapped|replaced|extra|reps|rest)\.[A-Za-z0-9_-]{1,64})$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Come `valid_layout_value` in app/schemas.py. */
/** La seduta su cui lavora questo dispositivo (D-106): tra quelle aperte, quella che conduce (voce `owner`), se no
 *  quella che /today indica come attiva; le altre restano in `other_open`. */
export function ownSession(today, device) {
  const open = [today.active_session, ...(today.other_open || [])].filter(Boolean);
  const mine = open.find((s) => s.layout?.v?.owner === device) || today.active_session || null;
  return { ...today, active_session: mine, other_open: open.filter((s) => s !== mine) };
}

export function validChange(entry, value) {
  if (!ENTRY.test(entry)) return false;
  if (value === null) return entry !== "order";
  const kind = entry.split(".")[0];
  if (kind === "owner") return typeof value === "string" && ID.test(value); // dispositivo che conduce (D-106)
  if (kind === "order") return Array.isArray(value) && value.length <= 80 && value.every((x) => typeof x === "string" && ID.test(x));
  if (kind === "swapped" || kind === "replaced") return typeof value === "string" && ID.test(value);
  if (kind === "extra") return Number.isInteger(value) && value >= -20 && value <= 20;
  if (kind === "reps") return typeof value === "string" && value.trim().length > 0 && value.length <= 20;
  if (kind === "rest") return Number.isInteger(value) && value >= 0 && value <= 900;
  return value === true;
}

const newer = (stored, incoming) => stored && Date.parse(stored) > Date.parse(incoming);

/** Come `merge_layout` in app/workouts.py. @returns {layout, stale: voci scartate perché più vecchie} */
export function mergeLayout(layout = EMPTY_LAYOUT, changes, at) {
  const v = { ...layout.v }, times = { ...layout.at };
  const stale = [];
  for (const [entry, value] of Object.entries(changes)) {
    if (newer(times[entry], at)) {
      stale.push(entry);
      continue;
    }
    times[entry] = at;
    if (value === null) delete v[entry];
    else v[entry] = value;
  }
  return { layout: { v, at: times }, stale };
}

/** Le scelte della seduta in forma comoda: piano per `sessionExercises` (program.js) e mappe per esercizio. */
export function choicesOf(layout = EMPTY_LAYOUT) {
  const c = { skipped: {}, swapped: {}, added: [], order: layout.v.order || [], closed: {}, later: {}, extra: {}, replaced: {}, reps: {}, rest: {} };
  for (const [entry, value] of Object.entries(layout.v)) {
    const [kind, id] = entry.split(".");
    if (kind === "added") c.added.push(id);
    else if (kind !== "order" && kind !== "owner") c[kind][id] = value; // owner: chi conduce, non un esercizio
  }
  return c;
}

// Una serie di lavoro per il conteggio: confermata e non di riscaldamento (anche a corpo libero, senza kg).
const workDone = (sets, exId) => sets.filter((s) => s.exercise_id === exId && s.completed && s.kind !== "warmup").length;
const anyDone = (sets, exId) => sets.some((s) => s.exercise_id === exId && s.completed);

/** Stato di un esercizio nella seduta: not_started | partial | done | skipped | later | replaced.
 *  Solo le azioni dell'utente chiudono un esercizio: aprirne un altro (focus) non cambia nulla. */
export function exerciseStatus(c, sets, exId) {
  if (c.replaced[exId]) return "replaced";
  if (c.closed[exId]) return "done";
  if (c.skipped[exId]) return "skipped";
  if (c.later[exId]) return "later";
  return anyDone(sets, exId) ? "partial" : "not_started";
}

const OPEN = new Set(["not_started", "partial"]);
/** Prossimo esercizio da proporre: il primo ancora aperto; finiti quelli, il primo lasciato a "Dopo". */
export function nextExercise(exs, c, sets) {
  return exs.find((ex) => OPEN.has(exerciseStatus(c, sets, ex.id))) || exs.find((ex) => exerciseStatus(c, sets, ex.id) === "later") || null;
}

/** Serie previste di un esercizio oggi: previste + extra; per uno saltato o sostituito dopo averlo iniziato,
 *  solo quelle di lavoro già fatte (il resto è chiuso o passato all'esercizio nuovo, che ne eredita le previste). */
export function plannedToday(ex, c, sets, exs) {
  const status = exerciseStatus(c, sets, ex.id);
  if (status === "skipped" || status === "replaced") return workDone(sets, ex.id);
  const from = exs.find((e) => c.replaced[e.id] === ex.id);
  const base = from ? Math.max(0, from.planned - workDone(sets, from.id)) : ex.planned;
  return Math.max(0, base + (c.extra[ex.id] || 0));
}

/** Avanzamento della seduta: serie di lavoro fatte contro previste, esercizio per esercizio. Riscaldamento e serie
 *  oltre le previste non riempiono le previste di un altro esercizio; il conteggio non dice se carichi e ripetizioni
 *  erano quelli previsti. */
export function progressOf(exs, c, sets) {
  let planned = 0, done = 0;
  for (const ex of exs) {
    const p = plannedToday(ex, c, sets, exs);
    planned += p;
    done += Math.min(p, workDone(sets, ex.id));
  }
  return { planned, done };
}

// ---- azioni: restituiscono le voci da cambiare (mergeLayout + PUT /layout) -------------------------
export const close = (exId, on = true) => ({ [`closed.${exId}`]: on || null, [`later.${exId}`]: null });
export const later = (exId, on = true) => ({ [`later.${exId}`]: on || null });

/** "Salta oggi": un esercizio aggiunto e mai iniziato esce dalla seduta; altrimenti il lavoro rimasto si chiude e
 *  le serie già fatte restano. */
export function skipToday(ex, sets) {
  if (ex.added && !anyDone(sets, ex.id)) return { [`added.${ex.id}`]: null };
  const base = !anyDone(sets, ex.id) && ex.swappedFor ? ex.swappedFor : ex.id;
  return { [`skipped.${base}`]: true, [`later.${ex.id}`]: null, ...(base !== ex.id ? { [`swapped.${base}`]: null } : {}) };
}
export const unskip = (exId) => ({ [`skipped.${exId}`]: null });

/** Sostituisce un esercizio. Prima di iniziarlo: la scelta è per l'esercizio della giornata (`swapped`). Dopo alcune
 *  serie: quelle restano all'esercizio originale (nessuna serie viene rinominata), il nuovo entra subito dopo e
 *  riceve il lavoro rimasto (`replaced`). @returns null se il nuovo è già nella seduta */
export function swap(exs, sets, ex, newId) {
  if (exs.some((e) => e.id === newId)) return null;
  if (!anyDone(sets, ex.id)) return { [`swapped.${ex.swappedFor || ex.id}`]: newId };
  const ids = exs.map((e) => e.id);
  ids.splice(ids.indexOf(ex.id) + 1, 0, newId);
  return { [`replaced.${ex.id}`]: newId, [`added.${newId}`]: true, order: ids, [`later.${ex.id}`]: null };
}

export const addToday = (exs, newId) => (exs.some((e) => e.id === newId) ? null : { [`added.${newId}`]: true });
export const extraSets = (c, exId, delta) => ({ [`extra.${exId}`]: (c.extra[exId] || 0) + delta || null });
/** Ripetizioni e recupero solo per oggi (D-118): null torna a quelli della scheda. */
export const repsToday = (exId, reps) => ({ [`reps.${exId}`]: reps || null });
export const restToday = (exId, seconds) => ({ [`rest.${exId}`]: seconds ?? null });

/** Riordino esplicito, valido solo per questa seduta. */
export function move(exs, exId, dir) {
  const ids = exs.map((e) => e.id), at = ids.indexOf(exId), to = at + dir;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  [ids[at], ids[to]] = [ids[to], ids[at]];
  return { order: ids };
}

/** Scelte fatte con un'app fino alla 1.29.0, rimaste solo sul telefono (`fitweek.workoutEdits.v1`): le voci da
 *  scrivere nella seduta, una volta. */
export function fromDeviceEdits({ plan = {}, closed = {}, extra = {} }) {
  const out = {};
  for (const [id, on] of Object.entries(plan.skipped || {})) if (on) out[`skipped.${id}`] = true;
  for (const [id, to] of Object.entries(plan.swapped || {})) if (to) out[`swapped.${id}`] = to;
  for (const id of plan.added || []) out[`added.${id}`] = true;
  if (plan.order?.length) out.order = plan.order;
  for (const [id, on] of Object.entries(closed)) if (on) out[`closed.${id}`] = true;
  for (const [id, n] of Object.entries(extra)) if (n) out[`extra.${id}`] = Math.max(-20, Math.min(20, n));
  return Object.fromEntries(Object.entries(out).filter(([k, v]) => validChange(k, v)));
}
