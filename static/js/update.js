// Aggiornamento dell'app Android (1.11, D-033). Nel browser non fa nulla.
// Rilevamento: la versione installata (plugin App di Capacitor) si confronta con quella dell'APK che il server
// ha pronto per lo stesso canale (`GET /api/v1/app/android`, già esistente).
// Installazione: il plugin nativo `AppUpdate` scarica l'APK dal server, ne controlla l'impronta SHA-256 e apre
// l'installatore di Android. Android chiede sempre conferma all'utente e accetta l'aggiornamento solo se è
// firmato con la stessa chiave dell'app installata: è questa la protezione contro un file manomesso in rete.
// In background (1.25.8, D-066): il lavoro periodico di Android (UpdateWorker, ogni ora, solo su rete non a
// consumo, anche ad app chiusa) scarica e verifica l'APK e lo notifica; all'apertura l'app propone di installarlo.
// L'installazione resta sempre confermata dall'utente nella finestra di Android.
// App pubblica (P3.21, D-115): nessun server da cui prenderla. Una volta al giorno chiede a GitHub l'ultima release del
// repository (solo il numero di versione e l'impronta del file, nessun dato dell'utente; si spegne in Impostazioni)
// e scarica l'APK da lì, sempre verificato con lo SHA-256 che GitHub calcola per il file.
import { request } from "./api.js";
import { log } from "./applog.js";
import { apiUrl, localOnly, publicBuild, token } from "./platform.js";
import { storage } from "./util.js";

const cap = () => globalThis.Capacitor;
const AppPlugin = () => cap()?.Plugins?.App || null;
const Updater = () => cap()?.Plugins?.AppUpdate || null;
const STABLE_ID = "app.fitweek.personal";
const RECHECK_MS = 60 * 60 * 1000; // al ritorno in primo piano non si richiede più di una volta l'ora

export const GITHUB_REPO = "Giggi-98/fitweek-app";
const GH_KEY = "fitweek.githubUpdates.v1"; // { off, checkedAt, found }: scelta dell'utente e ultimo esito
const GH_TAG = /^adnixus-v(\d+)\.(\d+)\.(\d+)$/;
const DAY_MS = 86_400_000;

/** Regola pura: la release di GitHub aggiorna l'app pubblica installata? Tag `adnixus-vX.Y.Z` (versionCode
 *  X·10000+Y·100+Z, come in build-inside.sh), file `adnixus-*.apk` scaricato da github.com con l'impronta SHA-256.
 *  @returns { version, version_code, size, sha256, url, channel: "public" } oppure null */
export function pickGithubUpdate(installed, release) {
  const m = GH_TAG.exec(release?.tag_name || "");
  if (!m || release.draft || release.prerelease) return null;
  const code = Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
  const have = Number(installed?.build);
  if (!Number.isInteger(have) || code <= have) return null;
  const asset = (release.assets || []).find((a) => /^adnixus-[\w.-]*\.apk$/.test(a.name || ""));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || "")?.[1];
  if (!sha256 || !/^https:\/\/github\.com\//.test(asset.browser_download_url || "")) return null; // senza impronta niente
  return { version: `${m[1]}.${m[2]}.${m[3]}`, version_code: code, size: asset.size, sha256, url: asset.browser_download_url, channel: "public" };
}

export const githubChecks = () => storage.get(GH_KEY, {})?.off !== true;
export const setGithubChecks = (on) => storage.set(GH_KEY, { ...storage.get(GH_KEY, {}), off: !on });

/** Al massimo una volta al giorno (o quando l'utente lo chiede): l'ultima release pubblica del repository. */
async function githubUpdate(installed, user) {
  const st = storage.get(GH_KEY, {}) || {};
  if (st.off && !user) return null;
  if (!user && Date.now() - (st.checkedAt || 0) < DAY_MS) return pickGithubUpdate(installed, st.found);
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
  if (res.status === 404) return storage.set(GH_KEY, { ...st, checkedAt: Date.now(), found: null }), null; // nessuna release
  if (!res.ok) throw new Error(`GitHub non risponde (${res.status})`);
  const r = await res.json();
  const found = { tag_name: r.tag_name, draft: r.draft, prerelease: r.prerelease, assets: (r.assets || []).map(({ name, size, digest, browser_download_url }) => ({ name, size, digest, browser_download_url })) };
  storage.set(GH_KEY, { ...st, checkedAt: Date.now(), found });
  return pickGithubUpdate(installed, found);
}

/** installed = { id, version, build } dell'app in uso; available = APK più recente sul server o null;
 *  canInstall = l'app ha il plugin per installarlo da sola (le versioni fino alla 1.10 non lo hanno). */
export const updateStatus = { installed: null, available: null, ready: null, canInstall: false, busy: false, error: null, checkedAt: 0 };

/** Regola pura: quale APK del server aggiorna l'app installata. Vale solo lo stesso canale (stesso `app_id`:
 *  la versione di prova non sostituisce la stabile) e solo un `version_code` più alto.
 *  @param installed { id, build } da `App.getInfo()`  @param info risposta di `/api/v1/app/android`
 *  @returns { version, version_code, size, sha256, channel } oppure null */
export function pickUpdate(installed, info) {
  if (!installed?.id || !info) return null;
  const candidates = [
    info.available ? { ...info, app_id: info.app_id || STABLE_ID, channel: "stable" } : null,
    info.next ? { ...info.next, channel: "next" } : null,
  ];
  const meta = candidates.find((m) => m && m.app_id === installed.id);
  const have = Number(installed.build);
  if (!meta || !Number.isInteger(meta.version_code) || !Number.isInteger(have) || meta.version_code <= have) return null;
  if (!/^[0-9a-f]{64}$/.test(meta.sha256 || "")) return null; // senza impronta non si installa nulla
  return { version: String(meta.version || ""), version_code: meta.version_code, size: meta.size, sha256: meta.sha256, channel: meta.channel };
}

