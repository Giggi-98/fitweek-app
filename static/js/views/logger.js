// Seduta in corso (FITWEEK_02 §7–§9): un esercizio alla volta, la prossima serie come bozza, "Registra serie" in un
// solo blocco in basso. L'ordine lo decide l'utente: il pannello "Esercizi" apre qualunque esercizio senza chiudere
// gli altri. Le regole della seduta sono in workout/session.js (D-102), quelle della serie in workout/setrecord.js
// (D-101); qui si mostra e si scrive. Il focus (esercizio aperto) è del telefono e non si sincronizza.
import { CARDIO_MIN, FREE_ROUTINE, cardioBpm, dayLabel, routineInfo, sessionLabel, weeksOf } from "../constants.js";
import { icon } from "../icons.js";
import { haptic } from "../motion.js";
import { deviceId } from "../platform.js";
import { app, persistState, refreshWorkouts } from "../store.js";
import { choices, openModal, closeModal, toast } from "../ui.js";
import { nextSet as savedSet, putBody } from "../workout/setrecord.js";
import { $, esc, fmtClock, fmtDate, fmtNum, isoDate, num, storage, uid } from "../util.js";
import { commit, enqueue, flush, pendingCount } from "../workout/queue.js";
import { addToday as addTodayChange, choicesOf, close, exerciseStatus, extraSets, fromDeviceEdits, later, mergeLayout, move, nextExercise, ownSession, plannedToday, progressOf as sessionProgress, skipToday, swap, unskip } from "../workout/session.js";
import { paintRest, prefs, restEnd, startRest, stopRest, stopRestFrom } from "../workout/timer.js";
import { PLATES, platesPerSide, RECORD_LABEL, exerciseBests, exerciseSummary, goalFor, previousFor, repRange, setRecords, warmupSets } from "../workout/calc.js";
import { equipmentOf } from "../workout/catalog.js";
import { openExercisePage, openPicker, restLabel } from "../workout/exercise.js";
import { canReadHealth, heartLive, importHealth } from "../watch.js";
import { setHeart } from "../health.js";
import { heartChart, setHeartList } from "../workout/heart.js";
import { defaultStep, fmtW, fromUnit, inputW, massUnit, stepOfUnit, toUnit, typedKg } from "../units.js";
import { archiveExercise, dayFromSession, findExercise, freeDayKey, groupRun, linkedSessions, patchExercise, sessionExercises, sessionPlan, supersetNext, unitsOf } from "../workout/program.js";
import { startRoutine } from "./training.js";

const EDITS_KEY = "fitweek.workoutEdits.v1";
const FOCUS_KEY = "fitweek.loggerFocus.v1";
const DELETED_KEY = "fitweek.deletedSets.v1";
const TIP_KEY = "fitweek.loggerTip.v1";
const COOLDOWN_MS = 700; // dopo una registrazione: un secondo tocco involontario non registra la bozza successiva

// editing: {ex, idx} serie registrata in modifica · saving: chiave → "saving"|"error" · errors: campo → testo
// summary: seduta appena conclusa · rir: la riga RIR della bozza è aperta
const ui = { editing: null, saving: new Map(), errors: {}, summary: null, rir: false, note: false, busy: false, cooldown: 0, justDone: null };

// ---- dati derivati ------------------------------------------------------------------------
export const active = () => app.today?.active_session || null;
const choicesFor = (session) => choicesOf(session.layout);
/** Esercizi della seduta (giornata del programma con le scelte di oggi), serie previste oggi e stato di ognuno. */
function exercisesOf(session, c = choicesFor(session)) {
  const exs = sessionExercises(app.state, session.routine, session.week, c, [...new Set(session.sets.map((x) => x.exercise_id))]);
  return exs.map((ex) => ({ ...ex, today: plannedToday(ex, c, session.sets, exs), status: exerciseStatus(c, session.sets, ex.id) }));
}
const history = () => linkedSessions(app.state, app.sessions);
/** Precedente comparabile: ultima volta del movimento o della stessa giornata (preferenze); il libero usa il movimento. */
const lastTime = (session, exId) =>
  previousFor(history().filter((x) => x.id !== session.id), exId, session.routine, session.routine === FREE_ROUTINE ? "movement" : prefs().compareWith);
const lastDone = (routine, exceptId) => app.sessions.find((s) => s.routine === routine && s.status === "done" && s.id !== exceptId) || null;
const setsOf = (session, exId) => (session?.sets || []).filter((s) => s.exercise_id === exId).sort((a, b) => a.set_index - b.set_index);
const logged = (session, exId, idx) => (session?.sets || []).find((s) => s.exercise_id === exId && s.set_index === idx);
const kgStepOf = (exId) => stepOfUnit(findExercise(app.state, exId)?.step) || stepOfUnit(prefs().kgStep) || defaultStep();
const parseNum = (v) => (String(v ?? "").trim() === "" ? null : num(String(v).replace(",", "."), null));
const fmtSet = (s) => `${s.kg == null ? "—" : `${fmtW(s.kg)} ${massUnit()}`} × ${s.reps ?? "—"}`;
const workDone = (session, exId) => setsOf(session, exId).filter((s) => s.completed && s.kind !== "warmup").length;
export function progressOf(session) {
  const c = choicesFor(session);
  return sessionProgress(sessionExercises(app.state, session.routine, session.week, c, [...new Set(session.sets.map((x) => x.exercise_id))]), c, session.sets);
}

/** Bozze della seduta sul telefono: valori scritti, tipo e RIR di una serie non ancora registrata. */
function edits(sessionId) {
  const e = storage.get(EDITS_KEY, null);
  return e && e.sessionId === sessionId ? { values: {}, kinds: {}, rirs: {}, ...e } : { sessionId, values: {}, kinds: {}, rirs: {} };
}
const saveEdits = (e) => storage.set(EDITS_KEY, e);

