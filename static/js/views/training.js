// Schermata allenamento: avvio seduta, registrazione serie con un tocco, recupero, riepilogo.
import { CARDIO_MIN, FREE_ROUTINE, cardioBpm, dayLabel, firstRoutine, sessionLabel, isAuthorProgram, routineDays, routineInfo, scheduleOf, weeksOf } from "../constants.js";
import { request } from "../api.js";
import { icon } from "../icons.js";
import { bump, confetti, haptic, pop, ring } from "../motion.js";
import { deviceId, standalone } from "../platform.js";
import { app, loadAll, persistState, refreshWorkouts } from "../store.js";
import { choices, openModal, toast } from "../ui.js";
import { nextSet as savedSet, putBody } from "../workout/setrecord.js";
import { $, esc, fmtClock, fmtDate, fmtNum, isoDate, num, safeUrl, storage, uid } from "../util.js";
import { commit, enqueue, flush, pendingCount } from "../workout/queue.js";
import { addToday as addTodayChange, choicesOf, close, exerciseStatus, extraSets, fromDeviceEdits, later, mergeLayout, move, nextExercise, ownSession, plannedToday, progressOf as sessionProgress, skipToday, swap, unskip } from "../workout/session.js";
import { prefs, restEnd, startRest, stopRest, stopRestFrom } from "../workout/timer.js";
import { PLATES, platesPerSide, RECORD_LABEL, exerciseBests, exerciseSummary, goalFor, isWork, previousFor, repRange, setRecords } from "../workout/calc.js";
import { dropDraft, exerciseDraft, newExerciseId, openExerciseEditor, openExercisePage, openPicker, originalProgram, restLabel } from "../workout/exercise.js";
import { canReadHealth, heartLive, importHealth } from "../watch.js";
import { setHeart } from "../health.js";
import { heartChart, sessionPeaks, setHeartList } from "../workout/heart.js";
import { missedDays } from "../stats.js";
import { defaultStep, fmtW, fromUnit, inputW, massUnit, stepOfUnit, toUnit, typedKg } from "../units.js";
import { programWeek } from "../sync.js";
import { archiveExercise, copyWeek, dayFromSession, duplicateDay, findExercise, freeDayKey, groupRun, moveDay, moveExercise, supersetNext, toggleSuperset, unitsOf, patchExercise, plannedSets, repeatExercise, restoreRoutine, routineChanges, linkedSessions, sessionExercises, sessionPlan } from "../workout/program.js";
import { openImport } from "./programio.js";
import { editSession } from "./progress.js";

const EDITS_KEY = "fitweek.workoutEdits.v1";
const LEGACY_DRAFTS_KEY = "fitweek.workoutDrafts.v1";

// Selezione quando non c'è una seduta attiva.
// justDone/justComplete: animazioni da eseguire una sola volta al prossimo render.
// Un esercizio è completato solo quando lo conferma l'utente (edits.closed), non al raggiungimento delle
// serie previste: le serie di oggi si possono aggiungere o togliere senza toccare la scheda.
// rirFor: ultima serie segnata, per cui si può indicare lo sforzo (RIR) con un tocco facoltativo.
// editing: la scheda della giornata scelta è in modifica (riordino, aggiunta, ripristino dal PDF).
const ui = { routine: null, week: null, summary: null, justDone: null, justComplete: null, rirFor: null, open: new Set(), editing: false };

// ---- dati derivati ------------------------------------------------------------------------
const active = () => app.today?.active_session || null;
const routineExercises = (r) => app.state.routines[r] || [];
const lastDone = (routine, exceptId) =>
  app.sessions.find((s) => s.routine === routine && s.status === "done" && s.id !== exceptId) || null;
/** Esercizi della seduta: la giornata della scheda con le scelte fatte solo per oggi (salta, sostituisci, aggiungi). */
/** Le scelte della seduta (D-102): salvate nella seduta, non sul telefono. */
const choicesFor = (session) => choicesOf(session.layout);
/** Esercizi della seduta: la giornata della scheda con le scelte fatte solo per oggi (salta, sostituisci, aggiungi),
 *  con le serie previste oggi (`today`) e lo stato di ognuno (`status`, session.js). */
function exercisesOf(session, c = choicesFor(session)) {
  const exs = sessionExercises(app.state, session.routine, session.week, c, [...new Set(session.sets.map((x) => x.exercise_id))]);
  return exs.map((ex) => ({ ...ex, today: plannedToday(ex, c, session.sets, exs), status: exerciseStatus(c, session.sets, ex.id) }));
}
/** Le serie di lavoro del precedente da mostrare: ultima volta del movimento o della stessa giornata, come scelto
 *  nelle preferenze (§7.3); l'allenamento libero non ha giornata e confronta sempre con il movimento. */
const lastTime = (session, exId) =>
  previousFor(history().filter((x) => x.id !== session.id), exId, session.routine, session.routine === FREE_ROUTINE ? "movement" : prefs().compareWith);
/** Le sedute per lo storico, con gli esercizi collegati (D-062). */
const history = () => linkedSessions(app.state, app.sessions);
const setsOf = (session, exId) =>
  (session?.sets || []).filter((s) => s.exercise_id === exId).sort((a, b) => a.set_index - b.set_index);
const logged = (session, exId, idx) => (session?.sets || []).find((s) => s.exercise_id === exId && s.set_index === idx);
/** Passo di +/− del carico: quello dell'esercizio, altrimenti la preferenza generale (D-072). */
/** Passo del peso in kg: quello dell'esercizio o delle preferenze, se è dell'unità scelta (D-094). */
const kgStepOf = (exId) => stepOfUnit(findExercise(app.state, exId)?.step) || stepOfUnit(prefs().kgStep) || defaultStep();
const parseNum = (v) => (String(v ?? "").trim() === "" ? null : num(String(v).replace(",", "."), null));
const fmtSet = (s) => `${s.kg == null ? "—" : fmtW(s.kg)}×${s.reps ?? "—"}`;

/** Bozza della seduta sul telefono: valori scritti e tipo di serie non ancora confermati (D-102: le scelte della
 *  seduta stanno nella seduta; `plan`, `closed` ed `extra` qui sono di un'app fino alla 1.29.0, vedi adoptDeviceEdits). */
function edits(sessionId) {
  const e = storage.get(EDITS_KEY, null);
  return e && e.sessionId === sessionId ? { values: {}, kinds: {}, ...e } : { sessionId, values: {}, kinds: {} };
}
const saveEdits = (e) => storage.set(EDITS_KEY, e);

/** Valori da mostrare: registrati > modificati a mano > serie precedente > ultima seduta. */
function suggestion(session, ex, idx, prev, ed) {
  const own = logged(session, ex.id, idx);
  if (own) return { kg: own.kg, reps: own.reps };
  const typed = ed.values[`${ex.id}:${idx}`];
  if (typed) return typed;
  if (idx > 1) {
    const before = logged(session, ex.id, idx - 1) || ed.values[`${ex.id}:${idx - 1}`];
    if (before && (before.completed ?? true)) return { kg: before.kg, reps: before.reps };
  }
  const p = prev[idx - 1] || prev[prev.length - 1];
  return p ? { kg: p.kg, reps: p.reps } : { kg: null, reps: null };
}

function progressOf(session) {
  const c = choicesFor(session);
  return sessionProgress(sessionExercises(app.state, session.routine, session.week, c, [...new Set(session.sets.map((x) => x.exercise_id))]), c, session.sets);
}
const volume = (session) => session.sets.filter(isWork).reduce((v, s) => v + s.kg * s.reps, 0);

// Tipo di serie: un tocco sul numero lo cambia. Il riscaldamento non conta in volume, record e obiettivi.
const KINDS = ["normal", "warmup", "drop", "failure"];
const KIND_MARK = { warmup: "R", drop: "D", failure: "C" };
const KIND_NAME = { normal: "normale", warmup: "riscaldamento", drop: "drop set", failure: "a cedimento" };
const kindOf = (session, ed, exId, idx) => logged(session, exId, idx)?.kind || ed.kinds[`${exId}:${idx}`] || "normal";