const changed = () => globalThis.dispatchEvent?.(new Event("fitweek:update-status"));
const absolute = (path) => new URL(apiUrl(path), globalThis.location?.origin).href; // guscio: stesso server della pagina
const downloadPath = (channel) => `/api/v1/app/android/download?channel=${channel}`;

let scheduled = false;
/** Lavoro in background (D-066): una volta per apertura gli passa gli indirizzi del server; se l'app aperta ha visto
 *  un aggiornamento, chiede di scaricarlo appena c'è una rete non a consumo. Solo con l'app autonoma (token). */
function background(installed, available) {
  if (!Updater()?.schedule || !token()) return;
  const channel = installed.id === STABLE_ID ? "stable" : "next";
  if (!scheduled) {
    Updater().schedule({ infoUrl: absolute("/api/v1/app/android"), downloadUrl: absolute(downloadPath(channel)) })
      .then(() => (scheduled = true), (e) => log("warn", "update", `Lavoro in background non programmato: ${e.message || e}`));
  }
  if (available) Updater().downloadSoon().catch((e) => log("warn", "update", `Scaricamento in background non chiesto: ${e.message || e}`));
  drainNativeEvents();
}

/** Cosa ha fatto il lavoro in background (anche ad app chiusa): passa nel diario dell'app, con l'orario vero. */
async function drainNativeEvents() {
  try {
    for (const e of (await Updater().events?.())?.items || []) log(e.level === "warn" ? "warn" : "info", "android-update", String(e.message || ""), "", e.at);
  } catch {
    /* plugin precedente alla 1.25.9: nessun evento */
  }
}

/** L'APK già scaricato e verificato in background, se c'è. @returns { version, version_code } o null */
export async function readyUpdate() {
  if (!Updater()?.ready) return null;
  try {
    const r = await Updater().ready();
    updateStatus.ready = r?.version_code ? { version: String(r.version || ""), version_code: Number(r.version_code) } : null;
    if (updateStatus.ready) log("info", "update", `Pronta ${updateStatus.ready.version}`);
  } catch {
    updateStatus.ready = null; // plugin senza risposta: si resta al pulsante "Aggiorna"
  }
  changed();
  return updateStatus.ready;
}

/** Apre l'installatore di Android con l'APK pronto. @returns true se è stato aperto */
export async function installReady() {
  try {
    await Updater().installReady();
    return true;
  } catch (e) {
    updateStatus.error = e.message || String(e);
    log("warn", "update", `Installazione dell'APK pronto non riuscita: ${updateStatus.error}`);
    changed();
    return false;
  }
}

/** Chiede al server se c'è un APK più recente di quello installato. Senza rete o senza sessione non cambia nulla.
 *  @param force false = al massimo una volta l'ora  @returns l'aggiornamento disponibile o null */
export async function checkForUpdate({ force = true, user = false } = {}) {
  if (!cap()?.isNativePlatform?.() || !AppPlugin()?.getInfo) return null;
  if (publicBuild) return checkPublic(user);
  if (localOnly()) return null; // l'APK arriva dal server
  if (!force && Date.now() - updateStatus.checkedAt < RECHECK_MS) return updateStatus.available;
  try {
    const [installed, info] = await Promise.all([AppPlugin().getInfo(), request("/api/v1/app/android", { fresh: true })]);
    Object.assign(updateStatus, {
      installed: { id: installed.id, version: installed.version, build: installed.build },
      available: pickUpdate(installed, info),
      canInstall: Boolean(Updater()),
      checkedAt: Date.now(),
      error: null,
    });
    background(installed, updateStatus.available);
    if (updateStatus.available) log("info", "update", `Disponibile ${updateStatus.available.version} (installata ${installed.version})`);
  } catch (e) {
    updateStatus.error = e.message || String(e);
    log("warn", "update", `Controllo non riuscito: ${updateStatus.error}`);
  }
  changed();
  return updateStatus.available;
}

async function checkPublic(user) {
  try {
    const installed = await AppPlugin().getInfo();
    Object.assign(updateStatus, {
      installed: { id: installed.id, version: installed.version, build: installed.build },
      available: await githubUpdate(installed, user),
      canInstall: Boolean(Updater()),
      checkedAt: Date.now(),
      error: null,
    });
    if (updateStatus.available) log("info", "update", `Disponibile ${updateStatus.available.version} su GitHub (installata ${installed.version})`);
  } catch (e) {
    updateStatus.error = e.message || String(e);
    log("warn", "update", `Controllo su GitHub non riuscito: ${updateStatus.error}`);
  }
  changed();
  return updateStatus.available;
}

/** Scarica l'APK disponibile e apre l'installatore di Android. @returns true se l'installatore è stato aperto */
export async function installUpdate() {
  const up = updateStatus.available;
  if (!up || !Updater() || updateStatus.busy) return false;
  Object.assign(updateStatus, { busy: true, error: null });
  changed();
  try {
    await Updater().install({
      url: up.url || absolute(downloadPath(up.channel)), // app pubblica: il file della release di GitHub
      authorization: !up.url && token() ? `Bearer ${token()}` : "", // guscio: nessun token, il plugin usa il cookie della WebView
      sha256: up.sha256,
    });
    return true;
  } catch (e) {
    updateStatus.error = e.message || String(e);
    log("warn", "update", `Aggiornamento non riuscito: ${updateStatus.error}`);
    return false;
  } finally {
    updateStatus.busy = false;
    changed();
  }
}