const KINDS = ["normal", "warmup", "drop", "failure"];
const KIND_NAME = { normal: "Normale", warmup: "Riscaldamento", drop: "Drop set", failure: "A cedimento" };
const KIND_MARK = { warmup: "R", drop: "D", failure: "C" };
const RIR_CHOICES = [[0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4+"]];

// ---- focus: l'esercizio aperto su questo telefono ---------------------------------------------------
function focusOf(session, exs) {
  const saved = storage.get(FOCUS_KEY, null);
  const keep = saved?.sessionId === session.id && exs.find((e) => e.id === saved.exId);
  return keep || nextExercise(exs, choicesFor(session), session.sets) || exs[0] || null;
}
function setFocus(session, exId) {
  storage.set(FOCUS_KEY, { sessionId: session.id, exId });
  ui.editing = null;
  ui.errors = {};
  ui.rir = false;
  ui.note = false;
}

/** Posizioni delle serie di riscaldamento di un esercizio, registrate o in bozza: non tolgono posto alle previste. */
function warmIndexes(session, ex, ed = edits(session.id)) {
  const out = new Set(setsOf(session, ex.id).filter((x) => x.kind === "warmup").map((x) => x.set_index));
  for (const [key, kind] of Object.entries(ed.kinds)) if (kind === "warmup" && key.startsWith(`${ex.id}:`)) out.add(num(key.slice(ex.id.length + 1)));
  return out;
}
/** Numero della serie di lavoro in posizione `idx` (le serie dell'ultima volta non contano il riscaldamento). */
const workIndex = (session, ex, idx) => idx - [...warmIndexes(session, ex)].filter((i) => i < idx).length;

/** La prossima serie da registrare: la prima prevista (riscaldamento compreso) non ancora fatta, poi una in più. */
function draftIndex(session, ex) {
  const last = ex.today + warmIndexes(session, ex).size;
  for (let i = 1; i <= last; i++) if (!logged(session, ex.id, i)?.completed) return i;
  return Math.max(last, 0, ...setsOf(session, ex.id).map((x) => x.set_index)) + 1;
}

/** Valori proposti e da dove vengono (§7 "Provenienza delle proposte"): bozza scritta, serie di prima in questa
 *  seduta, precedente comparabile, ripetizioni fisse del programma; altrimenti vuoto. Un intervallo di ripetizioni
 *  non diventa un numero inventato. */
function proposal(session, ex, idx, ed) {
  const typed = ed.values[`${ex.id}:${idx}`];
  if (typed) return { kg: typed.kg, reps: typed.reps, from: "Scritto da te" };
  const own = logged(session, ex.id, idx);
  if (own && !own.completed) return { kg: own.kg, reps: own.reps, from: "Scritto da te" };
  const before = setsOf(session, ex.id).filter((x) => x.completed && x.set_index < idx && x.kind !== "warmup").pop();
  if (before) return { kg: before.kg, reps: before.reps, from: `Come la serie ${before.set_index}` };
  const last = lastTime(session, ex.id);
  const p = last?.sets[workIndex(session, ex, idx) - 1] || last?.sets.at(-1);
  if (p) return { kg: p.kg, reps: p.reps, from: `Come l'ultima volta · ${fmtDate(last.date)}` };
  const fixed = /^\d{1,3}$/.test(String(ex.reps).trim()) ? Number(ex.reps) : null;
  return { kg: null, reps: fixed, from: fixed != null ? "Ripetizioni dal programma" : "" };
}

// ---- intestazione e righe ---------------------------------------------------------------------------
const elapsed = (iso) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
};
// Cronometro della seduta: aggiorna solo il suo testo, mai la pagina.
setInterval(() => {
  const el = document.getElementById("wk-elapsed");
  const s = active();
  if (el && s?.started_at) el.textContent = elapsed(s.started_at);
}, 30_000);

/** Battito dal vivo dall'orologio (app Android con Health Connect). */
function liveHeart(session) {
  if (!canReadHealth()) return "";
  const v = heartLive.sessionId === session.id ? heartLive.value : null;
  if (!v) return `<span id="wk-heart">${icon("heart-pulse", "sm")}in attesa dell'orologio</span>`;
  const last = [...session.sets].filter((x) => x.completed && x.logged_at).sort((a, b) => a.logged_at.localeCompare(b.logged_at)).pop();
  const peak = last && setHeart(v.curve, session.started_at, session.sets).get(`${last.exercise_id}:${last.set_index}`)?.peak;
  return `<span id="wk-heart" title="Media ${esc(v.avg)}, massimo ${esc(v.max)} bpm">${icon("heart-pulse", "sm")}${esc(v.bpm)} bpm${peak ? ` · picco ultima serie ${esc(peak)}` : ""}</span>`;
}
globalThis.addEventListener?.("fitweek:heart-live", () => {
  const el = document.getElementById("wk-heart");
  const s = active();
  if (el && s) el.outerHTML = liveHeart(s);
});
globalThis.addEventListener?.("fitweek:health-status", () => {
  const fresh = ui.summary && app.sessions.find((x) => x.id === ui.summary.id);
  if (!fresh || fresh.heart === ui.summary.heart) return;
  ui.summary = fresh;
  if (app.view === "log") app.render();
});

/** Data di inizio, se la seduta non è di oggi (rimasta aperta dal giorno prima). */
const openSince = (s) => (s.date !== isoDate() ? ` · aperta dal ${fmtDate(s.date)}` : "");

/** Sedute su più dispositivi (D-106): chi conduce questa e quali altre sono aperte. */
function devicesNote(session) {
  const owner = session.layout?.v?.owner;
  const elsewhere = owner && owner !== deviceId()
    ? `<div class="note">${icon("smartphone")}<div><strong>Seduta in corso su un altro dispositivo</strong><p>Le serie segnate qui e là si uniscono.</p><button type="button" class="btn small" data-take-over>Continua qui</button></div></div>`
    : "";
  const others = (app.today.other_open || []).map((o) =>
    `<div class="note">${icon("triangle-alert")}<div><strong>Un'altra seduta è aperta</strong><p>${esc(sessionLabel(app.state, o))} del ${esc(fmtDate(o.date))}, ${esc(o.sets.length)} serie. Si tengono tutte e due.</p><div class="button-row"><button type="button" class="btn small" data-open-other="${esc(o.id)}">Apri questa</button><button type="button" class="btn small ghost" data-finish-other="${esc(o.id)}">Concludila</button></div></div></div>`).join("");
  return elsewhere + others;
}

/** Questo dispositivo passa a condurre `s` (e lascia quella che conduceva). */
function lead(s) {
  const mine = active();
  if (mine && mine !== s && mine.layout?.v?.owner === deviceId()) changeLayout({ owner: null }, mine);
  changeLayout({ owner: deviceId() }, s);
  app.today = ownSession(app.today, deviceId());
  commit();
}

const STATUS_TEXT = { later: "Da riprendere", skipped: "Saltato oggi", replaced: "Sostituito", done: "Chiuso per oggi" };
/** Stato breve di un esercizio per l'elenco: lavoro reale contro previsto, senza dire più di quello che i dati dicono. */
function statusLine(session, ex, c) {
  const n = workDone(session, ex.id);
  if (ex.status === "replaced") return `Sostituito da ${findExercise(app.state, c.replaced[ex.id])?.name || "un altro esercizio"}${n ? ` · ${n} serie` : ""}`;
  if (ex.status === "skipped") return `Saltato oggi${n ? ` · ${n} serie fatte` : ""}`;
  if (ex.status === "done") return `Chiuso per oggi · ${n} ${n === 1 ? "serie" : "serie"}`;
  if (ex.status === "later") return `Da riprendere${n ? ` · ${n} di ${ex.today}` : ""}`;
  if (ex.today && n >= ex.today) return `${n} di ${ex.today} serie · previste fatte`;
  if (n) return `${n} di ${ex.today} serie`;
  return `Da fare · ${ex.today} ${ex.today === 1 ? "serie" : "serie"}`;
}
const reached = (session, ex) => ex.status === "done" || (ex.today > 0 && workDone(session, ex.id) >= ex.today);
const isOpen = (ex) => ["not_started", "partial", "later"].includes(ex.status);

// ---- render -------------------------------------------------------------------------------
export function render() {
  if (ui.summary) return renderSummary(ui.summary);
  const s = active();
  if (!s) return `<div class="empty-state"><h2>Nessuna seduta aperta</h2><p class="muted">Inizia un allenamento da Allenamento.</p><a class="btn primary" href="#training">Vai ad Allenamento</a></div>`;
  return renderSession(s);
}

function renderSession(session) {
  adoptDeviceEdits(session);
  const c = choicesFor(session);
  const exs = exercisesOf(session, c);
  const ex = focusOf(session, exs);
  const counted = exs.filter((e) => e.status !== "replaced");
  const doneCount = counted.filter((e) => reached(session, e)).length;
  const meta = [session.routine === FREE_ROUTINE ? "" : `Settimana ${esc(session.week)}`, `<span id="wk-elapsed">${session.started_at ? elapsed(session.started_at) : "—"}</span>`].filter(Boolean).join(" · ");
  const tip = storage.get(TIP_KEY, null) ? "" : `<div class="note tip">${icon("info")}<div><p>Registra la serie dopo averla fatta. Puoi cambiare esercizio quando vuoi.</p></div><button type="button" class="icon-btn" data-tip-close aria-label="Chiudi l'indicazione">${icon("x", "sm")}</button></div>`;
  return `<div class="logger">
    <header class="lg-head">
      <a class="lg-back" href="#training" aria-label="Torna ad Allenamento (la seduta resta aperta)">${icon("chevron-left", "sm")}Allenamento</a>
      <button type="button" class="icon-btn" data-session-menu aria-label="Azioni della seduta">${icon("ellipsis")}</button>
      <div class="lg-title"><h1>${esc(sessionLabel(app.state, session))}</h1><p class="lg-meta">${meta}${esc(openSince(session))}${liveHeart(session) ? ` · ${liveHeart(session)}` : ""}</p></div>
    </header>
    ${devicesNote(session)}
    <button type="button" class="lg-exlist" data-exercises aria-haspopup="dialog" aria-label="Esercizi: ${doneCount} di ${counted.length} con le serie previste registrate. Apri l'elenco">
      <span>Esercizi</span><strong class="num">${doneCount}/${counted.length}</strong>${icon("chevron-right", "sm")}
    </button>
    ${tip}
    ${ex ? exerciseBlock(session, ex, exs, c) : `<div class="empty-state"><p class="muted">Nessun esercizio in questa seduta.</p><button type="button" class="btn" data-add-today>${icon("plus", "sm")}Aggiungi esercizio</button></div>`}
    ${dock(session, ex)}
  </div>`;
}

function exerciseBlock(session, ex, exs, c) {
  const ed = edits(session.id);
  const units = unitsOf(ex);
  const presc = [`${ex.today} ${ex.today === 1 ? "serie" : "serie"}`, `${ex.reps} ${units.reps === "rip." ? "ripetizioni" : units.reps}`, restLabel(ex)].join(" · ");
  const at = exs.indexOf(ex);
  const [a, b] = groupRun(exs, at);
  const group = a === b ? "" : `<p class="lg-group">${icon("link", "sm")}Superserie · ${at - a + 1} di ${b - a + 1}${exs[at + 1] && at < b ? ` · poi ${esc(exs[at + 1].name)}` : ""}</p>`;
  const note = ex.swappedFor ? `Al posto di ${findExercise(app.state, ex.swappedFor)?.name || ""}, solo oggi` : ex.added ? "Aggiunto oggi" : "";
  const status = ex.status === "later" || !isOpen(ex) ? `<span class="tag">${esc(STATUS_TEXT[ex.status])}</span>` : "";
  const editable = isOpen(ex);
  return `<section class="lg-ex" id="ex-${esc(ex.id)}" aria-labelledby="lg-ex-name">
    <div class="lg-ex-head">
      <h2 id="lg-ex-name">${esc(ex.name)}</h2>
      ${editable && ex.status !== "later" ? `<button type="button" class="btn small ghost" data-later="${esc(ex.id)}">Dopo</button>` : ""}
      <button type="button" class="icon-btn" data-ex-menu="${esc(ex.id)}" aria-label="Azioni per ${esc(ex.name)}">${icon("ellipsis")}</button>
    </div>
    <p class="lg-presc">${esc(presc)}${ex.load === "perDumbbell" ? ` · ${massUnit()} di un manubrio` : ""}${ex.perSide ? " · per lato" : ""} ${status}</p>
    ${note ? `<p class="lg-note">${esc(note)}</p>` : ""}${group}
    ${reference(session, ex)}
    ${ex.notes ? `<p class="lg-instr">${icon("list-checks", "sm")}<span>${esc(ex.notes)}</span></p>` : ""}
    ${app.exNotes[ex.id] ? `<button type="button" class="lg-mynote" data-note-ex="${esc(ex.id)}">${icon("notebook-pen", "sm")}<span>${esc(app.exNotes[ex.id])}</span></button>` : ""}
    ${editable ? warmupOffer(session, ex, ed) : ""}
    ${setList(session, ex)}
    ${editable ? `<button type="button" class="link-btn lg-extra" data-extra-set="${esc(ex.id)}">${icon("plus", "sm")}Serie in più, solo oggi</button>` : ""}
    ${deletedNote(session, ex)}
    ${editable || ui.editing?.ex === ex.id ? editor(session, ex, ed) : closedNote(ex)}
    ${supersetHint(session, exs, ex)}
  </section>`;
}

/** Riscaldamento proposto (P2.13) prima della prima serie di un esercizio con carico: si aggiunge con un tocco come
 *  bozze di tipo riscaldamento, da confermare una per una; non conta in volume e record (`isWork`). */
function warmupFor(session, ex, ed) {
  const last = lastTime(session, ex.id);
  const goal = prefs().goals && last ? goalFor(ex.progression, last.sets, 1, repRange(ex.reps), kgStepOf(ex.id)) : null;
  const work = goal?.kg ?? proposal(session, ex, 1, ed).kg;
  const bar = ex.load !== "perDumbbell" && equipmentOf(ex.name) === "Bilanciere" ? BARS[0] : 0;
  return { bar, sets: warmupSets(work, kgStepOf(ex.id), bar) };
}
function warmupOffer(session, ex, ed) {
  if (ui.editing || setsOf(session, ex.id).length || warmIndexes(session, ex, ed).size) return "";
  const { bar, sets } = warmupFor(session, ex, ed);
  if (!sets.length) return "";
  const plates = (kg) => {
    if (!bar || massUnit() !== "kg") return "";
    const r = platesPerSide(kg, bar);
    return r.perSide.length ? `${r.perSide.map((p) => fmtNum(p)).join(" + ")} per lato` : "solo bilanciere";
  };
  return `<div class="lg-warm">
    <div class="lg-warm-head"><span class="eyebrow">Riscaldamento proposto</span><button type="button" class="btn small" data-warmup="${esc(ex.id)}">${icon("plus", "sm")}Aggiungi</button></div>
    <ol class="lg-warm-list">${sets.map((w) => `<li><strong class="num">${esc(fmtW(w.kg))} ${massUnit()} × ${w.reps}</strong>${plates(w.kg) ? `<small>${esc(plates(w.kg))}</small>` : ""}</li>`).join("")}</ol>
  </div>`;
}
function addWarmup(s, exId) {
  const ex = exercisesOf(s).find((e) => e.id === exId);
  const ed = edits(s.id);
  const before = structuredClone(ed);
  const { sets } = warmupFor(s, ex, ed);
  sets.forEach((w, i) => {
    ed.values[`${exId}:${i + 1}`] = { kg: w.kg, reps: w.reps };
    ed.kinds[`${exId}:${i + 1}`] = "warmup";
  });
  saveEdits(ed);
  toast(`${sets.length} ${sets.length === 1 ? "serie" : "serie"} di riscaldamento da confermare`, { action: "Annulla", onAction: () => (saveEdits(before), app.render()) });
}

/** Precedente: contesto, non consiglio. Dichiara da quale giornata viene. */
function reference(session, ex) {
  const last = lastTime(session, ex.id);
  if (!last) return `<p class="lg-ref">Nessun precedente: il primo riferimento sarà questa seduta.</p>`;
  const idx = workIndex(session, ex, ui.editing?.ex === ex.id ? ui.editing.idx : draftIndex(session, ex));
  const p = last.sets[idx - 1] || last.sets.at(-1);
  const where = last.routine === session.routine ? "Ultima nella stessa giornata" : `Ultima volta · ${dayLabel(app.state, last.routine)}`;
  return `<p class="lg-ref">${esc(where)} · <strong>${esc(fmtSet(p))}</strong> <span class="muted">${esc(fmtDate(last.date))}</span></p>`;
}

function setList(session, ex) {
  const sets = setsOf(session, ex.id).filter((s) => s.completed || ui.saving.has(`${ex.id}:${s.set_index}`));
  if (!sets.length) return "";
  const bests = exerciseBests(history(), ex.id, session.id);
  const row = (s) => {
    const key = `${ex.id}:${s.set_index}`;
    const state = ui.saving.get(key);
    const records = s.completed ? setRecords(bests, s) : [];
    const editing = ui.editing?.ex === ex.id && ui.editing.idx === s.set_index;
    const mark = records.length ? icon("trophy", "sm") : KIND_MARK[s.kind] || s.set_index;
    const what = `Serie ${s.set_index}${s.kind !== "normal" ? `, ${KIND_NAME[s.kind].toLowerCase()}` : ""}: ${fmtSet(s)}${s.rir != null ? `, RIR ${s.rir}` : ""}${s.note ? `, nota: ${s.note}` : ""}${records.length ? `, record di ${records.map((r) => RECORD_LABEL[r]).join(" e ")}` : ""}`;
    const right = state === "saving" ? `<span class="lg-set-state">Salvataggio…</span>`
      : state === "error" ? `<span class="lg-set-state bad">Non salvata</span>`
      : `<span class="lg-set-state ok" aria-hidden="true">${icon("check", "sm")}</span>`;
    return `<li><button type="button" class="lg-set ${editing ? "editing" : ""} ${state || ""} ${ui.justDone === key ? "just" : ""} ${records.length ? "pr" : ""}" data-edit-set="${s.set_index}" aria-label="${esc(what)}. ${state === "error" ? "Non salvata sul telefono: tocca per riprovare" : "Tocca per modificare"}">
      <span class="lg-set-n">${mark}</span><span class="num">${s.kg == null ? "—" : `${fmtW(s.kg)} ${massUnit()}`}</span><span class="num">${esc(s.reps ?? "—")}${s.rir != null ? `<small> · RIR ${esc(s.rir)}</small>` : ""}</span>${right}${s.note ? `<span class="lg-set-note">${esc(s.note)}</span>` : ""}
    </button></li>`;
  };
  return `<div class="lg-sets"><div class="lg-sets-head" aria-hidden="true"><span>Serie</span><span>Carico</span><span>Rip.</span><span></span></div><ol aria-label="Serie registrate">${sets.map(row).join("")}</ol></div>`;
}

/** Serie eliminate di questa seduta: recuperabili anche dopo che l'avviso è sparito. */
function deletedNote(session, ex) {
  const d = storage.get(DELETED_KEY, null);
  const mine = d?.sessionId === session.id ? d.sets.filter((s) => s.exercise_id === ex.id) : [];
  if (!mine.length) return "";
  return `<button type="button" class="link-btn small" data-restore-sets="${esc(ex.id)}">${icon("undo-2", "sm")}Ripristina ${mine.length === 1 ? "la serie eliminata" : `${mine.length} serie eliminate`}</button>`;
}

function closedNote(ex) {
  const back = ex.status === "skipped" ? "data-unskip" : ex.status === "done" ? "data-reopen-ex" : "";
  return `<div class="note">${icon("circle-check")}<div><p>${esc(ex.status === "replaced" ? "Il lavoro che resta passa all'esercizio sostitutivo." : STATUS_TEXT[ex.status])}</p>${back ? `<button type="button" class="btn small" ${back}="${esc(ex.id)}">Riapri</button>` : ""}</div></div>`;
}

/** Superserie: il prossimo membro è una proposta raggiungibile, non un obbligo. */
function supersetHint(session, exs, ex) {
  const last = setsOf(session, ex.id).filter((s) => s.completed).pop();
  const next = last && supersetNext(exs, session.sets, ex.id, last.set_index);
  return next ? `<button type="button" class="lg-next" data-focus="${esc(next.id)}">Prossimo nel gruppo: <strong>${esc(next.name)}</strong>, serie ${esc(last.set_index)}${icon("chevron-right", "sm")}</button>` : "";
}

/** Editor della prossima serie (bozza) o della serie in modifica. Due campi grandi, etichette sopra, valori veri. */
function editor(session, ex, ed) {
  const editing = ui.editing?.ex === ex.id ? ui.editing : null;
  const idx = editing ? editing.idx : draftIndex(session, ex);
  const key = `${ex.id}:${idx}`;
  const own = editing ? logged(session, ex.id, idx) : null;
  const v = own ? { kg: own.kg, reps: own.reps, from: "" } : proposal(session, ex, idx, ed);
  const kind = own?.kind || ed.kinds[key] || "normal";
  const rir = own ? own.rir : ed.rirs[key] ?? null;
  const note = own ? own.note || "" : ed.values[key]?.note ?? logged(session, ex.id, idx)?.note ?? "";
  const extra = !editing && idx > ex.today + warmIndexes(session, ex, ed).size;
  const head = editing ? `Modifica serie ${idx}` : `Serie ${idx}${kind === "warmup" ? " · riscaldamento" : extra ? " · in più" : ""} · bozza`;
  const units = unitsOf(ex);
  const kgLabel = `${massUnit()}${ex.load === "perDumbbell" ? " · per manubrio" : ""}`;
  const repsLabel = ex.perSide ? "ripetizioni per lato" : "ripetizioni";
  const err = (f) => (ui.errors[f] ? `<p class="lg-err" id="lg-${f}-err">${esc(ui.errors[f])}</p>` : "");
  const step = fmtW(kgStepOf(ex.id), 2);
  return `<form class="lg-editor ${editing ? "is-editing" : ""}" id="lg-editor" data-ex="${esc(ex.id)}" data-idx="${idx}" novalidate aria-label="${esc(head)}">
    <div class="lg-editor-head"><span class="eyebrow">${esc(head)}</span>${v.from ? `<span class="lg-source">${esc(v.from)}</span>` : ""}</div>
    ${kind === "warmup" ? "" : goalLine(session, ex, idx, editing)}
    <div class="lg-fields">
      <div class="lg-field">
        <label for="lg-kg">${esc(kgLabel)}</label>
        <div class="lg-stepper"><button type="button" data-step="kg" data-dir="-1" aria-label="Meno ${esc(step)} ${massUnit()}">${icon("minus")}</button><input id="lg-kg" name="kg" data-field="kg" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" value="${esc(inputW(v.kg))}" data-kg="${esc(v.kg ?? "")}" ${ui.errors.kg ? 'aria-invalid="true" aria-describedby="lg-kg-err"' : ""}><button type="button" data-step="kg" data-dir="1" aria-label="Più ${esc(step)} ${massUnit()}">${icon("plus")}</button></div>
        ${err("kg")}
      </div>
      <div class="lg-field">
        <label for="lg-reps">${esc(repsLabel)}</label>
        <div class="lg-stepper"><button type="button" data-step="reps" data-dir="-1" aria-label="Una ripetizione in meno">${icon("minus")}</button><input id="lg-reps" name="reps" data-field="reps" type="text" inputmode="numeric" autocomplete="off" enterkeyhint="done" value="${esc(v.reps ?? "")}" placeholder="${esc(units.reps === "rip." ? String(ex.reps) : "")}" ${ui.errors.reps ? 'aria-invalid="true" aria-describedby="lg-reps-err"' : ""}><button type="button" data-step="reps" data-dir="1" aria-label="Una ripetizione in più">${icon("plus")}</button></div>
        ${err("reps")}
      </div>
    </div>
    <div class="lg-extra">
      <button type="button" class="link-btn small" data-kind aria-label="Tipo di serie: ${esc(KIND_NAME[kind])}. Tocca per cambiarlo">Tipo · ${esc(KIND_NAME[kind])}</button>
      <button type="button" class="link-btn small" data-rir-toggle aria-expanded="${ui.rir}">RIR${rir != null ? ` · ${rir === 4 ? "4+" : rir}` : ""}</button>
      <button type="button" class="link-btn small" data-setnote-toggle aria-expanded="${ui.note || Boolean(note)}">Nota${note ? " · scritta" : ""}</button>
      ${editing ? `<button type="button" class="link-btn small danger" data-delete-set="${idx}">Elimina serie</button>` : ""}
    </div>
    ${ui.note || note ? `<div class="field lg-setnote"><label for="lg-note">Nota della serie</label><input id="lg-note" data-field="note" maxlength="200" autocomplete="off" enterkeyhint="done" value="${esc(note)}" placeholder="es. presa larga, gomito sensibile"></div>` : ""}
    ${ui.rir ? `<div class="lg-rir" role="group" aria-label="Ripetizioni di riserva (facoltativo)">${RIR_CHOICES.map(([val, l]) => `<button type="button" class="chip ${rir === val ? "active" : ""}" aria-pressed="${rir === val}" data-rir="${val}">${l}</button>`).join("")}</div>` : ""}
  </form>`;
}

/** Obiettivo dalla progressione dell'esercizio: una proposta da accettare con "Usa", mai scritta da sola nei campi. */
function goalLine(session, ex, idx, editing) {
  if (editing || !prefs().goals) return "";
  const last = lastTime(session, ex.id);
  const goal = last && goalFor(ex.progression, last.sets, workIndex(session, ex, idx), repRange(ex.reps), kgStepOf(ex.id));
  const typed = edits(session.id).values[`${ex.id}:${idx}`];
  if (!goal || (typed && typed.kg === goal.kg && typed.reps === goal.reps)) return "";
  return `<div class="lg-goal"><span>Obiettivo dalla progressione: <strong class="num">${fmtW(goal.kg)} ${massUnit()} × ${goal.reps}</strong></span><button type="button" class="btn small" data-goal="${esc(ex.id)}:${idx}" data-kg="${goal.kg}" data-reps="${goal.reps}">Usa</button></div>`;
}

/** Il solo blocco di comandi in basso: recupero compatto, poi l'azione primaria. */
function dock(session, ex) {
  if (!ex) return ""; // nessun esercizio: l'unica azione è "Aggiungi esercizio"
  const editing = ui.editing && ex && ui.editing.ex === ex.id;
  const saving = ui.busy;
  const rest = ex ? findExercise(app.state, ex.id)?.rest || prefs().restSeconds : prefs().restSeconds;
  const primary = !ex ? "" : isOpen(ex) || editing
    ? `<button type="button" class="btn primary lg-record" data-record ${saving ? 'aria-disabled="true"' : ""}>${saving ? "Salvataggio…" : editing ? "Salva modifica" : "Registra serie"}</button>`
    : nextOpen(session) ? `<button type="button" class="btn primary lg-record" data-focus="${esc(nextOpen(session).id)}">Apri ${esc(nextOpen(session).name)}</button>`
    : `<button type="button" class="btn primary lg-record" data-finish>Termina allenamento</button>`;
  return `<div class="lg-dock" data-dock>
    <div class="lg-rest">
      <div class="lg-rest-live js-rest-live"><span class="js-rest-label eyebrow">Recupero</span><strong class="js-rest-time num lg-timer"></strong></div>
      <div class="lg-rest-idle"><span class="eyebrow">Recupero</span><span class="num">${esc(fmtClock(rest))} dopo la serie</span></div>
      <div class="lg-rest-actions">
        <button type="button" class="btn small" data-rest-plus aria-label="Aggiungi 15 secondi al recupero">+15 s</button>
        <button type="button" class="icon-btn js-rest-live" data-rest-stop aria-label="Termina il recupero">${icon("x", "sm")}</button>
      </div>
    </div>
    ${editing ? `<div class="lg-dock-row"><button type="button" class="btn ghost" data-cancel-edit>Annulla</button>${primary}</div>` : primary}
  </div>`;
}
const nextOpen = (session) => {
  const exs = exercisesOf(session);
  return exs.find((e) => isOpen(e) && !reached(session, e)) || null;
};

// ---- elenco degli esercizi (pannello dal basso) -----------------------------------------------
function openExerciseList() {
  const s = active();
  const c = choicesFor(s);
  const exs = exercisesOf(s, c);
  const current = focusOf(s, exs);
  const row = (ex, i) => {
    const on = ex.id === current?.id;
    const mark = reached(s, ex) ? icon("check", "sm") : ex.status === "later" ? `<span class="tag">Dopo</span>` : "";
    return `<li><button type="button" class="sheet-row ${on ? "open" : ""}" data-pick-ex="${esc(ex.id)}" ${on ? 'aria-current="true"' : ""}>
      <span class="sheet-n num" aria-hidden="true">${i + 1}</span>
      <span class="sheet-main"><strong>${esc(ex.name)}</strong><small>${esc(statusLine(s, ex, c))}</small></span>
      <span class="sheet-mark">${on ? `<span class="tag accent">Aperto</span>` : mark}</span>
    </button></li>`;
  };
  const info = routineInfo(app.state, s.routine);
  const busy = current && isOpen(current) && current.status !== "later";
  openModal(
    `<div class="sheet-head"><h2 id="modal-title">Esercizi</h2><p class="muted">${esc(sessionLabel(app.state, s))} · cambia quando vuoi</p></div>
    <ol class="sheet-list">${exs.map(row).join("")}</ol>
    <div class="sheet-tools">
      <button type="button" class="link-btn" data-m="add">${icon("plus", "sm")}Aggiungi esercizio</button>
      ${info?.cardio ? `<button type="button" class="link-btn" data-m="cardio" aria-pressed="${Boolean(s.cardio_min)}">${icon(s.cardio_min ? "circle-check" : "timer", "sm")}${esc(info.cardio)} · ${CARDIO_MIN}′ (riferimento PDF ${cardioBpm(s.week)} BPM)</button>` : ""}
    </div>
    ${busy ? `<div class="sheet-busy"><strong>Macchina occupata?</strong><p class="muted">${esc(current.name)} resta da fare. La scheda non cambia.</p></div>` : ""}
    <div class="sheet-actions">${busy ? `<button type="button" class="btn" data-m="later">Fallo dopo</button>` : ""}<button type="button" class="btn primary" data-m="close">Torna alla serie</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.pickEx) return setFocus(s, t.dataset.pickEx), app.render(), true;
      if (t.dataset.m === "later") {
        markLater(s, current);
        app.render();
        return true;
      }
      if (t.dataset.m === "add") return addToday(), false;
      if (t.dataset.m === "cardio") {
        patchSession({ cardio_min: s.cardio_min ? null : CARDIO_MIN }, "cardio");
        app.render();
        return true;
      }
      return false;
    },
    { layout: "sheet" },
  );
}

/** "Dopo": l'esercizio resta da riprendere (non saltato) e si apre il prossimo ancora da fare. */
function markLater(s, ex) {
  changeLayout(later(ex.id));
  const next = exercisesOf(s).find((e) => e.id !== ex.id && isOpen(e) && e.status !== "later" && !reached(s, e));
  if (next) setFocus(s, next.id);
  announce(`${ex.name}: da riprendere${next ? `. Aperto ${next.name}` : ""}`);
}

// ---- riepilogo ------------------------------------------------------------------------------
function heartSummaryBlock(s) {
  if (!s.heart) return "";
  const nameOf = (id) => findExercise(app.state, id)?.name;
  return `<details class="sum-more"><summary>Battito: media ${esc(s.heart.avg_bpm)}, massimo ${esc(s.heart.max_bpm)} bpm</summary>${heartChart(s, nameOf)}${setHeartList(s, nameOf)}</details>`;
}

function summaryText(s) {
  const { done } = progressOf(s);
  const rows = exercisesOf(s).map((ex) => ({ ex, sum: exerciseSummary(history(), s, ex.id) })).filter((x) => x.sum);
  return [
    `${sessionLabel(app.state, s)} · ${fmtDate(s.date)}`,
    `${done} serie${s.duration_min != null ? ` · ${Math.round(s.duration_min)} min` : ""}`,
    ...rows.map(({ ex, sum }) => `${ex.name}: ${fmtSet(sum.top)}${sum.records.length ? " · record" : ""}`),
  ].join("\n");
}

async function shareSummary(s) {
  const text = summaryText(s);
  try {
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    toast("Riepilogo copiato");
  } catch (e) {
    if (e.name !== "AbortError") toast("Condivisione non riuscita");
  }
}

function renderSummary(summary) {
  const s = app.sessions.find((x) => x.id === summary.id) || summary;
  const c = choicesFor(s);
  const exs = exercisesOf(s, c);
  const { planned, done } = progressOf(s);
  const rows = exs.map((ex) => ({ ex, sum: exerciseSummary(history(), s, ex.id) })).filter((x) => x.sum);
  const records = rows.filter((x) => x.sum.records.length);
  const open = exs.filter((ex) => isOpen(ex) && workDone(s, ex.id) < ex.today);
  const line = ({ ex, sum }) => `<li><span>${esc(ex.name)}</span><span class="num">${esc(String(setsOf(s, ex.id).filter((x) => x.completed).length))} serie · migliore ${esc(fmtSet(sum.top))}${sum.records.length ? ` ${icon("trophy", "sm")}` : ""}</span></li>`;
  return `<section class="summary">
    <span class="summary-mark" data-brand></span>
    <p class="eyebrow">Seduta registrata · ${esc(fmtDate(s.date))}</p>
    <h1>${esc(sessionLabel(app.state, s))}</h1>
    <dl class="summary-facts">
      <div><dt>Serie</dt><dd class="num">${done}<small>/${planned}</small></dd></div>
      <div><dt>Durata</dt><dd class="num">${s.duration_min != null ? `${esc(Math.round(s.duration_min))}<small> min</small>` : "—"}</dd></div>
      ${records.length ? `<div><dt>Record</dt><dd class="num">${records.length}</dd></div>` : ""}
    </dl>
    ${open.length ? `<p class="muted">Non svolto oggi: ${esc(open.map((e) => e.name).join(", "))}.</p>` : ""}
    ${rows.length ? `<ul class="summary-list">${rows.map(line).join("")}</ul>` : ""}
    ${heartSummaryBlock(s)}
    <button class="btn primary xl full" data-close-summary>Fatto</button>
    <div class="button-row center"><button class="btn ghost" data-share-summary>Condividi il riepilogo</button>${s.routine === FREE_ROUTINE && rows.length ? `<button class="btn ghost" data-save-as-day>Salva come giornata</button>` : ""}</div>
  </section>`;
}

// ---- orologio Wear OS (wear.js, D-044) -------------------------------------------------------------
/** Prossima serie da fare per l'orologio: l'esercizio aperto sul telefono, poi il primo ancora da fare. */
function watchNext(s) {
  const ed = edits(s.id);
  const exs = exercisesOf(s);
  const focus = focusOf(s, exs);
  for (const ex of [focus, ...exs.filter((e) => e !== focus && isOpen(e))].filter(Boolean)) {
    if (!isOpen(ex)) continue;
    const idx = draftIndex(s, ex);
    const v = proposal(s, ex, idx, ed);
    return { ex, idx, planned: Math.max(ex.today, idx), kg: v.kg, reps: v.reps ?? num(String(ex.reps).split(/[–-]/)[0]) };
  }
  return null;
}

export function watchState() {
  const s = active();
  if (!s) return { active: false, routine: startRoutine() };
  const n = watchNext(s);
  return { active: true, sid: s.id, routine: s.routine, exercise: n?.ex.name || "", exId: n?.ex.id || "", idx: n?.idx || 0, planned: n?.planned || 0, kg: n?.kg ?? null, reps: n?.reps ?? 0, restEnd: restEnd() };
}

/** "Serie fatta" dall'orologio: vale solo per la serie indicata dal messaggio, mai per il focus del telefono. */
export function setFromWatch({ sid, exId, idx, kg, reps }) {
  const s = active();
  if (!s || (sid && sid !== s.id) || !exercisesOf(s).some((ex) => ex.id === exId) || !(idx >= 1) || logged(s, exId, idx)?.completed) return false;
  if (!(reps >= 0 && reps <= 500) || (kg != null && !(kg >= 0 && kg <= 1000))) return false;
  writeSet(s, exId, idx, { kg: kg ?? null, reps }, true);
  restOrNext(s, exId, idx);
  ui.justDone = `${exId}:${idx}`;
  return true;
}

// ---- scritture ------------------------------------------------------------------------------
const sessionPath = (s) => `/api/v1/workout-sessions/${encodeURIComponent(s.id)}`;
const setPath = (s, ex, idx) => `${sessionPath(s)}/sets/${encodeURIComponent(ex)}/${idx}`;

/** Crea la seduta (una sola volta, con il suo id) e la fa condurre a questo dispositivo (D-106). */
export function startSession(routine, week, date = isoDate(), id = uid()) {
  const s = {
    id, routine, week, date, status: "in_progress", started_at: new Date().toISOString(),
    ended_at: null, duration_min: null, cardio_min: null, notes: "", sets: [], plan: sessionPlan(app.state, routine, week),
    layout: { v: {}, at: {} }, rev: 1,
  };
  enqueue("POST", "/api/v1/workout-sessions", { id: s.id, routine, week, date, plan: s.plan }, `create:${s.id}`);
  changeLayout({ owner: deviceId() }, s);
  app.today.active_session = s;
  storage.remove(FOCUS_KEY);
  stopRest();
  return s;
}

/** Registra o aggiorna una serie. RIR, tipo, id e tempi si rimandano a ogni modifica; il momento in cui è stata
 *  segnata non cambia con una correzione (D-101). @returns la promessa di enqueue ({ok, persisted}) */
export function writeSet(session, exId, idx, values, completed, opts = {}) {
  const saved = logged(session, exId, idx);
  const { rir = saved?.rir ?? null, kind = saved?.kind || "normal", performed_at = saved?.performed_at, time_basis = saved?.time_basis } = opts;
  const at = new Date().toISOString();
  const item = savedSet(saved, { kg: values.kg, reps: values.reps, rir, completed, kind, set_id: saved?.set_id || `s-${uid().slice(0, 12)}`, performed_at, time_basis, note: values.note }, at, { exercise_id: exId, set_index: idx });
  session.sets = [...session.sets.filter((x) => x !== saved), item];
  return enqueue("PUT", setPath(session, exId, idx), putBody(item), `set:${exId}:${idx}:${session.id}`).then((r) => {
    if (!r.ok) session.sets = [...session.sets.filter((x) => x !== item), ...(saved ? [saved] : [])]; // rifiutata: nulla è cambiato
    return r;
  });
}

/** Dopo una serie: in una superserie niente recupero tra i membri (D-078), altrimenti quello dell'esercizio. */
function restOrNext(session, exId, idx) {
  if (supersetNext(exercisesOf(session), session.sets, exId, idx)) return stopRest();
  const ex = findExercise(app.state, exId);
  startRest(ex?.rest || undefined, logged(session, exId, idx)?.set_id, ex?.name || "");
}

function readEditor(form) {
  const kg = form.querySelector("[data-field=kg]");
  const reps = form.querySelector("[data-field=reps]");
  const note = form.querySelector("[data-field=note]");
  return { kg: typedKg(parseNum(kg.value), kg.dataset.kg === "" ? null : Number(kg.dataset.kg)), reps: parseNum(reps.value), ...(note ? { note: note.value.trim().slice(0, 200) } : {}) };
}
function validate(v) {
  const errors = {};
  if (v.reps == null) errors.reps = "Scrivi le ripetizioni fatte";
  else if (!Number.isInteger(v.reps) || v.reps < 0 || v.reps > 500) errors.reps = "Un numero intero tra 0 e 500";
  if (v.kg != null && !(v.kg >= 0 && v.kg <= 1000)) errors.kg = `Un carico tra 0 e ${massUnit() === "lb" ? "2204" : "1000"} ${massUnit()}`;
  return errors;
}

/** "Registra serie" / "Salva modifica": parte subito, la conferma arriva solo con il salvataggio sul telefono. */
async function record(form) {
  if (ui.busy || Date.now() < ui.cooldown) return false;
  const s = active();
  if (!s || !form) return false;
  const exId = form.dataset.ex;
  const idx = num(form.dataset.idx);
  const v = readEditor(form);
  ui.errors = validate(v);
  if (Object.keys(ui.errors).length) {
    rememberDraft(form); // il contenuto resta, l'errore sta vicino al campo
    app.render();
    document.getElementById(ui.errors.reps ? "lg-reps" : "lg-kg")?.focus();
    return false;
  }
  const editing = Boolean(ui.editing);
  const key = `${exId}:${idx}`;
  const ed = edits(s.id);
  const draft = editing ? {} : { kind: ed.kinds[key] || "normal", rir: ed.rirs[key] ?? null };
  ui.busy = true;
  ui.saving.set(key, "saving");
  const pending = writeSet(s, exId, idx, v, true, draft);
  app.render();
  const r = await pending;
  ui.busy = false;
  if (!r.ok) {
    ui.saving.delete(key);
    ui.errors = { reps: "Dato non valido: non salvato" };
    return app.render(), false;
  }
  if (!r.persisted) {
    ui.saving.set(key, "error");
    toast("Serie non salvata sul telefono. I valori sono ancora qui: tocca la riga per riprovare.", { timeout: 8000 });
    return app.render(), false;
  }
  ui.saving.delete(key);
  if (editing) {
    ui.editing = null;
    announce(`Serie ${idx} aggiornata`);
  } else {
    delete ed.values[key];
    delete ed.kinds[key];
    delete ed.rirs[key];
    saveEdits(ed);
    if (exercisesOf(s).find((e) => e.id === exId)?.status === "later") changeLayout(later(exId, false)); // la stai facendo adesso
    restOrNext(s, exId, idx);
    ui.justDone = key;
    ui.cooldown = Date.now() + COOLDOWN_MS;
    haptic(setRecords(exerciseBests(history(), exId, s.id), logged(s, exId, idx)).length ? [15, 40, 15] : 15);
    announce(`Serie ${idx} registrata: ${fmtSet(logged(s, exId, idx))}`);
  }
  ui.rir = false;
  ui.note = false;
  app.render();
  return false;
}

/** Riprova una serie rimasta non salvata sul telefono, con gli stessi valori. */
async function retrySet(s, exId, idx) {
  const own = logged(s, exId, idx);
  if (!own) return;
  const key = `${exId}:${idx}`;
  ui.saving.set(key, "saving");
  app.render();
  const r = await writeSet(s, exId, idx, { kg: own.kg, reps: own.reps }, true);
  if (r.ok && r.persisted) ui.saving.delete(key);
  else ui.saving.set(key, "error");
  app.render();
}

const announce = (text) => {
  const el = document.getElementById("announce");
  if (el) el.textContent = text;
};

/** Valori scritti e non ancora registrati: restano anche cambiando esercizio o chiudendo l'app. */
function rememberDraft(form) {
  const s = active();
  if (!s || !form || ui.editing) return;
  const ed = edits(s.id);
  ed.values[`${form.dataset.ex}:${form.dataset.idx}`] = readEditor(form);
  saveEdits(ed);
}

function step(btn) {
  const form = btn.closest("form");
  const input = form.querySelector(`[data-field=${btn.dataset.step}]`);
  const dir = num(btn.dataset.dir);
  const delta = btn.dataset.step === "kg" ? toUnit(kgStepOf(form.dataset.ex)) : 1;
  const current = parseNum(input.value);
  if (current == null) {
    if (dir < 0) return;
    const from = btn.dataset.step === "reps" ? repRange(String(findExercise(app.state, form.dataset.ex)?.reps || ""))?.[0] : null;
    input.value = String(from ?? (btn.dataset.step === "reps" ? 1 : delta)).replace(".", ",");
  } else input.value = String(Math.max(0, Math.round((current + delta * dir) * 100) / 100)).replace(".", ",");
  input.removeAttribute("aria-invalid");
  rememberDraft(form);
}

export function patchSession(fields, keySuffix) {
  const s = active();
  Object.assign(s, fields);
  enqueue("PATCH", sessionPath(s), fields, `patch:${keySuffix}:${s.id}`);
}

/** Cambia le scelte della seduta (D-102): una voce per chiave, la scheda non cambia. */
export function changeLayout(changes, s = active()) {
  if (!changes) return;
  s.layout = mergeLayout(s.layout, changes, new Date().toISOString()).layout;
  for (const [entry, value] of Object.entries(changes)) {
    enqueue("PUT", `${sessionPath(s)}/layout`, { changes: { [entry]: value } }, `layout:${entry}:${s.id}`);
  }
}

/** Una volta per seduta: le scelte fatte con un'app fino alla 1.29.0 erano solo sul telefono; vanno nella seduta. */
const adopted = new Set();
function adoptDeviceEdits(session) {
  if (adopted.has(session.id)) return;
  adopted.add(session.id);
  const ed = edits(session.id);
  const changes = fromDeviceEdits(ed);
  if (!Object.keys(changes).length) return;
  changeLayout(changes, session);
  const { plan, closed, extra, ...rest } = ed;
  saveEdits(rest);
}

/** Fine: lavoro registrato e parti non svolte, poi una sola scelta. Una seduta parziale non è "fallita". */
function askFinish() {
  const s = active();
  const exs = exercisesOf(s);
  const { done } = progressOf(s);
  const open = exs.filter((ex) => isOpen(ex) && workDone(s, ex.id) < ex.today);
  const yesterday = s.date !== isoDate();
  openModal(
    `<h2 id="modal-title">Termina allenamento</h2>
    <p>${done ? `Hai registrato ${done} ${done === 1 ? "serie" : "serie"}.` : "Nessuna serie registrata."}</p>
    ${open.length ? `<div class="pick-group"><span class="eyebrow">Ancora aperti</span><ul class="plain-list">${open.map((e) => `<li>${esc(e.name)} <span class="muted">· ${esc(statusLine(s, e, choicesFor(s)))}</span></li>`).join("")}</ul></div>` : ""}
    ${yesterday ? `<p class="muted">La seduta è aperta dal ${esc(fmtDate(s.date))}: la durata non viene calcolata, per non contare le ore passate dopo l'allenamento.</p>` : ""}
    <button type="button" class="btn primary xl full" data-m="finish">${open.length ? "Termina comunque" : "Termina"}</button>
    <div class="modal-secondary"><button type="button" data-m="close">Torna alla seduta</button></div>`,
    (t) => {
      if (t.dataset.m === "finish") return finish(yesterday), true;
      return t.dataset.m === "close";
    },
  );
}

async function finish(unknownLength) {
  const s = active();
  const endedAt = new Date();
  const duration = s.started_at && !unknownLength ? Math.max(0, Math.round((endedAt - new Date(s.started_at)) / 60000)) : null;
  enqueue("PATCH", sessionPath(s), { status: "done", ended_at: endedAt.toISOString(), duration_min: duration }, `finish:${s.id}`);
  Object.assign(s, { status: "done", ended_at: endedAt.toISOString(), duration_min: duration });
  stopRest();
  storage.remove(EDITS_KEY);
  storage.remove(FOCUS_KEY);
  storage.remove(DELETED_KEY);
  app.today.active_session = null;
  app.sessions = [s, ...app.sessions.filter((x) => x.id !== s.id)];
  ui.summary = s;
  haptic([30, 80, 30]);
  if (app.view === "log") app.render();
  else location.hash = "#log";
  await flush();
  const refreshed = pendingCount() ? Promise.resolve() : refreshWorkouts().catch(() => {});
  refreshed.then(() => importHealth({ force: true }));
}

function editExerciseNote(exId) {
  const ex = findExercise(app.state, exId);
  openModal(
    `<h2 id="modal-title">Nota · ${esc(ex?.name || "")}</h2>
    <p class="muted">Resta per le prossime sedute.</p>
    <div class="field"><label for="ex-note-text">Nota</label><textarea id="ex-note-text" rows="3" maxlength="500" autofocus placeholder="es. sedile 4, presa larga">${esc(app.exNotes[exId] || "")}</textarea></div>
    <button type="button" class="btn primary xl full" data-m="save">Salva nota</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m !== "save") return false;
      const note = $("#ex-note-text").value.trim().slice(0, 500);
      if (note) app.exNotes[exId] = note;
      else delete app.exNotes[exId];
      enqueue("PUT", `/api/v1/exercise-notes/${encodeURIComponent(exId)}`, { note }, `exnote:${exId}`);
      app.render();
      return true;
    },
  );
}

