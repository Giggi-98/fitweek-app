// Allenamento (FITWEEK_02 §6): entrare in ciò che serve adesso. Una seduta aperta si riprende; altrimenti la giornata
// proposta e "Inizia allenamento"; "Cambia giornata" e "Allenamento libero" restano a un tocco. La seduta vive in
// views/logger.js (#log); la modifica del programma in views/program.js (#program).
import { FREE_ROUTINE, dayLabel, firstRoutine, isDeload, routineDays, scheduleOf, sessionLabel, tracks, weekSets, weeksOf } from "../constants.js";
import { request } from "../api.js";
import { icon } from "../icons.js";
import { app, loadAll, persistState } from "../store.js";
import { choices, openModal, toast } from "../ui.js";
import { esc, fmtDate, fmtDuration, fmtTime, isoDate, num, storage, uid } from "../util.js";
import { openReminder, openSleepLog, openWeighIn } from "../reminders.js";
import { fmtW, massUnit } from "../units.js";
import { enqueue } from "../workout/queue.js";
import { missedDays, mondayOf, recapMonday, weekRecap } from "../stats.js";
import { programWeek } from "../sync.js";
import { findExercise, linkedSessions, programNameOf } from "../workout/program.js";
import { openExercisePage } from "../workout/exercise.js";
import { openImport } from "./programio.js";
import { editSession, fmtVolume, kpiSub, kpiTile } from "./progress.js";
import { active, addToday, dropSession, lastDone, patchSession, progressOf, startSession, writeSet } from "./logger.js";

const LEGACY_DRAFTS_KEY = "fitweek.workoutDrafts.v1";
const ui = { routine: null, week: null };

/** Giornata che la schermata propone: scelta dell'utente, poi quella di oggi, poi la prima del programma. */
export const startRoutine = () => [ui.routine, app.today?.routine].find((r) => r && app.state.routines[r]) || firstRoutine(app.state);
const routineExercises = (r) => app.state.routines[r] || [];
const emptyProgram = () => Object.values(app.state.routines).every((l) => !l.length);

// ---- render -------------------------------------------------------------------------------
export function render() {
  const s = active();
  return `${legacyDraftBanner()}<div class="home">${s ? resumeCard(s) : emptyProgram() ? emptyCard() : startCard()}${todayList()}</div>`;
}

// ---- riepilogo della settimana (P2.15): domenica sera e lunedì, si chiude con un tocco ----------------------
const RECAP_KEY = "fitweek.recapSeen.v1"; // lunedì dell'ultimo riepilogo chiuso
function recapCard() {
  const t = app.today;
  const today = isoDate();
  const monday = recapMonday(today, new Date().getHours());
  if (!monday || storage.get(RECAP_KEY, null) === monday) return "";
  const r = weekRecap(linkedSessions(app.state, app.sessions), monday);
  if (!r.sessions) return "";
  const vs = (before, fmt = String) => kpiSub(before ? `settimana prima ${fmt(before)}` : "");
  const names = r.records.map((id) => findExercise(app.state, id)?.name).filter(Boolean);
  const next = monday === mondayOf(today) ? t.program_week + 1 : t.program_week;
  const nextLine = t.paused || next > weeksOf(app.state) || weeksOf(app.state) < 2 ? ""
    : `${monday === mondayOf(today) ? "La prossima" : "Questa"} è la settimana ${next} di ${weeksOf(app.state)} del programma${isDeload(app.state, next) ? ", scarico con metà serie" : ""}.`;
  return `<section class="recap-card" aria-labelledby="recap-title">
    <div class="recap-head"><div><span class="eyebrow">Dal ${esc(fmtDate(monday))}</span><h3 id="recap-title">La tua settimana</h3></div><button type="button" class="icon-btn" data-recap-close="${esc(monday)}" aria-label="Chiudi il riepilogo della settimana">${icon("x", "sm")}</button></div>
    <div class="kpi-grid recap-kpis">
      ${kpiTile("Sedute", r.sessions, vs(r.prev.sessions))}
      ${kpiTile("Serie", r.sets, vs(r.prev.sets))}
      ${kpiTile("Volume", fmtVolume(r.volume).replace(/ (t|kg|lb|k lb)$/, "<small> $1</small>"), vs(r.prev.volume, fmtVolume))}
    </div>
    ${names.length ? `<p class="recap-line">${icon("trophy", "sm")}<span>${names.length === 1 ? "Record" : `${names.length} record`}: ${esc(names.slice(0, 3).join(", "))}${names.length > 3 ? ` e altri ${names.length - 3}` : ""}</span></p>` : ""}
    ${nextLine ? `<p class="muted">${esc(nextLine)}</p>` : ""}
  </section>`;
}

