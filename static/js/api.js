// Unico punto di accesso HTTP. Gli errori portano status e primo campo non valido.
// Nell'app autonoma: indirizzo del server configurabile, token al posto del cookie, e le letture che
// non raggiungono il server rispondono con l'ultima copia locale (segnalando che si è offline).
import * as cache from "./cache.js";
import { localRequest } from "./localdb.js";
import { apiUrl, localOnly, setToken, standalone, token } from "./platform.js";

export class ApiError extends Error {
  constructor(message, status, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** Stato della rete visto dalle richieste: `offlineSince` = orario della copia locale in uso, o null.
 *  `onBack` scatta quando il server torna raggiungibile dopo un periodo offline.
 *  `localRead(path)` (impostata da store.js nell'app autonoma) risponde a una lettura dalla copia dei dati
 *  sul telefono, con le modifiche in coda già applicate; `undefined` = percorso non ricostruibile, vale la
 *  vecchia risposta in memoria. */
/** Identifica questa pagina aperta nelle scritture: gli avvisi in tempo reale (live.js) di una modifica fatta da
 *  qui non fanno ricaricare nulla. Solo un numero a caso, nuovo a ogni apertura. */
export const clientId = Math.random().toString(36).slice(2, 12);

// onFail: richiesta fallita (status 0 = rete); onTime(method, path, status, ms, queued): durata di ogni richiesta
// arrivata al server (o fallita), queued = scrittura della coda. Per il diario dell'app (applog.js, D-067, D-117)
export const net = { onAuth: () => {}, offlineSince: null, onChange: () => {}, onBack: () => {}, localRead: () => undefined, onFail: () => {}, onState: () => {}, onLocal: () => {}, onTime: () => {} };
const now = () => globalThis.performance?.now?.() ?? Date.now();
function setOffline(since) {
  if (net.offlineSince === since) return;
  const wasOffline = net.offlineSince != null;
  net.offlineSince = since;
  net.onChange();
  net.onState(since); // diario (applog.js)
  if (wasOffline && since == null) net.onBack();
}

// App autonoma: un server irraggiungibile (es. fuori casa in 4G) non risponde con un errore, resta muto.
// Ogni richiesta ha quindi un tempo massimo, dopo il quale vale come "rete assente".
const READ_TIMEOUT_MS = 6000;
const WRITE_TIMEOUT_MS = 12000;
const PROBE_EVERY_MS = 10000;
const PROBE_TIMEOUT_MS = 3000;
const inFlight = new Set();

function timedFetch(url, options, ms) {
  if (!standalone) return fetch(url, options);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  inFlight.add(ctl);
  return fetch(url, { ...options, signal: ctl.signal }).finally(() => {
    clearTimeout(timer);
    inFlight.delete(ctl);
  });
}

const PAIR_TIMEOUT_MS = 60000; // un'importazione grande può richiedere tempo

/** Un server diverso da quello in uso (collegamento di un telefono senza server, D-105): non passa da `request`,
 *  che senza server risponde dal telefono. Lancia ApiError con lo stato della risposta. */
export const remoteClient = (base, bearer = null) => async (path, { method = "GET", body } = {}) => {
  const headers = { "X-Client-Id": clientId, ...(body ? { "Content-Type": "application/json" } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) };
  const res = await timedFetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined }, PAIR_TIMEOUT_MS)
    .catch(() => Promise.reject(new ApiError("Server non raggiungibile", 0)));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(typeof data.detail === "string" ? data.detail : `Errore del server (${res.status})`, res.status);
  return data;
};

/** Scelta dell'utente: smette di aspettare il server; le letture in corso rispondono con la copia locale. */
export function workOffline() {
  for (const ctl of [...inFlight]) ctl.abort();
}

/** Versione del server (`/api/health`, senza accesso), letta senza passare dalla copia locale: è un dato del
 *  momento, non dell'utente, e dopo l'uscita sul telefono non deve restare nulla (standalone e2e). */
export const serverHealth = () =>
  localOnly() ? Promise.reject(new ApiError("Senza server", 0)) : timedFetch(apiUrl("/api/health"), {}, PROBE_TIMEOUT_MS).then((res) => (res.ok ? res.json() : Promise.reject(new ApiError("Server non disponibile", res.status))));

let lastProbe = 0;
/** Da offline, controlla (non più di una volta ogni 10 s) se il server è tornato raggiungibile. */
export function probeServer() {
  if (!standalone || net.offlineSince == null || Date.now() - lastProbe < PROBE_EVERY_MS) return;
  lastProbe = Date.now();
  timedFetch(apiUrl("/api/health"), {}, PROBE_TIMEOUT_MS)
    .then((res) => res.ok && setOffline(null))
    .catch(() => {});
}

/** Uso senza server (D-100): risponde il telefono, con gli stessi errori di una risposta del server. */
async function answeredLocally(path, method, body, editedAt) {
  const res = await localRequest(path, { method, body, editedAt });
  if (res.status === 200) return res.data;
  net.onFail(method, path, res.status, res.data.detail);
  const error = new ApiError(res.data.detail, res.status);
  error.local = Boolean(res.local); // il telefono non ha salvato (D-103)
  throw error;
}

/** @param fresh true = mai dalla copia locale (serve il dato vero del server, es. prima di una fusione)
 *  @param timeout tempo massimo in ms (solo app autonoma)
 *  @param editedAt orario ISO della modifica: il server non la applica sopra un dato modificato più di recente */
export async function request(path, { method = "GET", body, fresh = false, timeout, editedAt } = {}) {
  if (localOnly()) return answeredLocally(path, method, body, editedAt);
  const headers = body === undefined ? {} : { "Content-Type": "application/json" };
  if (method !== "GET") headers["X-Client-Id"] = clientId;
  if (editedAt) headers["X-Edited-At"] = editedAt; // scrittura in coda: quando è stata fatta, non quando arriva
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const cacheable = standalone && method === "GET" && !fresh;
  // Già offline: la lettura risponde subito con la copia locale, senza far aspettare; intanto si sonda il server.
  if (cacheable && net.offlineSince != null) {
    const own = net.localRead(path);
    const hit = own === undefined ? cache.get(path) : null;
    if (own !== undefined || hit) {
      probeServer();
      net.onLocal(path, own !== undefined ? "copia" : "cache");
      return own ?? hit.data;
    }
  }
  let res;
  const started = now();
  try {
    res = await timedFetch(apiUrl(path), {
      method,
      credentials: "same-origin",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }, timeout ?? (method === "GET" ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS));
  } catch {
    const own = cacheable ? net.localRead(path) : undefined;
    const hit = cacheable ? cache.get(path) : null;
    if (standalone) setOffline(net.offlineSince ?? hit?.at ?? Date.now());
    net.onTime(method, path, 0, now() - started, Boolean(editedAt));
    net.onFail(method, path, 0);
    if (cacheable) net.onLocal(path, own !== undefined ? "copia" : hit ? "cache" : "mancante");
    if (own !== undefined) return own;
    if (hit) return hit.data;
    throw new ApiError("Rete non raggiungibile", 0);
  }
  net.onTime(method, path, res.status, now() - started, Boolean(editedAt));
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    net.onFail(method, path, res.status, typeof data.detail === "string" ? data.detail : "");
    if (res.status === 401 && cacheable) {
      // credenziali scadute (D-105): la lettura risponde dalla copia del telefono e l'invio si sospende
      const own = net.localRead(path);
      const hit = own === undefined ? cache.get(path) : null;
      if (own !== undefined || hit) {
        net.onAuth();
        return own ?? hit.data;
      }
    }
    throw new ApiError(data.detail || `HTTP ${res.status}`, res.status, data.errors?.[0]?.field);
  }
  const renewed = res.headers?.get?.("X-Renewed-Token");
  if (renewed && standalone) setToken(renewed);
  const data = await res.json();
  if (standalone && method === "GET") cache.put(path, data);
  setOffline(null);
  return data;
}
