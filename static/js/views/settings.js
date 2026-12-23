// Impostazioni: profilo, programma, preferenze allenamento, tema, backup, sessione.
import { request, serverHealth } from "../api.js";
import { appVersion, diagnosticText, log, logEntries, sendLogs, unsentCount } from "../applog.js";
import { DAYS, OPTIONAL_TRACKING, activeReminder, dayLabel, isAuthorProgram, scheduleOf, tracks, weeksOf } from "../constants.js";
import { app, dropRejectedState, loadAll, newProgramId, persistState, rejectedState, retryRejectedState } from "../store.js";
import { copyText, openModal, panel, removalToast, saveFile, toast } from "../ui.js";
import { historyCsv } from "../historycsv.js";
import { EMPTY_PROGRAM, activateProgram, dropProgram, duplicateProgram, plannedSets, programNameOf, restoreRevision, revisionChanges, revisionsOf } from "../workout/program.js";
import { icon } from "../icons.js";
import { TIME24, esc, fmtDate, isoDate, num, optNum, resumedStart, storage, uid } from "../util.js";
import { dropRejected, enqueue, flush, pendingCount, rejected, retryRejected } from "../workout/queue.js";
import { isBackup, restoreConfirmText, restoreDoneText } from "../backup.js";
import { signOut } from "../logout.js";
import { checksNote, openCheck, openExport, openImport } from "./programio.js";
import { disconnect, openPairing, openServerAddress } from "./serverlink.js";
import { restoreOnPhone, savedCopy, undoRestore } from "../restorelocal.js";

let copyBeforeRestore = false; // c'è una copia dei dati di prima dell'ultimo ripristino sul telefono (D-107)
if (localOnly()) savedCopy().then((c) => (copyBeforeRestore = Boolean(c)));
import { prefs, setPrefs } from "../workout/timer.js";
import { STEPS, defaultStep, fmtW, fromUnit, massUnit, stepOfUnit } from "../units.js";
import { isNative, nativeStatus, openExactAlarmSettings, startReadyInstall, startUpdate, syncNotifications, testNotification } from "../native.js";
import { checkForUpdate, githubChecks, setGithubChecks, updateStatus } from "../update.js";
import { localOnly, publicBuild, serverUrl, standalone } from "../platform.js";
import { AUTO_BACKUP_FOLDER, AUTO_BACKUP_KEEP, lastAutoBackup } from "../autobackup.js";
import { canReadHealth, connectHealth, healthStatus, importHealth, openHealthSettings, refreshHealthStatus } from "../watch.js";

export const THEME_KEY = "fitweek.theme.v1";

// Tipi di promemoria selezionabili → (kind, action)
const REMINDER_TYPES = {
  weigh_in: ["weigh_in", "log_weight", "Pesata"],
  workout: ["workout", "start_workout", "Palestra"],
  sleep: ["sleep", "none", "Sonno"],
  custom: ["custom", "none", "Altro"],
};
const ui = { section: null, focusTitle: false };
const rem = { items: null, day: (new Date().getDay() + 6) % 7 };

async function loadReminders() {
  rem.items = (await request("/api/v1/reminders")).items.filter((r) => activeReminder(r, app.state.features)); // D-049, D-052
}

const KIND_NAME = Object.fromEntries(Object.values(REMINDER_TYPES).map(([kind, , label]) => [kind, label]));
const TIME_INPUT = (id, value) => `<input id="${id}" class="time24" inputmode="numeric" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="HH:MM" value="${esc(value)}" required>`;

/** Promemoria per giorno della settimana: tocco sulla riga = modifica, interruttore = attivo. */
function remindersPage() {
  if (!rem.items) {
    loadReminders()
      .then(() => refreshPanel("reminders-panel", remindersPage()))
      .catch((e) => toast("Promemoria non disponibili: " + e.message));
    return '<div class="settings" id="reminders-panel"><p class="subtle">Caricamento…</p></div>';
  }
  const row = (r) => `<li><div class="srow rem-row ${r.enabled ? "" : "off"}">
      <button type="button" class="rem-open" data-rem-edit="${esc(r.id)}"><span class="rem-time num">${esc(r.time)}</span><span class="srow-text"><strong>${esc(r.title)}</strong><small>${esc(KIND_NAME[r.kind] || "Altro")}</small></span></button>
      <label class="rem-switch"><input type="checkbox" role="switch" data-rem-toggle="${esc(r.id)}" ${r.enabled ? "checked" : ""} aria-label="${esc(r.title)} attivo"><span class="switch-ui" aria-hidden="true"></span></label>
    </div></li>`;
  const days = DAYS.map((d, i) => [d, rem.items.filter((r) => r.weekday === i).sort((a, b) => a.time.localeCompare(b.time))]).filter(([, list]) => list.length);
  return `<div class="settings" id="reminders-panel">
    <button type="button" class="btn primary full add-btn" data-rem-new>${icon("plus", "sm")}Nuovo promemoria</button>
    ${days.length ? days.map(([d, list]) => group(d, list.map(row).join(""))).join("") : `<section class="sgroup"><div class="scard"><p class="subtle">Nessun promemoria. Aggiungine uno per la palestra, la pesata o quello che vuoi ricordare.</p></div></section>`}
    <p class="sgroup-note">Con l'app aperta compare un avviso all'orario; con l'app Android arriva anche la notifica. Quelli di oggi sono anche in Allenamento.</p>
  </div>`;
}

/** Nuovo promemoria (r assente) o modifica: giorno, orario, tipo, titolo. */
function reminderForm(r = null) {
  const types = Object.entries(REMINDER_TYPES).filter(([, v]) => activeReminder({ kind: v[0] }, app.state.features));
  const typeOf = r ? Object.keys(REMINDER_TYPES).find((k) => REMINDER_TYPES[k][0] === r.kind) || "custom" : "custom";
  const day = r ? r.weekday : rem.day;
  openModal(
    `<h2 id="modal-title">${r ? "Modifica promemoria" : "Nuovo promemoria"}</h2>
    <div class="form-grid">
      <div class="field"><label for="rf-day">Giorno</label><select id="rf-day">${DAYS.map((d, i) => `<option value="${i}" ${i === day ? "selected" : ""}>${esc(d)}</option>`).join("")}</select></div>
      <div class="field"><label for="rf-time">Orario</label>${TIME_INPUT("rf-time", r?.time || "12:00")}</div>
      <div class="field"><label for="rf-type">Tipo</label><select id="rf-type">${types.map(([k, v]) => `<option value="${k}" ${k === typeOf ? "selected" : ""}>${v[2]}</option>`).join("")}</select></div>
      <div class="field"><label for="rf-title">Titolo</label><input id="rf-title" maxlength="120" value="${esc(r?.title || "")}" placeholder="es. Prepara la borsa della palestra"></div>
    </div>
    <button type="button" class="btn primary xl full" data-m="save">${icon("check")}Salva</button>
    <div class="modal-secondary">${r ? '<button type="button" data-m="delete">Elimina</button>' : ""}<button type="button" data-m="close">Annulla</button></div>`,
    async (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m === "delete") {
        enqueue("DELETE", `/api/v1/reminders/${encodeURIComponent(r.id)}`, undefined, `rem:${r.id}`);
        removalToast("Promemoria eliminato", () => saveReminder(r.id, r, {}, false).then(() => app.render()), () => {});
        await remindersChanged();
        app.render();
        return true;
      }
      if (t.dataset.m !== "save") return false;
      const v = (id) => document.getElementById(id).value;
      if (!TIME24.test(v("rf-time"))) return toast("Orario non valido: usa il formato 24 ore, es. 18:30"), false;
      const [kind, action, label] = REMINDER_TYPES[v("rf-type")] || REMINDER_TYPES.custom;
      rem.day = num(v("rf-day"));
      await saveReminder(r?.id || `u-${uid().slice(0, 12)}`, r || { slot: null, enabled: true }, {
        weekday: rem.day, time: v("rf-time"), kind, action, title: v("rf-title").trim() || label,
      });
      app.render();
      return true;
    },
  );
}

