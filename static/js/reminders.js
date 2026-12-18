// Promemoria in app e inserimento rapido.
// Quando l'app è aperta controlla l'agenda ogni minuto: se un evento è scaduto e non ancora
// fatto, apre il popup giusto (pesata, palestra…). Le notifiche a schermo spento
// arriveranno con l'app per telefono (D-013), che userà gli stessi promemoria del server.
import { fmtW, inputW, massUnit, typedKg } from "./units.js";
import { request } from "./api.js";
import { activeReminder } from "./constants.js";
import { app, persistState, recordWeight } from "./store.js";
import { closeModal, dayOptions, modalOpen, openModal, toast } from "./ui.js";
import { $, TIME24, esc, fmtDuration, isoDate, normalizeTime, num } from "./util.js";
import { icon } from "./icons.js";
import { haptic } from "./motion.js";
import { commit, enqueue } from "./workout/queue.js";

const SNOOZE_MIN = 15;
const shownThisSession = new Set(); // non riproporre lo stesso popup finché l'app resta aperta

const todayIso = () => app.today?.date || isoDate();

async function ack(reminderId, status, minutes) {
  if (!reminderId) return;
  enqueue("PUT", `/api/v1/reminders/${encodeURIComponent(reminderId)}/ack`,
    { date: todayIso(), status, ...(minutes ? { snooze_minutes: minutes } : {}) }, `ack:${reminderId}:${todayIso()}`);
}

const laterButtons = (reminderId) =>
  reminderId
    ? `<div class="modal-secondary"><button type="button" data-m="later">Più tardi (${SNOOZE_MIN}′)</button><button type="button" data-m="dismiss">Non oggi</button></div>`
    : `<div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`;

async function handleCommon(t, reminderId) {
  if (t.dataset.m === "later") {
    await ack(reminderId, "snoozed", SNOOZE_MIN);
    toast(`Te lo ricordo tra ${SNOOZE_MIN} minuti`);
    commit();
    return true;
  }
  if (t.dataset.m === "dismiss") {
    await ack(reminderId, "dismissed");
    commit();
    return true;
  }
  if (t.dataset.m === "close") return true;
  return null;
}

// ---- pesata ------------------------------------------------------------------------------
export function openWeighIn({ reminderId = null } = {}) {
  const last = [...app.state.weights].sort((a, b) => b.date.localeCompare(a.date))[0];
  const today = app.state.weights.find((w) => w.date === todayIso()); // già pesato oggi: si corregge quella
  openModal(
    `<div class="modal-ic">${icon("scale")}</div>
    <h2 id="modal-title">Pesata</h2>
    <p class="subtle">${today ? "Pesata di oggi già registrata: salvando la correggi." : `Stesse condizioni ogni volta: al mattino, a digiuno, dopo il bagno.${last ? ` Ultima: ${esc(fmtW(last.weight))} ${massUnit()}.` : ""}`}</p>
    <div class="field"><label for="m-weight">Peso (${massUnit()})</label><input id="m-weight" inputmode="decimal" autofocus value="${today ? esc(inputW(today.weight)) : ""}" placeholder="${last ? esc(inputW(last.weight)) : massUnit() === "lb" ? "es. 197,1" : "es. 89,4"}"></div>
    <button type="button" class="btn primary full" data-m="save">Salva</button>
    ${laterButtons(reminderId)}`,
    async (t) => {
      const common = await handleCommon(t, reminderId);
      if (common !== null) return common;
      if (t.dataset.m !== "save") return false;
      const w = typedKg(num($("#m-weight").value.replace(",", ".")), today?.weight ?? null); // kg anche se scritto in lb (D-094)
      if (w < 20 || w > 500) return toast("Inserisci un peso valido"), false;
      const updated = recordWeight({ date: todayIso(), weight: w });
      if (await persistState()) toast(updated ? "Pesata di oggi aggiornata" : "Peso registrato");
      commit();
      return true;
    },
  );
}

