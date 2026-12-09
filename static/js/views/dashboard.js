// Oggi: cosa fare adesso (allenamento + linea del tempo live) e come sta andando la settimana.
import { DAYS, DAYSHORT, dayLabel, nextInRotation, routineInfo, scheduleOf, tracks } from "../constants.js";
import { icon } from "../icons.js";
import { ring } from "../motion.js";
import { openReminder, openSleepLog, openWeighIn } from "../reminders.js";
import { app } from "../store.js";
import { modalOpen, tabId, tabs } from "../ui.js";
import { clock, countdown, gapFor, nextEvent, nowAction, positionNow, toMinutes } from "../timeline.js";
import { esc, fmtDate, fmtDuration, isoDate, num } from "../util.js";
import { todayStatus } from "./training.js";
import { fmtW, massUnit, toUnit } from "../units.js";

const KIND_ICON = { workout: "dumbbell", weigh_in: "scale", sleep: "moon", custom: "bell" };
const ui = { tab: "day" }; // solo su telefono: su schermo largo giornata e settimana stanno affiancate
const CTA = { start_workout: "Inizia", log_weight: "Pesa", none: "Fatto" };
// Una voce già chiusa si riapre nel suo editor: pesata, e la seduta in Progressi.
const editable = (i) => i.action === "log_weight" || i.action === "start_workout";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Buonanotte" : h < 13 ? "Buongiorno" : h < 18 ? "Buon pomeriggio" : "Buonasera";
}

function nextGym() {
  if (app.state.rotation) return dayLabel(app.state, nextInRotation(Object.keys(app.state.routines), app.sessions));
  const idx = (new Date().getDay() + 6) % 7;
  const schedule = scheduleOf(app.state);
  for (let k = 1; k <= 7; k++) {
    const d = (idx + k) % 7;
    if (schedule[d]) return `${DAYS[d].toLowerCase()} · ${dayLabel(app.state, schedule[d])}`;
  }
  return "—";
}

/** Orario della palestra dal promemoria di oggi (modificabile in Impostazioni), non scritto a mano. */
const gymTime = () => app.agenda.find((i) => i.action === "start_workout")?.time || "";

function hero() {
  const st = todayStatus();
  const w = app.weekly?.totals;
  const r = st.routine;
  if (st.kind === "active" || st.kind === "planned") {
    const done = st.kind === "active" ? st.done : 0;
    const planned = st.planned || plannedFor(r, st.week);
    return `<section class="today-hero">
      <div class="today-top">
        ${ring(planned ? done / planned : 0, { size: 92, label: `<span data-count="${done}">${done}</span>`, sub: `di ${planned} serie` })}
        <div class="today-text">
          <span class="eyebrow">${st.kind === "active" ? "Allenamento in corso" : `Oggi palestra${gymTime() ? ` · ${esc(gymTime())}` : ""}`}</span>
          <h2>${esc(dayLabel(app.state, r))} · W${esc(st.week)}</h2>
          <p>${esc(routineInfo(app.state, r)?.focus || "")}</p>
        </div>
      </div>
      <a class="btn primary xl today-cta ${st.kind === "planned" ? "glow" : ""}" href="#training">${icon(st.kind === "active" ? "arrow-right" : "play")}${st.kind === "active" ? "Riprendi l'allenamento" : "Inizia l'allenamento"}</a>
    </section>`;
  }
  const doneWeek = w?.workouts_done ?? 0;
  const plannedWeek = w?.workouts_planned ?? 3;
  return `<section class="today-hero ${st.kind === "done" ? "done" : ""}">
    <div class="today-top">
      ${ring(plannedWeek ? doneWeek / plannedWeek : 0, { size: 92, label: `<span data-count="${doneWeek}">${doneWeek}</span>`, sub: `di ${plannedWeek}` })}
      <div class="today-text">
        <span class="eyebrow">${greeting()} · questa settimana</span>
        <h2>${st.kind === "done" ? `${esc(dayLabel(app.state, r))}: fatto ${icon("circle-check", "sm")}` : "Giorno di riposo"}</h2>
        <p>${st.kind === "done" ? "Ottimo lavoro. Recupera bene stanotte." : `Prossimo: ${esc(nextGym())}`}</p>
      </div>
    </div>
  </section>`;
}

function plannedFor(routine, week) {
  return (app.state.routines[routine] || []).reduce((n, ex) => n + num(ex.sets[Math.min(week, ex.sets.length) - 1]), 0);
}

