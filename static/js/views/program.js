// Programma (FITWEEK_02 §4, §11): il programma in uso, le sue giornate e l'editor. Aprire una giornata non avvia
// nulla; le modifiche diventano una revisione (withRevision in persistState, D-064) e non toccano la seduta aperta.
// Elenco dei programmi salvati, import ed export restano per ora in Impostazioni → Programma (incremento 3).
import { cardioBpm, CARDIO_MIN, dayLabel, firstRoutine, isAuthorProgram, isDeload, routineDays, routineInfo, scheduleOf, weekSets, weeksOf } from "../constants.js";
import { icon } from "../icons.js";
import { standalone } from "../platform.js";
import { app, persistState } from "../store.js";
import { choices, openModal, toast } from "../ui.js";
import { $, esc, num, uid } from "../util.js";
import { copyWeek, duplicateDay, freeDayKey, groupRun, moveDay, moveExercise, programNameOf, repeatExercise, restoreRoutine, routineChanges, toggleSuperset } from "../workout/program.js";
import { dropDraft, exerciseDraft, newExerciseId, openExerciseEditor, openExercisePage, openPicker, originalProgram } from "../workout/exercise.js";
import { openImport } from "./programio.js";

const ui = { routine: null, editing: false };
const current = () => (ui.routine && app.state.routines[ui.routine] ? ui.routine : firstRoutine(app.state));

export function render() {
  const routine = current();
  const keys = Object.keys(app.state.routines);
  const exs = app.state.routines[routine] || [];
  const empty = keys.every((k) => !app.state.routines[k].length);
  return `<section class="program-head">
      <p class="muted">${esc(programNameOf(app.state))} · ${keys.length} ${keys.length === 1 ? "giornata" : "giornate"}${weeksOf(app.state) > 1 ? ` · ${weeksOf(app.state)} settimane` : ""}</p>
      <div class="button-row"><button type="button" class="btn small ghost" data-program-import>${icon("upload", "sm")}Importa</button><a class="btn small ghost" href="#settings">Tutti i programmi</a></div>
    </section>
    ${empty ? "" : deloadRow()}
    ${keys.length > 1 ? choices(keys.map((r) => [r, dayLabel(app.state, r), null, routineDays(scheduleOf(app.state), r)]), routine, "Giornata", "pick-routine") : ""}
    ${empty && !ui.editing ? `<div class="note">${icon("info")}<div><p>Il programma è vuoto: aggiungi gli esercizi della prima giornata.</p><button type="button" class="btn small primary" data-add-ex>${icon("plus", "sm")}Aggiungi esercizio</button></div></div>` : ""}
    ${dayPanel(routine, exs)}`;
}

/** Superserie (D-078): esercizi vicini con lo stesso `group`. */
const joinedNext = (exs, i) => Boolean(exs[i]?.group && exs[i].group === exs[i + 1]?.group);
const supersetMark = (exs, i) => {
  const [a, b] = groupRun(exs, i);
  return a === b ? "" : ` <span class="tag">superserie ${i - a + 1}/${b - a + 1}</span>`;
};

/** Settimana di scarico (D-111): scelta dall'utente per la settimana in corso, mai proposta da sola. */
function deloadRow() {
  const week = app.today.program_week;
  const on = isDeload(app.state, week);
  return `<div class="deload-row ${on ? "on" : ""}"><div><strong>${on ? `Settimana ${week}: scarico` : `Settimana ${week} di ${weeksOf(app.state)}`}</strong><small>${on ? "Metà delle serie previste, arrotondate per eccesso, con lo stesso carico." : "Serie previste per questa settimana. Se ti serve recuperare, puoi farne una settimana di scarico."}</small></div>
    <button type="button" class="btn small ${on ? "" : "ghost"}" data-deload aria-pressed="${on}">${on ? "Togli lo scarico" : "Settimana di scarico"}</button></div>`;
}