const android = { info: null };
globalThis.addEventListener?.("fitweek:update-status", () => document.getElementById("android-panel") && refreshPanel("android-panel", androidPanel()));
/** Aggiorna solo il pannello `id` (dati arrivati in ritardo) senza ridisegnare la pagina. */
function refreshPanel(id, html) {
  const el = document.getElementById(id);
  if (el) el.outerHTML = html;
}
window.addEventListener("fitweek:native-synced", () => refreshPanel("android-panel", androidPanel()));
window.addEventListener("fitweek:health-status", () => refreshPanel("watch-panel", watchPanel()));
const mb = (n) => `${(n / 1048576).toLocaleString("it-IT", { maximumFractionDigits: 1 })} MB`;
const PERM = { granted: "consentite ✓", denied: "bloccate ✗", prompt: "da consentire", "prompt-with-rationale": "da consentire", unknown: "…" };

/** Versione installata e, se il server ne ha una più recente, il pulsante per installarla (static/js/update.js). */
function updateRow() {
  const u = updateStatus;
  if (!u.installed) return "";
  const up = u.available;
  const head = `<div class="summary-row"><i>${icon("download", "sm")}</i><div><strong>${up ? `Versione ${esc(up.version)} disponibile` : "App aggiornata"}</strong><small>Installata: ${esc(u.installed.version)}${up ? ` · download ${mb(up.size)}` : ""}</small></div></div>`;
  if (!up) return head;
  const ready = u.ready?.version_code === up.version_code;
  const action = ready
    ? `<button class="btn primary full" data-native="install-ready">${icon("download")}Installa la ${esc(up.version)}</button><p class="subtle">Già scaricata e verificata in background: Android chiede di confermare l'installazione. I tuoi dati e l'accesso restano.</p>`
    : u.canInstall && up.url
    ? `<button class="btn primary full" data-native="update" ${u.busy ? "disabled" : ""}>${icon("download")}${u.busy ? "Scarico…" : `Aggiorna alla ${esc(up.version)}`}</button><p class="subtle">L'app scarica il file dalle release di GitHub, ne controlla l'impronta e apre l'installatore di Android: conferma lì. I tuoi dati restano.</p>`
    : u.canInstall
    ? `<button class="btn primary full" data-native="update" ${u.busy ? "disabled" : ""}>${icon("download")}${u.busy ? "Scarico…" : `Aggiorna alla ${esc(up.version)}`}</button><p class="subtle">L'app scarica il file dal server, lo verifica e apre l'installatore di Android: conferma lì. La prima volta Android chiede di consentire ad Adnixus di installare app. I tuoi dati e l'accesso restano. Su Wi-Fi lo scarica anche da sola, ogni ora, e te lo notifica.</p>`
    : `<div class="inline-note">${icon("info")}<div>Questa versione dell'app non sa ancora aggiornarsi da sola: per questa volta apri Adnixus dal browser del telefono, vai in Impostazioni → App Android e scarica l'APK. Dalla prossima basterà un tocco qui.</div></div>`;
  return `${head}${action}${u.error ? `<div class="inline-note warn">${esc(u.error)}</div>` : ""}`;
}