function sessionNotes() {
  const s = active();
  openModal(
    `<h2 id="modal-title">Note della seduta</h2>
    <div class="field"><label for="wk-notes">Note</label><textarea id="wk-notes" rows="4" maxlength="5000" autofocus placeholder="Tecnica, fatica, fastidi…">${esc(s.notes || "")}</textarea></div>
    <button type="button" class="btn primary xl full" data-m="save">Salva</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "save") patchSession({ notes: $("#wk-notes").value.slice(0, 5000) }, "notes");
      return t.dataset.m === "save" || t.dataset.m === "close";
    },
  );
}

function sessionMenu() {
  const item = (m, ic, label, cls = "") => `<button type="button" class="pick ${cls}" data-m="${m}"><span>${icon(ic, "sm")} ${label}</span></button>`;
  openModal(
    `<h2 id="modal-title">Seduta</h2>
    <div class="pick-list">${item("notes", "notebook-pen", "Note della seduta")}${item("add", "plus", "Aggiungi esercizio")}${item("finish", "circle-check", "Termina allenamento")}${item("cancel", "trash-2", "Elimina seduta", "danger")}</div>
    <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
    (t) => {
      const m = t.dataset.m;
      if (m === "notes") return sessionNotes(), false;
      if (m === "add") return addToday(), false;
      if (m === "finish") return askFinish(), false;
      if (m === "cancel") return cancelSession(), false;
      return m === "close";
    },
  );
}

