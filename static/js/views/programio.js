// Importare ed esportare un programma (F4, D-068): finestra con il file o il testo incollato, kit per la chat
// (prompt con schema ed esempio dentro), anteprima prima di salvare, esportazione del programma. Le regole stanno
// in workout/programfile.js; qui solo interfaccia. Un programma importato non diventa mai attivo da solo.
import { app, loadAll, newProgramId, persistState } from "../store.js";
import { openModal, toast } from "../ui.js";
import { icon } from "../icons.js";
import { esc, isoDate } from "../util.js";
import { programNameOf } from "../workout/program.js";
import { standalone } from "../platform.js";
import { newExerciseId } from "../workout/exercise.js";
import { conversionPrompt, FILE_SUFFIX } from "../workout/programformat.js";
import { fileNameOf, fingerprint, fixMessage, readProgramFile, sameImport, toProgramFile, toSavedProgram, updateChanges, updateFromFile } from "../workout/programfile.js";

const MAX_PROGRAMS = 20; // come AppState.programs in app/schemas.py

/** Copia negli appunti. Sulla webapp in HTTP (rete di casa) `navigator.clipboard` non c'è: si usa la selezione. */
async function copyText(text) {
  if (globalThis.navigator?.clipboard && globalThis.isSecureContext) return navigator.clipboard.writeText(text);
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.className = "sr-only";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("copia non riuscita");
}

const copied = (what) => (p) => p.then(() => toast(`${what} copiato`), () => toast("Copia non riuscita: tieni premuto sul testo per copiarlo"));

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const issueItem = (c) =>
  `<li><span>${esc(c.where || "Intero file")}</span><strong>${esc(c.message)}${c.original ? ` <small>«${esc(c.original)}»${c.page ? ` · pagina ${esc(c.page)}` : ""}</small>` : ""}</strong></li>`;
const issueList = (list) => `<ul class="ex-history issues">${list.map(issueItem).join("")}</ul>`;

