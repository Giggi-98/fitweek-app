// Primo avvio (FITWEEK_02 §5): benvenuto, poi quattro passi sopra il modello di wizard.js (D-104). Nessun dato
// corporeo, nessun permesso, nessun server obbligatorio. La bozza si salva a ogni passo: chiudere l'app e riaprirla
// riprende dal punto raggiunto. Completare è un'azione sola (finishDraft) che non crea doppioni.
import { DAYS, DAYSHORT } from "../constants.js";
import { request } from "../api.js";
import { brandMark, icon } from "../icons.js";
import { localOnly, setLocalOnly, standalone } from "../platform.js";
import { app, loadAll, persistState } from "../store.js";
import { copyText, toast } from "../ui.js";
import { esc, isoDate, storage, uid } from "../util.js";
import { abandon, finishDraft, loadDraft, newDraft, resumeStep, saveDraft, setStep, stepsFor, summaryOf, validateStep } from "../wizard.js";
import { readProgramFile } from "../workout/programfile.js";
import { conversionPrompt } from "../workout/programformat.js";
import { archiveExercise } from "../workout/program.js";
import { openPicker } from "../workout/exercise.js";
import { setPrefs } from "../workout/timer.js";
import { applyTheme, THEME_KEY } from "./settings.js";
import { addToday, changeLayout, startSession } from "./logger.js";
import { isBackup, restoreConfirmText, restoreDoneText } from "../backup.js";
import { restoreOnPhone } from "../restorelocal.js";
import { openEditing } from "./program.js";

const TITLES = { preferences: "Le tue preferenze", program: "Il tuo programma", rhythm: "Il tuo ritmo", summary: "Pronto a partire" };
const SUBTITLES = {
  preferences: "Solo quello che serve per iniziare. Puoi cambiarle quando vuoi.",
  program: "Scegli come partire.",
  rhythm: "Come scegliere la giornata da fare.",
  summary: "Ecco cosa troverai.",
};

// screen: "welcome" | "restore" | un passo di STEPS · importFrom: "file" | "pdf" (ramo di "Importa")
const ui = { screen: "welcome", draft: null, errors: [], busy: false, importFrom: "file", backup: null, done: null };
const root = () => document.getElementById("setup");
const now = () => new Date().toISOString();

/** Un archivio realmente nuovo: nessuna seduta, nessun esercizio in nessun programma, nessun programma salvato. Un
 *  errore di lettura non arriva qui (l'avvio si ferma prima): non viene scambiato per un'installazione nuova. */
export const isNewArchive = () =>
  !app.today?.active_session && !app.sessions.length && !(app.state.programs || []).length &&
  Object.values(app.state.routines || {}).every((l) => !l.length);

/** Va mostrato il primo avvio? Solo su un archivio nuovo, e mai dopo che è stato completato o lasciato. */
export async function needsSetup() {
  if (!isNewArchive()) return false;
  const d = await loadDraft(now());
  return !d || d.status === "open";
}

/** Mostra il benvenuto (prima dei dati) o riprende la bozza. `onDone(hash)` torna all'app. */
export async function showSetup({ welcome = false, onDone, onServer }) {
  ui.onDone = onDone;
  ui.onServer = onServer;
  const d = welcome ? null : await loadDraft(now());
  ui.draft = d?.status === "open" ? d : null;
  ui.screen = welcome || !ui.draft ? "welcome" : resumeStep(ui.draft);
  ui.welcomeOnly = welcome;
  paint();
}

