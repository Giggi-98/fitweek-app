// Progressi: peso e girovita (registrati), medie settimanali (calcolate), storico e carichi.
import { request } from "../api.js";
import { app, persistState, recordWeight, refreshDaily, refreshWorkouts } from "../store.js";
import { lineChart } from "../chart.js";
import { heartChart, sessionPeaks, setHeartList } from "../workout/heart.js";
import { DAYSHORT, PROGRAM_WEEKS, dayLabel, scheduleOf, sessionLabel, tracks } from "../constants.js";
import { consistency, exerciseHistory, loadRecords, mondayOf, monthGrid, movingAverage, PERIOD_DAYS, periodCompare, shiftMonth, weeklyLoad } from "../stats.js";
import { openSleepLog } from "../reminders.js";
import { closeModal, dayOptions, empty, openModal, panel, stat, tabpanel, tabs, toast } from "../ui.js";
import { enqueue, flush } from "../workout/queue.js";
import { icon } from "../icons.js";
import { weeklyMuscleSets } from "../workout/calc.js";
import { openExercisePage } from "../workout/exercise.js";
import { findExercise, linkedSessions, muscleOf, planExercise } from "../workout/program.js";
import { addDays } from "../stats.js";
import { esc, fmtDate, fmtDuration, fmtNum, isoDate, num } from "../util.js";
import { fmtW, fromUnit, inputW, massUnit, toUnit, typedKg } from "../units.js";

const ui = { exercise: null, tab: "training", list: "readings", month: null };

const readings = () =>
  [...app.state.weights].filter((a) => num(a.weight) > 0).sort((a, b) => a.date.localeCompare(b.date));

function weeklyAverages() {
  const groups = new Map();
  for (const w of app.state.weights) {
    const k = mondayOf(w.date);
    groups.set(k, [...(groups.get(k) || []), num(w.weight)]);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([week, vals]) => ({ week, avg: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length }));
}

const signed = (n, digits = 1) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtNum(Math.abs(n), digits)}`;

function weightTiles(arr) {
  const avg = movingAverage(arr);
  const last = arr[arr.length - 1];
  const nowAvg = avg[avg.length - 1];
  const change = nowAvg.value - avg[0].value;
  return `<div class="tiles three">
      ${stat(`${icon("scale", "sm")}Ultima pesata`, `${fmtW(last.weight)}<small> ${massUnit()}</small>`, esc(fmtDate(last.date)))}
      ${stat(`${icon("chart-line", "sm")}Media 7 giorni`, `${fmtW(nowAvg.value)}<small> ${massUnit()}</small>`, `su ${nowAvg.n} ${nowAvg.n === 1 ? "pesata" : "pesate"}`, { calc: true })}
      ${stat(`${icon("trending-up", "sm")}Dall'inizio`, arr.length > 1 ? `${signed(toUnit(change))}<small> ${massUnit()}</small>` : "—", arr.length > 1 ? `media, dal ${esc(fmtDate(arr[0].date))}` : "serve una seconda pesata", { calc: true })}
    </div>`;
}

function weightPanel(arr) {
  if (!arr.length) return empty("Ancora nessuna pesata", "Inserisci il primo peso per vedere l'andamento.");
  const avg = movingAverage(arr);
  const withAvg = arr.length >= 3; // con una o due pesate la media coincide con i punti: non aggiunge nulla
  const last = arr[arr.length - 1];
  return `${lineChart({
      points: arr.map((a) => ({ date: a.date, value: toUnit(num(a.weight)), tip: a.note || "" })),
      overlay: withAvg ? { name: "media 7 gg", points: avg.map((p) => ({ ...p, value: toUnit(p.value) })) } : null,
      dots: withAvg ? "raw" : "series",
      unit: massUnit(),
      label: `Peso da ${fmtW(arr[0].weight)} a ${fmtW(last.weight)} ${massUnit()} in ${arr.length} pesate. Valori nella tabella accanto.`,
      legend: withAvg ? [["raw", "Pesata"], ["line", 'Media mobile 7 giorni <span class="badge-calc">calcolata</span>']] : [],
    })}
    <p class="subtle">Le oscillazioni da un giorno all'altro sono normali (acqua, sale, orario): guarda la media.</p>`;
}