// ---- importazione ----
export function openImport(error = null) {
  openModal(
    `<h2 id="modal-title">Importa un programma</h2>
    <p class="subtle">Da un file ${esc(FILE_SUFFIX)} o dal PDF della tua scheda convertito con una chat. Prima di salvare vedi un'anteprima; il programma in uso non cambia.</p>
    ${error ? `<div class="inline-note warn" role="alert">${icon("triangle-alert")}<div><strong>Non si può importare</strong>${issueList(error)}</div></div>` : ""}
    <div class="pick-group">
      <span class="eyebrow">Ho già il file</span>
      <div class="field"><label for="program-file">File</label><input id="program-file" type="file" accept=".json,application/json"></div>
      <div class="field"><label for="program-text">Oppure incolla il testo</label><textarea id="program-text" rows="4" spellcheck="false" placeholder='{"format": "fitweek.program", …}'></textarea></div>
      <button type="button" class="btn primary full" data-m="read">${icon("arrow-right", "sm")}Leggi il programma</button>
    </div>
    <hr class="separator">
    <div class="pick-group">
      <span class="eyebrow">Converti il PDF con una chat</span>
      <ol class="steps">
        <li>Copia il prompt: dentro ci sono già le regole e il formato.</li>
        <li>Apri la chat che preferisci, allega il PDF e incolla il prompt. Il PDF lo mandi tu: FitWeek non lo invia a nessuno.</li>
        <li>Torna qui, incolla la risposta o scegli il file che ti ha dato.</li>
      </ol>
      <button type="button" class="btn full" data-m="prompt">${icon("notebook-pen", "sm")}Copia il prompt</button>
      <p class="subtle">La chat può sbagliare a leggere il PDF: nell'anteprima controlla serie e ripetizioni.</p>
    </div>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "prompt") return copied("Prompt")(copyText(conversionPrompt())), false;
      if (t.dataset.m !== "read") return false;
      readInput().then((text) => {
        if (!text.trim()) return toast("Scegli un file o incolla il testo");
        const r = readProgramFile(text);
        if (r.errors) return openImport(r.errors);
        openPreview(r);
      });
      return false;
    },
  );
}

async function readInput() {
  const file = document.getElementById("program-file")?.files?.[0];
  return file ? file.text() : document.getElementById("program-text")?.value || ""; // troppo lungo: lo rifiuta readProgramFile
}

/** Serie per settimana in breve: "3 × 8–10" se sempre uguali, altrimenti "3 (sett. 1–4) · 4 (sett. 5–8) × 8–10". */
function setsText(ex) {
  const runs = [];
  ex.sets.forEach((n, i) => (runs.at(-1)?.n === n ? (runs.at(-1).to = i + 1) : runs.push({ n, from: i + 1, to: i + 1 })));
  const sets = runs.length === 1 ? `${runs[0].n}` : runs.map((r) => `${r.n} (sett. ${r.from}${r.to > r.from ? `–${r.to}` : ""})`).join(" · ");
  return `${sets} × ${ex.reps || "—"}`;
}

function openPreview(r) {
  const prog = toSavedProgram(r.file, r.checks, newExerciseId, newProgramId, isoDate());
  const twin = sameImport(app.state, fingerprint(r.file));
  const count = Object.values(prog.routines).flat().length;
  const dayCount = Object.keys(prog.routines).length;
  const days = Object.entries(prog.routines)
    .map(([k, list]) => `<div class="pick-group"><span class="eyebrow">${esc(prog.dayNames[k])}</span>${list.length ? `<ul class="ex-history">${list.map((e) => `<li><span>${esc(e.name)}</span><strong>${esc(setsText(e))}</strong></li>`).join("")}</ul>` : '<p class="subtle">Nessun esercizio.</p>'}</div>`)
    .join("");
  const found = [...r.checks, ...r.limits];
  openModal(
    `<h2 id="modal-title">${esc(prog.name)}</h2>
    <p class="subtle">${prog.programWeeks} ${prog.programWeeks === 1 ? "settimana" : "settimane"} · ${dayCount} ${dayCount === 1 ? "giornata" : "giornate"} · ${count} ${count === 1 ? "esercizio" : "esercizi"}. Non è ancora salvato nulla.</p>
    ${twin ? `<div class="inline-note">${icon("info")}<div>Questo stesso file è già stato importato come «${esc(twin.name)}»${twin.active ? ", il programma in uso" : ""}. Importandolo di nuovo ne fai una copia.</div></div>` : ""}
    ${r.checks.length ? `<div class="inline-note warn">${icon("triangle-alert")}<div><strong>Da verificare sul PDF (${r.checks.length})</strong>${issueList(r.checks)}<small>Restano annotati nel programma finché non li segni come verificati.</small></div></div>` : ""}
    ${r.limits.length ? `<div class="inline-note">${icon("info")}<div><strong>Non importato: FitWeek non lo gestisce ancora (${r.limits.length})</strong>${issueList(r.limits)}</div></div>` : ""}
    ${days}
    <button type="button" class="btn primary full" data-m="save">${icon("download", "sm")}${twin ? "Importa una copia" : "Importa come nuovo programma"}</button>
    ${twin?.active ? "" : `<button type="button" class="btn full" data-m="update">${icon("refresh-cw", "sm")}Aggiorna il programma in uso</button>`}
    ${found.length ? `<button type="button" class="btn full" data-m="fix">${icon("notebook-pen", "sm")}Copia i punti per la chat</button>` : ""}
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "fix") return copied("Messaggio")(copyText(fixMessage(found))), false;
      if (t.dataset.m === "update") return openUpdate(r, prog), false;
      if (t.dataset.m !== "save") return false;
      if ((app.state.programs?.length || 0) >= MAX_PROGRAMS) return toast(`Hai già ${MAX_PROGRAMS} programmi: eliminane uno per importarne un altro`), false;
      app.state = { ...app.state, programs: [...(app.state.programs || []), prog] };
      persistState().then(() => app.render());
      toast(`«${prog.name}» è tra i tuoi programmi: tocca «Usa» quando vuoi iniziarlo`);
      return true;
    },
  );
}