// ---- oggi: promemoria della giornata e registrazioni rapide (al posto della vista Giornata, D-110) ----------
const STATE_TEXT = { snoozed: "Posticipato", skipped: "Non oggi", done: "Fatto" };
function todayList() {
  const items = app.agenda
    .filter((i) => i.action !== "start_workout") // l'allenamento ha già la sua scheda qui sopra
    .map((i) => ({ ...i, shown: i.state === "snoozed" ? fmtTime(i.due_at) : i.time }))
    .sort((a, b) => a.shown.localeCompare(b.shown));
  const row = (attrs, time, title, sub, open) =>
    `<li><button type="button" class="row ${open ? "" : "is-done"}" ${attrs}>${time ? `<span class="row-time num">${esc(time)}</span>` : ""}<span class="row-main"><strong>${esc(title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${icon(open ? "chevron-right" : "circle-check", "sm")}</button></li>`;
  const rows = items.map((i) => {
    const open = i.state === "pending" || i.state === "snoozed";
    return row(`data-agenda="${esc(i.id)}"`, i.shown, i.title, i.detail || STATE_TEXT[i.state] || (i.due ? "Da fare" : ""), open);
  });
  const has = (kind) => items.some((i) => i.kind === kind);
  if (tracks(app.state.features, "weight") && !has("weigh_in")) {
    const w = app.state.weights.find((x) => x.date === app.today.date);
    rows.push(row("data-weigh", "", "Peso", w ? `${fmtW(w.weight)} ${massUnit()}` : "Non ancora registrato oggi", !w));
  }
  if (tracks(app.state.features, "sleep")) { // un promemoria "a letto" non registra la notte: la riga resta
    const n = app.sleep.items.find((x) => x.date === app.today.date);
    rows.push(row("data-sleep", "", "Sonno di stanotte", n ? `${fmtDuration(n.duration_min)} · ${n.bed_time}–${n.wake_time}` : "Non ancora registrato", !n));
  }
  return rows.length ? `<section class="plan-preview today-list" aria-labelledby="today-title"><h3 id="today-title">Oggi</h3><ul class="rows">${rows.join("")}</ul></section>` : "";
}

/** Seduta aperta: "Riprendi" è l'azione principale, con la data se non è di oggi. */
function resumeCard(s) {
  const { done, planned } = progressOf(s);
  const since = s.date !== isoDate() ? `Aperta dal ${fmtDate(s.date)}` : s.started_at ? `Iniziata alle ${fmtTime(s.started_at)}` : "In corso";
  return `<section class="hero-card">
    <span class="tag accent">Seduta in corso</span>
    <h2>${esc(sessionLabel(app.state, s))}</h2>
    <p class="muted">${esc(since)} · ${done} di ${planned} serie</p>
    <a class="btn primary xl full" href="#log">${icon("play")}Riprendi</a>
    ${s.sets.some((x) => x.completed) ? "" : `<div class="hero-actions"><button type="button" class="btn ghost" data-drop-empty>Annulla seduta</button></div>`}
  </section>
  ${othersNote()}`;
}

const othersNote = () => (app.today.other_open?.length ? `<p class="muted">Ci sono altre sedute aperte: le trovi nella seduta in corso.</p>` : "");

/** Programma vuoto o assente: il modo di cominciare, senza fingere che ci sia una scheda pronta. */
function emptyCard() {
  const pdf = storage.get("fitweek.setupDraft.v1", null)?.data?.program?.pdf;
  return `<section class="hero-card">
    <span class="tag">${esc(programNameOf(app.state))}</span>
    <h2>${pdf ? "Importazione da completare" : "Programma da completare"}</h2>
    <p class="muted">${pdf ? "Quando la chat ti ha dato il file, importalo qui. Intanto puoi allenarti liberamente." : "Aggiungi gli esercizi della prima giornata, oppure importa un programma. Puoi anche allenarti subito."}</p>
    ${pdf ? `<button type="button" class="btn primary xl full" data-first-import>${icon("upload")}Riprendi importazione</button>` : `<a class="btn primary xl full" href="#program">${icon("plus")}Aggiungi esercizi</a>`}
    <div class="hero-actions">${pdf ? "" : `<button type="button" class="btn ghost" data-first-import>Importa programma</button>`}<button type="button" class="btn ghost" data-start-free>Allenamento libero</button></div>
  </section>`;
}