// Orari serali contati dalle 18:00, così mezzanotte non spezza l'asse (23:30 < 00:30).
const EVENING = 18 * 60;
const eveningMinutes = (hhmm) => (num(hhmm.slice(0, 2)) * 60 + num(hhmm.slice(3)) - EVENING + 1440) % 1440;
const eveningClock = (v) => {
  const m = (Math.round(v) + EVENING) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const minutesText = (m) => (m < 60 ? `${m} min` : fmtDuration(m));
const STAGE_NAMES = [["deep_min", "profondo"], ["light_min", "leggero"], ["rem_min", "REM"], ["awake_min", "sveglio"]];
/** Fasi della notte registrate dall'orologio; "" se non ci sono. */
const stagesText = (n) => STAGE_NAMES.filter(([k]) => n[k] != null).map(([k, name]) => `${name} ${minutesText(n[k])}`).join(" · ");

function sleepTab() {
  const add = `<button class="btn small" data-add-sleep>${icon("plus", "sm")}Notte</button>`;
  const nights = app.sleep.items;
  if (!nights.length) return panel(`${icon("moon")}Sonno`, empty("Nessuna notte registrata", "Aggiungi quando sei andato a letto e quando ti sei svegliato: bastano orari indicativi."), add);
  const sum = app.sleep.summary;
  const values = nights.map((n) => eveningMinutes(n.bed_time));
  const lo = Math.floor(Math.min(...values) / 60) * 60;
  const hi = Math.max(lo + 120, Math.ceil(Math.max(...values) / 60) * 60);
  const ticks = [];
  for (let v = lo; v <= hi; v += hi - lo > 240 ? 120 : 60) ticks.push(v);
  const last = nights[nights.length - 1];
  const staged = [...nights].reverse().find((n) => stagesText(n));
  return `<div class="tiles three">
      ${stat(`${icon("clock", "sm")}Durata media`, esc(fmtDuration(sum.duration_avg_min)), `${sum.nights} ${sum.nights === 1 ? "notte" : "notti"}`, { calc: true })}
      ${stat(`${icon("moon", "sm")}A letto in media`, esc(sum.bedtime_avg), "ultimi 60 giorni", { calc: true })}
      ${stat(`${icon("bed-double", "sm")}Ultima notte`, esc(fmtDuration(last.duration_min)), esc(fmtDate(last.date)))}
    </div>
    <div class="split wide-left">${panel(
      `${icon("moon")}Orario in cui vai a letto`,
      nights.length > 1
        ? lineChart({
            points: nights.map((n, i) => ({ date: n.date, value: values[i], tip: [`sveglia ${n.wake_time} · ${fmtDuration(n.duration_min)}`, stagesText(n)].filter(Boolean).join(" · ") })),
            ticks, format: eveningClock, area: false, // un orario non è una quantità: niente area sotto la linea
            label: `Orario in cui sei andato a letto in ${nights.length} notti, in media alle ${sum.bedtime_avg}. Valori nell'elenco accanto.`,
          })
        : empty("Serve una seconda notte", "Il grafico compare con almeno due notti registrate."),
      add,
    )}${panel(
      `${icon("list-checks")}Ultime notti`,
      `<div class="table-scroll"><table><thead><tr><th>Risveglio</th><th>A letto</th><th>Sveglia</th><th>Durata</th></tr></thead><tbody>${[...nights].reverse().slice(0, 7).map((n) => `<tr class="clickable" role="button" tabindex="0" data-edit-sleep="${esc(n.date)}" aria-label="Modifica la notte del ${esc(fmtDate(n.date))}"><td>${esc(fmtDate(n.date))}${n.source === "health_connect" ? ` <span class="subtle" title="Dall'orologio" aria-label="dall'orologio">${icon("watch", "sm")}</span>` : ""}</td><td>${esc(n.bed_time)}</td><td>${esc(n.wake_time)}</td><td>${esc(fmtDuration(n.duration_min))}</td></tr>`).join("")}</tbody></table></div>${staged ? `<p class="subtle">Fasi della notte del ${esc(fmtDate(staged.date))}: ${esc(stagesText(staged))}.</p>` : ""}`,
    )}</div>`;
}

// ---- dati dall'orologio (Health Connect, D-040): solo letti e mostrati, nessuna soglia né obiettivo -------
/** Andamento di un valore giornaliero dell'orologio, con la media mobile da 3 giorni in su; "" con meno di 2 giorni. */
function dailyChart(rows, key, ic, title, unit) {
  if (rows.length < 2) return "";
  const withAvg = rows.length >= 3;
  // tacche intere: battito e HRV non hanno decimali
  const vals = rows.map((d) => d[key]);
  const [lo, hi] = [Math.min(...vals) - 1, Math.max(...vals) + 1];
  const step = hi - lo > 12 ? 5 : hi - lo > 6 ? 2 : 1;
  const ticks = [];
  for (let v = Math.floor(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const last = rows[rows.length - 1];
  return panel(`${icon(ic)}${title}`, lineChart({
    points: rows.map((d) => ({ date: d.date, value: d[key] })),
    overlay: withAvg ? { name: "media 7 gg", points: movingAverage(rows.map((d) => ({ date: d.date, weight: d[key] }))) } : null,
    dots: withAvg ? "raw" : "series",
    unit,
    ticks, format: (v) => String(Math.round(v)),
    label: `${title} in ${rows.length} giorni, l'ultimo ${last[key]} ${unit}.`,
    legend: withAvg ? [["raw", "Valore del giorno"], ["line", 'Media mobile 7 giorni <span class="badge-calc">calcolata</span>']] : [],
  }));
}