const RIR_CHOICES = [[0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4+"]];
/** Dopo il ✓: "quante ne avevi ancora?". Un tocco se vuoi, altrimenti si ignora e sparisce alla serie dopo. */
function rirStrip(session, ex) {
  if (!ui.rirFor || ui.rirFor.ex !== ex.id) return "";
  const own = logged(session, ex.id, ui.rirFor.idx);
  if (!own?.completed) return "";
  return `<div class="rir-strip" role="group" aria-label="Ripetizioni di riserva, serie ${ui.rirFor.idx}">
    <span>Serie ${ui.rirFor.idx}: ne avevi ancora?</span>
    <div>${RIR_CHOICES.map(([v, l]) => `<button type="button" class="chip ${own.rir === v ? "active" : ""}" data-rir="${v}" aria-pressed="${own.rir === v}">${l}</button>`).join("")}</div>
  </div>`;
}

/** Obiettivo della prossima serie da fare, calcolato da ciò che è stato fatto l'ultima volta. Una riga sola
 *  per esercizio: sparisce quando i campi della serie contengono già quei valori. */
function goalLine(session, ex, ed, last, count) {
  if (!prefs().goals) return "";
  const idx = Array.from({ length: count }, (_, k) => k + 1).find((i) => !logged(session, ex.id, i)?.completed);
  if (!idx || !last || kindOf(session, ed, ex.id, idx) === "warmup") return "";
  const from = last.sets[idx - 1] || last.sets[last.sets.length - 1];
  const goal = goalFor(ex.progression, last.sets, idx, repRange(ex.reps), kgStepOf(ex.id));
  const typed = ed.values[`${ex.id}:${idx}`];
  if (!goal || (typed && typed.kg === goal.kg && typed.reps === goal.reps)) return "";
  // Da quali dati nasce la proposta (piano §7.5): le serie dell'ultima volta e la regola dell'esercizio (D-093).
  const step = `+${fmtW(kgStepOf(ex.id), 2)} ${massUnit()} dal minimo`;
  const why = goal.all ? `l'ultima volta tutte le ${goal.all} serie in cima a ${ex.reps}: ${step}`
    : goal.step === "load" ? `l'ultima volta ${fmtSet(from)}, in cima a ${ex.reps}: ${step}`
    : goal.step === "hold" ? `l'ultima volta ${fmtSet(from)}: il carico sale quando tutte le serie arrivano in cima`
    : `l'ultima volta ${fmtSet(from)}: una ripetizione in più`;
  return `<div class="ex-goal"><span>Obiettivo serie ${idx}<small>${esc(why)}</small></span>
    <strong>${fmtW(goal.kg)} ${massUnit()} × ${goal.reps}</strong><button type="button" class="btn small" data-goal="${esc(ex.id)}:${idx}" data-kg="${goal.kg}" data-reps="${goal.reps}">Usa</button></div>`;
}

/** Programma vuoto (installazione nuova, D-058): i tre modi di cominciare (piano §13, "Scoperta"). Sparisce da sola
 *  con il primo esercizio nel programma. */
const firstSteps = () => `<section class="panel first-steps"><h3>${icon("list-checks")}Primi passi</h3>
  <p class="subtle">Il programma è vuoto. Scegli da dove partire: puoi cambiare tutto dopo.</p>
  <div class="summary-list">
    <div class="summary-row"><i>${icon("plus", "sm")}</i><div><strong>Scrivi il tuo programma</strong><small>Esercizi, serie e ripetizioni della prima giornata; le altre si aggiungono da Modifica.</small></div><button type="button" class="btn small" data-add-ex>Aggiungi esercizi</button></div>
    <div class="summary-row"><i>${icon("download", "sm")}</i><div><strong>Importa una scheda</strong><small>Un file FitWeek, o il PDF della tua scheda convertito con una chat a tua scelta: l'app ti dà il testo da usare.</small></div><button type="button" class="btn small" data-first-import>Importa</button></div>
    <div class="summary-row"><i>${icon("dumbbell", "sm")}</i><div><strong>Allenati subito</strong><small>Allenamento libero: scegli gli esercizi in palestra; alla fine puoi salvarlo come giornata.</small></div><button type="button" class="btn small" data-start-free>Allenamento libero</button></div>
  </div></section>`;

// Superserie (D-078): esercizi vicini con lo stesso `group`.
const joinedNext = (exs, i) => Boolean(exs[i]?.group && exs[i].group === exs[i + 1]?.group);
const supersetMark = (exs, i) => {
  const [a, b] = groupRun(exs, i);
  return a === b ? "" : ` <span class="pill accent">superserie ${i - a + 1}/${b - a + 1}</span>`;
};

/** Istruzioni del programma (D-074), sopra la nota personale: cosa dice la scheda, non cosa ricordi tu. */
const programNote = (ex) => (ex.notes ? `<p class="ex-instr">${icon("list-checks", "sm")}<span>${esc(ex.notes)}</span></p>` : "");

function exerciseNote(ex) {
  const note = app.exNotes[ex.id];
  return `<button type="button" class="ex-note ${note ? "has" : ""}" data-note-ex="${esc(ex.id)}">${icon("notebook-pen", "sm")}<span>${note ? esc(note) : "Aggiungi una nota (sedile, presa, fastidi…)"}</span></button>`;
}

// ---- render -------------------------------------------------------------------------------
export function render() {
  if (ui.summary) return renderSummary(ui.summary);
  const s = active();
  return s ? renderActive(s) : renderStart();
}

function legacyDraftBanner() {
  const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
  const items = Object.entries(drafts).filter(([, d]) =>
    Object.keys(d).some((k) => /^(kg|reps)_/.test(k) && d[k] !== ""),
  );
  if (!items.length) return "";
  return items
    .map(([id, d]) => {
      const [routine, w] = id.split("-W");
      return `<div class="inline-note warn">${icon("triangle-alert")}<div><span>Bozza non salvata dalla versione precedente: <strong>${esc(dayLabel(app.state, routine))} · W${esc(w)}</strong>${d.date ? ` del ${esc(fmtDate(d.date))}` : ""}.</span><div class="button-row"><button class="btn small primary" data-import-draft="${esc(id)}">Importa come seduta</button><button class="btn small" data-drop-draft="${esc(id)}">Scarta</button></div></div></div>`;
    })
    .join("");
}

const elapsed = (iso) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}′` : `${m}′`;
};
/** Battito dal vivo dall'orologio (solo nell'app Android con Health Connect): ultimo valore, media e massimo. */
function liveHeartChip(session) {
  if (!canReadHealth()) return "";
  const v = heartLive.sessionId === session.id ? heartLive.value : null;
  if (!v) return `<span id="wk-heart" class="subtle">${icon("heart-pulse")}in attesa dell'orologio</span>`;
  const ago = Math.max(0, Math.round((Date.now() - new Date(v.at)) / 60000));
  const last = [...session.sets].filter((x) => x.completed && x.logged_at).sort((a, b) => a.logged_at.localeCompare(b.logged_at)).pop();
  const peak = last && setHeart(v.curve, session.started_at, session.sets).get(`${last.exercise_id}:${last.set_index}`)?.peak;
  const down = peak && peak - v.bpm > 0 ? peak - v.bpm : 0; // recupero in corso dopo l'ultima serie
  return `<span id="wk-heart" title="Media ${esc(v.avg)}, massimo ${esc(v.max)} bpm su ${esc(v.samples)} misure">${icon("heart-pulse")}${esc(v.bpm)} bpm<small>${ago ? ` · ${ago}′ fa` : ""}${peak ? ` · picco ultima serie ${esc(peak)}${down ? `, sceso di ${esc(down)}` : ""}` : ""} · media ${esc(v.avg)} · max ${esc(v.max)}</small></span>`;
}
// Il battito della seduta appena chiusa arriva dall'importazione partita a fine seduta: il riepilogo si aggiorna.
globalThis.addEventListener?.("fitweek:health-status", () => {
  const fresh = ui.summary && app.sessions.find((x) => x.id === ui.summary.id);
  if (!fresh || fresh.heart === ui.summary.heart) return;
  ui.summary = fresh;
  if (app.view === "training") app.render();
});
globalThis.addEventListener?.("fitweek:heart-live", () => {
  const el = document.getElementById("wk-heart");
  const s = active();
  if (el && s) el.outerHTML = liveHeartChip(s);
});

// Il cronometro della seduta si aggiorna da solo senza ridisegnare la pagina.
setInterval(() => {
  const el = document.getElementById("wk-elapsed");
  const s = active();
  if (el && s?.started_at) el.textContent = elapsed(s.started_at);
}, 30_000);

/** Giornate del calendario non fatte (D-065): si recuperano oggi o si segnano saltate; ignorarle non cambia nulla. */
const missedOf = (t) => (app.state.rotation || t.paused ? []
  : missedDays(scheduleOf(app.state), app.sessions, t.date, app.state.profile.startDate).filter((m) => app.state.routines[m.routine]));
function missedNote(t) {
  const missed = missedOf(t);
  if (!missed.length) return "";
  const row = (m) => `<div class="entry"><div><div class="entry-title">${esc(dayLabel(app.state, m.routine))}</div><div class="entry-sub">${esc(fmtDate(m.date))}, nessuna seduta</div></div><div class="button-row"><button type="button" class="btn small" data-missed-do="${esc(m.routine)}">Fai oggi</button><button type="button" class="btn small ghost" data-missed-skip="${esc(m.date)}">Saltata</button></div></div>`;
  return `<section class="missed-note"><span class="eyebrow">Da recuperare</span><div class="list">${missed.map(row).join("")}</div><p class="subtle">Le settimane del programma non cambiano. Puoi anche lasciarle così: dopo una settimana non compaiono più.</p></section>`;
}

/** Una giornata non fatta segnata come saltata: una seduta "saltata" in quella data, mai contata come allenamento. */
function skipMissed(date) {
  const m = missedOf(app.today).find((x) => x.date === date);
  const week = programWeek(app.state.profile.startDate, date, weeksOf(app.state));
  const s = { id: uid(), routine: m.routine, week, date, status: "skipped", started_at: null, ended_at: null, duration_min: null, cardio_min: null, notes: "", sets: [], plan: null };
  enqueue("POST", "/api/v1/workout-sessions", { id: s.id, routine: m.routine, week, date, status: "skipped" }, `create:${s.id}`);
  app.sessions = [s, ...app.sessions];
  toast(`Seduta del ${fmtDate(date)} (${dayLabel(app.state, m.routine)}) segnata come saltata`, {
    action: "Annulla",
    onAction: () => {
      enqueue("DELETE", sessionPath(s), undefined, `delete:${s.id}`);
      app.sessions = app.sessions.filter((x) => x.id !== s.id);
      app.render();
    },
  });
}

function renderStart() {
  const t = app.today;
  const routine = startRoutine();
  const week = ui.week || t.program_week;
  const info = routineInfo(app.state, routine);
  const prev = lastDone(routine);
  const doneToday = t.done_today.find((s) => s.routine === routine);
  const exs = routineExercises(routine);
  const total = exs.reduce((n, ex) => n + plannedSets(ex, week), 0);
  const isToday = routine === t.routine;
  const fact = (ic, label, value) => `<div class="fact">${icon(ic, "sm")}<span>${label}</span><strong>${value}</strong></div>`;
  return `
  ${legacyDraftBanner()}
  <div class="train-start">
  <section class="hero train-hero">
    <div class="train-title">
      <span class="eyebrow">${isToday ? "Oggi" : "Seduta selezionata"} · settimana ${t.program_week} del programma</span>
      <h2>${esc(dayLabel(app.state, routine))}<span class="muted"> · W${week}</span></h2>
      <p class="subtle">${esc(info?.focus || "")}</p>
    </div>
    <div class="facts">
      ${fact("list-checks", "Esercizi", exs.length)}
      ${fact("dumbbell", "Serie", total)}
      ${info?.cardio ? fact("timer", "Cardio", `${CARDIO_MIN}′`) : ""}
      ${fact("clock", "Ultima volta", prev ? esc(fmtDate(prev.date).split(" ").slice(1).join(" ")) : "—")}
    </div>
  </section>
  ${doneToday ? `<div class="inline-note ok">${icon("circle-check")}<div>${esc(dayLabel(app.state, routine))} già completata oggi (${doneToday.sets.filter((x) => x.completed).length} serie).</div></div>` : ""}
  ${t.paused ? `<div class="inline-note">${icon("info")}<div>Programma in pausa: le settimane non avanzano. Puoi comunque fare una seduta; per riprendere vai in Impostazioni → Programma.</div></div>` : ""}
  ${t.program_over ? programEndNote(t) : ""}
  ${missedNote(t)}
  ${Object.values(app.state.routines).every((l) => !l.length) ? firstSteps() : `<div class="field-row free-start"><p class="subtle">Oggi senza programma? Scegli tu gli esercizi, uno alla volta.</p><button type="button" class="btn" data-start-free>${icon("dumbbell", "sm")}Allenamento libero</button></div>`}
  ${!t.routine && !ui.routine && !t.paused ? `<div class="inline-note">${icon("info")}<div>Oggi è giorno di riposo: puoi comunque recuperare una seduta saltata.</div></div>` : ""}
  <div class="train-bar">
    ${choices(Object.keys(app.state.routines).map((r) => [r, dayLabel(app.state, r), null, routineDays(scheduleOf(app.state), r)]), routine, "Giornata", "pick-routine")}
    <div class="chips scroll week-chips" role="group" aria-label="Settimana">${Array.from({ length: weeksOf(app.state) }, (_, i) => i + 1)
      .map((w) => `<button class="chip ${w === week ? "active" : ""} ${w === t.program_week ? "current" : ""}" data-pick-week="${w}">W${w}</button>`)
      .join("")}</div>
    <div class="sticky-cta"><button class="btn primary xl full glow" data-start ${exs.length ? "" : "disabled"}>${icon("play")}${exs.length ? `Inizia ${esc(dayLabel(app.state, routine))} · W${week}` : `${esc(dayLabel(app.state, routine))} non ha esercizi`}</button></div>
  </div>
  ${programPanel(routine, week, exs, prev, info)}
  </div>`;
}

