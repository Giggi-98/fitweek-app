// Timer di recupero basato su un orario di fine (non su contatori): sopravvive a schermo spento,
// cambi di scheda e ricariche.
import { log } from "../applog.js";
import { fmtClock, storage } from "../util.js";

const KEY = "fitweek.restTimer.v1";
const PREFS = "fitweek.prefs.v1";
let tick = null;

export const prefs = () => ({ restSeconds: 90, kgStep: 2.5, sound: true, compareWith: "movement", goals: true, vibrate: true, awake: true, ...storage.get(PREFS, {}) });
export function setPrefs(p) {
  const before = prefs();
  const changed = Object.entries(p).filter(([k, v]) => before[k] !== v).map(([k, v]) => `${k}=${v}`);
  if (changed.length) log("info", "prefs", `Preferenze: ${changed.join(", ")}`);
  return storage.set(PREFS, { ...before, ...p });
}

let audioCtx = null;
function beep() {
  try {
    audioCtx ??= new AudioContext();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.6);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.6);
  } catch {
    /* audio non disponibile */
  }
}

/** Aggiorna solo i testi del recupero (blocco del logger, barra della seduta): nessun ridisegno della pagina, così
 *  campi, fuoco e cursore restano dove sono. Cifre stabili, senza animazione di conteggio. */
function paint() {
  const t = storage.get(KEY);
  const body = document.body;
  body.classList.toggle("has-rest", Boolean(t));
  if (!t) {
    body.classList.remove("rest-done");
    return;
  }
  const left = (t.end - Date.now()) / 1000;
  body.classList.toggle("rest-done", left <= 0);
  const label = left > 0 ? `Recupero${t.label ? ` · ${t.label}` : ""}` : "Recupero terminato";
  for (const el of document.querySelectorAll(".js-rest-label")) el.textContent = label;
  for (const el of document.querySelectorAll(".js-rest-time")) el.textContent = fmtClock(Math.max(0, left));
  const share = t.total > 0 ? Math.min(1, Math.max(0, left / t.total)) : 0; // tempo che resta, per la barra del logger
  for (const el of document.querySelectorAll(".js-rest-bar")) el.style.transform = `scaleX(${share.toFixed(3)})`;
  if (left <= 0 && !t.alerted) {
    storage.set(KEY, { ...t, alerted: true });
    if (prefs().vibrate) navigator.vibrate?.([250, 120, 250]);
    if (prefs().sound) beep();
  }
  if (left < -30) stopRest();
}

/** Fine del recupero in corso (ms dal 1970), 0 se non c'è: l'orologio la mostra e vibra alla fine (wear.js). */
export const restEnd = () => storage.get(KEY)?.end || 0;
const announce = () => globalThis.dispatchEvent?.(new Event("fitweek:rest"));

/** @param origin id della serie che ha fatto partire il recupero (D-102): toglierne un'altra non lo ferma
 *  @param label nome dell'esercizio da cui viene ("Recupero · Lat machine") */
export function startRest(seconds = prefs().restSeconds, origin = null, label = "") {
  storage.set(KEY, { end: Date.now() + seconds * 1000, total: seconds, alerted: false, origin, label });
  // Sblocca l'audio su iOS: deve nascere da un gesto dell'utente.
  if (prefs().sound) {
    try {
      audioCtx ??= new AudioContext();
      audioCtx.resume();
    } catch {
      /* ignora */
    }
  }
  run();
  announce();
}
export function addRest(seconds) {
  const t = storage.get(KEY);
  if (!t) return startRest(seconds);
  const end = Math.max(Date.now(), t.end) + seconds * 1000;
  storage.set(KEY, { ...t, end, total: Math.max(t.total, (end - Date.now()) / 1000), alerted: false });
  run();
  announce();
}
/** Il recupero in corso: {end, total, origin} o null. */
export const restInfo = () => storage.get(KEY) || null;
/** Ferma il recupero solo se è partito da questa serie. */
export function stopRestFrom(origin) {
  if (origin && restInfo()?.origin === origin) stopRest();
}
export function stopRest() {
  storage.remove(KEY);
  clearInterval(tick);
  tick = null;
  paint();
  announce();
}
function run() {
  paint();
  clearInterval(tick);
  tick = setInterval(paint, 250);
}
/** Ridisegna i testi del recupero dopo un render (i nodi sono nuovi). */
export const paintRest = () => paint();
export function initRestTimer() {
  if (storage.get(KEY)) run();
  else paint();
}