function androidPanel() {
  if (isNative()) {
    const st = nativeStatus;
    return panel(
      `${icon("smartphone")}App Android`,
      `<div class="summary-list">${updateRow()}
        <div class="summary-row"><i>${icon("bell", "sm")}</i><div><strong>Notifiche: ${esc(PERM[st.permission] || st.permission)}</strong><small>${st.permission === "denied" ? "Abilitale da Impostazioni del telefono → App → Adnixus → Notifiche." : "Arrivano anche ad app chiusa."}</small></div></div>
        <div class="summary-row"><i>${icon("clock", "sm")}</i><div><strong>Orari esatti: ${st.exact === "granted" ? "consentiti ✓" : st.exact === "n/d" ? "non necessari" : "non consentiti"}</strong><small>Senza, Android può ritardare un promemoria di qualche minuto.</small></div></div>
        <div class="summary-row"><i>${icon("calendar", "sm")}</i><div><strong>${st.scheduled} notifiche programmate</strong><small>Prossimi 14 giorni${st.lastSync ? ` · aggiornate alle ${st.lastSync.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : ""}. Si riallineano a ogni apertura.</small></div></div>
      </div>
      ${st.error ? `<div class="inline-note warn">Errore: ${esc(st.error)}</div>` : ""}
      ${publicBuild ? `<ul class="slist"><li><label class="srow toggle"><span class="srow-text"><strong>Cerca aggiornamenti su GitHub</strong><small>Una volta al giorno chiede solo il numero dell'ultima versione, nessun tuo dato.</small></span><input type="checkbox" role="switch" data-github-updates ${githubChecks() ? "checked" : ""}><span class="switch-ui" aria-hidden="true"></span></label></li></ul>` : ""}
      <div class="button-row"><button class="btn" data-native="test">Notifica di prova</button><button class="btn" data-native="sync">Riprogramma</button><button class="btn" data-native="check">Cerca aggiornamenti</button>${st.exact !== "granted" && st.exact !== "n/d" ? '<button class="btn" data-native="exact">Consenti orari esatti</button>' : ""}</div>
      <p class="subtle">Samsung: Impostazioni → App → Adnixus → Batteria → <strong>Senza restrizioni</strong>, altrimenti le notifiche possono arrivare in ritardo.</p>`,
      "", "", "android-panel",
    );
  }
  if (!android.info) {
    request("/api/v1/app/android")
      .then((i) => ((android.info = i), refreshPanel("android-panel", androidPanel())))
      .catch(() => {});
    return panel(`${icon("smartphone")}App Android`, '<p class="subtle">Caricamento…</p>', "", "", "android-panel");
  }
  // Un solo APK: l'app autonoma (canale `next`). Il vecchio guscio (`stable`) si scarica solo se è l'unico presente.
  const apk = android.info.next ? { ...android.info.next, channel: "next" } : android.info.available ? { ...android.info, channel: "stable" } : null;
  if (!apk) return panel(`${icon("smartphone")}App Android`, '<p class="subtle">L\'APK non è ancora stato compilato sul server (scripts/build-apk.sh).</p>', "", "", "android-panel");
  return panel(
    `${icon("smartphone")}App Android`,
    `<div class="app-cols"><div class="stack">
      <p class="subtle">${apk.channel === "next" ? "L'app tiene i dati sul telefono: si apre e registra <strong>anche senza rete</strong>, poi si allinea al server appena lo raggiunge." : "L'app mostra Adnixus a schermo intero."} Invia le <strong>notifiche dei promemoria anche ad app chiusa</strong>. Versione ${esc(apk.version)} · ${mb(apk.size)}.</p>
      <a class="btn primary full" href="/api/v1/app/android/download?channel=${apk.channel}" download>${icon("download")}Scarica APK</a>
      <p class="subtle">L'app si collega a ${esc(apk.server_url || "")}: per allinearsi serve la Wi-Fi di casa o la VPN. Le notifiche arrivano ovunque.</p>
      <details><summary class="subtle">Verifica del file</summary><p class="subtle mono">SHA-256 ${esc(apk.sha256 || "")}</p></details>
    </div>
    <ol class="steps">
      <li>Scarica e apri il file. Il browser avvisa che è un'app esterna al Play Store: conferma <em>Scarica comunque</em>.</li>
      <li>Alla richiesta, consenti al browser di <em>installare app sconosciute</em>, poi <em>Installa</em>.</li>
      <li>Apri Adnixus, accedi e consenti le notifiche.</li>
      <li>Impostazioni → App → Adnixus → Batteria → <em>Senza restrizioni</em>; se richiesto consenti <em>Sveglie e promemoria</em>.</li>
    </ol></div>`,
    "", "", "android-panel",
  );
}

// ---- dati dall'orologio: Health Connect sul telefono (static/js/watch.js, D-040) -------------------------
const HC_TYPES = [["sleep", "sonno"], ["steps", "passi"], ["resting_heart_rate", "battito a riposo"], ["heart_rate", "battito in palestra"], ["hrv", "HRV"], ["spo2", "SpO2"], ["weight", "peso dalla bilancia"]];
let watchChecked = false;
const clock = (iso) => new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

function watchPanel() {
  const h = healthStatus;
  const title = `${icon("watch")}Dati dall'orologio`;
  if (!watchChecked) {
    watchChecked = true;
    refreshHealthStatus(); // risponde con "fitweek:health-status", che ridisegna questo pannello
  }
  if (h.availability !== "available") {
    const text = { unknown: "Controllo di Health Connect…", update_required: "Health Connect va aggiornato dal Play Store, poi torna qui.", unavailable: "Health Connect non è disponibile su questo telefono." }[h.availability] || h.availability;
    return panel(title, `<p class="subtle">${esc(text)}</p>`, "", "", "watch-panel");
  }
  const granted = HC_TYPES.filter(([k]) => h.granted.includes(k)).map(([, l]) => l);
  const missing = HC_TYPES.filter(([k]) => !h.granted.includes(k)).map(([, l]) => l);
  const actions = granted.length
    ? `<button class="btn primary" data-watch="import">${icon("refresh-cw")}Importa ora</button><button class="btn" data-watch="settings">Permessi</button>`
    : `<button class="btn primary" data-watch="connect">${icon("watch")}Collega Health Connect</button>`;
  return panel(
    title,
    `<div class="summary-list">
      <div class="summary-row"><i>${icon("circle-check", "sm")}</i><div><strong>${granted.length ? `Legge: ${esc(granted.join(", "))}` : "Nessun dato consentito"}</strong><small>${missing.length ? `Non consentiti: ${esc(missing.join(", "))}. Si cambiano da Permessi.` : "Tutti i dati che FitWeek usa."}</small></div></div>
      <div class="summary-row"><i>${icon("clock", "sm")}</i><div><strong>${h.last ? `Ultima importazione: ${esc(clock(h.last))}` : "Mai importato"}</strong><small>${h.imported == null ? "All'apertura dell'app, al massimo ogni 15 minuti; in palestra il battito ogni minuto." : h.imported ? `${h.imported} ${h.imported === 1 ? "valore nuovo inviato" : "valori nuovi inviati"} al server.` : "Niente di nuovo dall'ultima volta."}</small></div></div>
    </div>
    ${h.error ? `<div class="inline-note warn">Errore: ${esc(h.error)}</div>` : ""}
    <div class="button-row">${actions}</div>
    <p class="subtle">I dati vanno solo al tuo server. Le notti che scrivi o elimini a mano non cambiano.</p>`,
    "", "", "watch-panel",
  );
}


async function saveReminder(id, base, changes, announce = true) {
  const r = { ...base, ...changes };
  const body = { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: r.enabled };
  enqueue("PUT", `/api/v1/reminders/${encodeURIComponent(id)}`, body, `rem:${id}`);
  if (announce) toast("Promemoria salvato");
  await remindersChanged();
}

/** Invia la modifica se c'è rete, poi rilegge i promemoria (dal server o dalla copia sul telefono). */
async function remindersChanged() {
  await flush();
  await loadReminders().catch(() => {}); // webapp senza rete: resta l'elenco a schermo, la coda invierà
  window.dispatchEvent(new Event("fitweek:reminders-changed"));
}
export function applyTheme(theme = storage.get(THEME_KEY, "auto")) {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** Storico in CSV e ripristino da file: nella webapp e nell'app senza server. */
const fileTools = () =>
  `<p class="subtle">Storico degli allenamenti, una riga per serie, da aprire in un foglio di calcolo. Non è un backup: non si può ripristinare.</p><button type="button" class="btn" data-history-csv>${icon("download", "sm")}Storico in CSV</button><hr class="separator"><div class="field"><label for="import-file">Ripristina da file</label><input id="import-file" type="file" accept="application/json,.json"></div><button class="btn danger" data-import-backup>Ripristina (sostituisce i dati attuali)</button>`;

const sess = { items: null };
async function loadSessions() {
  sess.items = (await request("/api/v1/sessions")).items;
}
function deviceLabel(ua = "") {
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua)) return "iPhone / iPad";
  if (/Linux|Windows|Macintosh/i.test(ua)) return "Computer";
  return ua ? ua.slice(0, 40) : "Dispositivo";
}
function sessionPanel() {
  if (!sess.items) {
    loadSessions()
      .then(() => refreshPanel("session-panel", sessionPanel()))
      .catch(() => {});
  }
  const when = (iso) => new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const list = sess.items?.length
    ? `<div class="stack">${sess.items
        .map(
          (s) => `<div class="mini-card" data-session-row="${esc(s.id)}"><div><div class="entry-title">${esc(deviceLabel(s.user_agent))}${s.current ? ' <span class="pill accent">Questo dispositivo</span>' : ""}</div><div class="entry-sub">Attivo ${esc(when(s.last_seen_at || s.created_at))}</div></div>${s.current ? "" : `<button type="button" class="btn small danger" data-revoke-session="${esc(s.id)}">Revoca</button>`}</div>`,
        )
        .join("")}</div>`
    : "";
  return panel(
    `${icon("log-out")}Sessione`,
    `<p class="subtle">Esci da questo dispositivo, revoca un singolo accesso o esci da tutti (es. telefono perso).</p>
    ${list}
    <div class="button-row"><button class="btn" data-action="logout">Esci</button><button class="btn danger" data-action="logout-all">Esci da tutti i dispositivi</button></div>`,
    "", "", "session-panel",
  );
}

/** Modifiche che il server ha rifiutato: non si perdono, restano qui finché l'utente non decide. */
function notSentPanel() {
  const ops = rejected();
  const state = rejectedState();
  if (!ops.length && !state) return "";
  const when = (iso) => new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const row = (title, sub, attrs) =>
    `<div class="mini-card"><div><div class="entry-title">${esc(title)}</div><div class="entry-sub">${esc(sub)}</div></div><div class="button-row"><button type="button" class="btn small" ${attrs}="retry">Riprova</button><button type="button" class="btn small danger" ${attrs}="drop">Scarta</button></div></div>`;
  return panel(
    `${icon("hourglass")}Modifiche non inviate`,
    `<p class="subtle">Il server non le ha accettate. Restano su questo dispositivo finché non le riprovi o le scarti.</p>
    <div class="stack">${state ? row("Pesate, profilo o scheda", `${when(state.at)} · dati non validi${state.field ? ` (${state.field})` : ""}`, "data-rejected-state") : ""}${ops
      .map((op, i) => row(`${op.method} ${op.path.replace("/api/v1/", "")}`, `${when(op.at)} · ${op.message}`, `data-rejected-index="${i}" data-rejected-op`))
      .join("")}</div>`,
    "", "", "not-sent",
  );
}

/** Pausa del programma (D-056): le settimane si fermano e alla ripresa ripartono da lì. */
const pauseRow = (p) =>
  `<div class="field-row"><p class="subtle">${p.pausedSince ? `In pausa dal ${esc(fmtDate(p.pausedSince))}: le settimane non avanzano.` : "Una pausa (vacanza, infortunio) ferma le settimane del programma."}</p><button class="btn" type="button" data-program-pause="${p.pausedSince ? "resume" : "pause"}">${p.pausedSince ? "Riprendi il programma" : "Metti in pausa"}</button></div>`;

const daysCount = (routines) => { const n = Object.keys(routines).length; return n === 1 ? "1 giornata" : `${n} giornate`; };

/** Versioni del programma in uso (D-064): com'era prima delle modifiche di un giorno, da vedere o riprendere. */
const VERSIONS_SHOWN = 10;
/** "2 esercizi tornano, 1 esce": cosa cambierebbe tornando a `rev`; il primo numero porta il nome. */
function changesText(state, rev) {
  const c = revisionChanges(state, rev);
  const parts = [[c.back.length, "torna", "tornano"], [c.gone.length, "esce", "escono"], [c.changed.length, "cambia", "cambiano"]].filter(([n]) => n);
  if (!parts.length) return "stessi esercizi";
  return parts.map(([n, one, many], i) => `${n}${i ? "" : n === 1 ? " esercizio" : " esercizi"} ${n === 1 ? one : many}`).join(", ");
}
function versionsBlock() {
  const revs = revisionsOf(app.state).slice(0, VERSIONS_SHOWN);
  const rows = revs.map((r) => `<div class="entry"><div><div class="entry-title">Fino al ${esc(fmtDate(r.savedAt))}</div><div class="entry-sub">${daysCount(r.routines)} · tornando qui ${esc(changesText(app.state, r))}</div></div><div class="button-row"><button type="button" class="btn small" data-revision-view="${esc(r.id)}">Vedi</button></div></div>`).join("");
  return `${rows ? `<div class="list">${rows}</div>` : ""}<p class="subtle">${rows ? "Com'era il programma prima delle modifiche di quel giorno. Tornando a una versione, quella attuale resta qui." : "Quando modifichi il programma, la versione di prima resta qui (una per giorno) e puoi tornarci."}</p>`;
}

function openRevision(rev) {
  const c = revisionChanges(app.state, rev);
  const week = app.today.program_week;
  const mark = (e) => (c.back.includes(e) ? ' <span class="pill">non più nel programma</span>' : c.changed.includes(e) ? ' <span class="pill">diverso da adesso</span>' : "");
  const days = Object.entries(rev.routines).map(([r, list]) => `<div class="pick-group"><span class="eyebrow">${esc(dayLabel(rev, r))}</span>${list.length ? `<ul class="ex-history">${list.map((e) => `<li><span>${esc(e.name)}${mark(e)}</span><strong>${plannedSets(e, week)} × ${esc(e.reps || "—")}</strong></li>`).join("")}</ul>` : '<p class="subtle">Nessun esercizio.</p>'}</div>`).join("");
  openModal(
    `<h2 id="modal-title">Fino al ${esc(fmtDate(rev.savedAt))}</h2>
    <p class="subtle">Serie della settimana ${esc(week)}. Tornando a questa versione: ${esc(changesText(app.state, rev))}.</p>
    ${days}
    <button type="button" class="btn primary full" data-m="restore">${icon("rotate-ccw", "sm")}Torna a questa versione</button>
    <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
    (t) => {
      if (t.dataset.m === "close") return true;
      if (t.dataset.m !== "restore") return false;
      if (app.today?.active_session) return toast("Prima concludi la seduta in corso"), false;
      if (!confirm(`Tornare al programma com'era fino al ${fmtDate(rev.savedAt)}? Le sedute già fatte non cambiano e la versione attuale resta tra le versioni.`)) return false;
      app.state = restoreRevision(app.state, rev, isoDate(), newProgramId);
      persistState().then(loadAll).then(() => app.render());
      toast(`Programma tornato alla versione fino al ${fmtDate(rev.savedAt)}`);
      return true;
    },
  );
}