/** La scheda della giornata. Ogni riga apre la scheda dell'esercizio; in modifica si riordina, si aggiunge e
 *  si ripristina la giornata del PDF. */
function programPanel(routine, week, exs, prev, info) {
  const pdf = originalProgram()?.[routine];
  const diff = pdf ? routineChanges(exs, pdf) : null;
  const mark = (ex) => ({ changed: "modificato", added: "aggiunto" }[diff?.status.get(ex.id)] || "");
  const lines = exs
    .map((ex, i) => {
      const p = setsOf(prev, ex.id).filter((x) => x.completed);
      return `<div class="ex-line">
        <span class="ex-idx">${i + 1}</span>
        <button type="button" class="ex-line-main" data-ex-page="${esc(ex.id)}"><span class="entry-title">${esc(ex.name)}${mark(ex) ? ` <span class="pill">${mark(ex)}</span>` : ""}${supersetMark(exs, i)}</span><span class="entry-sub">${p.length ? `ultima ${esc(p.map(fmtSet).join(" · "))}` : "prima volta"}</span></button>
        ${ui.editing
          ? `<span class="ex-move"><button type="button" class="icon-btn" data-move-ex="${esc(ex.id)}" data-dir="-1" aria-label="Sposta su ${esc(ex.name)}" ${i ? "" : "disabled"}>${icon("arrow-up", "sm")}</button><button type="button" class="icon-btn" data-move-ex="${esc(ex.id)}" data-dir="1" aria-label="Sposta giù ${esc(ex.name)}" ${i < exs.length - 1 ? "" : "disabled"}>${icon("arrow-down", "sm")}</button><button type="button" class="icon-btn" data-link-ex="${i}" aria-pressed="${joinedNext(exs, i)}" aria-label="Superserie con ${esc(exs[i + 1]?.name || "")}" ${i < exs.length - 1 ? "" : "disabled"}>${icon("link", "sm")}</button><button type="button" class="icon-btn" data-edit-ex="${esc(ex.id)}" aria-label="Modifica ${esc(ex.name)}">${icon("pencil", "sm")}</button></span>`
          : `<span class="ex-plan">${plannedSets(ex, week)} × ${esc(ex.reps)}</span>`}
      </div>`;
    })
    .join("");
  return `<section class="panel" id="program-panel">
    <div class="panel-head"><h3>${icon("notebook-pen")}Programma</h3><div class="panel-actions">${!ui.editing && !standalone && isAuthorProgram(app.state) ? `<a class="btn small" href="/api/original-pdf" target="_blank" rel="noopener">PDF ${icon("arrow-right", "sm")}</a>` : ""}<button type="button" class="btn small ${ui.editing ? "primary" : ""}" data-edit-program aria-pressed="${ui.editing}">${ui.editing ? "Fine" : `${icon("pencil", "sm")}Modifica`}</button></div></div>
    ${draftNote(routine)}
    ${diff?.modified ? `<p class="subtle">Scheda diversa da quella del PDF${diff.removed.length ? `: ${diff.removed.length === 1 ? "tolto" : "tolti"} ${esc(diff.removed.map((e) => e.name).join(", "))}` : ""}.</p>` : ""}
    <div class="ex-preview">
      ${lines || '<p class="subtle">Nessun esercizio in questa giornata.</p>'}
      ${ui.editing || !info?.cardio ? "" : `<div class="ex-line"><span class="ex-idx">${icon("timer", "sm")}</span><div class="ex-line-main"><div class="entry-title">${esc(info?.cardio || "Cardio")}</div><div class="entry-sub">riferimento PDF ${cardioBpm(week)} BPM, non un obiettivo personalizzato</div></div><span class="ex-plan">${CARDIO_MIN}′</span></div>`}
    </div>
    ${ui.editing ? `<form id="day-name-form" class="field-row"><input type="hidden" name="routine" value="${esc(routine)}"><div class="field"><label for="day-name">Nome della giornata</label><input id="day-name" name="name" maxlength="40" autocomplete="off" placeholder="Giorno ${esc(routine)}" value="${esc(app.state.dayNames?.[routine] || "")}"></div><button class="btn" type="submit">Rinomina</button></form>` : ""}
    ${ui.editing ? `<div class="button-row"><button type="button" class="btn" data-add-ex>${icon("plus", "sm")}Aggiungi esercizio</button>${diff?.modified ? `<button type="button" class="btn ghost" data-restore-routine>${icon("rotate-ccw", "sm")}Ripristina ${esc(dayLabel(app.state, routine))} dal PDF</button>` : ""}<button type="button" class="btn ghost" data-add-day>${icon("plus", "sm")}Aggiungi giornata</button>${exs.length ? `<button type="button" class="btn ghost" data-copy-day>Duplica ${esc(dayLabel(app.state, routine))}</button>` : ""}${exs.length && weeksOf(app.state) > 1 ? '<button type="button" class="btn ghost" data-copy-week>Copia una settimana</button>' : ""}${!exs.length && Object.keys(app.state.routines).length > 1 ? `<button type="button" class="btn ghost" data-remove-day>Togli ${esc(dayLabel(app.state, routine))}</button>` : ""}</div>${dayOrder(routine)}` : ""}
  </section>`;
}

function setRow(session, ex, idx, prev, ed, bests) {
  const own = logged(session, ex.id, idx);
  const done = own?.completed;
  const kind = kindOf(session, ed, ex.id, idx);
  const records = done ? setRecords(bests, own) : [];
  const v = suggestion(session, ex, idx, prev, ed);
  const just = ui.justDone === `${ex.id}:${idx}` ? "just-done" : "";
  const label = `Serie ${idx}, ${KIND_NAME[kind]}${records.length ? `, record di ${records.map((r) => RECORD_LABEL[r]).join(" e ")}` : ""}: tocca per cambiare tipo`;
  return `<div class="set-row ${done ? "done" : ""} ${idx > ex.planned ? "extra" : ""} ${kind} ${just}" data-ex="${esc(ex.id)}" data-idx="${idx}">
    <button type="button" class="set-num ${records.length ? "pr" : ""}" data-kind aria-label="${esc(label)}" title="${esc(label)}">${records.length ? icon("trophy", "sm") : KIND_MARK[kind] || idx}</button>
    <div class="stepper"><button type="button" data-step="kg" data-dir="-1" aria-label="Meno peso">${icon("minus")}</button><input data-field="kg" type="text" inputmode="decimal" autocomplete="off" aria-label="${unitsOf(ex).kg === "kg" ? "Peso" : "Peso per manubrio"} serie ${idx} ${esc(ex.name)}" placeholder="${massUnit()}${ex.load === "perDumbbell" ? "/man." : ""}" value="${esc(inputW(v.kg))}" data-kg="${esc(v.kg ?? "")}"><button type="button" data-step="kg" data-dir="1" aria-label="Più peso">${icon("plus")}</button></div>
    <div class="stepper"><button type="button" data-step="reps" data-dir="-1" aria-label="Meno ripetizioni">${icon("minus")}</button><input data-field="reps" type="text" inputmode="numeric" autocomplete="off" aria-label="Ripetizioni${ex.perSide ? " per lato" : ""} serie ${idx} ${esc(ex.name)}" placeholder="${esc(String(ex.reps).split(/[–-]/)[0])}" value="${esc(v.reps ?? "")}"><button type="button" data-step="reps" data-dir="1" aria-label="Più ripetizioni">${icon("plus")}</button></div>
    <button type="button" class="set-check" data-check aria-pressed="${done ? "true" : "false"}" aria-label="${done ? "Annulla serie" : "Serie fatta"} ${idx}">${icon("check")}</button>
  </div>`;
}

/** Cardio di fine seduta: solo nella scheda del PDF dell'autore (D-058). */
const cardioCard = (session, info) => `
  <section class="ex-card ${session.cardio_min ? "done" : ""}">
    <div class="ex-head"><span class="ex-num">${icon("timer", "sm")}</span><div class="ex-main"><h3 class="ex-name">${esc(info?.cardio || "Cardio")}</h3><div class="ex-meta">${CARDIO_MIN} minuti · riferimento PDF ${cardioBpm(session.week)} BPM</div><div class="ex-last">Le BPM della scheda non sono un obiettivo personalizzato.</div></div>
    <button type="button" class="set-check" data-cardio aria-pressed="${session.cardio_min ? "true" : "false"}" aria-label="Cardio fatto">${icon("check")}</button></div>
  </section>`;

/** Sedute su più dispositivi (D-106): chi conduce questa e quali altre sono aperte. Le serie segnate da più
 *  dispositivi si uniscono comunque; qui si sceglie solo su quale seduta lavora questo. */
