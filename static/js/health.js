// Dati dall'orologio letti da Health Connect (D-040): regole pure, testate in tests/js/health.test.mjs.
// Il plugin nativo legge i record; qui si decide quali valori mandare al server: una notte per giorno di
// risveglio, passi, battito a riposo, HRV e SpO2 per giorno, battito medio e massimo per seduta (anche dal vivo,
// durante la seduta), pesate dalla bilancia. Solo ciò che è cambiato
// rispetto alla copia sul telefono, così a regime un'importazione non scrive nulla.

import { momentOf } from "./workout/setrecord.js";

const FIRST_IMPORT_DAYS = 30; // Health Connect non dà dati più vecchi senza un permesso in più
const OVERLAP_DAYS = 2; // l'orologio può sincronizzare in ritardo: si rilegge un po' indietro
export const MIN_HEART_SAMPLES = 10; // meno campioni in una seduta non fanno una media che dica qualcosa
const MAX_SESSION_HOURS = 6;
const CURVE_STEP_S = 30;
const SET_WINDOW_S = 180; // una serie non dura più di così: prima il battito è del recupero
const AFTER_SET_S = 30;
const RECOVERY_S = 60; // recupero misurato un minuto dopo il picco
const HEART_REFRESH_HOURS = 24; // una seduta finita da meno di così si rilegge: i campioni possono arrivare tardi // una seduta "aperta" per ore è stata chiusa tardi: il battito non sarebbe suo
const STAGE_KEYS = { deep: "deep_min", light: "light_min", rem: "rem_min", awake: "awake_min" };
const DAY_MS = 86_400_000;

const pad = (n) => String(n).padStart(2, "0");
/** Giorno locale (fuso del telefono) di un istante. */
const localDay = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const localClock = (iso) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60_000));

/** Da quando leggere: 30 giorni la prima volta, poi dall'ultima importazione meno due giorni. */
export function importStart(lastImport, now) {
  const first = now.getTime() - FIRST_IMPORT_DAYS * DAY_MS;
  if (!lastImport) return new Date(first).toISOString();
  return new Date(Math.max(first, new Date(lastImport).getTime() - OVERLAP_DAYS * DAY_MS)).toISOString();
}

/** Minuti per fase; tutti null se l'orologio non ha registrato le fasi. */
function stageMinutes(stages) {
  const out = Object.fromEntries(Object.values(STAGE_KEYS).map((k) => [k, stages.length ? 0 : null]));
  for (const s of stages) if (STAGE_KEYS[s.stage]) out[STAGE_KEYS[s.stage]] += minutesBetween(s.start, s.end);
  return out;
}

/**
 * Una notte per giorno di risveglio: la sessione più lunga che finisce quel giorno (i pisolini non contano).
 * @param sessions [{start, end, stages: [{start, end, stage}]}] @returns [{date, body}] con body per PUT /sleep
 */
export function nightsFromSessions(sessions) {
  const longest = new Map();
  for (const s of sessions) {
    const day = localDay(s.end);
    const old = longest.get(day);
    if (!old || minutesBetween(s.start, s.end) > minutesBetween(old.start, old.end)) longest.set(day, s);
  }
  return [...longest.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, s]) => ({
    date,
    body: { bed_time: localClock(s.start), wake_time: localClock(s.end), source: "health_connect", note: "", ...stageMinutes(s.stages) },
  }));
}

/** Battito a riposo: per ogni giorno l'ultima misura. @param records [{time, bpm}] @returns Map giorno → bpm */
export function restingByDay(records) {
  const out = new Map();
  for (const r of [...records].sort((a, b) => a.time.localeCompare(b.time))) out.set(localDay(r.time), Math.round(r.bpm));
  return out;
}

/** Media del giorno (ora locale), arrotondata all'intero. @param records [{time, value}] @returns Map giorno → valore */
export function averageByDay(records) {
  const sums = new Map();
  for (const r of records) {
    const [sum, n] = sums.get(localDay(r.time)) || [0, 0];
    sums.set(localDay(r.time), [sum + r.value, n + 1]);
  }
  return new Map([...sums].map(([day, [sum, n]]) => [day, Math.round(sum / n)]));
}

const DAY_FIELDS = ["steps", "resting_hr", "hrv_ms", "spo2"];

/**
 * Passi, battito a riposo, HRV e SpO2 uniti per giorno. Un valore che l'orologio non dà (permesso tolto, nessuna
 * misura quel giorno) non cancella quello già salvato: si riparte dalla riga che c'è sul telefono.
 * @param read { steps: Map, resting_hr: Map, hrv_ms: Map, spo2: Map } giorno → valore, solo i tipi letti
 * @returns [{date, body}] con body per PUT /health-days
 */
export function healthDays(read, db) {
  const days = new Set(Object.values(read).flatMap((m) => [...m.keys()]));
  return [...days].sort().map((date) => {
    const old = db.health_days.find((d) => d.date === date);
    return { date, body: Object.fromEntries(DAY_FIELDS.map((k) => [k, read[k]?.get(date) ?? old?.[k] ?? null])) };
  });
}