/** Più programmi (D-060): nome di quello attivo, gli altri messi da parte, uno nuovo. */
function programsBlock() {
  const saved = app.state.programs || [];
  const rows = saved.map((p) => `<div class="entry"><div><div class="entry-title">${esc(p.name)}</div><div class="entry-sub">${daysCount(p.routines)}${p.programFile?.checks?.length ? ` · ${p.programFile.checks.length} da verificare` : ""}${p.savedAt ? ` · ${p.savedAt === p.programFile?.importedAt ? "importato" : "messo da parte"} il ${esc(fmtDate(p.savedAt))}` : ""}</div></div><div class="button-row"><button type="button" class="btn small" data-program-use="${esc(p.id)}">Usa</button><button type="button" class="btn small ghost" data-program-export="${esc(p.id)}" aria-label="Esporta ${esc(p.name)}">${icon("arrow-up", "sm")}</button><button type="button" class="btn small ghost" data-program-drop="${esc(p.id)}" aria-label="Elimina ${esc(p.name)}">${icon("trash-2", "sm")}</button></div></div>`).join("");
  return `<form id="program-name-form" class="field-row"><div class="field"><label for="program-name">Programma in uso · ${daysCount(app.state.routines)}</label><input id="program-name" name="name" maxlength="60" autocomplete="off" required value="${esc(programNameOf(app.state))}"></div><button class="btn" type="submit">Rinomina</button></form>
    ${checksNote(app.state)}
    ${rows ? `<div class="list program-list">${rows}</div>` : ""}
    <p class="subtle">Cambiando programma, quello in uso resta qui e lo storico non cambia.</p>
    <div class="program-actions"><button type="button" class="btn" data-program-new>${icon("plus", "sm")}Nuovo programma</button><button type="button" class="btn" data-program-duplicate>Duplica</button><button type="button" class="btn" data-program-import>${icon("download", "sm")}Importa</button><button type="button" class="btn" data-program-export="" aria-label="Esporta il programma in uso">${icon("arrow-up", "sm")}Esporta</button></div>
`;
}

/** Giorni della palestra (D-053): per ogni giorno della settimana una giornata della scheda, oppure riposo. */
function scheduleForm() {
  const schedule = scheduleOf(app.state);
  const options = [["", "Riposo"], ...Object.keys(app.state.routines).map((r) => [r, dayLabel(app.state, r)])];
  return `<form id="schedule-form" class="settings" data-autosave>${group("", [
    toggleRow("rotation", app.state.rotation, "Rotazione libera", "Dopo ogni seduta propone la giornata successiva, in qualunque giorno"),
    ...DAYS.map((day, i) => selectRow(`sch-${i}`, String(i), day, options, schedule[i] || "")),
  ].join(""), app.state.rotation ? "In rotazione i giorni servono solo a contare le sedute previste nella settimana." : "Decide la giornata proposta ogni giorno in Allenamento.")}</form>`;
}

/** Diario dell'app (D-067, D-117): cosa è successo su questo dispositivo, mandato al server per capire i problemi.
 *  Qui senza le voci "debug" (tocchi e console), che servono solo dal server. */