function devicesNote(session) {
  const owner = session.layout?.v?.owner;
  const elsewhere = owner && owner !== deviceId()
    ? `<div class="inline-note">${icon("smartphone")}<div><strong>Seduta in corso su un altro dispositivo</strong>Le serie segnate qui e là si uniscono. Per proseguire da qui:<div class="button-row"><button type="button" class="btn small primary" data-take-over>Continua qui</button></div></div></div>`
    : "";
  const others = (app.today.other_open || []).map((o) =>
    `<div class="inline-note">${icon("triangle-alert")}<div><strong>Un'altra seduta è aperta</strong>${esc(sessionLabel(app.state, o))} del ${esc(fmtDate(o.date))}, ${esc(o.sets.length)} serie: nata forse su un altro dispositivo senza rete. Si tengono tutte e due.<div class="button-row"><button type="button" class="btn small" data-open-other="${esc(o.id)}">Apri questa</button><button type="button" class="btn small" data-finish-other="${esc(o.id)}">Concludila</button></div></div></div>`).join("");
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

function renderActive(session) {
  adoptDeviceEdits(session);
  const ed = edits(session.id);
  const c = choicesFor(session);
  const exs = exercisesOf(session, c);
  const { planned, done } = progressOf(session);
  const info = routineInfo(app.state, session.routine);
  const nextEx = nextExercise(exs, c, session.sets);
  const skipped = (app.state.routines[session.routine] || []).filter((e) => c.skipped[e.id] && !exs.some((x) => x.id === e.id));
  const html = `${devicesNote(session)}
  <section class="wk-header">
    ${ring(planned ? done / planned : 0, { size: 62, stroke: 7, label: String(done), sub: `/${planned}` })}
    <div class="ex-main">
      <h2>${esc(sessionLabel(app.state, session))} · W${esc(session.week)}</h2>
      <div class="wk-meta"><span>${icon("clock")}<span id="wk-elapsed">${session.started_at ? elapsed(session.started_at) : "—"}</span></span><span>${icon("dumbbell")}${done}/${planned} serie</span>${liveHeartChip(session)}${nextEx ? `<span>${icon("arrow-right")}${esc(nextEx.name)}</span>` : `<span>${icon("trophy")}Esercizi completati</span>`}</div>
    </div>
  </section>
  <div class="ex-grid">
  ${exs
    .map((ex, i) => {
      const p = ex.today;
      const last = lastTime(session, ex.id);
      const prev = last?.sets || [];
      const bests = exerciseBests(history(), ex.id, session.id);
      const loggedIdx = setsOf(session, ex.id).map((s) => s.set_index);
      const count = Math.max(1, p, ...loggedIdx);
      const canDrop = count > 1 && count > Math.max(0, ...loggedIdx); // si toglie solo una serie non registrata
      const completed = setsOf(session, ex.id).filter((s) => s.completed).length;
      const isDone = !["not_started", "partial", "later"].includes(ex.status); // confermato, saltato o sostituito
      const open = !isDone || ui.open.has(ex.id);
      const video = safeUrl(ex.video);
      const dots = Array.from({ length: Math.max(p, completed) }, (_, k) => `<i class="${k < completed ? "on" : ""}"></i>`).join("");
      const cls = [isDone ? "done" : "", open ? "open" : "", nextEx?.id === ex.id ? "next" : "", ui.justComplete === ex.id ? "just-complete" : ""].join(" ");
      return `<section class="ex-card ${cls}" id="ex-${esc(ex.id)}">
        <div class="ex-head">
          <button type="button" class="ex-toggle" ${isDone ? `data-toggle-ex="${esc(ex.id)}" aria-expanded="${open}"` : 'tabindex="-1"'}>
            <span class="ex-num">${isDone ? icon("check", "sm") : i + 1}</span>
            <span class="ex-main"><span class="ex-name">${esc(ex.name)}${supersetMark(exs, i)}</span>
            <span class="ex-meta">${STATUS_NOTE[ex.status] ? `${esc(statusNote(ex, c))} · ` : ""}${p} × ${esc(ex.reps)} ${unitsOf(ex).reps}${ex.load === "perDumbbell" ? ` · ${massUnit()} di un manubrio` : ""} · ${esc(restLabel(ex))}${ex.swappedFor ? ` · al posto di ${esc(findExercise(app.state, ex.swappedFor)?.name || "")}, solo oggi` : ex.added ? " · aggiunto oggi" : ""}${isDone && !open ? ` · ${esc(setsOf(session, ex.id).filter((x) => x.completed).map(fmtSet).join(" · "))}` : ""}</span>
            <span class="ex-dots" aria-label="${completed} serie su ${p}">${dots}</span></span>
          </button>
          ${video ? `<a href="${esc(video)}" target="_blank" rel="noopener noreferrer" class="icon-link" aria-label="Video esecuzione">${icon("circle-play")}</a>` : ""}
          <button type="button" class="icon-btn" data-ex-menu="${esc(ex.id)}" aria-label="Azioni per ${esc(ex.name)}">${icon("ellipsis")}</button>
        </div>
        ${open ? `
        ${last ? `<div class="ex-last">Ultima volta (${esc(fmtDate(last.date))}${last.routine !== session.routine ? `, ${esc(dayLabel(app.state, last.routine))}` : ""}, W${esc(last.week)}): ${esc(prev.map(fmtSet).join(" · "))}</div>` : '<div class="ex-last">Prima volta: scegli un carico con cui completi le ripetizioni con buona tecnica.</div>'}
        ${goalLine(session, ex, ed, last, count)}
        ${programNote(ex)}${exerciseNote(ex)}
        <div class="set-legend" aria-hidden="true"><span>#</span><span>${massUnit()}</span><span>rip.</span><span></span></div>
        ${Array.from({ length: count }, (_, k) => setRow(session, ex, k + 1, prev, ed, bests)).join("")}
        <div class="ex-foot">
          <button type="button" class="link-btn" data-add-set="${esc(ex.id)}">${icon("plus", "sm")}Serie extra</button>
          ${canDrop ? `<button type="button" class="link-btn" data-drop-set="${esc(ex.id)}">${icon("minus", "sm")}Togli serie</button>` : ""}
          ${ex.status === "done" ? `<button type="button" class="link-btn" data-reopen-ex="${esc(ex.id)}">Riapri esercizio</button>` : ""}
          ${ex.status === "skipped" ? `<button type="button" class="link-btn" data-unskip="${esc(ex.id)}">Riprendi esercizio</button>` : ""}
          ${ex.status === "later" ? `<button type="button" class="link-btn" data-later-off="${esc(ex.id)}">Riprendi adesso</button>` : ""}
        </div>
        ${isDone ? "" : `<button type="button" class="btn full" data-close-ex="${esc(ex.id)}">${icon("check")}Esercizio completato${completed ? ` · ${completed} serie` : ""}</button>`}` : ""}
        ${rirStrip(session, ex)}
      </section>`;
    })
    .join("")}
  <div class="ex-session-actions"><button type="button" class="btn" data-add-today>${icon("plus", "sm")}Aggiungi esercizio a questa seduta</button>
    ${skipped.map((e) => `<button type="button" class="link-btn" data-unskip="${esc(e.id)}">Riprendi ${esc(e.name)} (saltato oggi)</button>`).join("")}</div>
  ${info?.cardio ? cardioCard(session, info) : ""}
  </div>
  <section class="panel">
    <div class="field"><label for="wk-notes">Note della seduta</label><textarea id="wk-notes" data-session-notes rows="3" placeholder="Tecnica, fatica, fastidi…">${esc(session.notes || "")}</textarea></div>
    <button type="button" class="btn primary xl full" data-finish>${icon("trophy")}Termina allenamento</button>
    <button type="button" class="link-btn danger center" data-cancel-session>Annulla seduta</button>
  </section>`;
  ui.justDone = ui.justComplete = null;
  return html;
}

function heartSummaryBlock(s) {
  if (!s.heart) return canReadHealth() ? `<p class="subtle">${icon("heart-pulse", "sm")} Il battito arriva dall'orologio appena OHealth lo passa a Health Connect.</p>` : "";
  const nameOf = (id) => findExercise(app.state, id)?.name;
  const peaks = [...sessionPeaks(s)].sort((a, b) => b[1] - a[1]);
  const top = peaks[0] && `${nameOf(peaks[0][0].split(":")[0]) || peaks[0][0]} #${peaks[0][0].split(":")[1]}`;
  return `<div class="heart-sum">
    <div class="metric-label">${icon("heart-pulse", "sm")}Battito: media ${esc(s.heart.avg_bpm)}, massimo ${esc(s.heart.max_bpm)} bpm${top ? ` · picco più alto: ${esc(top)}` : ""}</div>
    ${heartChart(s, nameOf)}
    ${setHeartList(s, nameOf)}
  </div>`;
}

/** Il riepilogo in poche righe di testo, da mandare in una chat. */
function summaryText(s) {
  const { done } = progressOf(s);
  const rows = exercisesOf(s).map((ex) => ({ ex, sum: exerciseSummary(history(), s, ex.id) })).filter((x) => x.sum);
  return [
    `FitWeek · ${sessionLabel(app.state, s)} · W${s.week} · ${fmtDate(s.date)}`,
    `${done} serie${s.duration_min != null ? ` · ${Math.round(s.duration_min)}′` : ""} · volume ${fmtW(volume(s), 0)} ${massUnit()}`,
    ...rows.map(({ ex, sum }) => `${ex.name}: ${fmtSet(sum.top)}${sum.records.length ? " · record" : ""}`),
    s.heart ? `Battito medio ${s.heart.avg_bpm}, massimo ${s.heart.max_bpm} bpm` : "",
  ].filter(Boolean).join("\n");
}

async function shareSummary(s) {
  const text = summaryText(s);
  try {
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    toast("Riepilogo copiato: incollalo dove vuoi");
  } catch (e) {
    if (e.name !== "AbortError") toast("Condivisione non riuscita");
  }
}

function renderSummary(summary) {
  const s = app.sessions.find((x) => x.id === summary.id) || summary; // con il battito arrivato dopo
  const { planned, done } = progressOf(s);
  const vol = volume(s);
  const prev = lastDone(s.routine, s.id);
  const prevVol = prev ? volume(prev) : null;
  const diff = prevVol ? Math.round(((vol - prevVol) / prevVol) * 100) : null;
  const rows = exercisesOf(s).map((ex) => ({ ex, sum: exerciseSummary(history(), s, ex.id) })).filter((x) => x.sum);
  const records = rows.filter((x) => x.sum.records.length);
  const delta = (sum) => (sum.prev ? `${sum.volume >= sum.prev.volume ? "+" : "−"}${fmtW(Math.abs(sum.volume - sum.prev.volume), 0)} ${massUnit()}` : "prima volta");
  return `<section class="hero finish">
    <div class="trophy">${icon("trophy")}</div>
    <div><span class="eyebrow">Seduta completata · ${esc(fmtDate(s.date))}</span><h2>${esc(sessionLabel(app.state, s))} · W${esc(s.week)}</h2></div>
    <div class="metrics">
      <div class="metric"><div class="metric-label">Serie</div><div class="metric-value"><span data-count="${done}">${done}</span><small>/${planned}</small></div></div>
      <div class="metric"><div class="metric-label">Durata</div><div class="metric-value">${s.duration_min != null ? `<span data-count="${Math.round(s.duration_min)}">${esc(Math.round(s.duration_min))}</span><small>′</small>` : "—"}</div></div>
      <div class="metric"><div class="metric-label">Volume <span class="badge-calc">calc.</span></div><div class="metric-value"><span data-count="${Math.round(toUnit(vol))}">${fmtW(vol, 0)}</span><small> ${massUnit()}</small></div></div>
    </div>
    <p class="subtle">${diff == null ? `Volume = Σ ${massUnit()} × ripetizioni delle serie di lavoro.` : `Volume ${diff >= 0 ? "+" : ""}${diff}% rispetto all'ultima seduta di ${esc(sessionLabel(app.state, s))}${prev.duration_min && s.duration_min ? ` (durata ${esc(Math.round(s.duration_min))}′, l'ultima ${esc(Math.round(prev.duration_min))}′)` : ""}.`} ${done < planned ? `${planned - done} serie non segnate: va bene, conta la costanza.` : "Tutte le serie fatte."}${s.cardio_min ? " Cardio ✓." : ""}</p>
    ${heartSummaryBlock(s)}
    ${records.length ? `<div class="record-note">${icon("trophy", "sm")}<span>${records.length === 1 ? "Record" : `${records.length} record`}: ${esc(records.map((x) => `${x.ex.name} (${x.sum.records.map((k) => RECORD_LABEL[k]).join(", ")})`).join(" · "))}</span></div>` : ""}
    ${rows.length ? `<div class="table-scroll"><table class="sum-table"><thead><tr><th>Esercizio</th><th>Serie migliore</th><th>Volume vs ultima <span class="badge-calc">calc.</span></th></tr></thead><tbody>${rows
      .map(({ ex, sum }) => `<tr><td>${esc(ex.name)}</td><td>${esc(fmtSet(sum.top))}${sum.prev ? `<small>ultima ${esc(fmtSet(sum.prev.top))}</small>` : ""}</td><td>${delta(sum)}</td></tr>`)
      .join("")}</tbody></table></div>` : ""}
    <button class="btn primary xl full" data-close-summary>Fatto</button>
    <button class="btn ghost full" data-share-summary>${icon("arrow-up", "sm")}Condividi il riepilogo</button>
    ${s.routine === FREE_ROUTINE && rows.length ? `<button class="btn ghost full" data-save-as-day>${icon("plus", "sm")}Salva come giornata del programma</button>` : ""}
  </section>`;
}

// ---- orologio Wear OS (wear.js, D-044): lo stato che l'orologio mostra e i tocchi che rimanda ----------
/** Prossima serie da fare: primo esercizio non confermato, prima serie non segnata, con carico e ripetizioni proposti. */
function nextSet(s) {
  const ed = edits(s.id);
  const exs = exercisesOf(s);
  const first = nextExercise(exs, choicesFor(s), s.sets);
  for (const ex of first ? [first, ...exs.filter((e) => e !== first && e.status === "partial")] : []) {
    const count = Math.max(1, ex.today, ...setsOf(s, ex.id).map((x) => x.set_index));
    for (let idx = 1; idx <= count; idx++) {
      if (logged(s, ex.id, idx)?.completed) continue;
      const v = suggestion(s, ex, idx, lastTime(s, ex.id)?.sets || [], ed);
      return { ex, idx, planned: count, kg: v.kg, reps: v.reps ?? num(String(ex.reps).split(/[–-]/)[0]) };
    }
  }
  return null;
}

/** Stato per l'orologio: seduta aperta, prossima serie, fine del recupero; senza seduta, la giornata di oggi. */
export function watchState() {
  const s = active();
  if (!s) return { active: false, routine: startRoutine() };
  const n = nextSet(s);
  return { active: true, sid: s.id, routine: s.routine, exercise: n?.ex.name || "", exId: n?.ex.id || "", idx: n?.idx || 0, planned: n?.planned || 0, kg: n?.kg ?? null, reps: n?.reps ?? 0, restEnd: restEnd() };
}

/** Giornata e settimana che la schermata di avvio propone (scelta dell'utente, poi oggi, poi A). */
// La giornata scelta, se esiste ancora nel programma in uso (dopo un cambio di programma può non esserci più, D-060).
const startRoutine = () => [ui.routine, app.today?.routine].find((r) => r && app.state.routines[r]) || firstRoutine(app.state);

/** "Inizia seduta" dall'orologio: la stessa seduta che propone la schermata di avvio della Palestra. */
export function startFromWatch() {
  if (active() || !app.today) return false;
  startSession(startRoutine(), ui.week || app.today.program_week);
  return true;
}

/** "Serie fatta" dall'orologio. Vale solo per una serie di un esercizio della seduta aperta, non già segnata: un
 *  messaggio ripetuto, o arrivato dopo che il telefono ha cambiato seduta (`sid`, dalla 1.29.1), non registra nulla.
 *  Il focus sul telefono non conta: la serie è quella indicata dal messaggio. */
export function setFromWatch({ sid, exId, idx, kg, reps }) {
  const s = active();
  if (!s || (sid && sid !== s.id) || !exercisesOf(s).some((ex) => ex.id === exId) || !(idx >= 1) || logged(s, exId, idx)?.completed) return false;
  if (!(reps >= 0 && reps <= 500) || (kg != null && !(kg >= 0 && kg <= 1000))) return false;
  writeSet(s, exId, idx, { kg: kg ?? null, reps }, true);
  restOrNext(s, exId, idx);
  ui.justDone = `${exId}:${idx}`;
  return true;
}

// ---- azioni -------------------------------------------------------------------------------
const sessionPath = (s) => `/api/v1/workout-sessions/${encodeURIComponent(s.id)}`;
const setPath = (s, ex, idx) => `${sessionPath(s)}/sets/${encodeURIComponent(ex)}/${idx}`;

/** La giornata è già registrata oggi (D-092): prima si propone di correggere quella seduta, non di farne un'altra. */
function askRedo(done, routine) {
  const n = done.sets.filter((x) => x.completed).length;
  openModal(
    `<h2 id="modal-title">${esc(dayLabel(app.state, routine))} è già registrato oggi</h2>
    <p class="subtle">Hai già una seduta di oggi con ${n === 1 ? "1 serie" : `${n} serie`}. Per cambiare carichi o ripetizioni correggi quella: una seconda seduta della stessa giornata non conta due volte nella settimana, ma resta nello storico.</p>
    <button type="button" class="btn primary xl full" data-m="fix">${icon("pencil")}Correggi la seduta di oggi</button>
    <div class="modal-secondary"><button type="button" data-m="new">Nuova seduta comunque</button><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "fix") return editSession(done), false;
      if (t.dataset.m === "new") {
        startSession(routine, ui.week || app.today.program_week);
        app.render();
      }
      return true;
    },
  );
}

