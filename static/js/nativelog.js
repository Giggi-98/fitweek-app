// Log nativi di Android nel diario dell'app (D-117): il plugin `NativeLog` (mobile/build/build-inside.sh) tiene gli
// eventi e gli errori scritti dai plugin nativi (anche dal lavoro in background ad app chiusa) e le righe del logcat
// del solo processo dell'app (avvisi ed errori). Si leggono all'avvio, al ritorno in primo piano e ogni minuto.
// Nel browser e nelle app senza il plugin non fa nulla.
import { log } from "./applog.js";

const DRAIN_EVERY_MS = 60_000;
const LEVELS = new Set(["debug", "info", "warn", "error"]);
const Plugin = () => globalThis.Capacitor?.Plugins?.NativeLog || null;

/** Una voce del plugin come voce del diario. @returns [level, source, message, detail, at, count] */
export function nativeEntry(e) {
  const level = LEVELS.has(e.level) ? e.level : "info";
  return [level, `android-${String(e.plugin || "app").slice(0, 30)}`, String(e.message || ""), String(e.detail || ""), e.at || new Date().toISOString(), Math.max(1, Number(e.count) || 1)];
}

let draining = null;
/** Passa nel diario ciò che il lato nativo ha raccolto dall'ultima lettura. */
export function drainNative() {
  if (!Plugin()?.drain || draining) return draining || Promise.resolve();
  draining = Plugin().drain()
    .then((r) => (r?.items || []).forEach((e) => log(...nativeEntry(e))))
    .catch((e) => log("warn", "applog", `Log nativi non letti: ${e?.message || e}`))
    .finally(() => (draining = null));
  return draining;
}

/** All'avvio dell'app Android (native.js). */
export function startNativeLog() {
  if (!Plugin()) return;
  drainNative();
  setInterval(drainNative, DRAIN_EVERY_MS);
}