function startCard() {
  const t = app.today;
  const routine = startRoutine();
  const week = ui.week || t.program_week;
  const exs = routineExercises(routine);
  const doneToday = t.done_today.find((s) => s.routine === routine);
  const scheduled = routine === t.routine;
  const rest = !t.routine && !ui.routine && !app.state.rotation;
  const prev = lastDone(routine);
  const tag = t.paused ? "Programma in pausa" : rest ? "Oggi nessuna giornata in calendario" : scheduled && !ui.routine ? "Pronta per te" : "Giornata scelta";
  const sub = [weeksOf(app.state) > 1 ? `Settimana ${week} di ${weeksOf(app.state)}` : "", isDeload(app.state, week) ? "scarico, metà serie" : "", `${exs.length} ${exs.length === 1 ? "esercizio" : "esercizi"}`].filter(Boolean).join(" · ");
  return `<section class="hero-card">
    <span class="tag ${rest || t.paused ? "" : "accent"}">${esc(tag)}</span>
    <p class="hero-program">${esc(programNameOf(app.state))}</p>
    <h2>${esc(dayLabel(app.state, routine))}</h2>
    <p class="muted">${esc(sub)}</p>
    ${doneToday ? `<p class="hero-note">${icon("circle-check", "sm")}Già registrata oggi (${doneToday.sets.filter((x) => x.completed).length} serie).</p>` : ""}
    <button type="button" class="btn primary xl full" data-start ${exs.length ? "" : "disabled"}>${exs.length ? "Inizia allenamento" : "Questa giornata non ha esercizi"}</button>
    <div class="hero-actions"><button type="button" class="btn ghost" data-change-day>Cambia giornata</button><button type="button" class="btn ghost" data-start-free>Allenamento libero</button></div>
  </section>
  ${t.program_over ? programEndNote(t) : ""}
  ${t.paused ? `<p class="muted">Le settimane non avanzano finché il programma è in pausa. Puoi comunque allenarti; per riprendere vai in Impostazioni.</p>` : ""}
  ${missedNote(t)}
  ${recapCard()}
  ${exs.length ? `<section class="plan-preview" aria-labelledby="plan-title"><h3 id="plan-title">In programma</h3><ul class="rows">${exs.map((ex) => `<li><button type="button" class="row" data-ex-page="${esc(ex.id)}"><span class="row-main"><strong>${esc(ex.name)}</strong><small class="num">${weekSets(app.state, ex, week)} × ${esc(ex.reps)}</small></span>${icon("chevron-right", "sm")}</button></li>`).join("")}</ul></section>` : ""}
  ${prev ? `<p class="muted context">Ultima volta: ${esc(fmtDate(prev.date))} · ${prev.sets.filter((x) => x.completed).length} serie${prev.duration_min ? ` · ${Math.round(prev.duration_min)} min` : ""}</p>` : ""}`;
}

/** "Cambia giornata": giornate e settimana in un pannello; la scelta vale per questa schermata. */
function openDayPicker() {
  const t = app.today;
  const keys = Object.keys(app.state.routines);
  const body = () => `<h2 id="modal-title">Cambia giornata</h2>
    <div class="pick-group"><span class="eyebrow">Giornata</span><div class="pick-list">${keys.map((r) => `<button type="button" class="pick ${r === startRoutine() ? "on" : ""}" data-day="${esc(r)}" aria-pressed="${r === startRoutine()}"><span>${esc(dayLabel(app.state, r))}</span><small>${esc([routineDays(scheduleOf(app.state), r), `${routineExercises(r).length} esercizi`].filter(Boolean).join(" · "))}</small></button>`).join("")}</div></div>
    ${weeksOf(app.state) > 1 ? `<div class="pick-group"><span class="eyebrow">Settimana del programma</span>${choices(Array.from({ length: weeksOf(app.state) }, (_, i) => [String(i + 1), `${i + 1}`]), String(ui.week || t.program_week), "Settimana", "week")}<p class="muted">Ora è la settimana ${t.program_week}.</p></div>` : ""}
    <button type="button" class="btn primary xl full" data-m="close">Fatto</button>`;
  openModal(body(), (t2) => {
    if (t2.dataset.day) ui.routine = t2.dataset.day;
    else if (t2.dataset.week) ui.week = num(t2.dataset.week);
    else return t2.dataset.m === "close";
    document.getElementById("modal-body").innerHTML = body();
    app.render();
    return false;
  });
}