function cancelSession() {
  const s = active();
  const n = s.sets.filter((x) => x.completed).length;
  openModal(
    `<h2 id="modal-title">Eliminare la seduta?</h2>
    <p>${n ? `Le ${n} serie registrate verranno tolte dallo storico.` : "Non ci sono serie registrate."} Per chiudere tenendo il lavoro usa "Termina allenamento".</p>
    <button type="button" class="btn danger xl full" data-m="delete">Elimina seduta</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m !== "delete") return t.dataset.m === "close";
      dropSession(s);
      location.hash = "#training";
      return true;
    },
  );
}

/** Toglie la seduta aperta con le sue bozze; da Allenamento senza conferma solo se non ha serie registrate. */
export function dropSession(s) {
  enqueue("DELETE", sessionPath(s), undefined, `delete:${s.id}`);
  app.today.active_session = null;
  storage.remove(EDITS_KEY);
  storage.remove(FOCUS_KEY);
  stopRest();
}

/** Un esercizio scelto per oggi: se è nuovo entra tra "i tuoi esercizi", così lo storico avrà il suo nome. */
function useToday(picked, isNew, changes, focus = true) {
  if (!changes) return toast(`${picked.name} è già in questa seduta`), false;
  if (isNew) {
    app.state = archiveExercise(app.state, picked);
    persistState();
  }
  changeLayout(changes);
  if (focus) setFocus(active(), picked.id);
  closeModal();
  app.render();
  return false;
}

export function addToday() {
  const s = active();
  openPicker({
    title: "Aggiungi a questa seduta", hint: s.routine === FREE_ROUTINE ? "Allenamento libero: il programma non cambia." : "Solo per oggi: la scheda non cambia.", exclude: exercisesOf(s).map((e) => e.id),
    onPick: (picked, isNew) => useToday(picked, isNew, addTodayChange(exercisesOf(s), picked.id)),
  });
}

/** "Aggiungi una serie già fatta" (D-102): l'orario si scrive solo se lo si ricorda. Niente recupero, niente battito. */
function openLateSet(ex) {
  const s = active();
  const save = () => {
    const reps = parseNum($("#late-reps").value);
    const kg = typedKg(parseNum($("#late-kg").value), null);
    const typed = $("#late-time").value.trim();
    const time = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(typed);
    if (reps == null || reps < 0 || reps > 500 || (kg != null && (kg < 0 || kg > 1000))) return toast("Controlla carico e ripetizioni"), false;
    if (typed && !time) return toast("Ora non valida: scrivila come 18:40"), false;
    const idx = Math.max(0, ...setsOf(s, ex.id).map((x) => x.set_index)) + 1;
    const when = time ? localMoment(s.date, Number(time[1]), Number(time[2])) : null;
    writeSet(s, ex.id, idx, { kg, reps }, true, { performed_at: when, time_basis: when ? "declared" : "unknown" }).then(() => commit());
    return true;
  };
  openModal(
    `<h2 id="modal-title">Serie già fatta · ${esc(ex.name)}</h2>
    <p class="muted">Non avvia il recupero e non prende il battito di adesso.</p>
    <div class="form-grid two"><div class="field"><label for="late-kg">${esc(massUnit())}</label><input id="late-kg" inputmode="decimal" autocomplete="off"></div>
      <div class="field"><label for="late-reps">Ripetizioni</label><input id="late-reps" inputmode="numeric" autocomplete="off"></div></div>
    <div class="field"><label for="late-time">Ora (hh:mm), se la ricordi</label><input id="late-time" inputmode="numeric" placeholder="es. 18:40" autocomplete="off"></div>
    <button type="button" class="btn primary xl full" data-m="save">Aggiungi la serie</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => t.dataset.m === "close" || (t.dataset.m === "save" && save()),
  );
}
const localMoment = (date, h, m) => {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m).toISOString();
};