function startSession(routine, week, date = isoDate()) {
  const s = {
    id: uid(), routine, week, date, status: "in_progress", started_at: new Date().toISOString(),
    ended_at: null, duration_min: null, cardio_min: null, notes: "", sets: [], plan: sessionPlan(app.state, routine, week),
    layout: { v: {}, at: {} }, rev: 1,
  };
  enqueue("POST", "/api/v1/workout-sessions", { id: s.id, routine, week, date, plan: s.plan }, `create:${s.id}`);
  changeLayout({ owner: deviceId() }, s); // la conduce questo dispositivo (D-106)
  app.today.active_session = s;
  ui.routine = ui.week = null;
  stopRest();
  return s;
}

/** Valori della riga. Ripetizioni lasciate vuote = quelle proposte (il segnaposto): la serie si segna con un tocco. */
function rowValues(row) {
  const reps = $("[data-field=reps]", row);
  const kg = $("[data-field=kg]", row);
  // il campo mostra l'unità scelta; i kg di partenza restano se il valore non è stato cambiato (D-094)
  return { kg: typedKg(parseNum(kg.value), kg.dataset.kg === "" ? null : Number(kg.dataset.kg)), reps: parseNum(reps.value) ?? parseNum(reps.placeholder) };
}

/** Registra o aggiorna una serie. RIR, tipo, id e tempi vanno rimandati a ogni modifica, altrimenti il server li
 *  azzera; il momento in cui è stata segnata non cambia con una correzione (D-101). */
function writeSet(session, exId, idx, values, completed, { rir = logged(session, exId, idx)?.rir ?? null, kind = kindOf(session, edits(session.id), exId, idx), performed_at = logged(session, exId, idx)?.performed_at, time_basis = logged(session, exId, idx)?.time_basis } = {}) {
  const saved = logged(session, exId, idx);
  const at = new Date().toISOString();
  const item = savedSet(saved, { kg: values.kg, reps: values.reps, rir, completed, kind, set_id: saved?.set_id || `s-${uid().slice(0, 12)}`, performed_at, time_basis }, at, { exercise_id: exId, set_index: idx });
  session.sets = [...session.sets.filter((x) => x !== saved), item];
  enqueue("PUT", setPath(session, exId, idx), putBody(item), `set:${exId}:${idx}:${session.id}`);
}

function toggleSet(row) {
  const s = active();
  const exId = row.dataset.ex;
  const idx = num(row.dataset.idx);
  const own = logged(s, exId, idx);
  if (own?.completed) {
    s.sets = s.sets.filter((x) => !(x.exercise_id === exId && x.set_index === idx));
    enqueue("DELETE", setPath(s, exId, idx), undefined, `set:${exId}:${idx}:${s.id}`);
    stopRestFrom(own.set_id);
    if (ui.rirFor?.ex === exId && ui.rirFor.idx === idx) ui.rirFor = null;
    return true;
  }
  const v = rowValues(row);
  if (v.reps == null || v.reps < 0) {
    toast("Inserisci le ripetizioni fatte");
    $("[data-field=reps]", row).focus();
    return false;
  }
  if (v.kg != null && (v.kg < 0 || v.kg > 1000)) {
    toast("Peso non valido");
    return false;
  }
  writeSet(s, exId, idx, v, true);
  const ed = edits(s.id);
  delete ed.values[`${exId}:${idx}`];
  saveEdits(ed);
  restOrNext(s, exId, idx);
  haptic(setRecords(exerciseBests(history(), exId, s.id), logged(s, exId, idx)).length ? [15, 40, 15, 40, 40] : 15);
  ui.justDone = `${exId}:${idx}`;
  ui.rirFor = { ex: exId, idx };
  return true;
}

/** Dopo una serie: in una superserie si passa al prossimo esercizio senza recupero (D-078); altrimenti parte il
 *  recupero dell'esercizio, se ne ha uno suo, o quello predefinito. */