// ---- riquadri di oggi: sonno e peso ----------------------------------------------------------
function tiles() {
  const sorted = [...app.state.weights].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted[sorted.length - 1];
  const prev = sorted.slice(-8, -1);
  const avgPrev = prev.length ? prev.reduce((s, x) => s + num(x.weight), 0) / prev.length : null;
  const delta = last && avgPrev ? last.weight - avgPrev : null;
  const night = app.sleep.items.find((n) => n.date === app.today.date);
  const sleepOn = tracks(app.state.features, "sleep"), weightOn = tracks(app.state.features, "weight");
  if (!sleepOn && !weightOn) return "";
  return `<div class="tiles dash-stats">${sleepOn ? `
    <button type="button" class="metric tile" data-sleep aria-label="${night ? "Modifica il sonno di stanotte" : "Registra il sonno di stanotte"}">
      <div class="metric-label">${icon("moon", "sm")}Sonno</div>
      <div class="metric-value">${night ? esc(fmtDuration(night.duration_min)) : "—"}</div>
      <div class="metric-sub">${night ? `${esc(night.bed_time)} → ${esc(night.wake_time)}${night.deep_min != null ? ` · profondo ${esc(fmtDuration(night.deep_min))}` : ""}${night.source === "health_connect" ? " · dall'orologio" : ""}` : "tocca per registrare stanotte"}</div>
    </button>` : ""}${weightOn ? `
    <button type="button" class="metric tile" data-weigh aria-label="Registra il peso">
      <div class="metric-label">${icon("scale", "sm")}Peso</div>
      <div class="metric-value">${last ? `<span data-count="${toUnit(last.weight)}" data-decimals="1">${fmtW(last.weight)}</span><small> ${massUnit()}</small>` : "—"}</div>
      <div class="metric-sub">${delta == null ? (last ? esc(fmtDate(last.date)) : "tocca per la prima pesata") : `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${fmtW(Math.abs(delta))} sulla media precedente`}</div>
    </button>` : ""}
  </div>`;
}

// ---- adesso: una sola azione, la più rilevante per l'ora e la routine ---------------------------
const minutesNow = () => new Date().getHours() * 60 + new Date().getMinutes();
/** Agenda di oggi con l'orario mostrato (quello posticipato, se "Più tardi"), in ordine. */
const agendaRows = () =>
  app.agenda
    .map((i) => ({ ...i, shown: i.state === "snoozed" ? clock(new Date(i.due_at)) : i.time }))
    .sort((a, b) => a.shown.localeCompare(b.shown));

function currentAction() {
  const st = todayStatus();
  if (st.kind === "active") return null; // c'è già "Riprendi l'allenamento"
  const a = nowAction(agendaRows().map((i) => ({ ...i, time: i.shown })), minutesNow());
  // L'allenamento di oggi ha già il suo pulsante grande: non lo si ripete.
  return a && !(a.item.action === "start_workout" && st.kind === "planned") ? a : null;
}
const actionKey = (a) => (a ? `${a.item.id}:${a.due}` : "");

function nowCard() {
  const a = currentAction();
  shownAction = actionKey(a);
  if (!a) return "";
  const i = a.item;
  const ic = KIND_ICON[i.kind] || "bell";
  const when = countdown(a.due ? -a.minutes : a.minutes);
  return `<button type="button" class="now-card ${a.due ? "due" : ""}" data-agenda="${esc(i.id)}">
    <span class="now-ic">${icon(ic)}</span>
    <span class="now-text"><span class="eyebrow">${a.due ? (a.minutes ? `Da registrare · ${esc(when)}` : "Adesso") : esc(when)}</span><strong>${esc(i.title)}</strong></span>
    <span class="tl-cta">${CTA[i.action] || "Apri"}</span>
  </button>`;
}
// Col passare dei minuti l'azione giusta cambia: la pagina si ridisegna solo quando cambia davvero.
let shownAction = "";
setInterval(() => {
  if (app.view === "dashboard" && app.state && !modalOpen() && actionKey(currentAction()) !== shownAction) app.render();
}, 30_000);

// ---- linea del tempo ------------------------------------------------------------------------
function timeline() {
  if (!app.agenda.length) return '<p class="subtle">Nessun promemoria per oggi. Aggiungili da Impostazioni → Promemoria.</p>';
  const nowMin = minutesNow();
  const rows = agendaRows();
  const next = nextEvent(rows.map((i) => ({ ...i, time: i.shown })), nowMin);
  const items = rows.map((i, k) => {
    const open = i.state === "pending" || i.state === "snoozed";
    const overdue = i.due && i.state === "pending";
    const isNext = next && i.id === next.id;
    const ic = i.state === "done" ? "check" : KIND_ICON[i.kind] || "bell";
    const sub = i.detail ? esc(i.detail) : overdue ? "Da registrare" : i.state === "snoozed" ? "Posticipato" : i.state === "skipped" ? "Saltato" : "";
    const gap = k ? gapFor(toMinutes(i.shown) - toMinutes(rows[k - 1].shown)) : 0;
    return `<li class="tl-item ${i.state} ${isNext ? "next" : ""} ${overdue ? "overdue" : ""}" data-min="${toMinutes(i.shown)}" data-open="${open ? 1 : 0}" data-title="${esc(i.title)}" data-vars="gap:${gap}px">
      <span class="tl-time">${esc(i.shown)}</span>
      <span class="tl-node">${icon(ic)}</span>
      <button type="button" class="tl-card" data-agenda="${esc(i.id)}">
        <span class="tl-text"><strong>${esc(i.title)}</strong>${sub ? `<small>${sub}</small>` : ""}</span>
        ${isNext || overdue ? `<span class="tl-cta">${CTA[i.action] || "Apri"}</span>` : !open && editable(i) ? icon("pencil", "sm tl-edit") : i.state === "done" ? icon("circle-check", "sm") : ""}
      </button>
    </li>`;
  });
  const label = next ? `${next.title} ${countdown(toMinutes(next.shown) - nowMin)}` : "Giornata completata";
  return `<p class="tl-next"><span class="eyebrow">Prossimo</span><strong data-next-label data-empty="Giornata completata">${esc(label)}</strong></p>
  <ol class="tl" data-timeline>
    <li class="tl-rail" aria-hidden="true"><i class="tl-fill"></i></li>
    ${items.join("")}
    <li class="tl-now" aria-hidden="true"><i class="tl-now-dot"></i></li>
  </ol>`;
}