// ---- sonno -------------------------------------------------------------------------------
/** Registra o modifica una notte. `date` è il giorno del risveglio. */
export function openSleepLog({ date = todayIso() } = {}) {
  const find = (d) => app.sleep.items.find((n) => n.date === d);
  const last = app.sleep.items[app.sleep.items.length - 1];
  const existing = find(date);
  const start = existing || { bed_time: last?.bed_time || "00:00", wake_time: last?.wake_time || "07:30" };
  const duration = () => {
    const bed = normalizeTime($("#sl-bed").value), wake = normalizeTime($("#sl-wake").value);
    if (!TIME24.test(bed) || !TIME24.test(wake)) return null;
    const mins = (h) => num(h.slice(0, 2)) * 60 + num(h.slice(3));
    return (mins(wake) - mins(bed) + 1440) % 1440;
  };
  openModal(
    `<div class="modal-ic">${icon("moon")}</div>
    <h2 id="modal-title">Sonno</h2>
    <p class="subtle">Orari indicativi vanno benissimo: serve a vedere l'andamento, non a dare un voto.</p>
    <div class="field"><label for="sl-date">Risveglio di</label><select id="sl-date">${dayOptions(date, 7)}</select></div>
    <div class="form-grid two">
      <div class="field"><label for="sl-bed">A letto alle</label><input id="sl-bed" class="time24" inputmode="numeric" maxlength="5" placeholder="HH:MM" value="${esc(start.bed_time)}"></div>
      <div class="field"><label for="sl-wake">Sveglia alle</label><input id="sl-wake" class="time24" inputmode="numeric" maxlength="5" placeholder="HH:MM" value="${esc(start.wake_time)}"></div>
    </div>
    <div class="tray-total"><span>Durata</span><strong id="sl-dur">—</strong><small>calcolata dagli orari</small></div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}Salva</button>
    <div class="modal-secondary">${existing ? '<button type="button" data-m="delete">Elimina</button>' : ""}<button type="button" data-m="close">Annulla</button></div>`,
    async (t) => {
      if (t.dataset.m === "close") return true;
      const day = $("#sl-date").value;
      const path = `/api/v1/sleep/${day}`;
      if (t.dataset.m === "delete") {
        enqueue("DELETE", path, undefined, `sleep:${day}`);
        toast("Notte eliminata");
      } else if (t.dataset.m === "save") {
        if (duration() == null) return toast("Orari non validi: usa il formato 24 ore, es. 23:45"), false;
        enqueue("PUT", path, { bed_time: normalizeTime($("#sl-bed").value), wake_time: normalizeTime($("#sl-wake").value) }, `sleep:${day}`);
        haptic(12);
        toast("Sonno registrato");
      } else return false;
      commit();
      return true;
    },
  );
  const paint = () => ($("#sl-dur").textContent = duration() == null ? "—" : fmtDuration(duration()));
  // Ascolto sui due campi (non sul contenitore, che viene riusato dalle altre finestre).
  for (const id of ["#sl-bed", "#sl-wake"]) $(id).addEventListener("input", paint);
  $("#sl-date").addEventListener("change", () => {
    const n = find($("#sl-date").value);
    if (n) [$("#sl-bed").value, $("#sl-wake").value] = [n.bed_time, n.wake_time];
    paint();
  });
  paint();
}

// ---- altri promemoria --------------------------------------------------------------------
function openSimple(item) {
  const actions = {
    start_workout: ["Vai all'allenamento", "#training"],
  };
  const [label, hash] = actions[item.action] || ["Ok, fatto", null];
  openModal(
    `<div class="modal-ic">${icon(item.action === "start_workout" ? "dumbbell" : item.kind === "sleep" ? "moon" : "bell")}</div>
    <h2 id="modal-title">${esc(item.title)}</h2>
    <p class="subtle">${esc(item.time)}</p>
    <button type="button" class="btn primary full" data-m="go" autofocus>${label}</button>
    ${laterButtons(item.id)}`,
    async (t) => {
      const common = await handleCommon(t, item.id);
      if (common !== null) return common;
      if (t.dataset.m !== "go") return false;
      if (item.action !== "start_workout") await ack(item.id, "done");
      if (hash) location.hash = hash;
      commit();
      return true;
    },
  );
}

/** Apre il flusso giusto per un elemento dell'agenda (anche a mano, dalla sezione Oggi di Allenamento). */
export function openReminder(item) {
  shownThisSession.add(item.id);
  if (item.action === "log_weight") return openWeighIn({ reminderId: item.id });
  return openSimple(item);
}

// ---- motore ------------------------------------------------------------------------------
async function tick() {
  if (!app.state || document.visibilityState !== "visible") return;
  try {
    const ag = await request("/api/v1/agenda");
    app.agenda = ag.items.filter((r) => activeReminder(r, app.state.features));
  } catch {
    return; // offline o sessione scaduta: riprova al prossimo giro
  }
  if (modalOpen() || app.today?.active_session) return; // non disturbare durante l'allenamento
  // Solo l'evento scaduto più recente e non più vecchio di 3 ore: gli arretrati restano
  // nella sezione Oggi di Allenamento, senza una raffica di popup all'apertura dell'app.
  const horizon = Date.now() - 3 * 3600_000;
  const due = app.agenda
    .filter((i) => i.due && !shownThisSession.has(i.id) && new Date(i.due_at).getTime() >= horizon)
    .pop();
  if (due) {
    navigator.vibrate?.(200);
    openReminder(due);
  }
}

export function startReminders() {
  setInterval(tick, 60_000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && tick());
  setTimeout(tick, 1500);
}

export { closeModal };
