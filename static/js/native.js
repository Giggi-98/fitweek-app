// Integrazione con l'app Android (Capacitor). Nel browser non fa nulla.
// Il bridge Capacitor è iniettato dall'app nella pagina caricata dal server: nessuna dipendenza
// nel codice web, nessun build step.
import { request } from "./api.js";
import { log } from "./applog.js";
import { drainNative, startNativeLog } from "./nativelog.js";
import { activeReminder } from "./constants.js";
import { buildSchedule } from "./schedule.js";
import { app } from "./store.js";
import { icon } from "./icons.js";
import { closeModal, modalOpen, openModal, toast } from "./ui.js";
import { checkForUpdate, installReady, installUpdate, readyUpdate, updateStatus } from "./update.js";
import { esc } from "./util.js";
import { importHealth, startLiveHeart } from "./watch.js";
import { restEnd } from "./workout/timer.js";

const cap = () => globalThis.Capacitor;
export const isNative = () => Boolean(cap()?.isNativePlatform?.());
const LN = () => cap()?.Plugins?.LocalNotifications;
const AppPlugin = () => cap()?.Plugins?.App;
const CHANNEL = "promemoria";

export const nativeStatus = { permission: "unknown", exact: "unknown", scheduled: 0, lastSync: null, error: null };

async function ensurePermission(ask) {
  const ln = LN();
  let { display } = await ln.checkPermissions();
  if (display !== "granted" && ask) ({ display } = await ln.requestPermissions());
  nativeStatus.permission = display;
  try {
    nativeStatus.exact = (await ln.checkExactNotificationSetting()).exact_alarm;
  } catch {
    nativeStatus.exact = "n/d";
  }
  return display === "granted";
}

let syncing = null;
const TEST_ID = 999999;
const REST_ID = 999998; // fine del recupero con l'app in secondo piano (non è un promemoria: il riallineamento la lascia)
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Riallinea le notifiche dei prossimi 14 giorni ai promemoria. Prima programma le nuove (stesso id = sostituita),
 *  poi toglie solo quelle non più previste: se la programmazione fallisce restano quelle di prima. */
export function syncNotifications({ ask = false } = {}) {
  if (!isNative() || !LN()) return Promise.resolve();
  syncing ??= (async () => {
    try {
      if (!(await ensurePermission(ask))) return;
      const ln = LN();
      await ln.createChannel({ id: CHANNEL, name: "Promemoria", description: "Palestra, pesata, sonno e altri promemoria", importance: 5, vibration: true, visibility: 1 });
      const [{ items }, agenda] = await Promise.all([request("/api/v1/reminders"), request("/api/v1/agenda")]);
      const now = new Date();
      // Senza rete l'agenda in memoria può essere di un altro giorno: il suo stato non vale per oggi.
      const todays = agenda.date === isoLocal(now) ? agenda.items : [];
      const state = new Map(todays.map((i) => [i.id, i.state]));
      const snoozed = new Map(todays.filter((i) => i.state === "snoozed").map((i) => [i.id, new Date(i.due_at)]));
      // I promemoria di pasti e spesa (D-049) e quelli di ciò che l'utente non segue (D-052) non si programmano:
      // quelli già sul telefono sono tolti qui sotto.
      const plan = buildSchedule(items.filter((r) => activeReminder(r, app.state.features)), state, now, 14, snoozed);
      const pending = await ln.getPending();
      if (plan.length) {
        await ln.schedule({
          notifications: plan.map((n) => ({
            id: n.id, title: n.title, body: n.body, extra: n.extra, channelId: CHANNEL,
            schedule: { at: n.at, allowWhileIdle: true },
          })),
        });
      }
      const wanted = new Set(plan.map((n) => n.id));
      const obsolete = pending.notifications.filter((n) => !wanted.has(n.id) && n.id !== TEST_ID && n.id !== REST_ID);
      if (obsolete.length) await ln.cancel({ notifications: obsolete.map((n) => ({ id: n.id })) });
      Object.assign(nativeStatus, { scheduled: plan.length, lastSync: new Date(), error: null });
    } catch (e) {
      nativeStatus.error = e.message || String(e);
    } finally {
      syncing = null;
      window.dispatchEvent(new Event("fitweek:native-synced"));
    }
  })();
  return syncing;
}

export async function testNotification() {
  if (!(await ensurePermission(true))) return toast("Notifiche non consentite: abilitale nelle impostazioni del telefono");
  await LN().schedule({ notifications: [{ id: TEST_ID, title: "Adnixus", body: "Notifica di prova: funziona!", channelId: CHANNEL, schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true } }] });
  toast("Notifica di prova tra 5 secondi: puoi chiudere l'app");
}

export async function openExactAlarmSettings() {
  try {
    await LN().changeExactNotificationSetting();
  } catch {
    toast("Impostazione non disponibile su questo telefono");
  }
}

/** Scarica l'aggiornamento e apre l'installatore di Android, dicendo all'utente cosa succede. */
export async function startUpdate() {
  toast("Scarico l'aggiornamento…", { timeout: 60000 });
  if (await installUpdate()) toast("Aggiornamento scaricato: conferma l'installazione nella finestra di Android", { timeout: 8000 });
  else toast(`Aggiornamento non riuscito: ${updateStatus.error || "riprova"}`, { timeout: 8000 });
}

