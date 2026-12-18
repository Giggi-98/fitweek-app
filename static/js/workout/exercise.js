// Finestre dell'esercizio: la sua scheda (storia, record, grafico), l'editor (nome, serie per settimana,
// ripetizioni, recupero, gruppo, video) e la scelta di un esercizio da aggiungere o sostituire.
// Le regole sono in program.js e calc.js; qui si salva lo stato e si disegna.
import { request } from "../api.js";
import { lineChart, mountCharts } from "../chart.js";
import { dayLabel, isAuthorProgram, weekSets, weeksOf } from "../constants.js";
import { icon } from "../icons.js";
import { app, persistState } from "../store.js";
import { choices, openModal, removalToast, toast } from "../ui.js";
import { $, $$, esc, fmtClock, fmtDate, fmtNum, safeUrl, storage, uid } from "../util.js";
import { exerciseSessions, workSets } from "./calc.js";
import { exerciseHeart, sameLoadHeart } from "../health.js";
import { MUSCLES, findExercise, insertExercise, library, linkExercise, linkedSessions, linkedTo, muscleOf, planExercise, plannedSets, removeExercise, replaceExercise, sameExercise, sameName, saveExercise, setVideo, unitsOf, unlinkExercise } from "./program.js";
import { prefs } from "./timer.js";
import { CATALOG, EQUIPMENT, catalogInfo, equipmentOf, isVideoSearch, matches, videoSearch } from "./catalog.js";
import { fmtW, massUnit, toUnit } from "../units.js";

const REST_CHOICES = [45, 60, 75, 90, 120, 150, 180, 240];
const NEW_SETS = 3, NEW_REPS = "8–10"; // punto di partenza di un esercizio creato dall'utente: lo cambia nell'editor

let original = null; // scheda del PDF, giornata → esercizi
/** La scheda del PDF (per mostrare le modifiche e ripristinare). Si carica una volta; null finché non arriva
 *  o se il server non è raggiungibile e non c'è una copia: in quel caso il ripristino non viene proposto. */
export function originalProgram() {
  if (!isAuthorProgram(app.state)) return null; // installazione nuova: nessuna scheda del PDF da confrontare (D-058)
  if (!original && !originalProgram.loading) {
    originalProgram.loading = request("/api/v1/program/original")
      .then((out) => ((original = out.routines), app.render()))
      .catch(() => {})
      .finally(() => (originalProgram.loading = null));
  }
  return original;
}

export const restLabel = (ex) => fmtClock(ex.rest || prefs().restSeconds);
export const routinesOf = (id) => Object.keys(app.state.routines).filter((r) => app.state.routines[r].some((e) => e.id === id));
const fmtSet = (s) => `${fmtW(s.kg)}×${s.reps}`;

async function commit(state, message) {
  app.state = state;
  if (await persistState()) toast(message);
  app.render();
}

// ---- scheda dell'esercizio -------------------------------------------------------------------
const HEART_METRIC = { label: "Battito" };
const METRICS = {
  kg: { label: "Carico", value: (h) => h.top.kg, tip: (h) => `× ${h.top.reps} rip.` },
  e1rm: { label: "Massimale", value: (h) => h.e1rm, tip: (h) => `stimato da ${fmtSet(h.top)}` },
  volume: { label: "Volume", value: (h) => h.volume, tip: (h) => `${h.sets.length} serie` },
};