const LOG_SHOWN = 30;
const LOG_ICON = { error: "x", warn: "triangle-alert", info: "info" };
function appLogPanel() {
  const items = logEntries().filter((e) => e.level !== "debug").slice(-LOG_SHOWN).reverse();
  const time = (iso) => new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const rows = items.map((e) => `<div class="summary-row${e.level === "info" ? "" : ` is-${e.level}`}"><i>${icon(LOG_ICON[e.level], "sm")}</i><div><strong>${esc(e.message)}${e.count > 1 ? ` <span class="pill">×${e.count}</span>` : ""}</strong><small>${esc(time(e.at))} · ${esc(e.source)}${e.sent || localOnly() ? "" : " · da inviare"}</small></div></div>`).join("");
  const unsent = unsentCount();
  return panel(
    `${icon("list-checks")}Diario dell'app`,
    `<p class="subtle">${localOnly() ? "Errori ed eventi di questo telefono, per capire cosa non va: senza server restano qui." : "Errori ed eventi di questo dispositivo, mandati al tuo server per capire cosa non va."} Comprende cosa fai nell'app e le serie registrate; mai password.</p>
    ${rows ? `<div class="summary-list app-log">${rows}</div>` : '<p class="subtle">Ancora nulla.</p>'}
    ${localOnly() ? "" : `<div class="field-row"><p class="subtle">${unsent ? `${unsent} da inviare` : "Tutto inviato"}</p><button type="button" class="btn" data-applog-send ${unsent ? "" : "disabled"}>Invia ora</button></div>`}
    <div class="field-row"><p class="subtle">Per chiedere aiuto: versioni, stato dei dati e ultimi eventi, mai password.</p><button type="button" class="btn ghost" data-applog-copy>Copia diagnostica</button></div>`,
  );
}

// ---- impaginazione (incarico 02): una pagina iniziale a gruppi, ogni voce apre la sua pagina ------------------
const THEME_NAME = { auto: "Come il sistema", dark: "Scuro", light: "Chiaro" };
const fmtRest = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
const REST_CHOICES = [60, 75, 90, 120, 150, 180];

/** Riga che apre una pagina: icona, nome, valore attuale, freccia. */
const navRow = (id, ic, title, value = "") =>
  `<li><button type="button" class="srow" data-section="${id}"><span class="srow-ic">${icon(ic, "sm")}</span><span class="srow-text"><strong>${esc(title)}</strong>${value ? `<small>${esc(value)}</small>` : ""}</span>${icon("chevron-right", "sm")}</button></li>`;
/** Interruttore che salva al tocco: la label contiene solo il controllo e il suo testo. */
const toggleRow = (name, checked, title, sub = "") =>
  `<li><label class="srow toggle"><span class="srow-text"><strong>${esc(title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span><input type="checkbox" role="switch" name="${name}" ${checked ? "checked" : ""}><span class="switch-ui" aria-hidden="true"></span></label></li>`;
/** Scelta da elenco con il valore a destra. */
const selectRow = (id, name, title, options, current, sub = "") =>
  `<li><div class="srow"><span class="srow-text"><label for="${id}"><strong>${esc(title)}</strong></label>${sub ? `<small>${esc(sub)}</small>` : ""}</span><select id="${id}" name="${name}" class="srow-select">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(current) ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div></li>`;
const segRow = (name, title, options, current, sub = "") =>
  `<li><fieldset class="srow stacked"><legend class="srow-text"><strong>${esc(title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</legend><div class="segs ${options.length === 3 ? "three" : ""}">${options.map(([v, l]) => `<label class="seg"><input type="radio" name="${name}" value="${esc(v)}" ${v === current ? "checked" : ""}><span>${esc(l)}</span></label>`).join("")}</div></fieldset></li>`;
const group = (title, rows, note = "") =>
  `<section class="sgroup">${title ? `<h3 class="sgroup-title">${esc(title)}</h3>` : ""}<ul class="slist">${rows}</ul>${note ? `<p class="sgroup-note">${note}</p>` : ""}</section>`;

function rootPage() {
  const pr = prefs();
  const features = OPTIONAL_TRACKING.filter(([k]) => tracks(app.state.features, k)).map(([, l]) => l.split(" (")[0].toLowerCase());
  const t = app.today;
  const programValue = `${programNameOf(app.state)} · ${t.paused ? "in pausa" : `settimana ${t.program_week} di ${t.program_weeks}`}`;
  const dataValue = localOnly() ? "Solo su questo telefono" : standalone ? `Server ${serverUrl()}` : "Sul tuo server";
  const pending = rejected().length + (rejectedState() ? 1 : 0);
  return `<div class="settings settings-root">
    ${group("Allenamento", [
      navRow("workout", "timer", "Seduta", `Recupero ${fmtRest(pr.restSeconds)} · ${massUnit()} · passo ${fmtW(stepOfUnit(pr.kgStep) || defaultStep(), 2)}`),
      navRow("program", "calendar", "Programma e calendario", programValue),
      navRow("tracking", "list-checks", "Cosa segui", features.length ? `Allenamento, ${features.join(", ")}` : "Solo l'allenamento"),
      navRow("reminders", "bell", "Promemoria"),
    ].join(""))}
    ${group("App", [
      navRow("look", "sun-moon", "Aspetto", THEME_NAME[storage.get(THEME_KEY, "auto")]),
      navRow("profile", "user", "Profilo", app.state.profile.name || "Facoltativo"),
      isNative() || !standalone ? navRow("android", "smartphone", "App Android", isNative() ? `Versione ${appVersion()}` : "Scarica e aggiorna") : "",
      canReadHealth() ? navRow("watch", "watch", "Dati dall'orologio", healthStatus.last ? `Ultima importazione ${clock(healthStatus.last)}` : "Health Connect") : "",
    ].join(""))}
    ${group("Dati", [
      navRow("data", "download", "Backup e ripristino", pending ? `${dataValue} · ${pending} da controllare` : dataValue),
      localOnly() ? "" : navRow("access", "log-out", "Accesso e dispositivi"),
      navRow("log", "list-checks", "Diario dell'app", unsentCount() ? `${unsentCount()} eventi da inviare` : ""),
      navRow("about", "info", "Privacy e informazioni", appVersion() === "?" ? "" : `Adnixus ${appVersion()}`),
    ].join(""))}
    ${localOnly() ? "" : `<button type="button" class="btn ghost full root-logout" data-action="logout">${icon("log-out", "sm")}Esci da questo dispositivo</button>`}
  </div>`;
}

function workoutPage() {
  const pr = prefs();
  const unit = massUnit();
  return `<form id="prefs-form" class="settings" data-autosave>
    ${group("Recupero e carichi", [
      selectRow("rest", "restSeconds", "Recupero predefinito", REST_CHOICES.map((sec) => [sec, `${fmtRest(sec)} min`]), pr.restSeconds, "Se l'esercizio non ne ha uno suo"),
      segRow("massUnit", "Unità del peso", [["kg", "kg"], ["lb", "lb"]], unit, "Cambia solo come leggi e scrivi i pesi: i dati restano in kg"),
      selectRow("kgstep", "kgStep", "Passo di + e −", STEPS[unit].map((v) => [fromUnit(v), `${fmtW(fromUnit(v), 2)} ${unit}`]), stepOfUnit(pr.kgStep) || defaultStep(), "Ogni esercizio può averne uno suo"),
    ].join(""))}
    ${group("In seduta", [
      segRow("compareWith", "Ultima volta", [["movement", "Qualsiasi giornata"], ["day", "Stessa giornata"]], pr.compareWith === "day" ? "day" : "movement", "Il riferimento mostrato sopra le serie"),
      toggleRow("goals", pr.goals, "Obiettivo della serie", "Dall'ultima volta: una ripetizione in più, o più carico se eri in cima"),
      toggleRow("awake", pr.awake, "Schermo acceso", "Durante la seduta"),
    ].join(""))}
    ${group("Fine del recupero", [
      toggleRow("vibrate", pr.vibrate, "Vibrazione", "Anche quando registri una serie"),
      toggleRow("sound", pr.sound, "Suono"),
    ].join(""), "Preferenze di questo dispositivo.")}
  </form>`;
}