/** Apre l'installatore con l'APK già scaricato in background (D-066). */
export async function startReadyInstall() {
  if (await installReady()) toast("Conferma l'installazione nella finestra di Android", { timeout: 8000 });
  else toast(`Installazione non riuscita: ${updateStatus.error || "riprova"}`, { timeout: 8000 });
}

/** APK pronto: una finestra, ma non sopra un'altra finestra né durante una seduta (lì basta un avviso). */
function offerReady(r) {
  if (modalOpen() || app.today?.active_session) {
    toast(`Adnixus ${r.version} è pronta`, { action: "Installa", timeout: 12000, onAction: startReadyInstall });
    return;
  }
  openModal(
    `<h2 id="modal-title">Adnixus ${esc(r.version)} è pronta</h2>
    <p class="subtle">L'aggiornamento è già scaricato e verificato. I tuoi dati e l'accesso restano; Android ti chiederà di confermare l'installazione.</p>
    <button type="button" class="btn primary xl full" data-m="install">${icon("download")}Installa ora</button>
    <div class="modal-secondary"><button type="button" data-m="close">Più tardi</button></div>`,
    (t) => {
      if (t.dataset.m === "install") return startReadyInstall(), true;
      return t.dataset.m === "close";
    },
  );
}

// version_code già annunciati in questa apertura dell'app: un avviso per versione, non uno a ogni ritorno; "pronta"
// ha il suo, perché la stessa versione prima si annuncia disponibile e poi, scaricata, pronta
let announced = 0, announcedReady = 0;
/** Controlla se il server ha una versione più recente dell'app e lo dice una volta: se è già scaricata propone di
 *  installarla, altrimenti offre di scaricarla subito (il lavoro in background la scarica solo su rete non a consumo). */
async function announceUpdate(force) {
  const up = await checkForUpdate({ force });
  const ready = await readyUpdate();
  if (ready && announcedReady !== ready.version_code) {
    announcedReady = announced = ready.version_code;
    return offerReady(ready);
  }
  if (!up || announced === up.version_code) return;
  announced = up.version_code;
  if (updateStatus.canInstall) toast(`Adnixus ${up.version} è disponibile`, { action: "Aggiorna", timeout: 12000, onAction: startUpdate });
  else toast(`Adnixus ${up.version} è disponibile: vedi Impostazioni → App Android`, { timeout: 8000 });
}

/** Recupero in corso quando l'app va in secondo piano (telefono in tasca): una notifica all'orario in cui finisce.
 *  Tornando nell'app si toglie, perché lì c'è già il timer con suono e vibrazione. */
async function restNotification(background) {
  try {
    await LN().cancel({ notifications: [{ id: REST_ID }] });
    const end = restEnd();
    if (background && end > Date.now() + 1000) {
      await LN().schedule({ notifications: [{ id: REST_ID, title: "Recupero finito", body: "Pronto per la prossima serie", channelId: CHANNEL, schedule: { at: new Date(end), allowWhileIdle: true } }] });
    }
  } catch {
    /* notifiche non consentite: resta il timer nell'app */
  }
}

/** Scorciatoie tenendo premuta l'icona dell'app (fitweek://open/<azione>, dichiarate in build-inside.sh). */
const shortcutOf = (url) => /^fitweek:\/\/open\/([a-z]+)$/.exec(url || "")?.[1] || null;

/** Da chiamare all'avvio: listener per tocco sulle notifiche, tasto indietro, riallineamento, scorciatoie. */
export function initNative({ openReminderById, openShortcut, back }) {
  if (!isNative()) return;
  document.documentElement.classList.add("native");
  LN()?.addListener("localNotificationActionPerformed", ({ notification }) => {
    const { reminderId, date } = notification.extra || {};
    if (reminderId && date === app.today?.date) openReminderById(reminderId);
  });
  // Indietro: chiude prima la finestra aperta, poi chiede all'app (primo avvio, seduta → Allenamento); da
  // Allenamento riduce l'app senza chiudere nulla. La tastiera la chiude Android prima di questo evento.
  AppPlugin()?.addListener("backButton", () => {
    if (modalOpen()) return closeModal();
    if (back?.()) return;
    AppPlugin().minimizeApp();
  });
  AppPlugin()?.addListener("pause", () => {
    log("info", "app", "In secondo piano");
    restNotification(true);
  });
  AppPlugin()?.addListener("appUrlOpen", ({ url }) => shortcutOf(url) && openShortcut(shortcutOf(url)));
  AppPlugin()?.getLaunchUrl?.().then((r) => shortcutOf(r?.url) && openShortcut(shortcutOf(r.url))).catch(() => {});
  AppPlugin()?.addListener("resume", () => {
    log("info", "app", "Di nuovo in primo piano");
    drainNative();
    restNotification(false);
    syncNotifications();
    announceUpdate(false);
    importHealth();
  });
  window.addEventListener("fitweek:changed", () => syncNotifications());
  window.addEventListener("fitweek:reminders-changed", () => syncNotifications());
  startNativeLog();
  syncNotifications({ ask: true });
  announceUpdate(true);
  importHealth();
  startLiveHeart();
}