function dayPanel(routine, exs) {
  const week = app.today.program_week;
  const info = routineInfo(app.state, routine);
  const pdf = originalProgram()?.[routine];
  const diff = pdf ? routineChanges(exs, pdf) : null;
  const mark = (ex) => ({ changed: "modificato", added: "aggiunto" }[diff?.status.get(ex.id)] || "");
  const line = (ex, i) => `<li class="prow">
      <span class="prow-n num" aria-hidden="true">${i + 1}</span>
      <button type="button" class="prow-main" data-ex-page="${esc(ex.id)}"><strong>${esc(ex.name)}${mark(ex) ? ` <span class="tag">${mark(ex)}</span>` : ""}${supersetMark(exs, i)}</strong><small class="num">${weekSets(app.state, ex, week)} × ${esc(ex.reps)}${ex.rest ? ` · ${esc(ex.rest)} s` : ""}</small></button>
      ${ui.editing ? `<span class="prow-tools"><button type="button" class="icon-btn" data-move-ex="${esc(ex.id)}" data-dir="-1" aria-label="Sposta su ${esc(ex.name)}" ${i ? "" : "disabled"}>${icon("arrow-up", "sm")}</button><button type="button" class="icon-btn" data-move-ex="${esc(ex.id)}" data-dir="1" aria-label="Sposta giù ${esc(ex.name)}" ${i < exs.length - 1 ? "" : "disabled"}>${icon("arrow-down", "sm")}</button><button type="button" class="icon-btn" data-link-ex="${i}" aria-pressed="${joinedNext(exs, i)}" aria-label="Superserie con ${esc(exs[i + 1]?.name || "")}" ${i < exs.length - 1 ? "" : "disabled"}>${icon("link", "sm")}</button><button type="button" class="icon-btn" data-edit-ex="${esc(ex.id)}" aria-label="Modifica ${esc(ex.name)}">${icon("pencil", "sm")}</button></span>` : ""}
    </li>`;
  return `<section class="day-panel" id="program-panel" aria-labelledby="day-title">
    <div class="day-head"><h2 id="day-title">${esc(dayLabel(app.state, routine))}</h2>
      <div class="button-row">${!ui.editing && !standalone && isAuthorProgram(app.state) ? `<a class="btn small ghost" href="/api/original-pdf" target="_blank" rel="noopener">PDF</a>` : ""}<button type="button" class="btn small ${ui.editing ? "primary" : ""}" data-edit-program aria-pressed="${ui.editing}">${ui.editing ? "Fine" : `${icon("pencil", "sm")}Modifica`}</button></div></div>
    ${draftNote(routine)}
    ${diff?.modified ? `<p class="muted">Diversa dalla scheda del PDF${diff.removed.length ? `: ${diff.removed.length === 1 ? "tolto" : "tolti"} ${esc(diff.removed.map((e) => e.name).join(", "))}` : ""}.</p>` : ""}
    ${exs.length ? `<ol class="prows">${exs.map(line).join("")}</ol>` : '<p class="muted">Nessun esercizio in questa giornata.</p>'}
    ${!ui.editing && info?.cardio ? `<p class="muted">${esc(info.cardio)} · ${CARDIO_MIN}′ · riferimento PDF ${cardioBpm(1)} BPM, non un obiettivo personalizzato</p>` : ""}
    ${ui.editing ? editTools(routine, exs, diff) : ""}
  </section>`;
}

function editTools(routine, exs, diff) {
  const keys = Object.keys(app.state.routines);
  return `<form id="day-name-form" class="field-row"><input type="hidden" name="routine" value="${esc(routine)}"><div class="field"><label for="day-name">Nome della giornata</label><input id="day-name" name="name" maxlength="40" autocomplete="off" placeholder="Giorno ${esc(routine)}" value="${esc(app.state.dayNames?.[routine] || "")}"></div><button class="btn" type="submit">Rinomina</button></form>
    <div class="button-row"><button type="button" class="btn" data-add-ex>${icon("plus", "sm")}Aggiungi esercizio</button>${diff?.modified ? `<button type="button" class="btn ghost" data-restore-routine>${icon("rotate-ccw", "sm")}Ripristina dal PDF</button>` : ""}</div>
    <div class="button-row"><button type="button" class="btn ghost" data-add-day>${icon("plus", "sm")}Aggiungi giornata</button>${exs.length ? `<button type="button" class="btn ghost" data-copy-day>Duplica ${esc(dayLabel(app.state, routine))}</button>` : ""}${exs.length && weeksOf(app.state) > 1 ? '<button type="button" class="btn ghost" data-copy-week>Copia una settimana</button>' : ""}${!exs.length && keys.length > 1 ? `<button type="button" class="btn ghost" data-remove-day>Togli ${esc(dayLabel(app.state, routine))}</button>` : ""}</div>
    ${dayOrder(routine)}`;
}

/** Bozza dell'editor rimasta da una finestra chiusa per sbaglio (D-087). */
function draftNote(routine) {
  const d = exerciseDraft();
  if (d?.routine !== routine || !d.ex) return "";
  return `<div class="note">${icon("notebook-pen")}<div><strong>Modifiche non salvate</strong><p>${esc(d.values?.name || d.ex.name || "Esercizio senza nome")}</p><div class="button-row"><button type="button" class="btn small primary" data-draft="resume">Riprendi</button><button type="button" class="btn small" data-draft="drop">Scarta</button></div></div></div>`;
}