function week() {
  const w = app.weekly;
  if (!w) return "";
  const t = w.totals;
  const today = isoDate();
  const schedule = scheduleOf(app.state);
  const days = w.days
    .map((d, i) => {
      const gym = app.state.rotation ? null : schedule[i]; // in rotazione la giornata non è legata al giorno
      const did = d.workouts.length > 0;
      return `<span class="${d.date === today ? "today" : ""}">${DAYSHORT[i]}<i class="gym-dot ${did ? "done" : gym ? "planned" : ""}" title="${did ? "Allenamento fatto" : gym ? esc(dayLabel(app.state, gym)) : ""}">${did ? icon("check") : gym ? esc(gym) : ""}</i></span>`;
    })
    .join("");
  const sleep = t.sleep || { nights: 0 };
  return `<section class="panel dash-week" role="tabpanel" id="dash-week" aria-labelledby="${tabId("Oggi", "week")}" tabindex="0">
    <div class="panel-head"><h3>${icon("chart-line")}La settimana</h3><a class="btn small" href="#progress">Progressi${icon("arrow-right", "sm")}</a></div>
    <div class="chart-caption"><span class="chart-legend"><span><i class="key gym done"></i>allenamento fatto</span><span><i class="key gym"></i>in programma</span></span></div>
    <div class="wk-days">${days}</div>
    <div class="metrics">
      <div class="metric"><div class="metric-label">Allenamenti</div><div class="metric-value"><span data-count="${t.workouts_done}">${t.workouts_done}</span><small>/${t.workouts_planned}</small></div><div class="metric-sub">${t.sets_done}/${t.sets_planned} serie · W${esc(w.program_week)}</div></div>
      ${tracks(app.state.features, "sleep") ? `<div class="metric"><div class="metric-label">Sonno <span class="badge-calc">media</span></div><div class="metric-value">${sleep.nights ? esc(fmtDuration(sleep.duration_avg_min)) : "—"}</div><div class="metric-sub">${sleep.nights ? `a letto verso le ${esc(sleep.bedtime_avg)} · ${sleep.nights} ${sleep.nights === 1 ? "notte" : "notti"}` : "nessuna notte registrata"}</div></div>` : ""}
    </div>
  </section>`;
}

export function render() {
  const pending = app.agenda.filter((i) => i.due && i.state === "pending").length;
  return `<div class="dash" data-tab="${ui.tab}">
  <div class="dash-top"><div class="dash-hero">${hero()}${nowCard()}</div>${tiles()}</div>
  <div class="dash-main">
    <div class="dash-tabs">${tabs([["day", "La giornata", "clock", pending || null], ["week", "La settimana", "chart-line"]], ui.tab, "Oggi", "tab", { day: "dash-agenda", week: "dash-week" })}</div>
    <section class="panel dash-agenda" role="tabpanel" id="dash-agenda" aria-labelledby="${tabId("Oggi", "day")}" tabindex="0">
      <div class="panel-head"><h3>${icon("clock")}La giornata${pending ? ` <span class="pill accent">${pending} da fare</span>` : ""}</h3><div class="panel-actions"><span class="now-chip" title="Ora attuale">${icon("clock", "sm")}<span class="tl-now-time">${clock(new Date())}</span></span></div></div>
      ${timeline()}
    </section>
    ${week()}
  </div>
  </div>`;
}

// Il puntatore segue l'orologio anche senza ridisegnare la pagina.
export function afterRender() {
  positionNow();
  // Durante l'animazione d'ingresso le schede si spostano: riallinea a fine movimento.
  for (const ms of [450, 1300]) setTimeout(positionNow, ms);
}
setInterval(positionNow, 15_000);
window.addEventListener("resize", () => positionNow());

/** Una voce della giornata: da fare → il suo inserimento; la seduta già fatta → Progressi. */
function openItem(item) {
  if (item.action === "start_workout") location.hash = item.state === "done" && !app.today.active_session ? "#progress" : "#training";
  else openReminder(item);
}

export async function onClick(t) {
  if (t.dataset.tab) return (ui.tab = t.dataset.tab), true;
  if (t.dataset.agenda) {
    const item = app.agenda.find((i) => i.id === t.dataset.agenda);
    if (item) openItem(item);
    return false;
  }
  if (t.matches("[data-sleep]")) return openSleepLog({ date: app.today.date }), false;
  if (t.matches("[data-weigh]")) return openWeighIn(), false;
  return false;
}
