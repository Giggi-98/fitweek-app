// Avvio, routing (hash) e delega degli eventi verso la vista attiva.
import { net, probeServer, request, serverHealth, workOffline } from "./api.js";
import { initAppLog, log, setLogVersion } from "./applog.js";
import * as cache from "./cache.js";
import { initToken, isHttpUrl, localOnly, serverUrl, setLocalOnly, setServerUrl, setToken, standalone, token, validServerUrl } from "./platform.js";
import { app, loadAll, refreshDaily, refreshExtras, refreshState, refreshWorkouts, syncState } from "./store.js";
import { applyDynamicStyles, fitTabStrips, initModal, markStripEnd, modalOpen, openModal, TAB_ITEMS, TAB_LISTS, tabKey, toast } from "./ui.js";
import { startLive, stopLive } from "./live.js";
import { openStatus } from "./status.js";
import { keepAwake } from "./workout/awake.js";
import { initWatch, sendState } from "./wear.js";
import { pollLiveHeart } from "./watch.js";
import { mountCharts } from "./chart.js";
import { openReminder, openWeighIn, startReminders } from "./reminders.js";
import { initNative } from "./native.js";
import { $, $$, fmtDate, normalizeTime } from "./util.js";
import { tracks } from "./constants.js";
import { icon } from "./icons.js";
import { enter, transition } from "./motion.js";
import * as dashboard from "./views/dashboard.js";
import * as progress from "./views/progress.js";
import * as settings from "./views/settings.js";
import * as training from "./views/training.js";
import { flush, holdReplication, pendingCount, replicationHold, resumeReplication, startQueue } from "./workout/queue.js";
import { linkStatus, savedLink } from "./pairing.js";
import { signOut } from "./logout.js";
import { addRest, initRestTimer, prefs, stopRest } from "./workout/timer.js";

// Diario dell'app (D-067): per primo, così raccoglie anche gli errori dell'avvio.
initAppLog({ platform: standalone ? "app" : globalThis.Capacitor?.isNativePlatform?.() ? "shell" : "web" });
(globalThis.Capacitor?.Plugins?.App?.getInfo?.() ?? serverHealth()).then((i) => setLogVersion(i.version), () => setLogVersion("?"));
settings.applyTheme();

const VIEWS = {
  dashboard: { title: "Oggi", mod: dashboard, eyebrow: () => fmtDate(app.today?.date || "") },
  training: { title: "Palestra", mod: training, eyebrow: () => `Settimana ${app.today?.program_week ?? ""} di ${app.today?.program_weeks ?? ""}${app.today?.paused ? " · in pausa" : ""}` },
  progress: { title: "Progressi", mod: progress },
  settings: { title: "Impostazioni", mod: settings },
};
const current = () => VIEWS[app.view].mod;

function render() {
  if (!app.state) return;
  const y = window.scrollY;
  $("#content").innerHTML = current().render();
  hydrateIcons($("#content"));
  applyDynamicStyles($("#content"));
  fitTabStrips($("#content"));
  keepAwake(Boolean(app.today?.active_session) && prefs().awake); // in palestra lo schermo resta acceso, se l'utente lo vuole
  sendState(); // l'orologio vede la stessa prossima serie (solo se è cambiata)
  mountCharts($("#content"));
  window.scrollTo({ top: y });
  current().afterRender?.();
  refocusTab();
}

/** Sostituisce i segnaposto [data-icon] con le icone SVG (HTML statico e viste). */
function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    el.outerHTML = icon(el.dataset.icon, el.dataset.iconClass || "");
  });
}
hydrateIcons();
app.render = render;

function updateHttpWarning() {
  const url = standalone ? ($("#srv")?.value || serverUrl()) : location.origin;
  $("#http-warning")?.classList.toggle("hidden", !isHttpUrl(url));
}