/** Passi per giorno dal plugin ([{date, steps}]) come Map. */
export const stepsByDay = (days) => new Map(days.map((d) => [d.date, d.steps]));

const same = (row, body) => Object.entries(body).every(([k, v]) => (row?.[k] ?? null) === v);

/** Le notti da inviare: non quelle decise dall'utente (`sleep_owned`) né quelle già uguali sul telefono. */
export const sleepWrites = (nights, db) =>
  nights.filter(({ date, body }) => !db.sleep_owned.includes(date) && !same(db.sleep_logs.find((n) => n.date === date), body));

/** I giorni da inviare: solo quelli cambiati. */
export const healthDayWrites = (days, db) => days.filter(({ date, body }) => !same(db.health_days.find((d) => d.date === date), body));

/**
 * Sedute concluse dopo `from`, con orari veri: la finestra in cui cercare i campioni. Una seduta finita da meno
 * di un giorno si rilegge anche se ha già un battito, perché OHealth può sincronizzare i campioni in ritardo.
 */
export const heartWindows = (sessions, from, now = new Date()) =>
  sessions
    .filter((s) => s.status === "done" && s.started_at && s.ended_at && new Date(s.ended_at) >= new Date(from))
    .filter((s) => !s.heart?.curve || now - new Date(s.ended_at) < HEART_REFRESH_HOURS * 3_600_000)
    .filter((s) => {
      const ms = new Date(s.ended_at) - new Date(s.started_at);
      return ms > 0 && ms <= MAX_SESSION_HOURS * 3_600_000;
    })
    .map((s) => ({ id: s.id, start: s.started_at, end: s.ended_at, heart: s.heart || null }));

/** Vero se il riassunto nuovo dice qualcosa di diverso da quello salvato. */
export const heartChanged = (old, next) => !old?.curve || ["avg_bpm", "max_bpm", "samples"].some((k) => old[k] !== next[k]);

/**
 * Battito della seduta in corso: ultimo valore (con il suo orario), media e massimo da `start` in poi.
 * @returns {bpm, at, avg, max, samples} oppure null se non è ancora arrivato nessun campione
 */
export function liveHeart(samples, start) {
  const from = new Date(start).getTime();
  const own = samples.filter((s) => new Date(s.time).getTime() >= from).sort((a, b) => a.time.localeCompare(b.time));
  if (!own.length) return null;
  const bpm = own.map((s) => s.bpm);
  const last = own[own.length - 1];
  return {
    bpm: Math.round(last.bpm), at: last.time, samples: bpm.length,
    avg: Math.round(mean(bpm)), max: Math.round(Math.max(...bpm)), curve: heartCurve(own, start),
  };
}

/**
 * Pesate dalla bilancia: la prima misura di ogni giorno (quella del mattino), solo nei giorni senza una pesata.
 * Una pesata già salvata, a mano o importata, non viene mai cambiata; un giorno con la pesata eliminata lo
 * scarta il server (o la copia sul telefono), che ne conserva il segno (D-116).
 * @param records [{time, kg}] @returns [{date, weight}] col peso a un decimale
 */
export function weightWrites(records, weights) {
  const taken = new Set(weights.map((w) => w.date));
  const first = new Map();
  for (const r of [...records].sort((a, b) => a.time.localeCompare(b.time))) {
    const day = localDay(r.time);
    if (!taken.has(day) && !first.has(day)) first.set(day, Math.round(r.kg * 10) / 10);
  }
  return [...first].map(([date, weight]) => ({ date, weight }));
}