const REST_QUICK = [60, 90, 120, 180];
const QUICK_STEPS = { kg: [1, 2, 2.5, 5], lb: [1, 2.5, 5, 10] };
function openExerciseMenu(exId) {
  const s = active();
  const list = exercisesOf(s);
  const ex = list.find((e) => e.id === exId);
  const at = list.indexOf(ex);
  const started = setsOf(s, ex.id).some((x) => x.completed);
  const open = isOpen(ex);
  // Si toglie solo una serie prevista non ancora registrata (come fino alla 1.30).
  const canDrop = ex.today > 1 && ex.today > Math.max(0, ...setsOf(s, ex.id).filter((x) => x.completed).map((x) => x.set_index));
  const item = (m, ic, label, sub = "") => `<button type="button" class="pick" data-m="${m}"><span>${icon(ic, "sm")} ${label}</span>${sub ? `<small>${sub}</small>` : ""}</button>`;
  openModal(
    `<h2 id="modal-title">${esc(ex.name)}</h2>
    <div class="pick-list">
      ${open ? item("more", "plus", "Serie in più, solo oggi", `oggi ${ex.today + 1} invece di ${ex.today}`) : ""}
      ${open && canDrop ? item("less", "minus", "Una serie in meno, solo oggi", `oggi ${ex.today - 1} invece di ${ex.today}`) : ""}
      ${item("late", "history", "Aggiungi una serie già fatta", "con l'orario, se lo ricordi")}
      ${open ? item("swap", "refresh-cw", "Sostituisci solo oggi", started ? "le serie fatte restano a questo esercizio" : "macchina occupata o diversa") : ""}
      ${open ? item("close", "circle-check", "Chiudi per oggi", started ? "il lavoro fatto resta" : "") : ""}
      ${open ? (ex.added && !started ? item("skip", "x", "Togli da questa seduta") : item("skip", "skip-forward", "Salta oggi", started ? "le serie fatte restano" : "")) : ""}
      ${at > 0 ? item("up", "arrow-up", "Sposta prima, solo oggi") : ""}${at < list.length - 1 ? item("down", "arrow-down", "Sposta dopo, solo oggi") : ""}
      ${item("page", "chart-line", "Storia e record")}
      ${item("note", "notebook-pen", "Nota dell'esercizio", "resta per le prossime sedute")}
      ${ex.load === "perDumbbell" || massUnit() === "lb" ? "" : item("plates", "dumbbell", "Dischi da caricare")}
    </div>
    <details class="more"><summary>Impostazioni dell'esercizio</summary>
    <div class="pick-group"><span class="eyebrow">Recupero</span>
      <div class="chips" role="group" aria-label="Recupero">${[null, ...REST_QUICK].map((sec) => `<button type="button" class="chip ${(ex.rest || null) === sec ? "active" : ""}" aria-pressed="${(ex.rest || null) === sec}" data-rest="${sec ?? ""}">${sec ? fmtClock(sec) : `Predefinito ${fmtClock(prefs().restSeconds)}`}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Passo del peso (+/−)</span>
      <div class="chips" role="group" aria-label="Passo del peso">${[null, ...QUICK_STEPS[massUnit()].map((v) => fromUnit(v))].map((kg) => `<button type="button" class="chip ${(stepOfUnit(ex.step) || null) === kg ? "active" : ""}" aria-pressed="${(stepOfUnit(ex.step) || null) === kg}" data-kgstep="${kg ?? ""}">${kg ? "" : "Predefinito "}${fmtW(kg || stepOfUnit(prefs().kgStep) || defaultStep(), 2)} ${massUnit()}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Obiettivo della serie</span>
      <div class="chips" role="group" aria-label="Obiettivo della serie">${[[null, "Serie per serie"], ["all", "Quando tutte sono in cima"], ["none", "Nessuno"]].map(([v, l]) => `<button type="button" class="chip ${(ex.progression || null) === v ? "active" : ""}" aria-pressed="${(ex.progression || null) === v}" data-progression="${v ?? ""}">${l}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Come registri le serie</span>
      <div class="chips" role="group" aria-label="Come registri le serie"><button type="button" class="chip ${ex.load === "perDumbbell" ? "active" : ""}" aria-pressed="${ex.load === "perDumbbell"}" data-unit="load">${massUnit()} di un manubrio</button><button type="button" class="chip ${ex.perSide ? "active" : ""}" aria-pressed="${Boolean(ex.perSide)}" data-unit="side">Ripetizioni per lato</button></div>
      <p class="muted small">Cambia solo come si leggono i numeri: volume e record non vengono raddoppiati.</p></div>
    </details>
    <div class="modal-secondary"><button type="button" data-m="cancel">Chiudi</button></div>`,
    (t) => {
      const m = t.dataset.m;
      if (m === "cancel") return true;
      if (m === "page") return openExercisePage(ex.id), false;
      if (m === "note") return editExerciseNote(ex.id), false;
      if (m === "plates") return openPlates(nextKg() || 20), false;
      if (m === "late") return openLateSet(ex), false;
      if (m === "more" || m === "less") return changeLayout(extraSets(choicesFor(s), ex.id, m === "more" ? 1 : -1)), app.render(), true;
      if (t.dataset.rest !== undefined || t.dataset.kgstep !== undefined || t.dataset.unit || t.dataset.progression !== undefined) {
        const fields = t.dataset.progression !== undefined ? { progression: t.dataset.progression || null }
          : t.dataset.unit === "load" ? { load: ex.load === "perDumbbell" ? null : "perDumbbell" }
          : t.dataset.unit === "side" ? { perSide: ex.perSide ? null : true }
          : t.dataset.rest !== undefined ? { rest: num(t.dataset.rest) || null } : { step: num(t.dataset.kgstep) || null };
        app.state = patchExercise(app.state, ex.id, fields);
        persistState();
      } else if (m === "skip") changeLayout(skipToday(ex, s.sets));
      else if (m === "close") changeLayout(close(ex.id));
      else if (m === "up" || m === "down") changeLayout(move(list, ex.id, m === "up" ? -1 : 1));
      else if (m === "swap") {
        openPicker({
          title: `Sostituisci ${ex.name}`, hint: started ? "Solo per oggi: le serie già fatte restano a questo esercizio, le prossime vanno al nuovo." : "Solo per oggi: la scheda non cambia.", exclude: list.map((e) => e.id),
          onPick: (picked, isNew) => useToday(picked, isNew, swap(list, s.sets, ex, picked.id)),
        });
        return false;
      } else return false;
      app.render();
      return true;
    },
  );
}

/** Carico scritto nella bozza (o null). */
const nextKg = () => typedKg(parseNum(document.getElementById("lg-kg")?.value), null);

const BARS = [20, 15, 10];
function openPlates(total) {
  const state = { total, bar: 20 };
  const body = () => {
    const r = platesPerSide(state.total, state.bar);
    const text = !r ? `Sotto il bilanciere da ${fmtNum(state.bar)} kg.` : r.perSide.length ? `${r.perSide.map((p) => fmtNum(p)).join(" + ")} kg` : "Solo il bilanciere";
    return `<h2 id="modal-title">Dischi per lato</h2>
      <div class="plates-total"><button type="button" class="icon-btn" data-pl="-2.5" aria-label="Meno 2,5 kg">${icon("minus")}</button><strong>${esc(fmtNum(state.total))}<small> kg</small></strong><button type="button" class="icon-btn" data-pl="2.5" aria-label="Più 2,5 kg">${icon("plus")}</button></div>
      <div class="pick-group"><span class="eyebrow">Bilanciere</span>${choices(BARS.map((b) => [String(b), `${b} kg`]), String(state.bar), "Bilanciere", "bar")}</div>
      <p class="plates-result" aria-live="polite">${esc(text)}</p>
      ${r?.rest ? `<p class="muted">${esc(fmtNum(r.rest))} kg per lato non si possono fare con dischi da ${esc(fmtNum(PLATES[PLATES.length - 1]))} kg.</p>` : ""}
      <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`;
  };
  openModal(body(), (t) => {
    if (t.dataset.m === "close") return true;
    if (t.dataset.pl) state.total = Math.max(0, state.total + num(t.dataset.pl));
    else if (t.dataset.bar) state.bar = num(t.dataset.bar);
    else return false;
    $("#modal-body").innerHTML = body();
    return false;
  });
}

/** Elimina una serie registrata: si può riprendere dall'avviso e, dopo, dal link sotto le serie. */
function deleteSet(s, exId, idx) {
  const own = logged(s, exId, idx);
  if (!own) return;
  s.sets = s.sets.filter((x) => x !== own);
  enqueue("DELETE", setPath(s, exId, idx), undefined, `set:${exId}:${idx}:${s.id}`);
  stopRestFrom(own.set_id); // solo il recupero partito da questa serie
  const d = storage.get(DELETED_KEY, null);
  const list = d?.sessionId === s.id ? d.sets : [];
  storage.set(DELETED_KEY, { sessionId: s.id, sets: [...list, own] });
  ui.editing = null;
  toast(`Serie ${idx} eliminata`, { action: "Annulla", onAction: () => restoreSets(s, exId, [own]) });
}

function restoreSets(s, exId, which = null) {
  const d = storage.get(DELETED_KEY, null);
  if (d?.sessionId !== s.id) return;
  const back = which || d.sets.filter((x) => x.exercise_id === exId);
  for (const set of back) {
    const idx = logged(s, set.exercise_id, set.set_index) ? Math.max(...setsOf(s, set.exercise_id).map((x) => x.set_index)) + 1 : set.set_index;
    writeSet(s, set.exercise_id, idx, { kg: set.kg, reps: set.reps }, true, { rir: set.rir, kind: set.kind, performed_at: set.performed_at || set.logged_at, time_basis: set.time_basis === "logged" ? "estimated" : set.time_basis });
  }
  storage.set(DELETED_KEY, { sessionId: s.id, sets: d.sets.filter((x) => !back.includes(x) && !back.some((b) => b.set_id === x.set_id)) });
  app.render();
}

/** Allenamento libero → giornata nuova del programma in uso (D-077). */
async function saveAsDay(session) {
  const made = dayFromSession(app.state, exercisesOf(session), session.sets, weeksOf(app.state));
  if (!made) return toast(freeDayKey(app.state) ? "Nessuna serie fatta da salvare" : "Hai già 20 giornate");
  app.state = made.state;
  await persistState();
  toast(`Salvato come ${dayLabel(app.state, made.key)}: lo trovi in Programma`);
}

// ---- eventi (chiamati da main.js) -------------------------------------------------------------
export async function onClick(t) {
  const s = active();
  if (t.matches("[data-close-summary]")) {
    ui.summary = null;
    location.hash = "#training";
    return false;
  }
  if (t.matches("[data-share-summary]")) return shareSummary(app.sessions.find((x) => x.id === ui.summary.id) || ui.summary), false;
  if (t.matches("[data-save-as-day]")) return saveAsDay(app.sessions.find((x) => x.id === ui.summary.id) || ui.summary), false;
  if (!s) return false;
  if (t.matches("[data-step]")) return step(t), false; // niente ridisegno: tastiera e cursore restano
  if (t.matches("[data-record]")) return record(document.getElementById("lg-editor"));
  if (t.matches("[data-exercises]")) return openExerciseList(), false;
  if (t.matches("[data-session-menu]")) return sessionMenu(), false;
  if (t.matches("[data-finish]")) return askFinish(), false;
  if (t.matches("[data-tip-close]")) return storage.set(TIP_KEY, 1), true;
  if (t.dataset.focus) return setFocus(s, t.dataset.focus), true;
  if (t.dataset.later) return markLater(s, exercisesOf(s).find((e) => e.id === t.dataset.later)), true;
  if (t.dataset.exMenu) return openExerciseMenu(t.dataset.exMenu), false;
  if (t.dataset.warmup) return addWarmup(active(), t.dataset.warmup), true;
  if (t.dataset.extraSet) return changeLayout(extraSets(choicesFor(active()), t.dataset.extraSet, 1)), true;
  if (t.dataset.noteEx) return editExerciseNote(t.dataset.noteEx), false;
  if (t.dataset.editSet) {
    const exId = t.closest(".lg-ex").id.slice(3);
    const idx = num(t.dataset.editSet);
    if (ui.saving.get(`${exId}:${idx}`) === "error") return retrySet(s, exId, idx), false;
    ui.editing = ui.editing?.idx === idx && ui.editing.ex === exId ? null : { ex: exId, idx };
    ui.errors = {};
    ui.rir = false;
    return true;
  }
  if (t.matches("[data-cancel-edit]")) return (ui.editing = null), (ui.errors = {}), true;
  if (t.dataset.deleteSet) return deleteSet(s, ui.editing.ex, num(t.dataset.deleteSet)), true;
  if (t.dataset.restoreSets) return restoreSets(s, t.dataset.restoreSets), false;
  if (t.matches("[data-kind]")) {
    const form = t.closest("form");
    const key = `${form.dataset.ex}:${form.dataset.idx}`;
    const own = ui.editing && logged(s, form.dataset.ex, num(form.dataset.idx));
    const ed = edits(s.id);
    const now = own?.kind || ed.kinds[key] || "normal";
    const next = KINDS[(KINDS.indexOf(now) + 1) % KINDS.length];
    rememberDraft(form);
    if (own) writeSet(s, own.exercise_id, own.set_index, { kg: own.kg, reps: own.reps }, true, { kind: next });
    else saveEdits({ ...edits(s.id), kinds: { ...edits(s.id).kinds, [key]: next } });
    return true;
  }
  if (t.matches("[data-rir-toggle]")) return rememberDraft(t.closest("form")), (ui.rir = !ui.rir), true;
  if (t.matches("[data-setnote-toggle]")) {
    rememberDraft(t.closest("form"));
    ui.note = !ui.note;
    app.render();
    if (ui.note) document.getElementById("lg-note")?.focus();
    return false;
  }
  if (t.dataset.rir !== undefined) {
    const form = t.closest("form");
    const key = `${form.dataset.ex}:${form.dataset.idx}`;
    const value = num(t.dataset.rir);
    const own = ui.editing && logged(s, form.dataset.ex, num(form.dataset.idx));
    rememberDraft(form);
    if (own) writeSet(s, own.exercise_id, own.set_index, { kg: own.kg, reps: own.reps }, true, { rir: own.rir === value ? null : value });
    else {
      const ed = edits(s.id);
      ed.rirs[key] = ed.rirs[key] === value ? null : value;
      saveEdits(ed);
    }
    return true;
  }
  if (t.dataset.goal) {
    const ed = edits(s.id);
    ed.values[t.dataset.goal] = { kg: num(t.dataset.kg), reps: num(t.dataset.reps) };
    saveEdits(ed);
    return true;
  }
  if (t.dataset.unskip) return changeLayout(unskip(t.dataset.unskip)), true;
  if (t.dataset.reopenEx) return changeLayout(close(t.dataset.reopenEx, false)), true;
  if (t.matches("[data-add-today]")) return addToday(), false;
  if (t.matches("[data-take-over]")) return lead(s), true;
  if (t.dataset.openOther) return lead(app.today.other_open.find((o) => o.id === t.dataset.openOther)), true;
  if (t.dataset.finishOther) {
    const o = app.today.other_open.find((x) => x.id === t.dataset.finishOther);
    const ended = new Date().toISOString();
    enqueue("PATCH", sessionPath(o), { status: "done", ended_at: ended }, `finish:${o.id}`);
    Object.assign(o, { status: "done", ended_at: ended });
    app.today.other_open = app.today.other_open.filter((x) => x !== o);
    app.sessions = [o, ...app.sessions.filter((x) => x.id !== o.id)];
    commit();
    return true;
  }
  return false;
}

/** Invio dalla tastiera nel modulo della serie = "Registra serie". */
export function onSubmit(form) {
  if (form.id === "lg-editor") record(form);
  return false;
}

export function onInput(t) {
  if (t.matches("#lg-editor [data-field]")) {
    t.removeAttribute("aria-invalid");
    rememberDraft(t.closest("form"));
  }
}

export function afterRender() {
  paintRest();
  ui.justDone = null;
  keepEditorVisible();
}

/** I campi della serie restano sopra il pannello in basso: dopo una serie registrata l'editor scende di una riga. */
function keepEditorVisible() {
  const fields = document.querySelector(".lg-fields");
  const dock = document.querySelector(".lg-dock");
  if (!fields || !dock || document.activeElement?.closest?.(".lg-editor")) return;
  const hidden = fields.getBoundingClientRect().bottom + 12 - dock.getBoundingClientRect().top;
  if (hidden > 0) window.scrollBy({ top: hidden, behavior: "instant" });
}

export const resetUi = () => {
  ui.editing = null;
  ui.errors = {};
  ui.rir = false;
};
export { lastDone };