function trackingPage() {
  return `<form id="tracking-form" class="settings" data-autosave>
    ${group("", [toggleRow("training", true, "Allenamento", "Sempre attivo").replace('name="training" checked', 'name="training" checked disabled'), ...OPTIONAL_TRACKING.map(([k, label]) => toggleRow(k, tracks(app.state.features, k), label))].join(""),
      "Ciò che spegni sparisce da Progressi e dai promemoria. I dati già registrati restano.")}
  </form>`;
}

function lookPage() {
  const theme = storage.get(THEME_KEY, "auto");
  return `<form id="look-form" class="settings" data-autosave>${group("Tema", segRow("theme", "Colori", [["auto", "Sistema"], ["dark", "Scuro"], ["light", "Chiaro"]], theme, "Con \"Sistema\" segue il telefono"))}</form>`;
}

function profilePage() {
  const p = app.state.profile;
  const field = (id, name, label, value, attrs = "") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" value="${esc(value ?? "")}" ${attrs}></div>`;
  return `<form id="profile-form" class="settings">
    <section class="sgroup"><div class="scard form-grid two">
      ${field("pf-name", "name", "Nome", p.name, 'maxlength="100" autocomplete="off"')}
      ${field("pf-age", "age", "Età", p.age, 'type="number" inputmode="numeric" min="0" max="120"')}
      ${field("pf-h", "height", "Altezza (cm)", p.height, 'type="number" inputmode="numeric" min="0" max="260"')}
      ${field("pf-w", "startingWeight", "Peso iniziale (kg)", p.startingWeight, 'type="number" inputmode="decimal" min="0" max="500" step="0.1"')}
      <div class="field span2"><label for="pf-n">Note</label><textarea id="pf-n" name="notes" rows="3" maxlength="5000">${esc(p.notes)}</textarea></div>
    </div><p class="sgroup-note">Tutto facoltativo: l'app non lo usa per calcoli o consigli.</p></section>
    <button class="btn primary xl full" type="submit">Salva profilo</button>
  </form>`;
}

function programPage() {
  const p = app.state.profile;
  const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${label}</option>`;
  return `<div class="settings">
    <section class="sgroup"><h3 class="sgroup-title">Programmi</h3><div class="scard">${programsBlock()}</div></section>
    <section class="sgroup"><h3 class="sgroup-title">Durata e settimana</h3><div class="scard">
      <form id="program-form" class="stack"><div class="form-grid two"><div class="field"><label for="prog-weeks">Durata (settimane)</label><input id="prog-weeks" name="weeks" type="number" inputmode="numeric" min="1" max="52" required value="${weeksOf(app.state)}"></div><div class="field"><label for="prog-week">Settimana attuale</label><select id="prog-week" name="week">${Array.from({ length: weeksOf(app.state) }, (_, i) => opt(i + 1, app.today.program_week, `Settimana ${i + 1}`)).join("")}</select></div></div>
      <p class="subtle">Avanza da sola ogni lunedì (inizio: ${esc(fmtDate(p.startDate))}); cambiarla sposta la data di inizio.</p><button class="btn" type="submit">Aggiorna</button></form>
      ${pauseRow(p)}
    </div></section>
    <section class="sgroup"><h3 class="sgroup-title">Calendario</h3>${scheduleForm()}</section>
    <section class="sgroup"><h3 class="sgroup-title">Versioni precedenti</h3><div class="scard">${versionsBlock()}</div></section>
    ${standalone || !isAuthorProgram(app.state) ? "" : `<a class="btn ghost full" href="/api/original-pdf" target="_blank" rel="noopener">Scheda PDF</a>`}
  </div>`;
}

/** Copia automatica settimanale in Download (P0.4): quando è stata scritta l'ultima, o perché non riesce. */
function autoBackupRow() {
  if (!globalThis.Capacitor?.Plugins?.FileSave?.autoSave) return "";
  const last = lastAutoBackup();
  const when = last?.at ? `Ultima: ${esc(fmtDate(last.at.slice(0, 10)))} · ${esc(AUTO_BACKUP_FOLDER)}` : "Ancora nessuna copia";
  const failed = last?.failedAt ? `<small>Ultimo tentativo non riuscito: ${esc(last.error || "")}</small>` : "";
  return `<div class="summary-row"><i>${icon("history", "sm")}</i><div><strong>Copia automatica ogni settimana</strong><small>${when}. Tiene le ultime ${AUTO_BACKUP_KEEP}.</small>${failed}</div></div>`;
}

function dataPage() {
  const backup = localOnly()
    ? `<p class="subtle">Senza server i dati sono solo su questo telefono: disinstallando l'app o perdendo il telefono si perdono. Esporta un backup e tienilo altrove.</p>${autoBackupRow()}<button type="button" class="btn primary full" data-local-backup>${icon("download")}Esporta backup</button>`
    : standalone
    ? `<p class="subtle">Backup automatico ogni notte sul server (${esc(serverUrl())}). Per scaricare o ripristinare una copia apri l'app dal browser.</p>`
    : `<p class="subtle">Backup automatico ogni notte sul server. Qui scarichi una copia dei tuoi dati in JSON.</p><a class="btn primary full" href="/api/backup" download>${icon("download")}Scarica backup</a>`;
  const server = localOnly()
    ? `<p class="subtle">Hai un server vuoto? Collegalo: i dati di questo telefono vanno lì e restano anche qui.</p><button type="button" class="btn full" data-pair>${icon("link")}Collega a un server</button>${copyBeforeRestore ? `<button type="button" class="btn full" data-undo-restore>${icon("rotate-ccw")}Torna ai dati di prima del ripristino</button>` : ""}`
    : standalone ? `<p class="subtle">Server: ${esc(serverUrl())}</p><button type="button" class="btn full" data-server-address>${icon("link")}Cambia indirizzo</button><button type="button" class="btn full" data-unpair>Scollega dal server</button>` : "";
  return `<div class="settings">
    ${notSentPanel()}
    <section class="sgroup"><h3 class="sgroup-title">Backup</h3><div class="scard stack">${backup}</div></section>
    ${localOnly() || !standalone ? `<section class="sgroup"><h3 class="sgroup-title">Storico e ripristino</h3><div class="scard stack">${fileTools()}</div></section>` : ""}
    ${server ? `<section class="sgroup"><h3 class="sgroup-title">Server</h3><div class="scard stack">${server}</div></section>` : ""}
  </div>`;
}

