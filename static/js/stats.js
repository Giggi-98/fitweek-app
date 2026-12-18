// Calcoli puri per Progressi e allenamento (testati in tests/js/stats.test.mjs). Nessun DOM, nessuno stato.
// Tutto ciò che esce da qui è un valore CALCOLATO: l'interfaccia lo marca come tale.
import { exerciseBests, isDoneSet, setRecords } from "./workout/calc.js";

const DAY_MS = 86_400_000;
/** Giorni dall'epoca per una data ISO (mezzogiorno UTC: nessun effetto dell'ora legale). */
export const dayNumber = (iso) => Math.round(Date.parse(`${iso}T12:00:00Z`) / DAY_MS);
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const mondayOf = (iso) => addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

/**
 * Media mobile sugli ultimi `days` giorni di calendario (non sulle ultime n pesate): le pesate
 * sono irregolari, e una finestra a tempo non dà più peso alle settimane con più misure.
 * @param readings [{date, weight}] in qualsiasi ordine
 * @returns [{date, value, n}] una voce per ogni giorno con pesata, in ordine di data
 */
export function movingAverage(readings, days = 7) {
  const sorted = readings
    .filter((r) => Number.isFinite(Number(r.weight)) && Number(r.weight) > 0)
    .map((r) => ({ day: dayNumber(r.date), date: r.date, weight: Number(r.weight) }))
    .sort((a, b) => a.day - b.day);
  const out = [];
  for (const r of sorted) {
    if (out.length && out[out.length - 1].date === r.date) out.pop(); // più pesate nello stesso giorno: una voce
    const window = sorted.filter((x) => x.day <= r.day && x.day > r.day - days);
    out.push({ date: r.date, value: window.reduce((s, x) => s + x.weight, 0) / window.length, n: window.length });
  }
  return out;
}

// Le serie di riscaldamento non entrano in storia, record e volumi (vedi workout/calc.js).
const doneSets = (session, exerciseId) =>
  (session.sets || []).filter((x) => x.exercise_id === exerciseId && x.completed && x.kg != null && x.kind !== "warmup");

/**
 * Storia di un esercizio: per ogni seduta conclusa la serie più pesante e il volume.
 * @returns [{date, week, kg, reps, volume, sets}] dalla più vecchia alla più recente
 */