function paint(focusTitle = true) {
  const el = root();
  el.innerHTML = ui.screen === "welcome" ? welcomeScreen() : ui.screen === "restore" ? restoreScreen() : stepScreen();
  for (const n of el.querySelectorAll("[data-brand]")) n.innerHTML = brandMark();
  for (const n of el.querySelectorAll("[data-icon]")) n.outerHTML = icon(n.dataset.icon, n.dataset.iconClass || "");
  el.classList.remove("hidden");
  document.title = ui.screen === "welcome" ? "Adnixus" : `${TITLES[ui.screen] || "Ripristino"} · Adnixus`;
  if (focusTitle) el.querySelector("h1")?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

function welcomeScreen() {
  return `<section class="setup-screen welcome" aria-labelledby="welcome-title">
    <div class="welcome-brand"><span class="brand-mark" data-brand></span><span class="brand-name">Adnixus</span></div>
    <div class="welcome-body">
      <h1 id="welcome-title" tabindex="-1">Il tuo ritmo.<br>Serie dopo serie.</h1>
      <p>Crea o importa il tuo programma e registra gli allenamenti. Funziona sul tuo telefono, anche senza account.</p>
    </div>
    <div class="setup-foot">
      <button type="button" class="btn primary xl full" data-s="start">Inizia</button>
      <button type="button" class="btn ghost full" data-s="restore">Ripristina un backup</button>
      ${standalone && ui.welcomeOnly ? `<button type="button" class="link-btn center" data-s="server">Ho già i miei dati su un server</button>` : ""}
    </div>
  </section>`;
}

// ---- passi --------------------------------------------------------------------------------------
/** Passi da mostrare: finché il programma non è scelto si contano tutti e quattro, così il conteggio non cambia. */
const visibleSteps = () => (ui.draft.data.program?.mode ? stepsFor(ui.draft) : ["preferences", "program", "rhythm", "summary"]);

function stepScreen() {
  const steps = visibleSteps();
  const at = steps.indexOf(ui.screen);
  const title = TITLES[ui.screen];
  const bars = steps.map((_, i) => `<i class="${i <= at ? "on" : ""}"></i>`).join("");
  const errors = ui.errors.length ? `<div class="note bad" role="alert">${icon("triangle-alert")}<div>${ui.errors.map((e) => `<p>${esc(e)}</p>`).join("")}</div></div>` : "";
  return `<section class="setup-screen" aria-labelledby="setup-title">
    <header class="setup-head"><button type="button" class="icon-btn" data-s="back" aria-label="Indietro">${icon("chevron-left")}</button><span class="setup-count">${at + 1} di ${steps.length}</span></header>
    <div class="setup-bars" role="progressbar" aria-label="Passo ${at + 1} di ${steps.length}: ${esc(title)}" aria-valuemin="1" aria-valuemax="${steps.length}" aria-valuenow="${at + 1}">${bars}</div>
    <h1 id="setup-title" tabindex="-1">${esc(title)}</h1>
    <p class="muted">${esc(SUBTITLES[ui.screen])}</p>
    <form id="setup-form" class="setup-form" novalidate>${STEP_BODY[ui.screen]()}</form>
    ${errors}
    <div class="setup-foot">${footFor(ui.screen)}</div>
  </section>`;
}

const radio = (name, value, checked, title, sub = "") =>
  `<label class="choice-card"><input type="radio" name="${name}" value="${esc(value)}" ${checked ? "checked" : ""}><span><strong>${title}</strong>${sub ? `<small>${sub}</small>` : ""}</span><span class="choice-mark" aria-hidden="true">${icon("check", "sm")}</span></label>`;
const segment = (name, value, checked, label) =>
  `<label class="seg"><input type="radio" name="${name}" value="${esc(value)}" ${checked ? "checked" : ""}><span>${label}</span></label>`;

const STEP_BODY = {
  preferences() {
    const p = ui.draft.data.preferences || {};
    const theme = p.theme || storage.get(THEME_KEY, "auto");
    return `<fieldset class="field"><legend>Unità di peso</legend><div class="segs">${segment("units", "kg", (p.units || "kg") === "kg", "kg")}${segment("units", "lb", p.units === "lb", "lb")}</div></fieldset>
      <fieldset class="field"><legend>Tema</legend><div class="segs three">${segment("theme", "auto", theme === "auto", "Sistema")}${segment("theme", "dark", theme === "dark", "Scuro")}${segment("theme", "light", theme === "light", "Chiaro")}</div></fieldset>
      <div class="field"><span class="field-label">Lingua</span><p class="static-value">Italiano</p></div>`;
  },
  program() {
    const p = ui.draft.data.program || {};
    const mode = p.mode === "later" ? "" : p.mode;
    return `<fieldset class="choice-list"><legend class="sr-only">Come vuoi partire</legend>
      ${radio("mode", "import", mode === "import", "Importa un programma", "Da un file, oppure dal PDF della tua scheda con una chat che scegli tu.")}
      ${mode === "import" ? importBranch(p) : ""}
      ${radio("mode", "create", mode === "create", "Crea da zero", "Dai un nome, poi aggiungi esercizi e serie.")}
      ${mode === "create" ? `<div class="branch"><div class="field"><label for="s-name">Nome del programma</label><input id="s-name" name="name" maxlength="60" autocomplete="off" value="${esc(p.name || "")}" placeholder="es. Forza 3 giorni"></div><div class="field"><label for="s-day">Nome della prima giornata <small>facoltativo</small></label><input id="s-day" name="day" maxlength="40" autocomplete="off" value="${esc(p.day || "")}" placeholder="Giorno A"></div><p class="muted">Gli esercizi li aggiungi subito dopo, con l'editor del programma.</p></div>` : ""}
      ${radio("mode", "free", mode === "free", "Allenamento libero", "Inizia e scegli gli esercizi mentre ti alleni.")}
      ${mode === "free" ? `<div class="branch"><div class="field"><span class="field-label">Primo esercizio <small>facoltativo</small></span><button type="button" class="btn full" data-s="pick-ex">${p.exercise ? esc(p.exercise.name) : `${icon("plus", "sm")}Scegli il primo esercizio`}</button></div><p class="muted">Il cronometro parte solo quando tocchi "Inizia allenamento".</p></div>` : ""}
    </fieldset>
    <button type="button" class="link-btn" data-s="later">Configura più tardi</button>`;
  },
  rhythm() {
    const r = ui.draft.data.rhythm || {};
    const days = new Set(r.weekdays || []);
    return `<fieldset class="choice-list"><legend class="sr-only">Ritmo</legend>
      ${radio("rhythm", "rotation", r.mode === "rotation", "Senza giorni fissi", "Continui dalla prossima giornata quando ti alleni.")}
      ${radio("rhythm", "fixed", r.mode === "fixed", "Giorni fissi", "Scegli i giorni della settimana in cui ti alleni.")}
      ${r.mode === "fixed" ? `<fieldset class="branch"><legend>Giorni</legend><div class="day-checks">${DAYS.map((d, i) => `<label class="day-check"><input type="checkbox" name="weekday" value="${i}" ${days.has(i) ? "checked" : ""}><span aria-hidden="true">${esc(DAYSHORT[i])}</span><span class="sr-only">${esc(d)}</span></label>`).join("")}</div></fieldset>` : ""}
    </fieldset>`;
  },
  summary() {
    const d = ui.draft;
    const p = d.data.program || {};
    const status = p.mode === "create" ? `<div class="note">${icon("info")}<div><p>Programma da completare: dopo aggiungi gli esercizi della prima giornata.</p></div></div>`
      : p.mode === "import" ? importStatus(p.text)
      : p.pdf ? `<div class="note">${icon("info")}<div><p>Quando la chat ti ha dato il file, lo importi da Allenamento con "Riprendi importazione". Intanto puoi allenarti liberamente.</p></div></div>` : "";
    return `<dl class="summary-rows">${summaryOf(d).map((r) => `<div><dt>${esc(r.what)}</dt><dd>${esc(r.value)}</dd></div>`).join("")}
      <div><dt>I tuoi dati</dt><dd>${standalone && localOnly() ? "su questo telefono" : standalone ? "su questo telefono e sul tuo server" : "sul tuo server"}</dd></div></dl>
      ${status}`;
  },
};

function importBranch(p) {
  const from = p.pdf ? "pdf" : ui.importFrom;
  return `<div class="branch">
    <div class="segs" role="radiogroup" aria-label="Da dove importi">${segment("from", "file", from === "file", "Ho un file")}${segment("from", "pdf", from === "pdf", "Ho un PDF")}</div>
    ${from === "file" ? `<div class="field"><label for="s-file">File del programma (.json)</label><input id="s-file" type="file" accept=".json,application/json"></div>${p.text ? importStatus(p.text) : ""}`
      : `<ol class="steps"><li>Copia il kit: contiene istruzioni e formato.</li><li>Apri la chat che preferisci, allega il PDF e incolla il kit. Il PDF lo mandi tu: Adnixus non lo invia a nessuno.</li><li>Torna qui e importa il file che ti ha dato.</li></ol>
        <button type="button" class="btn full" data-s="kit">${icon("notebook-pen", "sm")}Copia il kit</button>
        <div class="field"><label for="s-file">File ottenuto dalla chat</label><input id="s-file" type="file" accept=".json,application/json"></div>${p.text ? importStatus(p.text) : ""}
        <button type="button" class="link-btn" data-s="pdf-later">Continua più tardi e allenati intanto</button>`}
  </div>`;
}

/** Esito della lettura del file: completo, con adattamenti o da correggere. Un errore non diventa un successo. */
function importStatus(text) {
  const r = readProgramFile(text || "");
  if (r.errors) return `<div class="note bad" role="alert">${icon("triangle-alert")}<div><strong>Il file non si può importare</strong>${r.errors.slice(0, 4).map((e) => `<p>${esc(e.message || String(e))}</p>`).join("")}</div></div>`;
  const days = r.file.program.days.length;
  const exs = r.file.program.days.reduce((n, d) => n + d.exercises.length, 0);
  const checks = r.checks?.length || 0;
  return `<div class="note ${checks ? "" : "ok"}">${icon(checks ? "info" : "circle-check")}<div><strong>${esc(r.file.program.title)}</strong><p>${days} ${days === 1 ? "giornata" : "giornate"}, ${exs} esercizi · ${checks ? `con adattamenti: ${checks} ${checks === 1 ? "punto" : "punti"} da controllare in Programma` : "completo per le caratteristiche supportate"}</p></div></div>`;
}

function footFor(screen) {
  if (screen !== "summary") return `<button type="submit" form="setup-form" class="btn primary xl full">Continua</button>`;
  const mode = ui.draft.data.program?.mode;
  const label = mode === "free" ? "Inizia allenamento" : mode === "create" ? "Aggiungi gli esercizi" : "Apri Adnixus";
  return `<button type="button" class="btn primary xl full" data-s="finish" ${ui.busy ? 'aria-disabled="true"' : ""}>${ui.busy ? "Salvataggio…" : label}</button>`;
}

// ---- lettura dei campi e passaggi ---------------------------------------------------------------
function readStep(form) {
  const f = new FormData(form);
  if (ui.screen === "preferences") return { units: f.get("units") || "kg", theme: f.get("theme") || "auto" };
  if (ui.screen === "program") {
    const prev = ui.draft.data.program || {};
    const mode = f.get("mode") || "";
    const out = { mode };
    if (mode === "create") Object.assign(out, { name: String(f.get("name") || ""), day: String(f.get("day") || "") });
    if (mode === "import") Object.assign(out, { text: prev.text || "", ...(prev.pdf ? { pdf: true } : {}) });
    if (mode === "free" && prev.exercise) out.exercise = prev.exercise;
    return out;
  }
  if (ui.screen === "rhythm") {
    const mode = f.get("rhythm") || "";
    return mode === "fixed" ? { mode, weekdays: f.getAll("weekday").map(Number) } : { mode };
  }
  return null;
}

async function keep(values) {
  ui.draft = setStep(ui.draft, ui.screen, values, now());
  if (!(await saveDraft(ui.draft))) toast("Bozza non salvata sul telefono: puoi continuare, ma se chiudi l'app riparti da qui.");
}

async function next() {
  const form = document.getElementById("setup-form");
  const values = readStep(form);
  await keep(values);
  ui.errors = validateStep(ui.draft, ui.screen);
  if (ui.errors.length) return paint(false);
  const steps = stepsFor(ui.draft);
  ui.screen = steps[steps.indexOf(ui.screen) + 1] || "summary";
  paint();
}

async function back() {
  ui.errors = [];
  if (ui.screen === "welcome" || ui.screen === "restore") return (ui.screen = "welcome"), paint();
  const form = document.getElementById("setup-form");
  if (form && ui.screen !== "summary") await keep(readStep(form));
  const steps = stepsFor(ui.draft);
  const at = steps.indexOf(ui.screen);
  ui.screen = at > 0 ? steps[at - 1] : "welcome";
  paint();
}

async function finish() {
  if (ui.busy) return;
  ui.busy = true;
  paint(false);
  const today = isoDate();
  const r = await finishDraft(ui.draft, {
    state: app.state,
    ctx: { newId: () => `x-${uid().replace(/[^A-Za-z0-9]/g, "").slice(0, 10)}`, today, now: now() },
    persistState: (state) => ((app.state = state), persistState()),
    applyPrefs: ({ massUnit, theme }) => {
      setPrefs({ massUnit });
      storage.set(THEME_KEY, theme);
      applyTheme(theme);
    },
    createSession: async (s) => {
      if (app.today.active_session?.id === s.id) return;
      startSession(s.routine, s.week, s.date, s.id);
      if (s.exercise) {
        if (s.exercise.isNew) {
          app.state = archiveExercise(app.state, { id: s.exercise.id, name: s.exercise.name, reps: "8–10", sets: [3], video: "" });
          await persistState();
        }
        changeLayout({ [`added.${s.exercise.id}`]: true });
      }
    },
  });
  ui.busy = false;
  if (!r.ok) {
    ui.errors = r.errors || ["Non riuscito: riprova"];
    return paint(false);
  }
  const mode = ui.draft.data.program?.mode;
  close(mode === "free" ? "#log" : mode === "create" ? "#program" : "#training", mode === "create");
  if (mode === "free" && !ui.draft.data.program.exercise) addToday(); // libero senza esercizio: si sceglie subito
}

function close(hash, editProgram = false) {
  root().classList.add("hidden");
  root().innerHTML = "";
  if (editProgram) openEditing();
  ui.onDone?.(hash);
}

// ---- ripristino dal benvenuto ---------------------------------------------------------------
function restoreScreen() {
  const b = ui.backup;
  return `<section class="setup-screen" aria-labelledby="restore-title">
    <header class="setup-head"><button type="button" class="icon-btn" data-s="back" aria-label="Indietro">${icon("chevron-left")}</button></header>
    <h1 id="restore-title" tabindex="-1">Ripristina un backup</h1>
    <p class="muted">Scegli il file di backup. Prima di ripristinare vedi cosa contiene.</p>
    <div class="field"><label for="s-backup">File di backup (.json)</label><input id="s-backup" type="file" accept="application/json,.json"></div>
    ${ui.errors.length ? `<div class="note bad" role="alert">${icon("triangle-alert")}<div>${ui.errors.map((e) => `<p>${esc(e)}</p>`).join("")}</div></div>` : ""}
    ${b ? `<div class="note">${icon("info")}<div><p class="pre">${esc(restoreConfirmText(b, { local: localOnly() }))}</p></div></div>` : ""}
    <div class="setup-foot"><button type="button" class="btn primary xl full" data-s="do-restore" ${b && !ui.busy ? "" : "disabled"}>${ui.busy ? "Ripristino…" : "Ripristina"}</button></div>
  </section>`;
}

async function readBackup(file) {
  ui.errors = [];
  ui.backup = null;
  try {
    const obj = JSON.parse(await file.text());
    if (!isBackup(obj)) ui.errors = ["Non è un backup: per un programma usa \"Inizia\" → \"Importa un programma\"."];
    else ui.backup = obj;
  } catch {
    ui.errors = ["File non leggibile"];
  }
  paint(false);
}

async function doRestore() {
  if (!ui.backup || ui.busy) return;
  ui.busy = true;
  paint(false);
  try {
    let out;
    if (localOnly()) {
      const r = await restoreOnPhone(ui.backup, request);
      if (!r.ok) throw new Error(r.error);
      out = r.out;
    } else out = await request("/api/v1/restore", { method: "POST", body: ui.backup });
    await loadAll();
    ui.busy = false;
    toast(restoreDoneText(out), { timeout: 7000 });
    if (ui.draft) await saveDraft(abandon(ui.draft, now())); // i dati ci sono: il primo avvio non serve più
    close(app.today?.active_session ? "#log" : "#training");
  } catch (e) {
    ui.busy = false;
    ui.errors = [`Ripristino non riuscito, nulla è cambiato: ${e.message}`];
    paint(false);
  }
}

// ---- eventi (registrati una volta da main.js) ---------------------------------------------------
export function initSetup({ boot }) {
  const el = root();
  el.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-s]");
    if (!t) return;
    const s = t.dataset.s;
    if (s === "start") {
      if (ui.welcomeOnly) { // telefono senza server e senza dati: si lavora sul telefono
        setLocalOnly(true);
        ui.welcomeOnly = false;
        return boot({ fromWelcome: "start" });
      }
      ui.draft ||= newDraft(`d-${uid()}`, now());
      await saveDraft(ui.draft);
      ui.screen = resumeStep(ui.draft);
      return paint();
    }
    if (s === "restore") {
      if (ui.welcomeOnly) {
        setLocalOnly(true);
        ui.welcomeOnly = false;
        return boot({ fromWelcome: "restore" });
      }
      ui.screen = "restore";
      ui.errors = [];
      return paint();
    }
    if (s === "server") return ui.onServer?.();
    if (s === "back") return back();
    if (s === "finish") return finish();
    if (s === "later") {
      await keep({ mode: "later" });
      ui.screen = "summary";
      return paint();
    }
    if (s === "pdf-later") {
      await keep({ mode: "later", pdf: true });
      ui.screen = "summary";
      return paint();
    }
    if (s === "kit") {
      await keep({ mode: "import", text: ui.draft.data.program?.text || "", pdf: true });
      return copyText(conversionPrompt()).then(() => toast("Kit copiato: incollalo nella chat insieme al PDF"), () => toast("Copia non riuscita"));
    }
    if (s === "pick-ex") {
      return openPicker({
        title: "Primo esercizio", hint: "Lo trovi aperto quando inizi. Puoi aggiungerne altri durante l'allenamento.",
        onPick: (picked, isNew) => {
          keep({ mode: "free", exercise: { id: picked.id, name: picked.name, isNew } }).then(() => paint(false));
          return false; // la scelta chiude la finestra
        },
      });
    }
    if (s === "do-restore") return doRestore();
  });
  el.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.id === "s-backup" && t.files?.[0]) return readBackup(t.files[0]);
    if (ui.screen === "preferences" && t.name === "theme") return applyTheme(t.value); // anteprima del tema
    if (ui.screen === "program" && t.name === "from") {
      ui.importFrom = t.value;
      const p = ui.draft.data.program || {};
      await keep({ ...p, mode: "import", pdf: t.value === "pdf" || undefined });
      return paint(false);
    }
    if (ui.screen === "program" && t.id === "s-file" && t.files?.[0]) {
      const text = await t.files[0].text().catch(() => "");
      await keep({ ...(ui.draft.data.program || {}), mode: "import", text });
      return paint(false);
    }
    if ((ui.screen === "program" && t.name === "mode") || (ui.screen === "rhythm" && t.name === "rhythm")) {
      await keep(readStep(document.getElementById("setup-form")));
      ui.errors = [];
      return paint(false);
    }
  });
  el.addEventListener("submit", (e) => {
    e.preventDefault();
    next();
  });
}

/** Indietro di Android dentro il primo avvio: un passo indietro; dal benvenuto, nessuna azione. */
export function setupBack() {
  if (root().classList.contains("hidden")) return false;
  if (ui.screen !== "welcome") back();
  return true;
}

/** Dopo il benvenuto: apre direttamente il primo passo o il ripristino. */
export function openSetupAt(what, onDone) {
  ui.onDone = onDone;
  if (what === "restore") {
    ui.screen = "restore";
    ui.errors = [];
  } else {
    ui.draft ||= newDraft(`d-${uid()}`, now());
    saveDraft(ui.draft);
    ui.screen = resumeStep(ui.draft);
  }
  paint();
}