function aboutPage() {
  const row = (ic, title, sub) => `<li><div class="srow"><span class="srow-ic">${icon(ic, "sm")}</span><span class="srow-text"><strong>${title}</strong><small>${sub}</small></span></div></li>`;
  return `<div class="settings">${group("", [
    row("package", localOnly() ? "Dati solo su questo telefono" : "Dati solo sul tuo server", localOnly() ? "Database dell'app: nessuna copia altrove finché non esporti un backup." : "Più una copia su questo dispositivo, che l'uscita cancella."),
    row("user", "Accesso protetto", "Sessioni revocabili, tentativi di accesso limitati."),
    row("wifi-off", "Nessun servizio di terzi", "Niente pubblicità né analisi d'uso. Orologio e Health Connect solo se li accendi."),
    row("smartphone", `Adnixus${appVersion() === "?" ? "" : ` ${esc(appVersion())}`}`, `Caratteri Inter e Barlow Semi Condensed (<a href="/static/fonts/LICENSE-Inter.txt" target="_blank" rel="noopener">SIL OFL 1.1</a>, <a href="/static/fonts/LICENSE-Barlow.txt" target="_blank" rel="noopener">SIL OFL 1.1</a>), icone Lucide (<a href="/static/js/LICENSE-lucide.txt" target="_blank" rel="noopener">ISC</a>).`),
  ].join(""))}</div>`;
}

const SECTIONS = {
  workout: ["Seduta", workoutPage],
  program: ["Programma e calendario", programPage],
  tracking: ["Cosa segui", trackingPage],
  reminders: ["Promemoria", remindersPage],
  look: ["Aspetto", lookPage],
  profile: ["Profilo", profilePage],
  android: ["App Android", () => `<div class="settings">${androidPanel()}</div>`],
  watch: ["Dati dall'orologio", () => `<div class="settings">${watchPanel()}</div>`],
  data: ["Backup e ripristino", dataPage],
  access: ["Accesso e dispositivi", () => `<div class="settings">${sessionPanel()}</div>`],
  log: ["Diario dell'app", () => `<div class="settings">${appLogPanel()}</div>`],
  about: ["Privacy e informazioni", aboutPage],
};

export function render() {
  const sec = SECTIONS[ui.section];
  if (!sec) return rootPage();
  return `<div class="settings-page"><button type="button" class="link-btn back-row" data-settings-back>${icon("chevron-left", "sm")}Impostazioni</button><h2 class="settings-title" tabindex="-1">${esc(sec[0])}</h2>${sec[1]()}</div>`;
}

/** Indietro di Android in una pagina delle impostazioni: si torna all'elenco. */
export function back() {
  if (!ui.section) return false;
  ui.section = null;
  app.render();
  return true;
}
export const resetUi = () => (ui.section = null);
export function afterRender() {
  if (ui.focusTitle) document.querySelector(".settings-title")?.focus({ preventScroll: true });
  ui.focusTitle = false;
}

export async function onClick(t) {
  if (t.dataset.section) {
    ui.section = t.dataset.section;
    ui.focusTitle = true;
    window.scrollTo({ top: 0, behavior: "instant" });
    return true;
  }
  if (t.matches("[data-settings-back]")) return back(), false;
  if (t.matches("[data-program-new], [data-program-use]")) {
    if (app.today?.active_session) return toast("Prima concludi la seduta in corso"), false;
    const next = t.dataset.programUse ? app.state.programs.find((p) => p.id === t.dataset.programUse) : { name: `Programma ${(app.state.programs?.length || 0) + 2}`, ...EMPTY_PROGRAM };
    const toCheck = next?.programFile?.checks?.length ? ` Ha ${next.programFile.checks.length} punti da verificare sul documento originale.` : "";
    if (!next || !confirm(`Passare a «${next.name}»? Riparte dalla settimana 1; «${programNameOf(app.state)}» resta tra i tuoi programmi.${toCheck}`)) return false;
    app.state = activateProgram(app.state, next, newProgramId, isoDate());
    await persistState();
    await loadAll();
    toast(`Programma in uso: ${next.name}`);
    return true;
  }
  if (t.matches("[data-program-import]")) return openImport(), false;
  if (t.matches("[data-history-csv]")) {
    const all = await request("/api/v1/workout-sessions?status=done&limit=500").catch(() => ({ items: app.sessions }));
    await saveFile(`fitweek-storico-${isoDate()}.csv`, historyCsv(app.state, all.items), "text/csv");
    return false;
  }
  if (t.matches("[data-pair]")) return openPairing(), false;
  if (t.matches("[data-undo-restore]")) {
    if (!confirm("Tornare ai dati di prima dell'ultimo ripristino? Quelli di adesso vengono sostituiti.")) return false;
    const r = await undoRestore(request);
    copyBeforeRestore = false;
    if (!r.ok) return toast(r.error), true;
    await loadAll();
    toast("Rimessi i dati di prima del ripristino");
    return true;
  }
  if (t.matches("[data-unpair]")) return disconnect(), false;
  if (t.matches("[data-server-address]")) return openServerAddress(), false;
  if (t.matches("[data-local-backup]")) {
    const file = await request("/api/backup");
    const saved = await saveFile(`fitweek-backup-${isoDate().replaceAll("-", "")}.json`, JSON.stringify(file), "application/json").catch((e) => toast(e.message, { timeout: 7000 }));
    const n = file.workout_sessions.length;
    if (saved) toast(`Backup esportato: ${n} ${n === 1 ? "seduta" : "sedute"}`);
    return false;
  }
  if (t.matches("[data-program-duplicate]")) {
    if ((app.state.programs?.length || 0) >= 20) return toast("Hai già 20 programmi: eliminane uno per duplicare"), false;
    app.state = duplicateProgram(app.state, newProgramId, isoDate());
    await persistState();
    toast(`Copia di «${programNameOf(app.state)}» tra i tuoi programmi`);
    return true;
  }
  if (t.dataset.programExport != null) {
    const p = t.dataset.programExport ? app.state.programs.find((x) => x.id === t.dataset.programExport) : { ...app.state, name: programNameOf(app.state) };
    return openExport(p), false;
  }
  if (t.dataset.checkOpen) return openCheck(Number(t.dataset.checkOpen)), false;
  if (t.dataset.programChecked) {
    const all = t.dataset.programChecked === "all";
    const checks = all ? [] : app.state.programFile.checks.filter((_, i) => i !== Number(t.dataset.programChecked));
    app.state = { ...app.state, programFile: { ...app.state.programFile, checks } };
    await persistState();
    toast(all || !checks.length ? "Tutto verificato" : "Punto verificato");
    return true;
  }
  if (t.dataset.revisionView) return openRevision(revisionsOf(app.state).find((r) => r.id === t.dataset.revisionView)), false;
  if (t.dataset.programDrop) {
    const gone = app.state.programs.find((p) => p.id === t.dataset.programDrop);
    const before = app.state;
    app.state = dropProgram(app.state, gone.id);
    await persistState();
    removalToast(`${gone.name} eliminato`, () => (app.state = { ...app.state, programs: before.programs, exerciseArchive: before.exerciseArchive }), () => persistState().then(() => app.render()));
    return true;
  }
  if (t.dataset.programPause) {
    const p = app.state.profile;
    if (t.dataset.programPause === "pause") p.pausedSince = isoDate();
    else {
      p.startDate = resumedStart(p.startDate, p.pausedSince, isoDate());
      p.pausedSince = null;
    }
    await persistState();
    await loadAll();
    toast(p.pausedSince ? "Programma in pausa" : "Programma ripreso");
    return true;
  }
  if (t.dataset.rejectedOp) {
    const index = Number(t.dataset.rejectedIndex);
    if (t.dataset.rejectedOp === "retry") retryRejected(index);
    else if (confirm("Scartare questa modifica? Non sarà più recuperabile.")) dropRejected(index);
    return true;
  }
  if (t.dataset.rejectedState) {
    if (t.dataset.rejectedState === "retry") await retryRejectedState();
    else if (confirm("Scartare queste modifiche? Non saranno più recuperabili.")) dropRejectedState();
    return true;
  }
  if (t.dataset.native === "test") return testNotification(), false;
  if (t.dataset.native === "sync") {
    await syncNotifications({ ask: true });
    toast(nativeStatus.error ? "Errore: " + nativeStatus.error : `${nativeStatus.scheduled} notifiche programmate`);
    return true;
  }
  if (t.dataset.native === "exact") return openExactAlarmSettings(), false;
  if (t.dataset.watch === "connect") return await connectHealth().catch((e) => toast(e.message)), false;
  if (t.dataset.watch === "settings") return openHealthSettings(), false;
  if (t.dataset.watch === "import") {
    await importHealth({ force: true });
    toast(healthStatus.error ? `Importazione non riuscita: ${healthStatus.error}` : healthStatus.imported ? `${healthStatus.imported} valori importati` : "Nessun dato nuovo");
    return false; // il riquadro si ridisegna con "fitweek:health-status"
  }
  if (t.matches("[data-applog-copy]")) {
    const health = await serverHealth().catch(() => null);
    const text = diagnosticText({ server: standalone ? serverUrl() : "", serverVersion: health?.version, pending: pendingCount(), rejected: rejected().length });
    copyText(text).then(() => toast("Diagnostica copiata"), () => toast("Copia non riuscita"));
    return false;
  }
  if (t.matches("[data-applog-send]")) {
    toast((await sendLogs()) ? "Diario inviato" : "Invio non riuscito: riprovo da solo");
    return true;
  }
  if (t.dataset.native === "update") return startUpdate(), false;
  if (t.dataset.native === "install-ready") return startReadyInstall(), false;
  if (t.dataset.native === "check") {
    const up = await checkForUpdate({ user: true });
    toast(updateStatus.error ? `Controllo non riuscito: ${updateStatus.error}` : up ? `Adnixus ${up.version} è disponibile` : "L'app è aggiornata");
    return false; // il riquadro si ridisegna da solo quando cambia lo stato dell'aggiornamento
  }
  if (t.matches("[data-rem-new]")) return reminderForm(), false;
  if (t.dataset.remEdit) {
    const r = rem.items.find((x) => x.id === t.dataset.remEdit);
    if (r) reminderForm(r);
    return false;
  }
  if (t.dataset.revokeSession) {
    try {
      await request(`/api/v1/sessions/${encodeURIComponent(t.dataset.revokeSession)}`, { method: "DELETE" });
      await loadSessions();
      toast("Accesso revocato");
    } catch (e) {
      toast("Non riuscito: " + e.message);
    }
    return true;
  }
  if (t.dataset.action === "logout" || t.dataset.action === "logout-all") {
    const all = t.dataset.action === "logout-all";
    if (all && !confirm("Uscire da tutti i dispositivi?")) return false;
    await signOut({ all });
    return false;
  }
  if (t.matches("[data-import-backup]")) {
    const file = document.getElementById("import-file").files[0];
    if (!file) return toast("Seleziona un file di backup"), false;
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch {
      return toast("File non leggibile"), false;
    }
    if (!isBackup(obj)) return toast("Non è un backup di Adnixus"), false;
    if (!confirm(restoreConfirmText(obj, { local: localOnly() }))) return false;
    try {
      let out;
      if (localOnly()) { // sul telefono: validazione, copia di prima, verifica (D-107)
        const r = await restoreOnPhone(obj, request);
        if (!r.ok) return toast(r.error, { timeout: 9000 }), true;
        out = r.out;
        copyBeforeRestore = true;
      } else out = await request("/api/v1/restore", { method: "POST", body: obj });
      await loadAll();
      toast(restoreDoneText(out), { timeout: 7000 });
    } catch (e) {
      toast(`Ripristino rifiutato: ${e.message}${e.field ? ` (${e.field})` : ""}`, { timeout: 7000 });
    }
    return true;
  }
  return false;
}