export function exerciseHistory(sessions, exerciseId) {
  return sessions
    .filter((s) => s.status === "done")
    .map((s) => {
      const sets = doneSets(s, exerciseId);
      if (!sets.length) return null;
      const top = sets.reduce((a, b) => (b.kg > a.kg || (b.kg === a.kg && (b.reps ?? 0) > (a.reps ?? 0)) ? b : a));
      return {
        date: s.date, week: s.week, kg: top.kg, reps: top.reps, sets: sets.length,
        volume: sets.reduce((v, x) => v + x.kg * (x.reps ?? 0), 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Griglia della costanza: una cella per ogni seduta prevista dal programma.
 * @param schedule {weekdayIndex(0=lun): routine}
 * @returns {cells: [{week, routine, date, state: "done"|"missed"|"today"|"upcoming"}], done, due}
 *          `due` = sedute previste fino a oggi compreso; `done` = quelle fatte (anche recuperate in altro giorno).
 */
export function consistency(sessions, startDate, today, weeks, schedule) {
  const start = mondayOf(startDate);
  const done = new Set(sessions.filter((s) => s.status === "done").map((s) => `${s.week}:${s.routine}`));
  const cells = [];
  for (let week = 1; week <= weeks; week++) {
    for (const [weekday, routine] of Object.entries(schedule)) {
      const date = addDays(start, (week - 1) * 7 + Number(weekday));
      const state = done.has(`${week}:${routine}`) ? "done" : date < today ? "missed" : date === today ? "today" : "upcoming";
      cells.push({ week, weekday: Number(weekday), routine, date, state });
    }
  }
  const due = cells.filter((c) => c.date <= today || c.state === "done");
  return { cells, done: due.filter((c) => c.state === "done").length, due: due.length };
}

/** Tacche "pulite" (1, 2, 5 × 10ⁿ) che coprono [min, max] con al massimo `max` righe. */
export function niceTicks(min, max, maxTicks = 5) {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / Math.max(1, maxTicks - 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

/** Errori di rete o del server passeggeri: l'operazione in coda va ritentata, non scartata. */
export const isTransient = (status) => status === 0 || status === 408 || status === 429 || status >= 500;

// ---- giornate del calendario non fatte (D-065) ----
export const MISSED_LOOKBACK = 6; // giorni guardati all'indietro: oltre la settimana una giornata non è più "da recuperare"
/**
 * Giornate previste dal calendario negli ultimi giorni e non fatte: quel giorno nessuna seduta (anche saltata o di
 * un'altra giornata) e nessuna seduta della stessa giornata dopo. Mai prima dell'inizio del programma.
 * @param schedule {weekday(0=lun): giornata}; @param sessions in qualsiasi ordine
 * @returns [{date, routine}] dalla più recente
 */
export function missedDays(schedule, sessions, todayIso, startIso) {
  const out = [];
  for (let i = 1; i <= MISSED_LOOKBACK; i++) {
    const date = addDays(todayIso, -i);
    if (date < startIso) break;
    const routine = schedule[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];
    if (routine && !sessions.some((s) => s.date === date || (s.routine === routine && s.date > date))) out.push({ date, routine });
  }
  return out;
}

// ---- confronto tra periodi uguali (piano §7.6) ----
/** Una giornata registrata più volte lo stesso giorno conta una volta, con la seduta che ha più serie fatte (D-092).
 *  Come `one_per_day` in app/daily.py: le due regole vanno tenute uguali (confronto in tests/e2e/localfirst.e2e.js); vale anche per il confronto tra periodi. */
export function onePerDay(sessions, setsDone) {
  const best = new Map();
  for (const s of sessions) {
    const key = `${s.date}|${s.routine}`;
    if (!best.has(key) || setsDone(s) > setsDone(best.get(key))) best.set(key, s);
  }
  return [...best.values()];
}
export const PERIOD_DAYS = 28;
/** Ultimi `days` giorni (oggi compreso) e i `days` prima: sedute concluse, serie di lavoro (confermate, con le
 *  ripetizioni, senza riscaldamento: anche a corpo libero), volume (kg × ripetizioni delle sole serie con carico: il
 *  corpo libero non riceve un volume inventato, §7.3) e minuti. Un periodo senza sedute è `null`, non una serie di zeri. */
export function periodCompare(sessions, todayIso, days = PERIOD_DAYS) {
  const sum = (from, to) => {
    const list = onePerDay(sessions.filter((s) => s.status === "done" && s.date >= from && s.date <= to), (s) => s.sets.filter(isDoneSet).length);
    if (!list.length) return null;
    const work = list.flatMap((s) => s.sets.filter(isDoneSet));
    const minutes = list.filter((s) => s.duration_min != null);
    return {
      sessions: list.length,
      sets: work.length,
      volume: work.reduce((v, x) => v + (x.kg ?? 0) * x.reps, 0),
      minutes: minutes.length ? minutes.reduce((m, s) => m + s.duration_min, 0) : null,
      from,
      to,
    };
  };
  return { current: sum(addDays(todayIso, 1 - days), todayIso), previous: sum(addDays(todayIso, 1 - 2 * days), addDays(todayIso, -days)) };
}

// ---- grafici di Progressi (incarico 02) ----
/** Volume e serie di lavoro per settimana (lunedì → domenica), dalla prima settimana con una seduta a quella di oggi,
 *  al massimo `weeks`. Stesse regole di `periodCompare`: una giornata al giorno (D-092), serie confermate senza
 *  riscaldamento, volume solo delle serie con carico. Una settimana senza sedute è un fatto (0 sedute), non un dato mancante. */
export function weeklyLoad(sessions, todayIso, weeks = 12) {
  const first = addDays(mondayOf(todayIso), -7 * (weeks - 1));
  const done = onePerDay(sessions.filter((s) => s.status === "done" && s.date >= first && s.date <= todayIso), (s) => s.sets.filter(isDoneSet).length);
  const out = Array.from({ length: weeks }, (_, i) => {
    const monday = addDays(first, 7 * i);
    const work = done.filter((s) => mondayOf(s.date) === monday);
    const sets = work.flatMap((s) => s.sets.filter(isDoneSet));
    return { monday, sessions: work.length, sets: sets.length, volume: sets.reduce((v, x) => v + (x.kg ?? 0) * x.reps, 0) };
  });
  const start = out.findIndex((w) => w.sessions);
  return start < 0 ? [] : out.slice(start);
}

// ---- misure corporee (P2.16) ----
export const MEASURES = [["arm", "Braccio"], ["chest", "Petto"], ["thigh", "Coscia"]];
/** Per ogni misura: l'ultima, con la data, e lo scarto dalla prima. Una misura mai presa non c'è. */
export function measureSummary(list = []) {
  const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
  return MEASURES.flatMap(([key, label]) => {
    const has = sorted.filter((m) => m[key] != null);
    if (!has.length) return [];
    const last = has.at(-1);
    return [{ key, label, value: last[key], date: last.date, change: has.length > 1 ? Math.round((last[key] - has[0][key]) * 10) / 10 : null, since: has[0].date }];
  });
}

// ---- riepilogo della settimana in Allenamento (P2.15) ----
export const RECAP_FROM_HOUR = 18; // la domenica il riepilogo compare da quest'ora

/** Settimana da riassumere adesso: la domenica dalle 18 quella che finisce, il lunedì quella appena finita; gli
 *  altri giorni nessuna. @returns il lunedì della settimana o null */
export function recapMonday(todayIso, hour) {
  const wd = new Date(`${todayIso}T12:00:00Z`).getUTCDay();
  if (wd === 0 && hour >= RECAP_FROM_HOUR) return mondayOf(todayIso);
  return wd === 1 ? addDays(todayIso, -7) : null;
}

/** Riepilogo della settimana dal lunedì `monday`: sedute (una giornata al giorno, D-092), serie di lavoro, volume,
 *  esercizi con un record (contro le sedute dei giorni prima) e gli stessi numeri della settimana precedente.
 *  `sessions` già con lo storico collegato (`linkedSessions`). */
export function weekRecap(sessions, monday) {
  const done = sessions.filter((s) => s.status === "done");
  const week = (m) => {
    const work = onePerDay(done.filter((s) => s.date >= m && s.date <= addDays(m, 6)), (s) => s.sets.filter(isDoneSet).length);
    const sets = work.flatMap((s) => s.sets.filter(isDoneSet));
    return { work, sessions: work.length, sets: sets.length, volume: sets.reduce((v, x) => v + (x.kg ?? 0) * x.reps, 0) };
  };
  const now = week(monday);
  const records = [];
  for (const s of [...now.work].sort((a, b) => a.date.localeCompare(b.date))) {
    const before = done.filter((x) => x.date < s.date);
    for (const id of new Set(s.sets.map((x) => x.exercise_id))) {
      const bests = exerciseBests(before, id);
      if (!records.includes(id) && s.sets.some((x) => x.exercise_id === id && setRecords(bests, x).length)) records.push(id);
    }
  }
  const prev = week(addDays(monday, -7));
  return { monday, sessions: now.sessions, sets: now.sets, volume: now.volume, records, prev: { sessions: prev.sessions, sets: prev.sets, volume: prev.volume } };
}

/** Record di carico nella storia di un esercizio (`exerciseHistory`): le sedute in cui la serie più pesante supera
 *  tutte quelle prima, con lo scarto. La prima seduta non è un record. */
export function loadRecords(hist) {
  const out = [];
  let best = null;
  for (const h of hist) {
    if (best != null && h.kg > best) out.push({ ...h, gain: h.kg - best });
    if (best == null || h.kg > best) best = h.kg;
  }
  return out;
}

// ---- calendario delle sedute (piano §7.6) ----
/** Settimane (lunedì → domenica) del mese `ym` ("2026-12"): ogni cella è null fuori dal mese, altrimenti
 *  {date, sessions} con le sedute concluse di quel giorno. Le saltate non ci sono: non sono allenamenti (D-065). */
export function monthGrid(ym, sessions) {
  const first = `${ym}-01`;
  const days = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
  const lead = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7; // lunedì = 0
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => {
    const date = addDays(first, i);
    return { date, sessions: sessions.filter((s) => s.status === "done" && s.date === date) };
  })];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}
/** "2026-12" spostato di `n` mesi. */
export const shiftMonth = (ym, n) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