function showLogin(message = "") {
  stopLive();
  $("#boot")?.classList.add("hidden");
  $("#login").classList.remove("hidden");
  $("#shell").classList.add("hidden");
  if (standalone) {
    $("#local-only-offer").classList.remove("hidden");
    $("#server-field").classList.remove("hidden");
    if (!$("#srv").value) $("#srv").value = serverUrl();
  }
  updateHttpWarning();
  $("#login-error").textContent = message;
  $("#login input[name=password]")?.focus();
}
// Credenziali scadute (D-105): nell'app autonoma con i dati già aperti si continua sulla copia del telefono e
// l'invio resta sospeso finché l'utente non rifà l'accesso (Stato dei dati). Altrimenti si torna all'accesso.
const authExpired = () => holdReplication("auth") && toast("Accesso al server scaduto: continui sul telefono. Per inviare, accedi di nuovo da Stato dei dati.", { timeout: 8000 });
net.onAuth = authExpired; // letture: rispondono dalla copia del telefono (api.js)
app.onUnauthorized = () => {
  if (standalone && app.state) return authExpired(); // scritture: restano in coda
  setToken(null);
  showLogin();
};
export function signInAgain() {
  setToken(null);
  showLogin("Accedi di nuovo: le modifiche fatte nel frattempo restano sul telefono e partono dopo l'accesso.");
}

/** Il server collegato è ancora lo stesso archivio? Se è un altro o è stato ripristinato, l'invio si sospende
 *  e decide l'utente (D-105). Un server più vecchio senza /sync/info non si controlla. */
async function checkLink() {
  const link = savedLink();
  if (!standalone || localOnly() || !link) return;
  const info = await request("/api/v1/sync/info", { fresh: true }).catch(() => null);
  const status = info && linkStatus(link, info);
  if (status === "other-server" || status === "restored") {
    if (holdReplication(status)) toast(status === "restored" ? "Il server è stato ripristinato da un backup: l'invio è sospeso. Decidi da Stato dei dati." : "All'indirizzo del server c'è un altro archivio: l'invio è sospeso. Decidi da Stato dei dati.", { timeout: 10000 });
  }
}

function route() {
  const name = location.hash.replace("#", "") || "dashboard";
  const next = VIEWS[name] ? name : "dashboard";
  const changed = next !== app.view || !$("#content").innerHTML;
  const apply = () => {
    app.view = next;
    $("#page-title").textContent = VIEWS[next].title;
    $("#page-eyebrow").textContent = VIEWS[next].eyebrow?.() || "";
    document.title = `${VIEWS[next].title} · FitWeek`;
    $$("[data-view]").forEach((n) => {
      const on = n.dataset.view === next;
      n.classList.toggle("active", on);
      if (on) n.setAttribute("aria-current", "page");
      else n.removeAttribute("aria-current");
    });
    if (changed) training.resetUi();
    render();
    if (changed) {
      window.scrollTo({ top: 0, behavior: "instant" });
      enter($("#content"));
    }
  };
  if (changed && app.state) transition(apply);
  else apply();
}

const OFFLINE_OFFER_MS = 2500;
let started = false;
async function boot() {
  await initToken();
  if (standalone && !token() && !localOnly()) return showLogin();
  // App autonoma con una copia locale: se il server tarda, si propone di lavorare offline invece di aspettare.
  const offer = standalone && cache.get("/api/state")
    ? setTimeout(() => $("#boot-offline")?.classList.remove("hidden"), OFFLINE_OFFER_MS)
    : null;
  try {
    await loadAll();
  } catch (e) {
    clearTimeout(offer);
    if (e.status === 401) return app.onUnauthorized();
    // App autonoma senza rete e senza una copia locale (primo avvio): si torna all'accesso, dove si può
    // anche correggere l'indirizzo del server.
    if (standalone) return showLogin(`Server non raggiungibile (${e.message}). Controlla la rete o l'indirizzo.`);
    $("#boot").textContent = `Impossibile caricare i dati (${e.message}). Riprova tra poco.`;
    return;
  }
  clearTimeout(offer);
  $("#boot-offline")?.classList.add("hidden");
  $("#login").classList.add("hidden");
  $("#boot")?.classList.add("hidden");
  $("#shell").classList.remove("hidden");
  if (!started) {
    started = true;
    startQueue();
    initRestTimer();
    initWatch({
      sessionId: () => app.today?.active_session?.id || null,
      state: training.watchState,
      onStart: () => training.startFromWatch() && render(),
      onSet: (set) => training.setFromWatch(set) && render(),
      onHeart: () => pollLiveHeart(),
    });
    window.addEventListener("fitweek:rest", () => sendState());
    initModal();
    startReminders();
    initNative({
      openReminderById: (id) => {
        const item = app.agenda.find((i) => i.id === id);
        if (!item) return;
        if (item.action === "start_workout") location.hash = "#training";
        else openReminder(item);
      },
      openShortcut,
    });
  } else {
    flush();
  }
  route();
  if (!localOnly()) startLive(applyRemote); // senza server non c'è nessuno da ascoltare
  checkLink();
}