/** Aggiornare il programma in uso con il file (piano §6.7): prima le differenze, poi la conferma. */
function openUpdate(r, prog) {
  const c = updateChanges(app.state, prog);
  const names = (list) => list.map((e) => esc(e.name)).join(", ");
  const rows = [["Nuovi", c.added], ["Escono (restano nello storico)", c.gone], ["Cambiano", c.changed]].filter(([, list]) => list.length);
  const name = programNameOf(app.state);
  openModal(
    `<h2 id="modal-title">Aggiorna «${esc(name)}»</h2>
    <p class="subtle">Giornate, esercizi e durata diventano quelli di «${esc(prog.name)}». Gli esercizi con lo stesso nome continuano il loro storico e i loro record; nome, calendario e settimana in corso restano. La versione di adesso resta tra le versioni del programma: puoi tornarci.</p>
    ${rows.length ? `<ul class="ex-history issues">${rows.map(([what, list]) => `<li><span>${what} (${list.length})</span><strong>${names(list)}</strong></li>`).join("")}</ul>` : '<p class="subtle">Nessun esercizio cambia.</p>'}
    ${r.checks.length ? `<p class="subtle">${r.checks.length} punti da verificare restano annotati nel programma.</p>` : ""}
    <button type="button" class="btn primary full" data-m="apply">${icon("refresh-cw", "sm")}Aggiorna il programma</button>
    <div class="modal-secondary"><button type="button" data-m="back">Torna all'anteprima</button></div>`,
    (t) => {
      if (t.dataset.m === "back") return openPreview(r), false;
      if (t.dataset.m !== "apply") return false;
      if (app.today?.active_session) return toast("Prima concludi la seduta in corso"), false;
      app.state = updateFromFile(app.state, prog, isoDate(), newProgramId);
      persistState().then(loadAll).then(() => app.render());
      toast(`«${name}» aggiornato`);
      return true;
    },
  );
}

// ---- esportazione ----
/** @param prog { name, routines, dayNames, programWeeks } (il programma in uso o uno salvato) */
export function openExport(prog) {
  const text = JSON.stringify(toProgramFile(prog), null, 2);
  const name = fileNameOf(prog.name);
  openModal(
    `<h2 id="modal-title">Esporta «${esc(prog.name)}»</h2>
    <p class="subtle">Il file contiene solo il programma: giornate, esercizi, serie, ripetizioni, recuperi e video. Niente sedute, date, misure o dati del tuo account.</p>
    ${standalone ? "" : `<button type="button" class="btn primary full" data-m="file">${icon("download", "sm")}Scarica ${esc(name)}</button>`}
    <button type="button" class="btn full${standalone ? " primary" : ""}" data-m="copy">${icon("notebook-pen", "sm")}Copia il testo</button>
    <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "file") return download(name, text), false;
      if (t.dataset.m === "copy") return copied("Programma")(copyText(text)), false;
      return false;
    },
  );
}

/** Punti da verificare del programma in uso, se è stato importato con dei dubbi. */
export function checksNote(state) {
  const checks = state.programFile?.checks || [];
  if (!checks.length) return "";
  return `<div class="inline-note warn">${icon("triangle-alert")}<div><strong>Da verificare sul documento originale (${checks.length})</strong><div class="list">${checks.map((c, i) => `<div class="entry"><div class="entry-sub">${esc(c)}</div><button type="button" class="btn small" data-program-checked="${i}" aria-label="Verificato: ${esc(c)}">${icon("check", "sm")}</button></div>`).join("")}</div>${checks.length > 1 ? '<div class="button-row"><button type="button" class="btn small" data-program-checked="all">Verificati tutti</button></div>' : ""}</div></div>`;
}