// ---- giornate non fatte, fine del programma, bozze di versioni vecchie ---------------------------
const missedOf = (t) => (app.state.rotation || t.paused ? []
  : missedDays(scheduleOf(app.state), app.sessions, t.date, app.state.profile.startDate).filter((m) => app.state.routines[m.routine]));
function missedNote(t) {
  const missed = missedOf(t);
  if (!missed.length) return "";
  const row = (m) => `<li class="row-static"><span class="row-main"><strong>${esc(dayLabel(app.state, m.routine))}</strong><small>${esc(fmtDate(m.date))}, nessuna seduta</small></span><span class="button-row"><button type="button" class="btn small" data-missed-do="${esc(m.routine)}">Fai oggi</button><button type="button" class="btn small ghost" data-missed-skip="${esc(m.date)}">Saltata</button></span></li>`;
  return `<section class="missed" aria-labelledby="missed-title"><h3 id="missed-title">Da recuperare, se vuoi</h3><ul class="rows">${missed.map(row).join("")}</ul><p class="muted">Le settimane del programma non cambiano. Dopo una settimana non compaiono più.</p></section>`;
}

function skipMissed(date) {
  const m = missedOf(app.today).find((x) => x.date === date);
  const week = programWeek(app.state.profile.startDate, date, weeksOf(app.state));
  const s = { id: uid(), routine: m.routine, week, date, status: "skipped", started_at: null, ended_at: null, duration_min: null, cardio_min: null, notes: "", sets: [], plan: null };
  enqueue("POST", "/api/v1/workout-sessions", { id: s.id, routine: m.routine, week, date, status: "skipped" }, `create:${s.id}`);
  app.sessions = [s, ...app.sessions];
  toast(`${dayLabel(app.state, m.routine)} del ${fmtDate(date)} segnata come saltata`, {
    action: "Annulla",
    onAction: () => {
      enqueue("DELETE", `/api/v1/workout-sessions/${encodeURIComponent(s.id)}`, undefined, `delete:${s.id}`);
      app.sessions = app.sessions.filter((x) => x.id !== s.id);
      app.render();
    },
  });
}

const EXTEND_WEEKS = 4;
function programEndNote(t) {
  const length = `${t.program_weeks} ${t.program_weeks === 1 ? "settimana" : "settimane"}`;
  if (app.state.profile.keepLastWeek) return `<div class="note">${icon("info")}<div><p>Programma di ${length} finito: continui con l'ultima settimana.</p><button class="btn small" type="button" data-program-end="ask">Cambia</button></div></div>`;
  return `<section class="note">${icon("trophy")}<div><strong>Programma di ${length} finito.</strong><p>Come vuoi continuare?</p>
    <div class="stack-buttons"><button class="btn" type="button" data-program-end="restart">Ricomincia dalla settimana 1</button><button class="btn" type="button" data-program-end="extend">Allunga di ${EXTEND_WEEKS} settimane</button><button class="btn" type="button" data-program-end="continue">Continua con l'ultima settimana</button></div></div></section>`;
}
async function chooseProgramEnd(choice) {
  const p = app.state.profile;
  p.keepLastWeek = choice === "continue" ? true : null;
  if (choice === "extend") app.state.programWeeks = Math.min(52, weeksOf(app.state) + EXTEND_WEEKS);
  await persistState();
  if (choice === "restart") await request("/api/v1/program-week", { method: "PUT", body: { week: 1 } });
  if (choice === "restart" || choice === "extend") await loadAll();
}

function legacyDraftBanner() {
  const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
  const items = Object.entries(drafts).filter(([, d]) => Object.keys(d).some((k) => /^(kg|reps)_/.test(k) && d[k] !== ""));
  return items.map(([id, d]) => {
    const [routine, w] = id.split("-W");
    return `<div class="note warn">${icon("triangle-alert")}<div><p>Bozza non salvata dalla versione precedente: <strong>${esc(dayLabel(app.state, routine))} · W${esc(w)}</strong>${d.date ? ` del ${esc(fmtDate(d.date))}` : ""}.</p><div class="button-row"><button class="btn small primary" data-import-draft="${esc(id)}">Importa come seduta</button><button class="btn small" data-drop-draft="${esc(id)}">Scarta</button></div></div></div>`;
  }).join("");
}
function importLegacyDraft(id) {
  const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
  const d = drafts[id];
  if (!d) return;
  if (active()) return toast("Termina prima la seduta in corso");
  const [routine, w] = id.split("-W");
  const s = startSession(routine, num(w, 1), /^\d{4}-\d{2}-\d{2}$/.test(d.date || "") ? d.date : isoDate());
  for (const key of Object.keys(d)) {
    const m = key.match(/^reps_(.+)_(\d+)$/);
    if (!m || d[key] === "") continue;
    const [, exId, j] = m;
    const n = (v) => (String(v ?? "").trim() === "" ? null : num(String(v).replace(",", "."), null));
    writeSet(s, exId, num(j) + 1, { kg: n(d[`kg_${exId}_${j}`]), reps: n(d[key]) }, true);
  }
  if (d.notes) patchSession({ notes: String(d.notes).slice(0, 5000) }, "notes");
  delete drafts[id];
  storage.set(LEGACY_DRAFTS_KEY, drafts);
  toast("Bozza importata: controlla i valori e termina la seduta.");
}