/** @param routine giornata da cui è stato aperto (per "Modifica"); null = sola lettura (es. durante la seduta) */
export function openExercisePage(id, routine = null) {
  let metric = "kg";
  let askVideo = false;
  const paint = () => {
    const ex = findExercise(app.state, id);
    if (!ex) return;
    const sessions = linkedSessions(app.state, app.sessions);
    const hist = exerciseSessions(sessions, id);
    const hearts = exerciseHeart(sessions, (s) => workSets(s, id)); // D-098: battito delle sue serie, seduta per seduta
    const metrics = hearts.length ? { ...METRICS, heart: HEART_METRIC } : METRICS;
    if (!metrics[metric]) metric = "kg";
    const linked = linkedTo(app.state, id);
    const best = (pick) => hist.reduce((m, h) => Math.max(m, pick(h) ?? 0), 0);
    const days = routinesOf(id);
    const m = metrics[metric];
    const unit = metric === "heart" ? "bpm" : massUnit();
    const points = metric === "heart"
      ? hearts.map((h) => ({ date: h.date, value: h.peak, tip: h.drop != null ? `recupero −${h.drop} in 1′` : `${h.n} serie` }))
      : hist.filter((h) => m.value(h) != null).map((h) => ({ date: h.date, value: toUnit(m.value(h)), tip: `${m.tip(h)} · W${h.week}` }));
    const same = metric === "heart" && sameLoadHeart(hist, hearts);
    const note = app.exNotes[id];
    const video = safeUrl(ex.video);
    const chosen = video && !isVideoSearch(video); // un video scelto dall'utente, non la ricerca
    const tile = (label, value, sub, badge = "") => `<div class="metric"><div class="metric-label">${label}${badge}</div><div class="metric-value">${value}</div><div class="metric-sub">${sub}</div></div>`;
    openModal(
      `<h2 id="modal-title">${esc(ex.name)}</h2>
      <p class="subtle">${[days.length ? days.map((d) => dayLabel(app.state, d)).join(", ") : "Non in scheda", ex.of ? `un'altra volta di ${exerciseName(ex.of)}` : "", `${weekSets(app.state, ex, app.today.program_week)} × ${ex.reps || "—"}`, `recupero ${restLabel(ex)}`, muscleOf(ex)].filter(Boolean).map(esc).join(" · ")}</p>
      ${techniqueBlock(ex.name)}
      ${hist.length
        ? `<div class="metrics three">
            ${tile("Carico massimo", `${fmtW(best((h) => h.top.kg))}<small> ${massUnit()}</small>`, `${hist.length} ${hist.length === 1 ? "seduta" : "sedute"}`)}
            ${tile("Massimale", best((h) => h.e1rm) ? `~${fmtW(best((h) => h.e1rm))}<small> ${massUnit()}</small>` : "—", "su una ripetizione", ' <span class="badge-calc">stima</span>')}
            ${tile("Miglior volume", `${fmtW(best((h) => h.volume), 0)}<small> ${massUnit()}</small>`, "in una seduta", ' <span class="badge-calc">calc.</span>')}
          </div>
          ${choices(Object.entries(metrics).map(([k, v]) => [k, v.label]), metric, "Grafico", "metric")}
          ${points.length > 1
            ? lineChart({ points, unit, label: `${ex.name}, ${m.label.toLowerCase()} per seduta: da ${fmtNum(points[0].value)} a ${fmtNum(points[points.length - 1].value)} ${unit} in ${points.length} sedute.` })
            : '<p class="subtle">Il grafico compare dalla seconda seduta.</p>'}
          ${metric === "heart" ? `<p class="subtle">Picco medio del battito nelle serie di lavoro, dall'orologio. ${same ? `Con ${esc(fmtW(same.kg))} ${esc(massUnit())} come serie più pesante: picco ${esc(same.first.peak)} bpm il ${esc(fmtDate(same.first.date))} (${esc(same.first.reps)} rip.), ${esc(same.last.peak)} bpm il ${esc(fmtDate(same.last.date))} (${esc(same.last.reps)} rip.).` : "Il confronto a parità di carico compare quando lo stesso carico torna in due sedute con il battito."}</p>` : ""}
          <ul class="ex-history">${[...hist].reverse().slice(0, 5).map((h) => `<li><span>${esc(fmtDate(h.date))}<small>W${esc(h.week)}</small></span><strong>${esc(h.sets.map(fmtSet).join(" · "))}</strong></li>`).join("")}</ul>
          <p class="subtle">Serie di lavoro (senza riscaldamento)${unitsOf(ex).note ? `, registrate come ${unitsOf(ex).note}: i numeri sono quelli scritti, mai raddoppiati` : ""}. Il massimale è stimato con la formula di Epley fino a 12 ripetizioni: serve a confrontare serie diverse, non è una prova.</p>`
        : '<p class="subtle">Ancora nessuna serie registrata: storia, record e grafico compaiono dopo la prima seduta conclusa.</p>'}
      ${note ? `<div class="inline-note">${icon("notebook-pen")}<div>${esc(note)}</div></div>` : ""}
      <div class="pick-group"><span class="eyebrow">Storico collegato</span>
        ${linked.length ? `<ul class="ex-history">${linked.map((k) => `<li><span>${esc(exerciseName(k))}</span><button type="button" class="link-btn" data-unlink="${esc(k)}">Scollega</button></li>`).join("")}</ul>` : ""}
        <p class="subtle">${linked.length ? "Le serie di questi esercizi contano qui. Nessuna serie registrata viene modificata: scollegando tornano separate." : "Se in passato hai fatto lo stesso movimento con un altro nome, puoi unirne lo storico a questo. Nessuna serie registrata viene modificata."}</p>
        <button type="button" class="btn small" data-m="link">${icon("link", "sm")}Collega lo storico di un altro esercizio</button></div>
      ${askVideo ? videoForm(ex, chosen) : `<div class="button-row">${routine ? `<button type="button" class="btn" data-m="edit">${icon("pencil", "sm")}Modifica esercizio</button>` : ""}<a class="btn" href="${esc(chosen ? video : videoSearch(ex.name))}" target="_blank" rel="noopener noreferrer">${icon("circle-play", "sm")}${chosen ? "Video" : "Cerca il video"}</a><button type="button" class="link-btn" data-m="video">${chosen ? "Cambia video" : "Usa un video scelto"}</button></div>`}
      <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
      (t) => {
        if (t.dataset.m === "close") return true;
        if (t.dataset.m === "edit") return openExerciseEditor(routine, ex), false;
        if (t.dataset.metric) return (metric = t.dataset.metric), paint(), false;
        if (t.dataset.m === "video") return (askVideo = true), paint(), $("#xv-url")?.focus(), false;
        if (t.dataset.m === "video-cancel") return (askVideo = false), paint(), false;
        if (t.dataset.m === "video-save" || t.dataset.m === "video-reset") {
          const url = t.dataset.m === "video-reset" ? "" : $("#xv-url").value.trim();
          if (url && !safeUrl(url)) return toast("Incolla un link che inizia con https://"), false;
          askVideo = false;
          relink(setVideo(app.state, id, url), url ? "Video salvato" : "Torna la ricerca del video");
          return false;
        }
        if (t.dataset.unlink) return relink(unlinkExercise(app.state, t.dataset.unlink), "Storico scollegato"), false;
        if (t.dataset.m === "link") {
          openPicker({
            title: `Collega a ${ex.name}`, hint: "Scegli l'esercizio di cui unire lo storico a questo.", exclude: [id, ...linked], existingOnly: true,
            onPick: (other) => {
              const next = linkExercise(app.state, other.id, id);
              // true = la finestra resta aperta: paint() vi ridisegna la scheda dell'esercizio al posto della scelta
              if (next === app.state) return toast("Questo collegamento creerebbe un giro"), paint(), true;
              relink(next, `Storico di ${other.name} collegato`);
              return true;
            },
          });
          return false;
        }
        return false;
      },
    );
    mountCharts($("#modal-body"));
  };
  const relink = (state, text) => {
    app.state = state;
    persistState().then(() => app.render());
    toast(text);
    paint();
  };
  paint();
}

/** Link del video scelto su YouTube (o altrove), al posto della ricerca. */
const videoForm = (ex, chosen) => `<div class="pick-group video-form"><span class="eyebrow">Video di ${esc(ex.name)}</span>
  <p class="subtle">Apri «Cerca il video», scegli quello che ti convince, tocca Condividi → Copia link e incollalo qui.</p>
  <div class="field"><label for="xv-url">Link del video</label><input id="xv-url" inputmode="url" maxlength="300" placeholder="https://youtu.be/…" value="${chosen ? esc(ex.video) : ""}"></div>
  <div class="button-row"><button type="button" class="btn primary" data-m="video-save">Salva video</button><a class="btn ghost" href="${esc(videoSearch(ex.name))}" target="_blank" rel="noopener noreferrer">Cerca il video</a>${chosen ? '<button type="button" class="link-btn" data-m="video-reset">Torna alla ricerca</button>' : ""}<button type="button" class="link-btn" data-m="video-cancel">Annulla</button></div>
</div>`;

const exerciseName = (id) => findExercise(app.state, id)?.name || planExercise(app.sessions, id)?.name || id;

// ---- editor dell'esercizio -------------------------------------------------------------------
/** Bozza dell'editor (piano §5.2, D-087): i campi scritti e non salvati restano sul dispositivo se la finestra
 *  si chiude per sbaglio (sfondo, indietro); "Annulla", "Salva" e le altre azioni la tolgono. Una sola bozza. */
export const DRAFT_KEY = "fitweek.exerciseDraft.v1";
export const exerciseDraft = () => storage.get(DRAFT_KEY, null);
export const dropDraft = () => storage.remove(DRAFT_KEY);

const readForm = () => ({
  name: $("#xe-name").value.trim(),
  reps: $("#xe-reps").value.trim(),
  rest: Number($("#xe-rest").value) || null,
  weeks: $$("[data-week]").map((i) => i.value),
  muscle: $("#xe-muscle").value,
  video: $("#xe-video").value.trim(),
  notes: $("#xe-notes").value.trim(),
  load: $("#xe-dumbbell").checked ? "perDumbbell" : null,
  perSide: $("#xe-side").checked || null,
});

/** @param ex esercizio da modificare, oppure uno nuovo non ancora in scheda (verrà aggiunto in fondo) */
export function openExerciseEditor(routine, given) {
  const draft = exerciseDraft();
  const resumed = draft?.routine === routine && draft.ex?.id === given.id ? draft.values : null;
  const ex = resumed ? { ...given, ...resumed, sets: resumed.weeks } : given;
  const list = app.state.routines[routine];
  const inRoutine = list.some((e) => e.id === ex.id);
  const fromPdf = originalProgram()?.[routine]?.find((e) => e.id === ex.id) || null;
  const sets = resumed ? resumed.weeks : Array.from({ length: weeksOf(app.state) }, (_, w) => plannedSets(ex, w + 1));
  const field = (id, label, input) => `<div class="field"><label for="${id}">${label}</label>${input}</div>`;
  const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? "selected" : ""}>${esc(label)}</option>`;
  openModal(
    `<h2 id="modal-title">${inRoutine ? "Modifica esercizio" : "Nuovo esercizio"}</h2>
    <p class="subtle">${esc(dayLabel(app.state, routine))}. Vale dalle prossime sedute: quelle già fatte non cambiano.${ex.of ? ` Un'altra volta di ${esc(exerciseName(ex.of))}: serie e storico restano separati.` : ""}</p>
    ${resumed ? `<div class="inline-note">${icon("info")}<div>Ho ripreso le modifiche non salvate.</div><button type="button" class="btn small" data-m="discard">Scarta</button></div>` : ""}
    <div id="xe-form">
    ${field("xe-name", "Nome", `<input id="xe-name" maxlength="120" value="${esc(ex.name)}">`)}
    <div class="form-grid two">
      ${field("xe-reps", "Ripetizioni", `<input id="xe-reps" maxlength="20" value="${esc(ex.reps)}" placeholder="es. 8–10">`)}
      ${field("xe-rest", "Recupero", `<select id="xe-rest">${option("", `Predefinito (${fmtClock(prefs().restSeconds)})`, !ex.rest)}${REST_CHOICES.map((s) => option(s, fmtClock(s), ex.rest === s)).join("")}</select>`)}
    </div>
    <div class="stack"><label class="check"><input type="checkbox" id="xe-dumbbell" ${ex.load === "perDumbbell" ? "checked" : ""}> Scrivo i ${massUnit()} di un manubrio, non il totale</label><label class="check"><input type="checkbox" id="xe-side" ${ex.perSide ? "checked" : ""}> Ripetizioni per lato</label></div>
    <fieldset class="week-sets"><legend>Serie per settimana</legend>
      ${sets.map((n, w) => `<label><span>W${w + 1}</span><input data-week="${w}" inputmode="numeric" maxlength="2" value="${n}" aria-label="Serie nella settimana ${w + 1}"></label>`).join("")}
    </fieldset>
    <div class="form-grid two">
      ${field("xe-muscle", "Gruppo muscolare", `<select id="xe-muscle">${option("", muscleOf({ id: ex.id }) ? `${muscleOf({ id: ex.id })} (predefinito)` : "Non indicato", !ex.muscle)}${MUSCLES.map((m) => option(m, m, ex.muscle === m)).join("")}</select>`)}
      ${field("xe-video", "Video (link https)", `<input id="xe-video" inputmode="url" maxlength="300" value="${esc(ex.video || "")}" placeholder="https://…">`)}
    </div>
    ${field("xe-notes", "Istruzioni del programma", `<textarea id="xe-notes" maxlength="500" rows="2" placeholder="Come scritto nella scheda: tecnica, tempo, presa…">${esc(ex.notes || "")}</textarea>`)}
    </div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}${inRoutine ? "Salva" : `Aggiungi a ${esc(dayLabel(app.state, routine))}`}</button>
    <div class="modal-secondary">
      ${inRoutine ? '<button type="button" data-m="replace">Sostituisci</button><button type="button" data-m="remove">Rimuovi</button>' : ""}
      ${fromPdf && !sameExercise(ex, fromPdf) ? '<button type="button" data-m="restore">Come nel PDF</button>' : ""}
      <button type="button" data-m="close">Annulla</button>
    </div>`,
    (t) => {
      const m = t.dataset.m;
      if (m && m !== "save") dropDraft(); // ogni scelta esplicita chiude la bozza; "Salva" solo se riesce
      if (m === "close") return true;
      if (m === "discard") return openExerciseEditor(routine, given), false;
      if (m === "restore") return commit(saveExercise(app.state, routine, { ...fromPdf }), "Esercizio riportato a quello del PDF"), true;
      if (m === "remove") {
        const index = list.findIndex((e) => e.id === given.id);
        app.state = removeExercise(app.state, routine, given.id);
        persistState();
        app.render();
        removalToast(`${given.name} tolto da ${dayLabel(app.state, routine)}`, () => (app.state = insertExercise(app.state, routine, given, index)), () => (persistState(), app.render()));
        return true;
      }
      if (m === "replace") {
        openPicker({
          title: `Sostituisci ${given.name}`, hint: `Prende il suo posto in ${dayLabel(app.state, routine)}. ${given.name} resta nello storico e si può riprendere.`,
          exclude: list.map((e) => e.id),
          onPick: (picked, isNew) => (isNew ? (openExerciseEditor(routine, { ...picked, replaces: given.id }), true) : (commit(replaceExercise(app.state, routine, given.id, picked), `${picked.name} al posto di ${given.name}`), false)),
        });
        return false;
      }
      if (m !== "save") return false;
      const form = readForm();
      const { name, video } = form;
      const weeks = form.weeks.map((v) => Number.parseInt(v, 10));
      if (!name) return toast("Scrivi il nome dell'esercizio"), false;
      if (weeks.some((n) => !(n >= 0 && n <= 20))) return toast("Le serie per settimana vanno da 0 a 20"), false;
      if (video && !safeUrl(video)) return toast("Il video deve essere un link https://"), false;
      const { replaces, ...rest } = given;
      const saved = { ...rest, name, reps: form.reps, sets: weeks, video, rest: form.rest, muscle: form.muscle, notes: form.notes, load: form.load, perSide: form.perSide };
      dropDraft();
      commit(replaces ? replaceExercise(app.state, routine, replaces, saved) : saveExercise(app.state, routine, saved), inRoutine ? "Esercizio aggiornato" : `${name} aggiunto a ${dayLabel(app.state, routine)}`);
      return true;
    },
  );
  const keep = () => storage.set(DRAFT_KEY, { routine, ex: given, values: readForm() });
  $("#xe-form").addEventListener("input", keep);
  $("#xe-form").addEventListener("change", keep);
  $("#modal").addEventListener("close", () => app.render(), { once: true }); // "Riprendi" compare o sparisce subito
}

/** Attrezzo, muscoli coinvolti e tecnica per gli esercizi con il nome di uno del catalogo (P2.10). */
function techniqueBlock(name) {
  const info = catalogInfo(name);
  if (!info) return "";
  const parts = [info.equipment, info.secondary.length ? `lavora anche: ${info.secondary.join(", ").toLowerCase()}` : ""].filter(Boolean);
  return `<div class="ex-tech"><span class="eyebrow">Tecnica</span><p>${esc(info.technique)}</p><small>${esc(parts.join(" · "))}. Indicazioni generali: per un dubbio sulla tua esecuzione chiedi a un istruttore.</small></div>`;
}

// ---- scelta di un esercizio ------------------------------------------------------------------
export const newExerciseId = () => `x-${uid().replace(/[^A-Za-z0-9]/g, "").slice(0, 10)}`;

/** Elenco degli esercizi disponibili (altre giornate e archivio) più "crea nuovo".
 *  @param onPick (esercizio, isNew) → chiamata alla scelta; con isNew l'esercizio non è ancora nello stato.
 *                Restituisce true se ha aperto un'altra finestra (questa non va chiusa).
 *  @param again esercizi già nella giornata da proporre un'altra volta (D-063), con `onAgain(esercizio)` */
export function openPicker({ title, hint = "", exclude = [], onPick, existingOnly = false, again = [], onAgain = null }) {
  const items = library(app.state, exclude);
  const where = (e) => (routinesOf(e.id).length ? routinesOf(e.id).map((d) => dayLabel(app.state, d)).join(", ") : "già usato");
  // Dal catalogo solo i nomi che l'utente non ha già: il suo esercizio con lo stesso nome porta lo storico.
  const catalog = existingOnly ? [] : CATALOG.map((c, i) => ({ ...c, i })).filter((c) => !sameName(app.state, c.name));
  const groups = [...new Set(catalog.map((c) => c.muscle))];
  let equipment = "";
  openModal(
    `<h2 id="modal-title">${esc(title)}</h2>
    ${hint ? `<p class="subtle">${esc(hint)}</p>` : ""}
    ${existingOnly ? "" : `<div class="new-ex"><input id="xp-name" type="search" maxlength="120" placeholder="Cerca o scrivi un nome" aria-label="Cerca un esercizio o scrivi il nome di uno nuovo" autocomplete="off"><button type="button" class="btn" data-m="new">${icon("plus", "sm")}Crea</button></div>`}
    ${items.length ? `<div class="pick-group" data-own><span class="eyebrow">Dai tuoi esercizi</span><div class="pick-list">${items.map((e) => `<button type="button" class="pick" data-pick="${esc(e.id)}" data-q="${esc(`${e.name} ${muscleOf(e)}`)}" data-equip="${esc(equipmentOf(e.name))}"><span>${esc(e.name)}</span><small>${esc(where(e))}${e.reps ? ` · ${esc(e.reps)}` : ""}</small></button>`).join("")}</div></div>` : ""}
    ${catalog.length ? `<div class="eq-filter" role="group" aria-label="Attrezzo">${["", ...EQUIPMENT].map((e) => `<button type="button" class="chip ${e ? "" : "active"}" data-eq="${esc(e)}" aria-pressed="${e ? "false" : "true"}">${esc(e || "Tutti")}</button>`).join("")}</div>` : ""}
    ${catalog.length ? `<div class="pick-group catalog" data-catalog><span class="eyebrow">Catalogo · ${catalog.length} esercizi, ognuno con il video</span>
      ${groups.map((g) => `<details class="cat-group"><summary>${esc(g === "Altro" ? "Cardio e altro" : g)}<small>${catalog.filter((c) => c.muscle === g).length}</small></summary><div class="pick-list">${catalog.filter((c) => c.muscle === g).map((c) => `<button type="button" class="pick" data-cat="${c.i}" data-q="${esc(`${c.name} ${c.muscle}`)}" data-equip="${esc(equipmentOf(c.name))}"><span>${esc(c.name)}</span><small>${esc(`${c.muscle} · ${equipmentOf(c.name)}`)}</small></button>`).join("")}</div></details>`).join("")}
      <p class="subtle" data-no-match hidden>Nessun esercizio trovato: tocca «Crea» per aggiungerlo con questo nome.</p></div>` : ""}
    ${again.length ? `<div class="pick-group"><span class="eyebrow">Un'altra volta nella giornata</span><div class="pick-list">${again.map((e) => `<button type="button" class="pick" data-again="${esc(e.id)}"><span>${esc(e.name)}</span><small>serie e storico separati</small></button>`).join("")}</div></div>` : ""}
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.eq !== undefined) {
        for (const b of $$("#modal-body [data-eq]")) b.setAttribute("aria-pressed", String(b === t)), b.classList.toggle("active", b === t);
        equipment = t.dataset.eq;
        filterPicker($("#xp-name")?.value || "", equipment);
        return false;
      }
      if (t.dataset.pick) return !onPick({ ...items.find((e) => e.id === t.dataset.pick) }, false);
      if (t.dataset.again) return !onAgain(again.find((e) => e.id === t.dataset.again));
      if (t.dataset.cat) {
        const c = CATALOG[Number(t.dataset.cat)];
        return !onPick({ id: newExerciseId(), name: c.name, muscle: c.muscle, reps: NEW_REPS, sets: Array(weeksOf(app.state)).fill(NEW_SETS), video: videoSearch(c.name) }, true);
      }
      if (t.dataset.m !== "new") return false;
      const name = $("#xp-name").value.trim();
      if (!name) return toast("Scrivi il nome dell'esercizio"), false;
      const twin = sameName(app.state, name); // D-062: stesso nome di un esercizio che hai già
      if (twin && exclude.includes(twin.id)) {
        const same = again.find((e) => e.id === twin.id);
        if (same && confirm(`${twin.name} c'è già in questa giornata.\n\nOK: aggiungilo un'altra volta, con serie e storico separati.`)) return !onAgain(same);
        return toast(`${twin.name} c'è già`), false;
      }
      if (twin && confirm(`Hai già «${twin.name}», con il suo storico.\n\nOK: usa quello (lo storico resta unito).\nAnnulla: crea un esercizio nuovo, con uno storico separato.`)) return !onPick({ ...twin }, false);
      return !onPick({ id: newExerciseId(), name, reps: NEW_REPS, sets: Array(weeksOf(app.state)).fill(NEW_SETS), video: "" }, true);
    },
  );
  $("#xp-name")?.addEventListener("input", (e) => filterPicker(e.target.value, equipment));
}

/** Filtra la finestra di scelta per nome e attrezzo: i gruppi del catalogo con risultati si aprono, gli altri spariscono. */
function filterPicker(query, equipment = "") {
  const q = query.trim();
  const narrowed = Boolean(q || equipment);
  for (const b of $$("#modal-body [data-q]")) b.hidden = (Boolean(q) && !matches({ name: b.dataset.q }, q)) || (Boolean(equipment) && b.dataset.equip !== equipment);
  for (const d of $$("#modal-body .cat-group")) {
    const shown = [...d.querySelectorAll("[data-q]")].filter((b) => !b.hidden).length;
    const any = shown > 0;
    d.querySelector("summary small").textContent = shown;
    d.hidden = !any;
    d.open = narrowed && any;
  }
  const own = $("#modal-body [data-own]");
  if (own) own.hidden = narrowed && !own.querySelector("[data-q]:not([hidden])");
  const none = $("#modal-body [data-no-match]");
  if (none) none.hidden = !narrowed || Boolean($("#modal-body [data-q]:not([hidden])"));
}