function heartTab() {
  const steps = app.health.filter((d) => d.steps != null);
  const resting = app.health.filter((d) => d.resting_hr != null);
  const latest = (k) => [...app.health].reverse().find((d) => d[k] != null);
  const [hrv, spo2] = [latest("hrv_ms"), latest("spo2")];
  if (!steps.length && !resting.length && !hrv && !spo2) {
    return panel(`${icon("watch")}Dall'orologio`, empty("Nessun dato dall'orologio", "Arrivano dall'app Android: Impostazioni → App Android → Dati dall'orologio."));
  }
  const today = app.today.date;
  const todaySteps = steps.find((d) => d.date === today)?.steps;
  const week = steps.filter((d) => d.date >= addDays(today, -7) && d.date < today); // oggi non è finito: non conta
  const weekAvg = week.length ? Math.round(week.reduce((a, d) => a + d.steps, 0) / week.length) : null;
  const last = resting[resting.length - 1];
  const tiles = [
    steps.length && stat(`${icon("footprints", "sm")}Passi oggi`, todaySteps == null ? "—" : esc(fmtNum(todaySteps, 0)), todaySteps == null ? "nessun dato di oggi" : "fino all'ultima lettura"),
    weekAvg != null && stat(`${icon("chart-line", "sm")}Passi in media`, esc(fmtNum(weekAvg, 0)), `${week.length} ${week.length === 1 ? "giorno" : "giorni"}, oggi escluso`, { calc: true }),
    last && stat(`${icon("heart-pulse", "sm")}Battito a riposo`, `${esc(last.resting_hr)}<small> bpm</small>`, esc(fmtDate(last.date))),
    hrv && stat(`${icon("activity", "sm")}HRV`, `${esc(hrv.hrv_ms)}<small> ms</small>`, `media del ${esc(fmtDate(hrv.date))}`),
    spo2 && stat(`${icon("droplet", "sm")}SpO2`, `${esc(spo2.spo2)}<small> %</small>`, `media del ${esc(fmtDate(spo2.date))}`),
  ].filter(Boolean);
  const hrvDays = app.health.filter((d) => d.hrv_ms != null);
  const chart = dailyChart(resting, "resting_hr", "heart-pulse", "Battito a riposo", "bpm") + dailyChart(hrvDays, "hrv_ms", "activity", "HRV", "ms");
  return `<div class="tiles ${tiles.length % 3 === 0 ? "three" : "pair"}">${tiles.join("")}</div>${chart}
    <p class="subtle">Valori letti dall'orologio tramite Health Connect.</p>`;
}

/** In rotazione (D-054) le sedute non hanno un giorno fisso: si contano per settimana del programma. */
function rotationPanel() {
  const weeks = app.today.program_weeks || PROGRAM_WEEKS;
  const done = app.sessions.filter((s) => s.status === "done" && s.week >= 1 && s.week <= weeks);
  const count = (w) => done.filter((s) => s.week === w).length;
  return `<p class="cons-head"><strong>${done.length}</strong> ${done.length === 1 ? "seduta fatta" : "sedute fatte"} in rotazione</p>
    <div class="table-scroll"><table class="cons"><thead><tr><th scope="col"><span class="sr-only">Sedute</span></th>${Array.from({ length: weeks }, (_, i) => `<th scope="col" class="${i + 1 === app.today.program_week ? "current" : ""}">W${i + 1}</th>`).join("")}</tr></thead>
    <tbody><tr><th scope="row">Sedute</th>${Array.from({ length: weeks }, (_, i) => `<td class="${count(i + 1) ? "done" : ""}${i + 1 === app.today.program_week ? " current" : ""}">${count(i + 1) || ""}</td>`).join("")}</tr></tbody></table></div>
    <p class="subtle">Ogni seduta propone la giornata dopo l'ultima fatta, in qualunque giorno.</p>`;
}