/** Ordine delle giornate (D-086): con frecce, mai solo trascinamento. */
function dayOrder(routine) {
  const keys = Object.keys(app.state.routines);
  if (keys.length < 2) return "";
  const at = keys.indexOf(routine);
  return `<div class="button-row"><span class="muted">Ordine: ${at + 1}ª di ${keys.length}${app.state.rotation ? ", in rotazione viene dopo " + esc(dayLabel(app.state, keys[(at + keys.length - 1) % keys.length])) : ""}</span>
    <button type="button" class="btn small" data-move-day="-1" ${at === 0 ? "disabled" : ""} aria-label="Sposta ${esc(dayLabel(app.state, routine))} prima">${icon("arrow-left", "sm")}Prima</button><button type="button" class="btn small" data-move-day="1" ${at === keys.length - 1 ? "disabled" : ""} aria-label="Sposta ${esc(dayLabel(app.state, routine))} dopo">Dopo${icon("arrow-right", "sm")}</button></div>`;
}

function editProgram(t) {
  const routine = current();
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
      ? `<p><strong>Cambiano ${changed.length === 1 ? "1 esercizio" : `${changed.length} esercizi`}</strong></p><ul class="plain-list">${changed.map((c) => `<li>${esc(c.name)} <span class="muted">· ${esc(dayLabel(app.state, c.routine))} · serie ${c.before.join("·")} → ${c.after.join("·")}</span></li>`).join("")}</ul>`
      : '<p class="muted">Con queste scelte non cambia nulla.</p>';
    $("#cw-apply").disabled = !changed.length;
  };
  openModal(
    `<h2 id="modal-title">Copia una settimana</h2>
    <p class="muted">Le serie per esercizio della settimana scelta prendono il posto di quelle delle settimane di destinazione. Ripetizioni, recuperi e sedute fatte non cambiano.</p>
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
  const made = duplicateDay(app.state, current());
  if (!made) return toast("Hai già 20 giornate"), false;
  app.state = made.state;
  ui.routine = made.key;
  await persistState();
  toast(`Creata ${dayLabel(app.state, made.key)}: lo storico degli esercizi è lo stesso`);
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
  if (gone?.length || !Object.keys(rest).length) return false;
  app.state.routines = rest;
  if (app.state.dayNames) delete app.state.dayNames[key];
  if (app.state.schedule) app.state.schedule = Object.fromEntries(Object.entries(app.state.schedule).filter(([, r]) => r !== key));
  ui.routine = firstRoutine(app.state);
  await persistState();
  return true;
}

export async function onClick(t) {
  if (t.dataset.pickRoutine) return (ui.routine = t.dataset.pickRoutine), true;
  if (t.matches("[data-program-import]")) return openImport(), false;
  if (t.matches("[data-edit-program]")) return (ui.editing = !ui.editing), true;
  if (t.matches("[data-deload]")) return toggleDeload(), true;
  if (t.dataset.exPage) return openExercisePage(t.dataset.exPage, current()), false;
  if (t.matches("[data-add-day]")) return addDay();
  if (t.matches("[data-copy-day]")) return copyDay();
  if (t.matches("[data-copy-week]")) return openCopyWeek(current()), false;
  if (t.dataset.draft === "drop") return dropDraft(), true;
  if (t.dataset.draft === "resume") return openExerciseEditor(exerciseDraft().routine, exerciseDraft().ex), false;
  if (t.matches("[data-move-day]")) {
    app.state = moveDay(app.state, current(), num(t.dataset.moveDay));
    await persistState();
    return true;
  }
  if (t.matches("[data-remove-day]")) return removeDay(current());
  if (t.dataset.editEx || t.dataset.moveEx || t.dataset.linkEx || t.matches("[data-add-ex], [data-restore-routine]")) return editProgram(t);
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

export const resetUi = () => {
  if (ui.keep) ui.keep = false; // appena aperto da openEditing: il cambio di vista non lo chiude
  else ui.editing = false;
};
/** Apre l'editor di una giornata (dal primo avvio con "Crea"). */
export const openEditing = (routine = null) => {
  ui.routine = routine;
  ui.editing = ui.keep = true;
};

function toggleDeload() {
  const week = app.today.program_week;
  const before = app.state.deloadWeeks || [];
  const on = !before.includes(week);
  app.state.deloadWeeks = on ? [...before, week].sort((a, b) => a - b) : before.filter((w) => w !== week);
  persistState().then(() => app.render());
  toast(on ? `Settimana ${week} di scarico: metà serie` : `Settimana ${week} di nuovo normale`, {
    action: "Annulla",
    onAction: () => {
      app.state.deloadWeeks = before;
      persistState().then(() => app.render());
    },
  });
}