function restOrNext(session, exId, idx) {
  const next = supersetNext(exercisesOf(session), session.sets, exId, idx);
  if (!next) return startRest(findExercise(app.state, exId)?.rest || undefined, logged(session, exId, idx)?.set_id);
  stopRest();
  toast(`Superserie: ora ${next.name}, serie ${idx}`);
  requestAnimationFrame(() => document.getElementById(`ex-${next.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

/** Conferma manuale: l'esercizio si chiude e si passa al successivo. `closed: false` lo riapre. */
function setExerciseClosed(exId, closed) {
  changeLayout(close(exId, closed));
  if (!closed) return ui.open.add(exId);
  ui.open.delete(exId);
  ui.justComplete = exId;
  if (ui.rirFor?.ex === exId) ui.rirFor = null;
  haptic([20, 60, 30]);
  requestAnimationFrame(() => {
    confetti(document.getElementById(`ex-${exId}`), 24);
    document.querySelector(".ex-card.next")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function step(btn) {
  const row = btn.closest(".set-row");
  const input = $(`[data-field=${btn.dataset.step}]`, row);
  const delta = btn.dataset.step === "kg" ? toUnit(kgStepOf(row.dataset.ex)) : 1; // il campo è nell'unità scelta
  // Campo vuoto: parte dal valore suggerito (es. ripetizioni minime della scheda), non da zero.
  const current = parseNum(input.value) ?? (num(btn.dataset.dir) > 0 ? parseNum(input.placeholder) ?? 0 : 0);
  if (parseNum(input.value) == null && num(btn.dataset.dir) > 0 && parseNum(input.placeholder) != null) {
    input.value = String(parseNum(input.placeholder));
    rememberRow(row);
    return;
  }
  const next = Math.max(0, Math.round((current + delta * num(btn.dataset.dir)) * 100) / 100);
  input.value = String(next).replace(".", ",");
  bump(input, num(btn.dataset.dir));
  rememberRow(row);
}

/** Memorizza valori non ancora confermati; se la serie è già fatta, aggiorna il server. */
function rememberRow(row) {
  const s = active();
  const exId = row.dataset.ex;
  const idx = num(row.dataset.idx);
  const v = rowValues(row);
  if (logged(s, exId, idx)?.completed) {
    writeSet(s, exId, idx, v, true);
    return;
  }
  const ed = edits(s.id);
  ed.values[`${exId}:${idx}`] = v;
  saveEdits(ed);
}

function patchSession(fields, keySuffix) {
  const s = active();
  Object.assign(s, fields);
  enqueue("PATCH", sessionPath(s), fields, `patch:${keySuffix}:${s.id}`);
}

async function finish() {
  const s = active();
  const { planned, done } = progressOf(s);
  if (!done && !confirm("Nessuna serie segnata. Terminare comunque?")) return;
  if (done && done < planned && !confirm(`Hai segnato ${done} serie su ${planned}. Terminare l'allenamento?`)) return;
  const endedAt = new Date();
  const duration = s.started_at ? Math.max(0, Math.round((endedAt - new Date(s.started_at)) / 60000)) : null;
  enqueue("PATCH", sessionPath(s), { status: "done", ended_at: endedAt.toISOString(), duration_min: duration }, `finish:${s.id}`);
  Object.assign(s, { status: "done", ended_at: endedAt.toISOString(), duration_min: duration });
  stopRest();
  storage.remove(EDITS_KEY);
  app.today.active_session = null;
  app.sessions = [s, ...app.sessions.filter((x) => x.id !== s.id)];
  ui.summary = s;
  haptic([30, 80, 30, 80, 60]);
  setTimeout(() => confetti(null, 70), 250);
  await flush();
  // Ricarica dal server solo se tutto è stato inviato, altrimenti si perderebbero i dati locali.
  const refreshed = pendingCount() ? Promise.resolve() : refreshWorkouts().catch(() => {});
  // Battito della seduta appena chiusa (app Android): dopo la rilettura delle sedute, che altrimenti potrebbe
  // arrivare dopo e togliere dalla memoria il battito appena calcolato.
  refreshed.then(() => importHealth({ force: true }));
}

function editExerciseNote(exId) {
  const ex = findExercise(app.state, exId);
  openModal(
    `<div class="modal-ic">${icon("notebook-pen")}</div>
    <h2 id="modal-title">${esc(ex?.name || "Nota")}</h2>
    <p class="subtle">Resta qui anche nelle prossime sedute.</p>
    <div class="field"><label for="ex-note-text">Nota</label><textarea id="ex-note-text" rows="3" maxlength="500" autofocus placeholder="es. sedile 4, presa larga">${esc(app.exNotes[exId] || "")}</textarea></div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}Salva</button>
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

function importLegacyDraft(id) {
  const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
  const d = drafts[id];
  if (!d) return;
  if (active()) {
    toast("Termina prima la seduta in corso");
    return;
  }
  const [routine, w] = id.split("-W");
  const s = startSession(routine, num(w, 1), /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : isoDate());
  for (const key of Object.keys(d)) {
    const m = key.match(/^reps_(.+)_(\d+)$/);
    if (!m || d[key] === "") continue;
    const [, exId, j] = m;
    writeSet(s, exId, num(j) + 1, { kg: parseNum(d[`kg_${exId}_${j}`]), reps: parseNum(d[key]) }, true);
  }
  if (d.notes) patchSession({ notes: String(d.notes).slice(0, 5000) }, "notes");
  delete drafts[id];
  storage.set(LEGACY_DRAFTS_KEY, drafts);
  toast("Bozza importata: controlla i valori e termina la seduta.");
}

// ---- tipo di serie e scelte valide solo per la seduta di oggi ---------------------------------------
function cycleKind(row) {
  const s = active();
  const exId = row.dataset.ex, idx = num(row.dataset.idx);
  const ed = edits(s.id);
  const next = KINDS[(KINDS.indexOf(kindOf(s, ed, exId, idx)) + 1) % KINDS.length];
  const own = logged(s, exId, idx);
  if (own) return writeSet(s, exId, idx, { kg: own.kg, reps: own.reps }, own.completed, { kind: next });
  ed.kinds[`${exId}:${idx}`] = next;
  saveEdits(ed);
}

/** Cambia le scelte della seduta (D-102): subito nella seduta aperta, poi alla coda, una voce per chiave. La scheda
 *  non viene toccata. */
function changeLayout(changes, s = active()) {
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

/** Un esercizio scelto per oggi: se è nuovo entra tra "i tuoi esercizi", così lo storico avrà il suo nome. */
function useToday(picked, isNew, changes) {
  if (!changes) return toast(`${picked.name} è già in questa seduta`), false;
  if (isNew) {
    app.state = archiveExercise(app.state, picked);
    persistState();
  }
  changeLayout(changes);
  app.render();
  return false;
}

function addToday() {
  const s = active();
  openPicker({
    title: "Aggiungi a questa seduta", hint: s.routine === FREE_ROUTINE ? "Allenamento libero: il programma non cambia." : "Solo per oggi: la scheda non cambia.", exclude: exercisesOf(s).map((e) => e.id),
    onPick: (picked, isNew) => useToday(picked, isNew, addTodayChange(exercisesOf(s), picked.id)),
  });
}

const STATUS_NOTE = { later: "Da riprendere", skipped: "Saltato oggi", replaced: "Sostituito" };
const statusNote = (ex, c) => (ex.status === "replaced" ? `Sostituito da ${findExercise(app.state, c.replaced[ex.id])?.name || "un altro esercizio"}` : STATUS_NOTE[ex.status]);

/** "Aggiungi una serie già fatta" (D-102): l'orario si scrive se lo si ricorda, altrimenti resta sconosciuto. Non fa
 *  partire il recupero e non prende il battito di adesso. */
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
    writeSet(s, ex.id, idx, { kg, reps }, true, { performed_at: when, time_basis: when ? "declared" : "unknown" });
    commit();
    return true;
  };
  openModal(
    `<h2 id="modal-title">Serie già fatta · ${esc(ex.name)}</h2>
    <div class="grid-2"><div class="field"><label for="late-kg">${esc(massUnit())}</label><input id="late-kg" inputmode="decimal" autocomplete="off"></div>
      <div class="field"><label for="late-reps">Ripetizioni</label><input id="late-reps" inputmode="numeric" autocomplete="off"></div></div>
    <div class="field"><label for="late-time">Ora (hh:mm), se la ricordi</label><input id="late-time" inputmode="numeric" placeholder="es. 18:40" autocomplete="off"></div>
    <button type="button" class="btn primary full" data-m="save">Aggiungi la serie</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => t.dataset.m === "close" || (t.dataset.m === "save" && save()),
  );
}
const localMoment = (date, h, m) => {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(y, mo - 1, d, h, m).toISOString();
};

const REST_QUICK = [60, 90, 120, 180];
const QUICK_STEPS = { kg: [1, 2, 2.5, 5], lb: [1, 2.5, 5, 10] }; // manubri, dischi piccoli, bilanciere, pacco pesi
function openExerciseMenu(exId) {
  const s = active();
  const list = exercisesOf(s);
  const ex = list.find((e) => e.id === exId);
  const at = list.indexOf(ex);
  const started = setsOf(s, ex.id).some((x) => x.completed);
  const open = ["not_started", "partial", "later"].includes(ex.status);
  const item = (m, ic, label, sub = "") => `<button type="button" class="pick" data-m="${m}"><span>${icon(ic, "sm")} ${label}</span>${sub ? `<small>${sub}</small>` : ""}</button>`;
  openModal(
    `<h2 id="modal-title">${esc(ex.name)}</h2>
    <div class="pick-list">
      ${item("page", "chart-line", "Storia e record")}
      ${ex.load === "perDumbbell" || massUnit() === "lb" ? "" : item("plates", "dumbbell", "Dischi da caricare", nextKg(ex.id) ? `${fmtNum(nextKg(ex.id))} kg` : "")}
      ${open && ex.status !== "later" ? item("later", "clock", "Dopo", "lo riprendi più tardi, le serie restano") : ""}
      ${open ? item("swap", "refresh-cw", "Sostituisci solo oggi", started ? "le serie fatte restano a questo esercizio" : "macchina occupata") : ""}
      ${open ? (ex.added && !started ? item("skip", "x", "Togli da questa seduta") : item("skip", "skip-forward", "Salta oggi", started ? "chiude le serie rimaste, quelle fatte restano" : "")) : ""}
      ${item("late", "history", "Aggiungi una serie già fatta", "con l'orario, se lo ricordi")}
      ${at > 0 ? item("up", "arrow-up", "Sposta prima") : ""}${at < list.length - 1 ? item("down", "arrow-down", "Sposta dopo") : ""}
    </div>
    <div class="pick-group"><span class="eyebrow">Recupero di questo esercizio</span>
      <div class="chips" role="group" aria-label="Recupero">${[null, ...REST_QUICK].map((sec) => `<button type="button" class="chip ${(ex.rest || null) === sec ? "active" : ""}" aria-pressed="${(ex.rest || null) === sec}" data-rest="${sec ?? ""}">${sec ? fmtClock(sec) : `Predefinito ${fmtClock(prefs().restSeconds)}`}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Passo del peso (+/−)</span>
      <div class="chips" role="group" aria-label="Passo del peso">${[null, ...QUICK_STEPS[massUnit()].map((v) => fromUnit(v))].map((kg) => `<button type="button" class="chip ${(stepOfUnit(ex.step) || null) === kg ? "active" : ""}" aria-pressed="${(stepOfUnit(ex.step) || null) === kg}" data-kgstep="${kg ?? ""}">${kg ? "" : "Predefinito "}${fmtW(kg || stepOfUnit(prefs().kgStep) || defaultStep(), 2)} ${massUnit()}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Obiettivo della serie</span>
      <div class="chips" role="group" aria-label="Obiettivo della serie">${[[null, "Serie per serie"], ["all", "Quando tutte sono in cima"], ["none", "Nessuno"]].map(([v, l]) => `<button type="button" class="chip ${(ex.progression || null) === v ? "active" : ""}" aria-pressed="${(ex.progression || null) === v}" data-progression="${v ?? ""}">${l}</button>`).join("")}</div></div>
    <div class="pick-group"><span class="eyebrow">Come registri le serie</span>
      <div class="chips" role="group" aria-label="Come registri le serie"><button type="button" class="chip ${ex.load === "perDumbbell" ? "active" : ""}" aria-pressed="${ex.load === "perDumbbell"}" data-unit="load">Kg di un manubrio</button><button type="button" class="chip ${ex.perSide ? "active" : ""}" aria-pressed="${Boolean(ex.perSide)}" data-unit="side">Ripetizioni per lato</button></div>
      <p class="subtle">Cambia solo come si leggono i numeri: volume e record non vengono raddoppiati.</p></div>
    <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
    (t) => {
      const m = t.dataset.m;
      if (m === "close") return true;
      if (m === "page") return openExercisePage(ex.id), false;
      if (m === "plates") return openPlates(nextKg(ex.id) || 20), false;
      if (t.dataset.rest !== undefined || t.dataset.kgstep !== undefined || t.dataset.unit || t.dataset.progression !== undefined) {
        const fields = t.dataset.progression !== undefined ? { progression: t.dataset.progression || null }
          : t.dataset.unit === "load" ? { load: ex.load === "perDumbbell" ? null : "perDumbbell" }
          : t.dataset.unit === "side" ? { perSide: ex.perSide ? null : true }
          : t.dataset.rest !== undefined ? { rest: num(t.dataset.rest) || null } : { step: num(t.dataset.kgstep) || null };
        app.state = patchExercise(app.state, ex.id, fields);
        persistState();
      } else if (m === "skip") changeLayout(skipToday(ex, s.sets));
      else if (m === "later") {
        changeLayout(later(ex.id));
        ui.open.delete(ex.id);
      } else if (m === "up" || m === "down") changeLayout(move(list, ex.id, m === "up" ? -1 : 1));
      else if (m === "swap") {
        openPicker({
          title: `Sostituisci ${ex.name}`, hint: started ? "Solo per oggi: le serie già fatte restano a questo esercizio, le prossime vanno al nuovo." : "Solo per oggi: la scheda non cambia.", exclude: list.map((e) => e.id),
          onPick: (picked, isNew) => useToday(picked, isNew, swap(list, s.sets, ex, picked.id)),
        });
        return false;
      } else if (m === "late") return openLateSet(ex), false;
      else return false;
      app.render();
      return true;
    },
  );
}

/** Carico della prossima serie non ancora fatta, come è scritto nella riga (o null). */
const nextKg = (exId) => parseNum(document.querySelector(`.set-row[data-ex="${CSS.escape(exId)}"]:not(.done) [data-field=kg]`)?.value);

// ---- dischi da caricare sul bilanciere ---------------------------------------------------------
const BARS = [20, 15, 10];
function openPlates(total) {
  const state = { total, bar: 20 };
  const body = () => {
    const r = platesPerSide(state.total, state.bar);
    const text = !r ? `Sotto il bilanciere da ${fmtNum(state.bar)} kg.`
      : r.perSide.length ? `${r.perSide.map((p) => fmtNum(p)).join(" + ")} kg` : "Solo il bilanciere";
    return `<h2 id="modal-title">Dischi per lato</h2>
      <div class="plates-total"><button type="button" class="icon-btn" data-pl="-2.5" aria-label="Meno 2,5 kg">${icon("minus")}</button><strong>${esc(fmtNum(state.total))}<small> kg</small></strong><button type="button" class="icon-btn" data-pl="2.5" aria-label="Più 2,5 kg">${icon("plus")}</button></div>
      <div class="pick-group"><span class="eyebrow">Bilanciere</span>${choices(BARS.map((b) => [String(b), `${b} kg`]), String(state.bar), "Bilanciere", "bar")}</div>
      <p class="plates-result" aria-live="polite">${esc(text)}</p>
      ${r?.rest ? `<p class="subtle">${esc(fmtNum(r.rest))} kg per lato non si possono fare con dischi da ${esc(fmtNum(PLATES[PLATES.length - 1]))} kg.</p>` : ""}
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

// ---- modifica della scheda (schermata di avvio) -------------------------------------------------
function editProgram(t) {
  const routine = startRoutine();
  const list = app.state.routines[routine] || [];
  if (t.dataset.editEx) return openExerciseEditor(routine, list.find((e) => e.id === t.dataset.editEx)), false;
  if (t.dataset.moveEx) {
    app.state = moveExercise(app.state, routine, t.dataset.moveEx, num(t.dataset.dir));
    persistState();
    return true;
  }
  if (t.dataset.linkEx) {
    app.state = toggleSuperset(app.state, routine, num(t.dataset.linkEx), `g-${uid().replace(/[^A-Za-z0-9]/g, "").slice(0, 10)}`);
    persistState();
    return true;
  }
  if (t.matches("[data-add-ex]")) {
    openPicker({
      title: `Aggiungi a ${dayLabel(app.state, routine)}`, exclude: list.map((e) => e.id),
      // sempre dall'editor: serie, ripetizioni e recupero si confermano prima di entrare in scheda
      onPick: (picked) => (openExerciseEditor(routine, picked), true),
      again: list, onAgain: (ex) => (openExerciseEditor(routine, repeatExercise(app.state, routine, ex, newExerciseId())), true),
    });
    return false;
  }
  if (!confirm(`Riportare ${dayLabel(app.state, routine)} alla scheda del PDF? Gli esercizi che hai aggiunto restano tra i tuoi esercizi e lo storico non cambia.`)) return false;
  app.state = restoreRoutine(app.state, routine, originalProgram()[routine]);
  persistState();
  toast(`${dayLabel(app.state, routine)}: ripristinato dal PDF`);
  return true;
}

// ---- eventi (chiamati da main.js) --------------------------------------------------------
// ---- giornate del programma (D-058): si aggiungono e, se vuote, si tolgono ----

/** Allenamento libero → giornata nuova del programma in uso (D-077); il nome si cambia poi da Programma. */
async function saveAsDay(session) {
  const made = dayFromSession(app.state, exercisesOf(session), session.sets, weeksOf(app.state));
  if (!made) return toast(freeDayKey(app.state) ? "Nessuna serie fatta da salvare" : "Hai già 20 giornate");
  app.state = made.state;
  await persistState();
  toast(`Salvato come ${dayLabel(app.state, made.key)}: lo trovi in Palestra, tra le giornate del programma`);
}

/** Bozza dell'editor rimasta da una finestra chiusa per sbaglio (D-087). */
function draftNote(routine) {
  const d = exerciseDraft();
  if (d?.routine !== routine || !d.ex) return "";
  return `<div class="inline-note">${icon("notebook-pen")}<div><strong>Modifiche non salvate</strong>${esc(d.values?.name || d.ex.name || "Esercizio senza nome")}, ${esc(dayLabel(app.state, routine))}<div class="button-row"><button type="button" class="btn small primary" data-draft="resume">Riprendi</button><button type="button" class="btn small" data-draft="drop">Scarta</button></div></div></div>`;
}

/** Ordine delle giornate (D-086): è quello delle scelte e, in rotazione libera, della giornata che viene dopo. */
function dayOrder(routine) {
  const keys = Object.keys(app.state.routines);
  if (keys.length < 2) return "";
  const at = keys.indexOf(routine);
  return `<div class="button-row"><span class="subtle">Ordine: ${at + 1}ª di ${keys.length}${app.state.rotation ? ", in rotazione viene dopo " + esc(dayLabel(app.state, keys[(at + keys.length - 1) % keys.length])) : ""}</span>
    <button type="button" class="btn small" data-move-day="-1" ${at === 0 ? "disabled" : ""} aria-label="Sposta ${esc(dayLabel(app.state, routine))} prima">${icon("arrow-left", "sm")}Prima</button><button type="button" class="btn small" data-move-day="1" ${at === keys.length - 1 ? "disabled" : ""} aria-label="Sposta ${esc(dayLabel(app.state, routine))} dopo">Dopo${icon("arrow-right", "sm")}</button></div>`;
}

async function shiftDay(dir) {
  app.state = moveDay(app.state, startRoutine(), dir);
  await persistState();
  return true;
}

/** Copia le serie di una settimana su altre (D-089): anteprima di cosa cambia, poi "Applica". */
function openCopyWeek(routine) {
  const weeks = weeksOf(app.state);
  const weekOptions = (id, label, selected) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${Array.from({ length: weeks }, (_, k) => `<option value="${k + 1}" ${k + 1 === selected ? "selected" : ""}>Settimana ${k + 1}</option>`).join("")}</select></div>`;
  const read = () => {
    const [from, a, b] = ["#cw-from", "#cw-first", "#cw-last"].map((s) => Number($(s).value));
    const days = $("#cw-all").checked ? Object.keys(app.state.routines) : [routine];
    return copyWeek(app.state, days, from, Math.min(a, b), Math.max(a, b), weeks);
  };
  const preview = () => {
    const { changed } = read();
    $("#cw-preview").innerHTML = changed.length
      ? `<p><strong>Cambiano ${changed.length === 1 ? "1 esercizio" : `${changed.length} esercizi`}</strong></p><div class="list">${changed.map((c) => `<div class="entry"><div><div class="entry-title">${esc(c.name)}</div><div class="entry-sub">${esc(dayLabel(app.state, c.routine))} · serie ${c.before.join("·")} → ${c.after.join("·")}</div></div></div>`).join("")}</div>`
      : '<p class="subtle">Con queste scelte non cambia nulla.</p>';
    $("#cw-apply").disabled = !changed.length;
  };
  openModal(
    `<h2 id="modal-title">Copia una settimana</h2>
    <p class="subtle">Le serie per esercizio della settimana scelta prendono il posto di quelle delle settimane di destinazione. Ripetizioni e recuperi non cambiano; le sedute fatte nemmeno.</p>
    <div id="cw-form">
      ${weekOptions("cw-from", "Copia la", 1)}
      <div class="form-grid two">${weekOptions("cw-first", "nelle settimane dalla", Math.min(2, weeks))}${weekOptions("cw-last", "alla", weeks)}</div>
      <label class="check"><input type="checkbox" id="cw-all"> Tutte le giornate, non solo ${esc(dayLabel(app.state, routine))}</label>
    </div>
    <div id="cw-preview" aria-live="polite"></div>
    <button type="button" class="btn primary xl full" data-m="apply" id="cw-apply">Applica</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m !== "apply") return false;
      const { state, changed } = read();
      if (!changed.length) return false;
      app.state = state;
      persistState();
      app.render();
      toast(`Serie copiate in ${changed.length === 1 ? "1 esercizio" : `${changed.length} esercizi`}`);
      return true;
    },
  );
  $("#cw-form").addEventListener("change", preview);
  preview();
}

async function copyDay() {
  const made = duplicateDay(app.state, startRoutine());
  if (!made) return toast("Hai già 20 giornate"), false;
  app.state = made.state;
  ui.routine = made.key;
  await persistState();
  toast(`Creata ${dayLabel(app.state, made.key)}: modificala come vuoi, lo storico degli esercizi è lo stesso`);
  return true;
}

async function addDay() {
  const key = freeDayKey(app.state);
  if (!key) return toast("Hai già 20 giornate"), false;
  app.state.routines[key] = [];
  ui.routine = key;
  await persistState();
  return true;
}

async function removeDay(key) {
  const { [key]: gone, ...rest } = app.state.routines;
  if (gone?.length || !Object.keys(rest).length) return false; // solo una giornata vuota, e mai l'ultima
  app.state.routines = rest;
  if (app.state.dayNames) delete app.state.dayNames[key];
  if (app.state.schedule) app.state.schedule = Object.fromEntries(Object.entries(app.state.schedule).filter(([, r]) => r !== key));
  ui.routine = firstRoutine(app.state);
  await persistState();
  return true;
}

// ---- fine del programma (D-057): la scelta è dell'utente, l'app non ripete l'ultima settimana in silenzio ----
const EXTEND_WEEKS = 4;

function programEndNote(t) {
  const length = `${t.program_weeks} ${t.program_weeks === 1 ? "settimana" : "settimane"}`;
  if (app.state.profile.keepLastWeek) {
    return `<div class="inline-note">${icon("info")}<div>Programma di ${length} finito: continui con l'ultima settimana.</div><button class="btn small" type="button" data-program-end="ask">Cambia</button></div>`;
  }
  return `<div class="inline-note">${icon("trophy")}<div><strong>Programma di ${length} finito.</strong> Come vuoi continuare?
    <div class="stack program-end"><button class="btn primary" type="button" data-program-end="restart">Ricomincia dalla settimana 1</button><button class="btn" type="button" data-program-end="extend">Allunga di ${EXTEND_WEEKS} settimane</button><button class="btn" type="button" data-program-end="continue">Continua con l'ultima settimana</button></div></div></div>`;
}

async function chooseProgramEnd(choice) {
  const p = app.state.profile;
  p.keepLastWeek = choice === "continue" ? true : null;
  if (choice === "extend") app.state.programWeeks = Math.min(52, weeksOf(app.state) + EXTEND_WEEKS);
  await persistState();
  if (choice === "restart") await request("/api/v1/program-week", { method: "PUT", body: { week: 1 } });
  if (choice === "restart" || choice === "extend") await loadAll();
}

export async function onClick(t) {
  if (t.matches("[data-add-day]")) return addDay();
  if (t.matches("[data-copy-day]")) return copyDay();
  if (t.matches("[data-copy-week]")) return openCopyWeek(startRoutine()), false;
  if (t.dataset.draft === "drop") return dropDraft(), true;
  if (t.dataset.draft === "resume") return openExerciseEditor(exerciseDraft().routine, exerciseDraft().ex), false;
  if (t.matches("[data-move-day]")) return shiftDay(num(t.dataset.moveDay));
  if (t.matches("[data-remove-day]")) return removeDay(startRoutine());
  if (t.dataset.programEnd) return await chooseProgramEnd(t.dataset.programEnd).catch((e) => toast("Non riuscito: " + e.message)), true;
  if (t.matches("[data-start]")) {
    const routine = startRoutine();
    const already = app.sessions.find((s) => s.status === "done" && s.date === isoDate() && s.routine === routine);
    if (already) return askRedo(already, routine), false;
    startSession(routine, ui.week || app.today.program_week);
    return true;
  }
  if (t.matches("[data-start-free]")) {
    startSession(FREE_ROUTINE, app.today.program_week);
    app.render();
    addToday();
    return false;
  }
  if (t.dataset.pickRoutine) return (ui.routine = t.dataset.pickRoutine), true;
  if (t.dataset.missedDo) return (ui.routine = t.dataset.missedDo), true;
  if (t.dataset.missedSkip) return skipMissed(t.dataset.missedSkip), true;
  if (t.dataset.pickWeek) return (ui.week = num(t.dataset.pickWeek)), true;
  if (t.matches("[data-step]")) {
    step(t);
    return false; // niente re-render: mantiene la tastiera e la posizione
  }
  if (t.matches("[data-check]")) {
    const row = t.closest(".set-row");
    return toggleSet(t.closest(".set-row"));
  }
  if (t.dataset.closeEx) return setExerciseClosed(t.dataset.closeEx, true), true;
  if (t.dataset.reopenEx) return setExerciseClosed(t.dataset.reopenEx, false), true;
  if (t.dataset.rir && ui.rirFor) {
    const s = active();
    const own = logged(s, ui.rirFor.ex, ui.rirFor.idx);
    if (!own) return false;
    const value = num(t.dataset.rir);
    writeSet(s, ui.rirFor.ex, ui.rirFor.idx, { kg: own.kg, reps: own.reps }, true, { rir: own.rir === value ? null : value });
    haptic(8);
    return true;
  }
  if (t.dataset.noteEx) return editExerciseNote(t.dataset.noteEx), false;
  if (t.dataset.goal) {
    const ed = edits(active().id);
    ed.values[t.dataset.goal] = { kg: num(t.dataset.kg), reps: num(t.dataset.reps) };
    saveEdits(ed);
    return true;
  }
  if (t.matches("[data-kind]")) return cycleKind(t.closest(".set-row")), true;
  if (t.dataset.exMenu) return openExerciseMenu(t.dataset.exMenu), false;
  if (t.matches("[data-add-today]")) return addToday(), false;
  if (t.dataset.unskip) return changeLayout(unskip(t.dataset.unskip)), true;
  if (t.matches("[data-take-over]")) return lead(active()), true;
  if (t.dataset.openOther) return lead(app.today.other_open.find((o) => o.id === t.dataset.openOther)), true;
  if (t.dataset.finishOther) {
    const o = app.today.other_open.find((x) => x.id === t.dataset.finishOther);
    if (!confirm(`Concludere ${sessionLabel(app.state, o)} del ${fmtDate(o.date)}? Le sue ${o.sets.length} serie restano nello storico.`)) return false;
    const ended = new Date().toISOString();
    enqueue("PATCH", sessionPath(o), { status: "done", ended_at: ended }, `finish:${o.id}`);
    Object.assign(o, { status: "done", ended_at: ended });
    app.today.other_open = app.today.other_open.filter((x) => x !== o);
    app.sessions = [o, ...app.sessions.filter((x) => x.id !== o.id)];
    commit();
    return true;
  }
  if (t.dataset.laterOff) return changeLayout(later(t.dataset.laterOff, false)), ui.open.add(t.dataset.laterOff), true;
  if (t.dataset.exPage) return openExercisePage(t.dataset.exPage, startRoutine()), false;
  if (t.matches("[data-edit-program]")) return (ui.editing = !ui.editing), true;
  if (t.matches("[data-first-import]")) return openImport(), false;
  if (t.dataset.editEx || t.dataset.moveEx || t.dataset.linkEx || t.matches("[data-add-ex], [data-restore-routine]")) return editProgram(t);
  if (t.dataset.toggleEx) {
    const id = t.dataset.toggleEx;
    if (ui.open.has(id)) ui.open.delete(id);
    else ui.open.add(id);
    return true;
  }
  if (t.dataset.addSet || t.dataset.dropSet) {
    const id = t.dataset.addSet || t.dataset.dropSet;
    changeLayout(extraSets(choicesFor(active()), id, t.dataset.addSet ? 1 : -1));
    return true;
  }
  if (t.matches("[data-cardio]")) {
    const on = !active().cardio_min;
    patchSession({ cardio_min: on ? CARDIO_MIN : null }, "cardio");
    if (on) {
      haptic(15);
      pop(t);
    }
    return true;
  }
  if (t.matches("[data-finish]")) {
    await finish();
    return true;
  }
  if (t.matches("[data-cancel-session]")) {
    const s = active();
    if (!confirm("Annullare questa seduta? Le serie segnate verranno rimosse dallo storico.")) return false;
    enqueue("DELETE", sessionPath(s), undefined, `delete:${s.id}`);
    app.today.active_session = null;
    storage.remove(EDITS_KEY);
    stopRest();
    return true;
  }
  if (t.matches("[data-save-as-day]")) return saveAsDay(app.sessions.find((x) => x.id === ui.summary.id) || ui.summary), false;
  if (t.matches("[data-share-summary]")) return shareSummary(app.sessions.find((x) => x.id === ui.summary.id) || ui.summary), false;
  if (t.matches("[data-close-summary]")) {
    ui.summary = null;
    location.hash = "#dashboard";
    return true;
  }
  if (t.dataset.importDraft) return importLegacyDraft(t.dataset.importDraft), true;
  if (t.dataset.dropDraft) {
    if (!confirm("Scartare questa bozza? I valori non salvati andranno persi.")) return false;
    const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
    delete drafts[t.dataset.dropDraft];
    storage.set(LEGACY_DRAFTS_KEY, drafts);
    return true;
  }
  return false;
}

export async function onSubmit(form) {
  if (form.id !== "day-name-form") return false;
  const { routine, name } = Object.fromEntries(new FormData(form));
  const { [routine]: _old, ...names } = app.state.dayNames || {};
  app.state.dayNames = name.trim() ? { ...names, [routine]: name.trim() } : names;
  await persistState();
  toast(name.trim() ? `Giornata rinominata: ${name.trim()}` : `Nome tolto: ${dayLabel(app.state, routine)}`);
  return true;
}

export function onChange(t) {
  if (t.matches("[data-session-notes]")) {
    patchSession({ notes: t.value.slice(0, 5000) }, "notes");
    return false;
  }
  if (t.matches(".set-row [data-field]")) {
    rememberRow(t.closest(".set-row"));
    return false;
  }
  return false;
}

export function onInput(t) {
  // Le serie già fatte si aggiornano sul server al "change" (fine modifica), non a ogni tasto.
  const row = t.closest(".set-row");
  if (row && !row.classList.contains("done") && t.matches("[data-field]")) rememberRow(row);
}

/** Per la dashboard: sintesi dello stato allenamento di oggi. */
export function todayStatus() {
  const t = app.today;
  const s = active();
  if (s) {
    const { planned, done } = progressOf(s);
    return { kind: "active", routine: s.routine, week: s.week, done, planned };
  }
  const doneToday = t.done_today[0] || app.sessions.find((x) => x.date === t.date && x.status === "done");
  if (doneToday) return { kind: "done", routine: doneToday.routine, week: doneToday.week };
  if (t.routine) return { kind: "planned", routine: t.routine, week: t.program_week };
  return { kind: "rest", week: t.program_week };
}

export const resetUi = () => {
  ui.summary = null;
  ui.rirFor = null;
  ui.editing = false;
  ui.open.clear();
};