/** Pagine con salvataggio al tocco: nessun pulsante "Salva" per una preferenza. */
async function autosave(form) {
  const data = Object.fromEntries(new FormData(form));
  if (form.id === "prefs-form") {
    const unit = data.massUnit === "lb" ? "lb" : "kg";
    // cambiando unità il passo torna quello tipico della nuova (2,5 kg o 5 lb): l'elenco dei passi è cambiato
    setPrefs({ massUnit: unit, restSeconds: num(data.restSeconds, 90), kgStep: unit === massUnit() ? num(data.kgStep, defaultStep(unit)) : defaultStep(unit), sound: data.sound === "on", goals: data.goals === "on", vibrate: data.vibrate === "on", awake: data.awake === "on", compareWith: data.compareWith === "day" ? "day" : "movement" });
    return true;
  }
  if (form.id === "look-form") {
    if (data.theme !== storage.get(THEME_KEY, "auto")) log("info", "prefs", `Tema: ${data.theme}`);
    storage.set(THEME_KEY, data.theme);
    applyTheme(data.theme);
    return true;
  }
  if (form.id === "schedule-form") {
    const { rotation, ...days } = data;
    app.state.schedule = Object.fromEntries(Object.entries(days).filter(([, r]) => r));
    app.state.rotation = rotation === "on";
    if (await persistState()) await loadAll(); // la giornata di oggi dipende dal calendario
    return true;
  }
  if (form.id === "tracking-form") {
    app.state.features = Object.fromEntries(OPTIONAL_TRACKING.map(([k]) => [k, data[k] === "on"]));
    if (await persistState()) await loadAll(); // agenda, promemoria e notifiche si rifiltrano con le nuove scelte
    return true;
  }
  return false;
}

export async function onChange(t) {
  const auto = t.closest("form[data-autosave]");
  if (auto) return autosave(auto);
  if (t.matches("[data-github-updates]")) return setGithubChecks(t.checked), false;
  if (!t.dataset.remToggle) return false;
  const r = rem.items.find((x) => x.id === t.dataset.remToggle);
  if (!r) return false;
  await saveReminder(r.id, r, { enabled: t.checked }, false);
  return true;
}

export async function onSubmit(form, data) {
  if (form.id === "program-name-form") {
    app.state.programName = String(data.name).trim();
    await persistState();
    toast(`Programma rinominato: ${app.state.programName}`);
    return true;
  }
  if (form.id === "program-form") {
    try {
      const weeks = Math.min(52, Math.max(1, Math.round(num(data.weeks, weeksOf(app.state)))));
      if (weeks !== weeksOf(app.state)) {
        app.state.programWeeks = weeks;
        await persistState();
      }
      const week = Math.min(weeks, num(data.week, 1));
      await request("/api/v1/program-week", { method: "PUT", body: { week } });
      await loadAll();
      toast(`Programma di ${weeks} settimane, settimana ${week}`);
    } catch (e) {
      toast("Non riuscito: " + e.message);
    }
    return true;
  }
  if (form.id === "profile-form") {
    // Solo i campi del modulo: budget, riferimenti e polvere (dati legacy, D-049) restano come sono.
    Object.assign(app.state.profile, {
      name: data.name.trim(), age: optNum(data.age), height: optNum(data.height),
      startingWeight: optNum(data.startingWeight), notes: data.notes || "",
    });
    if (await persistState()) toast("Profilo aggiornato");
    return true;
  }
  return false;
}