/** La giornata è già registrata oggi (D-092): prima si propone di correggere quella seduta. */
function askRedo(done, routine) {
  const n = done.sets.filter((x) => x.completed).length;
  openModal(
    `<h2 id="modal-title">${esc(dayLabel(app.state, routine))} è già registrata oggi</h2>
    <p class="muted">Hai già una seduta di oggi con ${n === 1 ? "1 serie" : `${n} serie`}. Per cambiare carichi o ripetizioni puoi correggere quella.</p>
    <button type="button" class="btn primary xl full" data-m="fix">Correggi la seduta di oggi</button>
    <div class="modal-secondary"><button type="button" data-m="new">Nuova seduta comunque</button><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "fix") return editSession(done), false;
      if (t.dataset.m === "new") begin(routine);
      return true;
    },
  );
}

function begin(routine) {
  startSession(routine, ui.week || app.today.program_week);
  ui.routine = ui.week = null;
  location.hash = "#log";
}

// ---- orologio: "Inizia seduta" (wear.js) ------------------------------------------------------
export function startFromWatch() {
  if (active() || !app.today) return false;
  startSession(startRoutine(), ui.week || app.today.program_week);
  return true;
}

// ---- eventi -------------------------------------------------------------------------------
export async function onClick(t) {
  if (t.dataset.recapClose) return storage.set(RECAP_KEY, t.dataset.recapClose), true;
  if (t.matches("[data-start]")) {
    const routine = startRoutine();
    const already = app.sessions.find((s) => s.status === "done" && s.date === isoDate() && s.routine === routine);
    if (already) return askRedo(already, routine), false;
    begin(routine);
    return false;
  }
  if (t.matches("[data-start-free]")) {
    startSession(FREE_ROUTINE, app.today.program_week);
    location.hash = "#log";
    addToday();
    return false;
  }
  if (t.matches("[data-drop-empty]")) {
    const s = active();
    if (!s || s.sets.some((x) => x.completed)) return true; // nel frattempo è arrivata una serie (altro dispositivo): resta "Riprendi"
    dropSession(s);
    toast("Seduta annullata: nessuna serie era registrata");
    return true;
  }
  if (t.matches("[data-change-day]")) return openDayPicker(), false;
  if (t.dataset.agenda) {
    const item = app.agenda.find((i) => i.id === t.dataset.agenda);
    if (item) openReminder(item);
    return false;
  }
  if (t.matches("[data-weigh]")) return openWeighIn(), false;
  if (t.matches("[data-sleep]")) return openSleepLog({ date: app.today.date }), false;
  if (t.matches("[data-first-import]")) return openImport(), false;
  if (t.dataset.exPage) return openExercisePage(t.dataset.exPage, startRoutine()), false;
  if (t.dataset.missedDo) return (ui.routine = t.dataset.missedDo), true;
  if (t.dataset.missedSkip) return skipMissed(t.dataset.missedSkip), true;
  if (t.dataset.programEnd) return await chooseProgramEnd(t.dataset.programEnd).catch((e) => toast("Non riuscito: " + e.message)), true;
  if (t.dataset.importDraft) {
    importLegacyDraft(t.dataset.importDraft);
    if (active()) location.hash = "#log";
    return true;
  }
  if (t.dataset.dropDraft) {
    if (!confirm("Scartare questa bozza? I valori non salvati andranno persi.")) return false;
    const drafts = storage.get(LEGACY_DRAFTS_KEY, {});
    delete drafts[t.dataset.dropDraft];
    storage.set(LEGACY_DRAFTS_KEY, drafts);
    return true;
  }
  return false;
}