// ---- modifiche arrivate da un altro dispositivo (avvisi in tempo reale, live.js) ---------------------
const WORKOUT_DOMAINS = new Set(["workout-sessions", "workout-heart"]);
const EXTRA_DOMAINS = new Set(["exercise-notes"]);

/** Rilegge solo i domini cambiati altrove, senza toccare le modifiche di questo dispositivo ancora in coda. */
async function applyRemote(domains) {
  if (!app.state) return;
  const has = (set) => domains.some((d) => set.has(d));
  try {
    if (domains.includes("restore")) {
      if (pendingCount()) return; // dati locali più recenti: al prossimo ritorno sull'app si rilegge tutto
      await loadAll();
    } else {
      const work = [];
      if (domains.includes("state")) work.push(refreshState());
      if (has(WORKOUT_DOMAINS) && !pendingCount()) work.push(refreshWorkouts());
      if (has(EXTRA_DOMAINS)) work.push(refreshExtras());
      if (domains.some((d) => d !== "state" && !WORKOUT_DOMAINS.has(d) && !EXTRA_DOMAINS.has(d))) work.push(refreshDaily());
      await Promise.all(work);
    }
  } catch {
    return; // server di nuovo irraggiungibile: restano i dati che ci sono
  }
  renderWhenIdle();
}

/** Ridisegna appena l'utente non sta scrivendo, non ha campi lasciati a metà né una finestra aperta: un dato
 *  arrivato da fuori non deve portargli via quello che sta compilando. */
let renderLater = null;
/** Un campo del contenuto cambiato e non ancora salvato (anche senza fuoco), o un file scelto e non caricato. */
const unsaved = () => [...document.querySelectorAll("#content input, #content textarea")].some((f) =>
  f.type === "file" ? f.files?.length > 0 : f.type === "checkbox" || f.type === "radio" ? f.checked !== f.defaultChecked : f.value !== f.defaultValue);

function renderWhenIdle() {
  clearTimeout(renderLater);
  const el = document.activeElement;
  const typing = el?.matches?.("input, textarea, select") && el.closest("#content");
  if (modalOpen() || typing || unsaved()) return void (renderLater = setTimeout(renderWhenIdle, 1500));
  render();
}

// ---- scorciatoie: icona dell'app su Android (native.js) e tastiera sul computer --------------------
/** Azioni rapide comuni: aprire la palestra, registrare il peso. Una scorciatoia sconosciuta (anche "meal" delle
 *  app compilate prima della 1.23, D-049) apre Oggi invece di registrare qualcos'altro. */
function openShortcut(action) {
  if (!app.state) return;
  if (action === "training") location.hash = "#training";
  else if (action === "weight" && tracks(app.state.features, "weight")) openWeighIn();
  else location.hash = "#dashboard";
}