function consistencyPanel() {
  if (app.state.rotation) return rotationPanel();
  const weeks = app.today.program_weeks || PROGRAM_WEEKS;
  const schedule = scheduleOf(app.state);
  const c = consistency(app.sessions, app.state.profile.startDate, app.today.date, weeks, schedule);
  const LABEL = { done: "fatta", missed: "non fatta", today: "oggi", upcoming: "in programma" };
  const cell = (x) =>
    `<td class="${x.state}${x.week === app.today.program_week ? " current" : ""}" aria-label="Settimana ${x.week}, giorno ${esc(x.routine)}: ${LABEL[x.state]}" title="${esc(fmtDate(x.date))} · ${LABEL[x.state]}">${x.state === "done" ? icon("check", "sm") : ""}</td>`;
  const rows = [...new Set(c.cells.map((x) => x.weekday))];
  return `<p class="cons-head"><strong>${c.done}</strong> ${c.done === 1 ? "seduta fatta" : "sedute fatte"} su ${c.due} in programma finora</p>
    <div class="table-scroll"><table class="cons"><thead><tr><th scope="col"><span class="sr-only">Giorno</span></th>${Array.from({ length: weeks }, (_, i) => `<th scope="col" class="${i + 1 === app.today.program_week ? "current" : ""}">W${i + 1}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((d) => `<tr><th scope="row">${esc(schedule[d])}<small>${DAYSHORT[d]}</small></th>${c.cells.filter((x) => x.weekday === d).map(cell).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="subtle">Una seduta recuperata in un altro giorno vale per la sua settimana. Conta la continuità nel tempo, non la settimana perfetta.</p>`;
}

function weightTab() {
  const arr = readings();
  const weigh = [...app.state.weights].sort((a, b) => b.date.localeCompare(a.date));
  const weekly = weeklyAverages();
  return `${arr.length ? weightTiles(arr) : ""}
  <div class="split wide-left">${panel(`${icon("scale")}Andamento del peso`, weightPanel(arr), "", "chart-panel")}
  ${panel(
    `${icon("pencil")}Pesate`,
    `${tabs([["readings", "Misurazioni", null, weigh.length], ["weekly", "Medie settimanali"]], ui.list, "Elenco", "list", "progress-list-panel")}
    ${tabpanel("progress-list-panel", "Elenco", ui.list, ui.list === "weekly"
      ? weekly.length
        ? `<div class="table-scroll"><table><thead><tr><th>Settimana dal</th><th>Media <span class="badge-calc">calc.</span></th><th>Pesate</th></tr></thead><tbody>${weekly.slice(0, 8).map((w) => `<tr><td>${esc(fmtDate(w.week))}</td><td>${fmtW(w.avg)} ${massUnit()}</td><td>${w.n}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Nessuna media", "Servono alcune pesate.")
      : weigh.length
        ? `<div class="table-scroll"><table><thead><tr><th>Data</th><th>Peso</th><th>Vita</th><th></th></tr></thead><tbody>${weigh.slice(0, 7).map((a) => `<tr class="clickable" role="button" tabindex="0" data-edit-weight="${esc(a.id)}" aria-label="Modifica pesata del ${esc(fmtDate(a.date))}"><td>${esc(fmtDate(a.date))}${a.source === "health_connect" ? ` <span class="subtle" title="Dalla bilancia" aria-label="dalla bilancia">${icon("watch", "sm")}</span>` : ""}</td><td>${fmtW(a.weight)} ${massUnit()}</td><td>${a.waist ? fmtNum(a.waist) + " cm" : "—"}</td><td class="cell-action"><button type="button" class="icon-btn" data-del-weight="${esc(a.id)}" aria-label="Elimina misurazione">${icon("trash-2", "sm")}</button></td></tr>`).join("")}</tbody></table></div>${weigh.length > 7 ? `<p class="subtle">Ultime 7 di ${weigh.length} misurazioni.</p>` : ""}`
        : empty("Ancora nessuna pesata", "Registra la prima qui sotto."))}
    <details class="free"><summary>${icon("plus", "sm")}Registra peso e girovita</summary><form id="weight-form" class="stack"><div class="form-grid"><div class="field"><label for="w-date">Giorno</label><select id="w-date" name="date">${dayOptions()}</select></div><div class="field"><label for="w-kg">Peso (${massUnit()})</label><input id="w-kg" type="number" name="weight" min="${Math.floor(toUnit(20))}" max="${Math.ceil(toUnit(500))}" step="0.1" required inputmode="decimal" placeholder="es. ${massUnit() === "lb" ? "197,1" : "89,4"}"></div><div class="field"><label for="w-waist">Girovita (cm) · facoltativo</label><input id="w-waist" type="number" name="waist" min="20" max="250" step="0.1" inputmode="decimal"></div><div class="field"><label for="w-note">Nota · facoltativa</label><input id="w-note" name="note" maxlength="500" placeholder="es. mattina a digiuno"></div></div><button class="btn primary" type="submit">${icon("scale", "sm")}Registra misurazione</button></form></details>`,
  )}</div>`;
}

const nameOf = (id) => findExercise(app.state, id)?.name || planExercise(app.sessions, id)?.name;

/** Serie di lavoro di questa settimana per gruppo muscolare (gruppo scelto nell'editor o predefinito). */
function musclePanel() {
  const monday = mondayOf(app.today.date);
  const rows = weeklyMuscleSets(app.sessions, monday, addDays(monday, 6), (id) => muscleOf(findExercise(app.state, id)));
  if (!rows.length) return empty("Nessuna serie questa settimana", "Compare dopo la prima seduta della settimana.");
  const max = rows[0].sets;
  return `<div class="hbars">${rows.map((x) => `<div class="hbar"><span>${esc(x.muscle)}</span><div class="bar" role="img" aria-label="${x.sets} serie"><div data-pct-w="${Math.round((x.sets / max) * 100)}"></div></div><strong>${x.sets}</strong></div>`).join("")}</div>
    <p class="subtle">Serie di lavoro fatte, senza riscaldamento. Il gruppo di ogni esercizio si cambia in Programma.</p>`;
}

/** Calendario del mese (piano §7.6): i giorni con una seduta conclusa la aprono, per vederla o correggerla. */
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
function sessionCalendar() {
  const ym = ui.month || app.today.date.slice(0, 7);
  const weeks = monthGrid(ym, app.sessions);
  const count = weeks.flat().filter((c) => c?.sessions.length).length;
  const cell = (c) => {
    if (!c) return "<td></td>";
    const day = Number(c.date.slice(8));
    const s = c.sessions[0];
    const today = c.date === app.today.date ? " today" : "";
    return s
      ? `<td class="done${today}"><button type="button" data-edit-session="${esc(s.id)}" aria-label="${esc(fmtDate(c.date))}: ${esc(sessionLabel(app.state, s))}${c.sessions.length > 1 ? `, ${c.sessions.length} sedute` : ""}">${day}</button></td>`
      : `<td class="${today.trim()}">${day}</td>`;
  };
  return `<div class="cal-head"><button type="button" class="icon-btn" data-cal-month="-1" aria-label="Mese precedente"><span class="flip">${icon("chevron-right", "sm")}</span></button><strong>${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}</strong><span class="subtle">${count} ${count === 1 ? "giorno" : "giorni"} di allenamento</span><button type="button" class="icon-btn" data-cal-month="1" aria-label="Mese successivo" ${ym >= app.today.date.slice(0, 7) ? "disabled" : ""}>${icon("chevron-right", "sm")}</button></div>
    <table class="cal"><thead><tr>${["L", "M", "M", "G", "V", "S", "D"].map((d) => `<th scope="col">${d}</th>`).join("")}</tr></thead>
    <tbody>${weeks.map((w) => `<tr>${w.map(cell).join("")}</tr>`).join("")}</tbody></table>`;
}

function historyPanel() {
  const sessions = app.sessions.filter((s) => s.status === "done");
  return panel(
    "Storico allenamenti",
    sessions.length
      ? sessionCalendar() + sessions
          .map((s) => {
            const done = s.sets.filter((x) => x.completed);
            const peaks = sessionPeaks(s);
            return `<div class="entry"><div><div class="entry-title">${esc(fmtDate(s.date))} · ${esc(sessionLabel(app.state, s))} · W${esc(s.week)}</div><div class="entry-sub">${done.length} serie${s.duration_min ? ` · ${esc(Math.round(s.duration_min))} min` : ""}${s.cardio_min ? " · cardio fatto" : ""}${s.heart ? ` · battito medio ${esc(s.heart.avg_bpm)}, max ${esc(s.heart.max_bpm)} bpm` : ""}${s.notes ? " · " + esc(s.notes) : ""}</div><details><summary>Dettaglio</summary><div class="subtle">${done.map((x) => `${esc(nameOf(x.exercise_id) || x.exercise_id)} #${x.set_index}: ${x.kg == null ? "—" : `${esc(fmtW(x.kg))} ${massUnit()}`} × ${esc(x.reps)}${x.rir == null ? "" : ` · RIR ${x.rir === 4 ? "4+" : esc(x.rir)}`}${peaks.has(`${x.exercise_id}:${x.set_index}`) ? ` · picco ${esc(peaks.get(`${x.exercise_id}:${x.set_index}`))} bpm` : ""}`).join("<br>")}</div>${heartChart(s, nameOf)}${setHeartList(s, nameOf)}</details></div><div class="row-actions"><button type="button" class="icon-btn" data-edit-session="${esc(s.id)}" aria-label="Modifica seduta">${icon("pencil", "sm")}</button><button type="button" class="icon-btn" data-del-session="${esc(s.id)}" aria-label="Elimina seduta">${icon("trash-2", "sm")}</button></div></div>`;
          })
          .join("")
      : empty("Nessun allenamento registrato", "Inizia dalla schermata Palestra."),
  );
}

// ---- Allenamento: numeri delle ultime settimane, volume, record, andamento per esercizio (incarico 02) ----------
/** Volume in kg (o lb) leggibile: sopra mille in migliaia, con l'unità scelta. */
const fmtVolume = (kg) => {
  const v = toUnit(kg);
  return v >= 1000 ? `${fmtNum(v / 1000, 1)}${massUnit() === "kg" ? " t" : "k lb"}` : `${fmtNum(v, 0)} ${massUnit()}`;
};

/** Variazione rispetto al periodo prima: freccia e scarto; senza un periodo prima solo "—". */
function delta(now, before, fmt = (n) => fmtNum(n, 0)) {
  if (before == null || now == null) return `<span class="delta flat">—</span>`;
  const d = now - before;
  if (!d) return `<span class="delta flat">uguale</span>`;
  return `<span class="delta ${d > 0 ? "up" : "down"}">${icon(d > 0 ? "arrow-up" : "arrow-down", "sm")}${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}</span>`;
}

function kpis() {
  const { current: c, previous: p } = periodCompare(app.sessions, app.today.date);
  if (!c && !p) return "";
  const minutes = (m) => (m == null ? "—" : m >= 60 ? `${Math.floor(m / 60)}<small> h </small>${Math.round(m % 60)}<small> min</small>` : `${Math.round(m)}<small> min</small>`);
  const tile = (label, value, d) => `<div class="kpi"><span class="kpi-label">${label}</span><strong class="kpi-value num">${value}</strong>${d}</div>`;
  return `<section class="kpis" aria-labelledby="kpi-title">
    <h2 id="kpi-title" class="sec-title">Ultime ${PERIOD_DAYS / 7} settimane <small>rispetto alle ${PERIOD_DAYS / 7} prima</small></h2>
    <div class="kpi-grid">
      ${tile("Sedute", c ? c.sessions : 0, delta(c?.sessions ?? 0, p?.sessions))}
      ${tile("Serie di lavoro", c ? c.sets : 0, delta(c?.sets ?? 0, p?.sets))}
      ${tile("Volume", c ? fmtVolume(c.volume).replace(/ (t|kg|lb|k lb)$/, "<small> $1</small>") : "—", delta(c?.volume, p?.volume, fmtVolume))}
      ${tile("Tempo", minutes(c?.minutes), delta(c?.minutes, p?.minutes, (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`)))}
    </div>
  </section>`;
}

/** Barre del volume per settimana: la settimana in corso in evidenza, valore scritto solo su quella e sul massimo. */
function volumePanel() {
  const weeks = weeklyLoad(app.sessions, app.today.date, 12);
  if (!weeks.length) return "";
  const max = Math.max(...weeks.map((w) => w.volume), 1);
  const top = weeks.reduce((a, b) => (b.volume > a.volume ? b : a));
  const now = mondayOf(app.today.date);
  const short = (iso) => `${Number(iso.slice(8))}/${Number(iso.slice(5, 7))}`;
  const bar = (w, i) => {
    const label = `Settimana dal ${fmtDate(w.monday)}: ${w.sessions} ${w.sessions === 1 ? "seduta" : "sedute"}, ${w.sets} serie, volume ${fmtVolume(w.volume)}`;
    const show = w.monday === now || w === top;
    return `<li class="vcol ${w.monday === now ? "now" : ""}" tabindex="0" aria-label="${esc(label)}">
      <span class="vval ${show ? "" : "hover-only"}">${esc(fmtVolume(w.volume))}</span>
      <span class="vtrack"><i data-pct-h="${Math.max(w.volume ? 3 : 0, Math.round((w.volume / max) * 100))}"></i></span>
      <span class="vday ${i % 2 && weeks.length > 6 && w.monday !== now ? "minor" : ""}">${esc(short(w.monday))}</span>
    </li>`;
  };
  const total = weeks.reduce((v, w) => v + w.volume, 0);
  return panel(`Volume per settimana`,
    `<p class="chart-sub">${weeks.length} ${weeks.length === 1 ? "settimana" : "settimane"} · ${esc(fmtVolume(total))} in tutto</p>
    <ol class="vbars" aria-label="Volume per settimana">${weeks.map(bar).join("")}</ol>
    <p class="subtle">${massUnit()} × ripetizioni delle serie di lavoro con carico. Tocca una barra per il valore.</p>`);
}

/** Esercizi con dati, per la scelta e per i record. */
function exercisesWithData() {
  const linked = linkedSessions(app.state, app.sessions);
  const all = [...Object.entries(app.state.routines).flatMap(([routine, exs]) => exs.map((ex) => ({ ...ex, routine }))), ...(app.state.exerciseArchive || []).map((ex) => ({ ...ex, routine: "" }))];
  const seen = new Set();
  return all.filter((ex) => !seen.has(ex.id) && seen.add(ex.id)).map((ex) => ({ ex, hist: exerciseHistory(linked, ex.id) })).filter((x) => x.hist.length);
}

const RECORDS_DAYS = 28;
function recordsPanel() {
  const since = addDays(app.today.date, -RECORDS_DAYS);
  const recs = exercisesWithData()
    .flatMap(({ ex, hist }) => loadRecords(hist).map((r) => ({ ...r, ex })))
    .filter((r) => r.date > since)
    .sort((a, b) => b.date.localeCompare(a.date));
  const body = recs.length
    ? `<ul class="records">${recs.slice(0, 6).map((r) => `<li><button type="button" class="record" data-ex-page="${esc(r.ex.id)}">
        <span class="record-ic">${icon("trophy", "sm")}</span>
        <span class="record-main"><strong>${esc(r.ex.name)}</strong><small>${esc(fmtDate(r.date))} · ${esc(fmtW(r.kg))} ${massUnit()} × ${esc(r.reps ?? "—")}</small></span>
        <span class="record-gain num">+${esc(fmtW(r.gain))} ${massUnit()}</span></button></li>`).join("")}</ul>${recs.length > 6 ? `<p class="subtle">E altri ${recs.length - 6}.</p>` : ""}`
    : `<p class="subtle">Nessun nuovo massimo di carico nelle ultime ${RECORDS_DAYS / 7} settimane.</p>`;
  return panel(`Record recenti`, `${body}<p class="subtle">Serie più pesante di una seduta oltre tutte quelle prima.</p>`);
}

function exerciseTrend() {
  const list = exercisesWithData();
  if (!list.length) return panel("Andamento per esercizio", empty("Nessun carico registrato", "Il grafico compare dopo la prima seduta conclusa."));
  const { ex, hist } = list.find((x) => x.ex.id === ui.exercise) || list[0];
  const best = hist.reduce((a, b) => (b.kg > a.kg ? b : a));
  const last = hist[hist.length - 1];
  const options = [...Object.keys(app.state.routines), ""].map((r) => {
    const items = list.filter((x) => x.ex.routine === r);
    return items.length ? `<optgroup label="${r ? esc(dayLabel(app.state, r)) : "Non più in scheda"}">${items.map((x) => `<option value="${esc(x.ex.id)}" ${x.ex.id === ex.id ? "selected" : ""}>${esc(x.ex.name)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  const change = hist.length > 1 ? last.kg - hist[0].kg : null;
  return panel("Andamento per esercizio",
    `<div class="trend-pick"><label class="sr-only" for="ex-pick">Esercizio</label><select id="ex-pick" data-ex-pick>${options}</select><button type="button" class="btn small ghost" data-ex-page="${esc(ex.id)}">Storia</button></div>
    <div class="trend-facts">
      <div><span>Ultima</span><strong class="num">${fmtW(last.kg)}<small> ${massUnit()} × ${esc(last.reps ?? "—")}</small></strong></div>
      <div><span>Massimo</span><strong class="num">${fmtW(best.kg)}<small> ${massUnit()}</small></strong></div>
      <div><span>Dalla prima</span><strong class="num ${change > 0 ? "up" : ""}">${change == null ? "—" : `${signed(toUnit(change))}<small> ${massUnit()}</small>`}</strong></div>
    </div>
    ${hist.length > 1
      ? lineChart({
          points: hist.map((h) => ({ date: h.date, value: toUnit(h.kg), tip: `× ${h.reps ?? "—"} rip. · ${h.sets} serie` })),
          unit: massUnit(),
          label: `${ex.name}: serie più pesante per seduta, da ${fmtW(hist[0].kg)} a ${fmtW(last.kg)} ${massUnit()} in ${hist.length} sedute.`,
        })
      : '<p class="subtle">La linea compare dalla seconda seduta.</p>'}
    <p class="subtle">Serie più pesante di ogni seduta (${hist.length} ${hist.length === 1 ? "seduta" : "sedute"}).</p>`);
}

const trainingTab = () =>
  `${kpis()}
  <div class="pgrid">
    <div class="pcol">${volumePanel()}${exerciseTrend()}</div>
    <div class="pcol">${recordsPanel()}${panel("Serie per gruppo · questa settimana", musclePanel())}${panel("Costanza", consistencyPanel())}</div>
  </div>
  ${historyPanel()}`;

// Schede di ciò che l'utente segue (D-052); l'allenamento c'è sempre.
const TABS = [["training", "Allenamento", "dumbbell", null], ["weight", "Peso", "scale", "weight"], ["sleep", "Sonno", "moon", "sleep"], ["heart", "Orologio", "watch", "watch"]];

export function render() {
  const shown = TABS.filter(([, , , f]) => !f || tracks(app.state.features, f)).map(([k, l, i]) => [k, l, i]);
  if (!shown.some(([k]) => k === ui.tab)) ui.tab = shown[0][0];
  const body = ui.tab === "training" ? trainingTab() : ui.tab === "sleep" ? sleepTab() : ui.tab === "heart" ? heartTab() : weightTab();
  return `${tabs(shown, ui.tab, "Progressi", "tab", "progress-panel")}${tabpanel("progress-panel", "Progressi", ui.tab, body)}`;
}

// ---- modifica successiva -------------------------------------------------------------------
const parse = (v) => (String(v ?? "").trim() === "" ? null : num(String(v).replace(",", "."), null));

function editWeight(w) {
  openModal(
    `<div class="modal-ic">${icon("scale")}</div><h2 id="modal-title">Modifica pesata</h2>
    <div class="form-grid">
      <div class="field"><label for="ew-date">Giorno</label><select id="ew-date">${dayOptions(w.date, 60)}</select></div>
      <div class="field"><label for="ew-kg">Peso (${massUnit()})</label><input id="ew-kg" inputmode="decimal" value="${esc(inputW(w.weight))}"></div>
      <div class="field"><label for="ew-waist">Girovita (cm)</label><input id="ew-waist" inputmode="decimal" value="${esc(w.waist == null ? "" : String(w.waist).replace(".", ","))}"></div>
      <div class="field"><label for="ew-note">Nota</label><input id="ew-note" maxlength="500" value="${esc(w.note || "")}"></div>
    </div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}Salva</button>
    <div class="modal-secondary"><button type="button" data-m="delete">Elimina</button><button type="button" data-m="close">Annulla</button></div>`,
    async (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "delete") {
        if (!confirm("Eliminare questa pesata?")) return false;
        app.state.weights = app.state.weights.filter((x) => x.id !== w.id);
      } else if (t.dataset.m === "save") {
        const kg = typedKg(parse(document.getElementById("ew-kg").value), w.weight);
        if (!kg || kg < 20 || kg > 500) return toast("Peso non valido"), false;
        Object.assign(w, {
          date: document.getElementById("ew-date").value, weight: kg,
          waist: parse(document.getElementById("ew-waist").value), note: document.getElementById("ew-note").value,
        });
      } else return false;
      if (await persistState()) toast("Pesata aggiornata");
      refreshDaily().then(() => app.render()).catch(() => {});
      app.render();
      return true;
    },
  );
}

export function editSession(s) {
  const sets = [...s.sets].sort((a, b) => a.exercise_id.localeCompare(b.exercise_id) || a.set_index - b.set_index);
  const volume = () =>
    [...document.querySelectorAll(".es-row:not(.removed)")].reduce((v, r) => {
      const kg = parse(r.querySelector("[name=kg]").value);
      const reps = parse(r.querySelector("[name=reps]").value);
      return v + (kg != null && reps != null ? kg * reps : 0);
    }, 0);
  openModal(
    `<div class="modal-ic">${icon("dumbbell")}</div><h2 id="modal-title">${esc(sessionLabel(app.state, s))} · W${esc(s.week)}</h2>
    <div class="form-grid">
      <div class="field"><label for="es-date">Giorno</label><select id="es-date">${dayOptions(s.date, 60)}</select></div>
      <div class="field"><label for="es-dur">Durata (min)</label><input id="es-dur" inputmode="numeric" value="${esc(s.duration_min == null ? "" : Math.round(s.duration_min))}"></div>
    </div>
    <div class="es-list">${sets.map((x) => `<div class="es-row" data-ex="${esc(x.exercise_id)}" data-idx="${x.set_index}" data-rir="${x.rir ?? ""}" data-kind="${esc(x.kind || "normal")}">
      <span class="es-name">${esc(nameOf(x.exercise_id) || x.exercise_id)} <small>#${x.set_index}</small></span>
      <input name="kg" inputmode="decimal" aria-label="${massUnit()}" value="${esc(inputW(x.kg))}" data-kg="${esc(x.kg ?? "")}"><span class="es-x">${massUnit()} ×</span>
      <input name="reps" inputmode="numeric" aria-label="ripetizioni" value="${esc(x.reps ?? "")}">
      <button type="button" class="icon-btn" data-m="remove" aria-label="Togli serie">${icon("x", "sm")}</button>
    </div>`).join("") || '<p class="subtle">Nessuna serie registrata.</p>'}</div>
    <div class="tray-total"><span>Volume</span><strong id="es-vol">${fmtNum(volume() || toUnit(s.sets.reduce((v, x) => v + (x.kg ?? 0) * (x.reps ?? 0), 0)), 0)} ${massUnit()}</strong><small>calcolato · Σ ${massUnit()} × ripetizioni</small></div>
    <div class="field"><label for="es-notes">Note</label><textarea id="es-notes" rows="2" maxlength="5000">${esc(s.notes || "")}</textarea></div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}Salva modifiche</button>
    <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
    async (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "remove") {
        const row = t.closest(".es-row");
        row.classList.toggle("removed");
        document.getElementById("es-vol").textContent = `${fmtNum(volume(), 0)} ${massUnit()}`;
        return false;
      }
      if (t.dataset.m !== "save") return false;
      const base = `/api/v1/workout-sessions/${encodeURIComponent(s.id)}`;
      for (const row of document.querySelectorAll(".es-row")) {
        const path = `${base}/sets/${encodeURIComponent(row.dataset.ex)}/${row.dataset.idx}`;
        if (row.classList.contains("removed")) enqueue("DELETE", path, undefined, `set:${row.dataset.ex}:${row.dataset.idx}:${s.id}`);
        else {
          const reps = parse(row.querySelector("[name=reps]").value);
          if (reps == null) return toast("Ogni serie ha bisogno delle ripetizioni"), false;
          const kgIn = row.querySelector("[name=kg]");
          enqueue("PUT", path, { kg: typedKg(parse(kgIn.value), kgIn.dataset.kg === "" ? null : Number(kgIn.dataset.kg)), reps, rir: parse(row.dataset.rir), completed: true, kind: row.dataset.kind }, `set:${row.dataset.ex}:${row.dataset.idx}:${s.id}`);
        }
      }
      const dur = parse(document.getElementById("es-dur").value);
      enqueue("PATCH", base, { date: document.getElementById("es-date").value, notes: document.getElementById("es-notes").value.slice(0, 5000), ...(dur != null ? { duration_min: dur } : {}) }, `patch:edit:${s.id}`);
      await flush();
      try {
        await Promise.all([refreshWorkouts(), refreshDaily()]);
      } catch {
        /* offline: verrà inviato più tardi */
      }
      toast("Seduta aggiornata");
      app.render();
      return true;
    },
  );
  // ricalcolo dal vivo del volume mentre si scrive
  document.querySelector(".es-list")?.addEventListener("input", () => {
    document.getElementById("es-vol").textContent = `${fmtNum(volume(), 0)} ${massUnit()}`;
  });
}