const within = (samples, from, to) => samples.filter((s) => {
  const t = new Date(s.time).getTime();
  return t >= from && t <= to;
});
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Curva della seduta: un punto ogni 30 s con media e massimo dei campioni in quel tratto (i tratti senza campioni
 * non ci sono: la curva non inventa valori). @returns [[secondi dall'inizio, media, massimo]]
 */
export function heartCurve(samples, start) {
  const from = new Date(start).getTime();
  const buckets = new Map();
  for (const s of samples) {
    const sec = Math.floor((new Date(s.time).getTime() - from) / 1000 / CURVE_STEP_S) * CURVE_STEP_S;
    buckets.set(sec, [...(buckets.get(sec) || []), s.bpm]);
  }
  return [...buckets].sort(([a], [b]) => a - b).map(([sec, bpm]) => [sec, Math.round(mean(bpm)), Math.round(Math.max(...bpm))]);
}

/** Battito medio, massimo e curva dei campioni dentro la seduta; null se sono troppo pochi. */
export function heartSummary(samples, { start, end }) {
  const own = within(samples, new Date(start).getTime(), new Date(end).getTime());
  if (own.length < MIN_HEART_SAMPLES) return null;
  const bpm = own.map((s) => s.bpm);
  return { avg_bpm: Math.round(mean(bpm)), max_bpm: Math.round(Math.max(...bpm)), samples: bpm.length, curve: heartCurve(own, start) };
}

/**
 * Battito di ogni serie completata, dall'orario in cui è stata segnata (D-098). La serie occupa il tratto tra la fine
 * della serie precedente (30 s dopo averla segnata; al più 3 minuti prima) e 30 s dopo averla segnata (il battito sale ancora un poco dopo
 * lo sforzo). Nel tratto: `peak` = il massimo; `from` = la media più bassa prima del picco (da dove è partita);
 * `drop` = picco meno la media del primo punto ad almeno 60 s dal picco, purché prima che cominci la serie dopo
 * (si considera cominciata 60 s prima di essere segnata): il recupero in un minuto, null se non misurabile.
 * Solo numeri letti dalla curva: nessuna soglia né zona (regola 4).
 * @param sets serie della seduta (il momento viene da `momentOf`) @returns Map "esercizio:indice" → {peak, from, drop}
 */
export function setHeart(curve, start, sets) {
  const t0 = new Date(start).getTime();
  // il momento della serie (D-101): una serie inserita dopo senza orario noto non prende il battito di nessuno
  const done = sets.filter((x) => x.completed && momentOf(x)).map((x) => ({ key: `${x.exercise_id}:${x.set_index}`, at: (new Date(momentOf(x)).getTime() - t0) / 1000 }))
    .sort((a, b) => a.at - b.at);
  const out = new Map();
  done.forEach((x, i) => {
    // tratti disgiunti: ogni punto (preso a metà del suo tratto di 30 s) appartiene a una sola serie, anche quando
    // l'orologio passa un campione ogni qualche minuto
    const from = Math.max(i ? done[i - 1].at + AFTER_SET_S : -Infinity, x.at - SET_WINDOW_S);
    const points = (curve || []).filter(([sec]) => sec + CURVE_STEP_S / 2 > from && sec + CURVE_STEP_S / 2 <= x.at + AFTER_SET_S);
    if (!points.length) return;
    const top = points.reduce((a, b) => (b[2] > a[2] ? b : a));
    const before = points.filter(([sec]) => sec < top[0]).map(([, avg]) => avg);
    const until = done[i + 1] ? done[i + 1].at - RECOVERY_S : top[0] + 3 * RECOVERY_S;
    const after = (curve || []).find(([sec]) => sec >= top[0] + RECOVERY_S && sec <= until);
    const drop = after ? top[2] - after[1] : null;
    out.set(x.key, { peak: top[2], from: before.length ? Math.min(...before) : null, drop: drop > 0 ? drop : null }); // risalito: non è un recupero
  });
  return out;
}

/** Solo il picco di ogni serie (Map "esercizio:indice" → bpm). */
export const setPeaks = (curve, start, sets) => new Map([...setHeart(curve, start, sets)].map(([k, v]) => [k, v.peak]));

/**
 * Battito di un esercizio seduta per seduta, per vederlo accanto al carico: media dei picchi e dei recuperi delle
 * sue serie di lavoro. Solo le sedute concluse con la curva. @param sets(s) le serie di lavoro dell'esercizio nella seduta
 * @returns [{id, date, peak, drop, n}] dalla più vecchia
 */
export function exerciseHeart(sessions, setsOf) {
  const avg = (xs) => (xs.length ? Math.round(mean(xs)) : null);
  return sessions
    .filter((s) => s.status === "done" && s.heart?.curve?.length && s.started_at)
    .map((s) => {
      const all = setHeart(s.heart.curve, s.started_at, s.sets || []);
      const mine = setsOf(s).map((x) => all.get(`${x.exercise_id}:${x.set_index}`)).filter(Boolean);
      return { id: s.id, date: s.date, peak: avg(mine.map((h) => h.peak)), drop: avg(mine.map((h) => h.drop).filter((d) => d != null)), n: mine.length };
    })
    .filter((h) => h.n)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Lo stesso carico in sedute diverse, con il battito: il carico di lavoro più alto ripetuto in almeno due sedute
 *  con la curva, con la prima e l'ultima di quelle sedute. Per leggere il battito a parità di sforzo.
 *  @param hist righe di `exerciseSessions` (top = serie più pesante) @param hearts righe di `exerciseHeart`
 *  @returns {kg, first, last} con first/last = {date, peak, drop, reps}, o null */
export function sameLoadHeart(hist, hearts) {
  const byId = new Map(hearts.map((h) => [h.id, h]));
  const groups = new Map();
  for (const h of hist) if (byId.has(h.id)) groups.set(h.top.kg, [...(groups.get(h.top.kg) || []), { ...byId.get(h.id), reps: h.top.reps }]);
  const kg = [...groups.keys()].filter((k) => groups.get(k).length > 1).sort((a, b) => b - a)[0];
  if (kg == null) return null;
  const rows = groups.get(kg).sort((a, b) => a.date.localeCompare(b.date));
  return { kg, first: rows[0], last: rows.at(-1) };
}