const VIEW_KEYS = { 1: "dashboard", 2: "training", 3: "progress", 4: "settings" };
function openKeys() {
  const line = (k, text) => `<div class="summary-row"><i><kbd>${k}</kbd></i><div><strong>${text}</strong></div></div>`;
  openModal(
    `<h2 id="modal-title">Tasti rapidi</h2>
    <div class="summary-list">${Object.entries(VIEW_KEYS).map(([k, v]) => line(k, VIEWS[v].title)).join("")}${line("P", "Pesata")}${line("?", "Questo elenco")}</div>
    <div class="modal-secondary"><button type="button" data-m="close">Chiudi</button></div>`,
    (t) => t.dataset.m === "close",
  );
}
document.addEventListener("keydown", (e) => {
  if (!app.state || e.ctrlKey || e.metaKey || e.altKey || modalOpen() || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  const key = e.key.toLowerCase();
  if (VIEW_KEYS[key]) location.hash = `#${VIEW_KEYS[key]}`;
  else if (key === "p") openShortcut("weight");
  else if (e.key === "?") openKeys();
  else return;
  e.preventDefault();
});

// ---- eventi --------------------------------------------------------------------------------
window.addEventListener("hashchange", route);
document.addEventListener("scroll", (e) => e.target.classList?.contains("scrolls") && markStripEnd(e.target), true);

document.addEventListener("click", async (e) => {
  if (e.target.closest("#modal")) return; // gestiti dalla modale stessa
  if (e.target.closest("#work-offline")) return workOffline();
  if (e.target.closest("#local-only")) {
    setLocalOnly(true);
    log("info", "app", "Uso senza server scelto all'accesso");
    return boot();
  }
  const nav = e.target.closest("[data-view]");
  if (nav) {
    e.preventDefault();
    location.hash = nav.dataset.view;
    return;
  }
  if (e.target.closest("#rest-plus")) return addRest(15);
  if (e.target.closest("#rest-stop")) return stopRest();
  if (e.target.closest("#logout")) return signOut();
  if (e.target.closest("#sync")) return openStatus(signInAgain);
  const target = e.target.closest("button, [data-action], [role=button]");
  if (!target || !app.state || !current().onClick) return;
  try {
    if (await current().onClick(target)) render();
  } catch (err) {
    toast("Errore: " + err.message);
  }
});

// Schede e gruppi di opzioni (role=tablist, role=radiogroup): frecce, Inizio e Fine scelgono e attivano la scheda, come un tocco. La vista viene
// ridisegnata, quindi il fuoco va rimesso sulla scheda attiva dello stesso elenco (vedi `refocusTab`).
let tabToRefocus = null;
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || !e.target.matches?.(TAB_ITEMS)) return;
  const next = tabKey(e.target, e.key);
  if (!next) return;
  e.preventDefault();
  if (next === e.target) return;
  tabToRefocus = e.target.closest(TAB_LISTS).getAttribute("aria-label");
  next.focus();
  next.click();
  setTimeout(() => (tabToRefocus = null), 2000); // se la vista non si ridisegna, niente fuoco spostato più tardi
});
function refocusTab() {
  if (tabToRefocus == null) return;
  const list = [...document.querySelectorAll(TAB_LISTS)].find((l) => l.getAttribute("aria-label") === tabToRefocus);
  tabToRefocus = null;
  list?.querySelector('[aria-selected="true"], [aria-checked="true"]')?.focus({ preventScroll: true });
}

// Elementi cliccabili non-button (es. voci del diario): Invio/Spazio come un click.
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[role=button]:not(button)")) {
    e.preventDefault();
    e.target.click();
  }
});

document.addEventListener("change", async (e) => {
  if (e.target.closest("#modal") || !app.state) return;
  if (await current().onChange?.(e.target)) render();
});
document.addEventListener("input", (e) => {
  if (e.target.id === "srv") updateHttpWarning();
  if (e.target.classList?.contains("time24")) {
    const v = normalizeTime(e.target.value);
    if (v !== e.target.value) e.target.value = v;
  }
  if (app.state) current().onInput?.(e.target);
});

document.addEventListener("submit", async (e) => {
  const form = e.target;
  e.preventDefault();
  if (form.closest("#modal")) return;
  const data = Object.fromEntries(new FormData(form));
  if (form.id === "login-form") {
    try {
      if (standalone) {
        if (!validServerUrl(data.server)) throw new Error("Indirizzo del server non valido (es. http://192.168.1.10:8088)");
        setServerUrl(data.server);
      }
      const out = await request("/api/login", { method: "POST", body: { password: data.password, ...(standalone ? { client: "app" } : {}) } });
      if (standalone) await setToken(out.token);
      if (replicationHold() === "auth") resumeReplication().then(() => syncState()); // di nuovo dentro: parte ciò che è rimasto
      $("#login-error").textContent = "";
      $("#pw").value = "";
      await boot();
    } catch (err) {
      $("#login-error").textContent = err.message;
    }
    return;
  }
  try {
    if (await current().onSubmit?.(form, data)) render();
  } catch (err) {
    toast("Errore: " + err.message);
  }
});

// Tornando sull'app (es. dopo ore) o quando il server torna raggiungibile, invia ciò che è in attesa e
// aggiorna "oggi" e le sedute.
async function resync() {
  if (!app.state) return;
  await flush();
  await syncState();
  if (pendingCount()) return; // dati locali più recenti del server: non sovrascrivere
  try {
    await Promise.all([refreshWorkouts(), refreshDaily(), refreshState()]);
    $("#page-eyebrow").textContent = VIEWS[app.view].eyebrow?.() || ""; // il giorno può essere cambiato
    if (app.view !== "training") render();
  } catch {
    /* offline: resta con i dati locali */
  }
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && resync());
net.onBack = resync;

// Al ritorno della rete partono anche le modifiche allo stato rimaste sul telefono.
window.addEventListener("online", () => syncState());
setInterval(() => {
  if (!app.state) return;
  syncState();
  probeServer();
}, 20_000);

boot();