export async function onClick(t) {
  if (t.dataset.exPage) return openExercisePage(t.dataset.exPage), false;
  if (t.dataset.tab) return (ui.tab = t.dataset.tab), true;
  if (t.dataset.list) return (ui.list = t.dataset.list), true;
  if (t.matches("[data-add-sleep]")) return openSleepLog({ date: app.today.date }), false;
  if (t.dataset.editSleep) return openSleepLog({ date: t.dataset.editSleep }), false;
  if (t.dataset.editWeight) {
    const w = app.state.weights.find((x) => x.id === t.dataset.editWeight);
    if (w) editWeight(w);
    return false;
  }
  if (t.dataset.calMonth) return (ui.month = shiftMonth(ui.month || app.today.date.slice(0, 7), num(t.dataset.calMonth))), true;
  if (t.dataset.editSession) {
    const s = app.sessions.find((x) => x.id === t.dataset.editSession);
    if (s) editSession(s);
    return false;
  }
  if (t.dataset.delWeight) {
    if (!confirm("Eliminare questa misurazione?")) return false;
    closeModal();
    app.state.weights = app.state.weights.filter((w) => w.id !== t.dataset.delWeight);
    persistState();
    return true;
  }
  if (t.dataset.delSession) {
    if (!confirm("Eliminare questa seduta dallo storico?")) return false;
    try {
      await request(`/api/v1/workout-sessions/${encodeURIComponent(t.dataset.delSession)}`, { method: "DELETE" });
      await refreshWorkouts();
      toast("Seduta eliminata");
    } catch (e) {
      toast("Eliminazione non riuscita: " + e.message);
    }
    return true;
  }
  return false;
}

export function onChange(t) {
  if (!t.matches("[data-ex-pick]")) return false;
  ui.exercise = t.value;
  return true;
}

export async function onSubmit(form, data) {
  if (form.id !== "weight-form") return false;
  const weight = fromUnit(num(String(data.weight).replace(",", ".")));
  if (weight <= 0) {
    toast("Inserisci un peso valido");
    return false;
  }
  const updated = recordWeight({ date: data.date || isoDate(), weight, waist: data.waist ? num(data.waist) : null, note: data.note || "" });
  if (await persistState()) toast(updated ? "Pesata di quel giorno aggiornata" : "Misurazione salvata");
  return true;
}
