// Il server dentro il telefono (F2.2, D-100): con "Usa senza server" l'app non ha un server e ogni richiesta
// dell'API (`request()` in api.js) risponde da qui, con le stesse forme di app/main.py, app/workouts.py e
// app/mirror.py. I dati sono solo sul telefono (localdb.js li salva); agenda, riepilogo, sonno, promemoria e note
// riusano le regole di local.js, le stesse confrontate con il server in tests/e2e/localfirst.e2e.js.
// Regole pure: `handle` cambia il `db` che riceve e dice cosa salvare; le risposte sono copie.
import { nextInRotation, scheduleOf, weeksOf } from "./constants.js";
import { applyWrite, normalizeDb, readLocal } from "./local.js";
import { programClock, programWeek } from "./sync.js";
import { nextSet } from "./workout/setrecord.js";
import { EMPTY_LAYOUT, mergeLayout } from "./workout/session.js";
import { invalidWrite } from "./validate.js";

const DAY_MS = 86_400_000;
const dayNumber = (iso) => Math.round(Date.parse(`${iso}T12:00:00Z`) / DAY_MS);
const weekdayOf = (iso) => (new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7;
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const copy = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
// Domini facoltativi di un backup, come BACKUP_OPTIONAL_DOMAINS in app/schemas.py
const OPTIONAL = ["meal_templates", "meal_logs", "reminders", "foods", "sleep_logs", "exercise_notes", "grocery_spend", "health_days", "weight_logs"];

/** Pesate di un backup: `weight_logs` dal v6, prima quelle di data.weights, la prima di ogni giorno (come
 *  `BackupRestore.weights` in app/schemas.py). null = un v6 senza pesate. */
export function backupWeights(body) {
  if (body.weight_logs != null || body.format === "fitweek-backup-v6") return body.weight_logs ?? null;
  const days = new Map();
  for (const w of body.data?.weights || []) if (!days.has(w.date)) days.set(w.date, { date: w.date, weight: w.weight, waist: w.waist ?? null, note: w.note || "", source: w.source || "manual" });
  return [...days.values()];
}

/** Dati salvati sul telefono prima della 1.39 (D-116): le pesate stanno solo nello stato. Si copiano nella tabella,
 *  come la migrazione 20 del server; lo stato resta com'è. @returns true se ha copiato */
export function adoptWeightTable(db) {
  if (db.daily.weight_logs) return false;
  db.daily = { ...db.daily, weight_logs: backupWeights({ data: db.state }), weight_deleted: [] };
  return true;
}

/** Stato di un'installazione nuova: come initial_state() in app/seed.py. */
export const initialState = (todayIso) => ({
  profile: { name: "", week: 1, startDate: todayIso, gymDays: [], notes: "" },
  features: { weight: false, sleep: false, watch: false },
  routines: { A: [] },
  authorProgram: false,
  rotation: true,
  schedule: {},
  workouts: [], weights: [], meals: {}, groceries: [], inventory: [], habits: {}, notes: [],
  appVersion: 1,
});

export const emptyDb = (todayIso) => ({ version: 1, state: initialState(todayIso), sessions: [], daily: normalizeDb({}) });

class LocalError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

// Ordine del server: data, poi creazione, dalla più recente.
const newestFirst = (a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at)) || a.id.localeCompare(b.id);
const live = (db) => db.sessions.filter((s) => !s.deleted_at).sort(newestFirst);
// deleted_at non esce dal server; le sedute salvate prima della 1.29.1 non hanno layout e rev
// notes/source: come i DEFAULT del server; le sedute create dalla 1.28 sul telefono li avevano nulli (D-105: il
// backup del telefono deve entrare nel server così com'è)
const outward = ({ deleted_at, ...s }) => copy({ layout: EMPTY_LAYOUT, rev: 1, ...s, notes: s.notes ?? "", source: s.source ?? "app" });

const MAX_OPEN = 5; // sedute aperte in /today, come in app/workouts.py (D-106)

function findSession(db, id) {
  const s = db.sessions.find((x) => x.id === id && !x.deleted_at);
  if (!s) throw new LocalError(404, "Seduta non trovata");
  return s;
}

/** GET /api/v1/today, come app/workouts.py get_today. */
function today(db, d) {
  const state = db.state;
  const weeks = weeksOf(state);
  const clock = programClock(state.profile, d);
  const paused = Boolean(state.profile.pausedSince);
  const sessions = live(db);
  const [active, ...others] = sessions.filter((s) => s.status === "in_progress").slice(0, MAX_OPEN);
  const doneToday = sessions.filter((s) => s.date === d && s.status === "done").slice(0, 5);
  let routine = null;
  if (paused) routine = null;
  else if (state.rotation) {
    const order = Object.keys(state.routines);
    const ours = doneToday.filter((s) => order.includes(s.routine));
    routine = ours.length ? ours[0].routine : nextInRotation(order, sessions);
  } else routine = scheduleOf(state)[weekdayOf(d)] ?? null;
  return {
    date: d, weekday: weekdayOf(d), routine,
    program_week: programWeek(state.profile.startDate, clock, weeks), program_weeks: weeks,
    program_over: dayNumber(clock) - dayNumber(state.profile.startDate) >= weeks * 7,
    paused, active_session: active ? outward(active) : null, other_open: others.map(outward), done_today: doneToday.map(outward),
  };
}

function listSessions(db, q) {
  const limit = Math.min(500, Math.max(1, Number(q.get("limit")) || 50));
  const offset = Math.max(0, Number(q.get("offset")) || 0);
  return live(db)
    .filter((s) => (!q.get("routine") || s.routine === q.get("routine")) && (!q.get("status") || s.status === q.get("status")))
    .slice(offset, offset + limit)
    .map(outward);
}

function createSession(db, body, at) {
  const old = db.sessions.find((s) => s.id === body.id);
  if (!old) {
    const status = body.status || "in_progress";
    db.sessions.push({
      id: body.id, routine: body.routine, week: body.week, date: body.date, status,
      started_at: status === "in_progress" ? at : null, ended_at: null, duration_min: null, cardio_min: null,
      notes: "", source: "app", created_at: at, updated_at: at, plan: body.plan || null, layout: copy(EMPTY_LAYOUT), rev: 1, sets: [], heart: null, deleted_at: null,
    });
  }
  return findSession(db, body.id); // come INSERT OR IGNORE: una seduta già eliminata dà 404
}

function patchSession(db, id, body, at) {
  const s = findSession(db, id);
  const changes = { ...body };
  if (changes.status === "done" && !s.ended_at && !("ended_at" in changes)) changes.ended_at = at;
  if (changes.status === "done" && !("duration_min" in changes) && s.duration_min == null && s.started_at) {
    changes.duration_min = Math.max(0, Math.round((Date.parse(changes.ended_at || s.ended_at) - Date.parse(s.started_at)) / 60_000));
  }
  if (Object.keys(changes).length) Object.assign(s, changes, { updated_at: at, rev: revOf(s) + 1 });
  return s;
}

const revOf = (s) => s.rev || 1; // sedute salvate sul telefono prima della 1.29.1

/** PUT /workout-sessions/{id}/layout, come put_layout in app/workouts.py. */
function putLayout(db, id, body, at) {
  const s = findSession(db, id);
  const { layout, stale } = mergeLayout(s.layout || EMPTY_LAYOUT, body.changes, at);
  if (JSON.stringify(layout) !== JSON.stringify(s.layout || EMPTY_LAYOUT)) Object.assign(s, { layout, rev: revOf(s) + 1, updated_at: at });
  return { ok: true, rev: revOf(s), stale };
}

function putSet(db, id, exercise_id, set_index, body, at) {
  const s = findSession(db, id);
  const saved = s.sets.find((x) => x.exercise_id === exercise_id && x.set_index === set_index);
  const row = nextSet(saved, body, at, { exercise_id, set_index });
  s.sets = [...s.sets.filter((x) => x !== saved), row]
    .sort((a, b) => a.exercise_id.localeCompare(b.exercise_id) || a.set_index - b.set_index);
  Object.assign(s, { updated_at: at, rev: revOf(s) + 1 });
  return { ok: true, set_id: row.set_id, rev: row.rev };
}

function backup(db) {
  const d = db.daily;
  return {
    format: "fitweek-backup-v6", version: db.version, data: copy(db.state), workout_sessions: live(db).map(outward),
    meal_templates: copy(d.meal_templates), meal_logs: copy(d.meal_logs), reminders: copy(d.reminders), foods: copy(d.foods),
    sleep_logs: copy(d.sleep_logs), exercise_notes: copy(d.exercise_notes), grocery_spend: copy(d.grocery_spend), health_days: copy(d.health_days),
    weight_logs: copy(d.weight_logs),
  };
}

function restore(db, body, at) {
  if (!/^fitweek-backup-v[2-6]$/.test(body?.format || "") || !body.data?.profile || !Array.isArray(body.workout_sessions)) {
    throw new LocalError(422, "backup non valido");
  }
  const weights = backupWeights(body);
  const present = OPTIONAL.filter((k) => (k === "weight_logs" ? weights : body[k]) != null);
  db.version += 1;
  db.state = copy(body.data);
  db.sessions = body.workout_sessions.map((s) => ({ ...copy(s), deleted_at: null, sets: copy(s.sets || []), heart: copy(s.heart || null) }));
  const daily = { ...db.daily };
  for (const k of present) daily[k] = copy(k === "weight_logs" ? weights : body[k]);
  if (present.includes("weight_logs")) daily.weight_deleted = [];
  if (present.includes("reminders")) daily.reminder_acks = [];
  if (present.includes("sleep_logs")) daily.sleep_owned = daily.sleep_logs.filter((n) => n.source !== "health_connect").map((n) => n.date);
  db.daily = normalizeDb(daily);
  return {
    ok: true, version: db.version, sessions: db.sessions.length,
    replaced: ["state", "workouts", ...present], kept: OPTIONAL.filter((k) => !present.includes(k)),
  };
}

/**
 * Una richiesta dell'API, risposta dal telefono.
 * @param db {version, state, sessions, daily} cambiato sul posto
 * @param req {method, path, body, at (orario ISO della modifica), now (Date)}
 * @returns {{status, data, saved: {state?: true, daily?: true, sessions?: string[]}}}
 */
export function handle(db, { method = "GET", path, body, at, now = new Date() }) {
  const url = new URL(path, "http://local");
  const p = url.pathname;
  const day = isoOf(now);
  const when = at || now.toISOString();
  const ok = (data, saved = {}) => ({ status: 200, data: copy(data), saved });
  try {
    const invalid = method === "GET" ? null : invalidWrite(method, path, body); // come i modelli del server (D-103)
    if (invalid) throw new LocalError(422, invalid);
    if (p === "/api/state") {
      if (method === "GET") return ok({ version: db.version, data: db.state });
      if (body.version !== db.version) throw new LocalError(409, "Dati modificati da un altro dispositivo.");
      db.state = copy(body.data);
      db.version += 1;
      return ok({ ok: true, version: db.version }, { state: true });
    }
    if (p === "/api/v1/today") return ok(today(db, day));
    if (p === "/api/v1/program/original") return ok({ routines: {} }); // la scheda del PDF è solo dell'istanza dell'autore
    if (p === "/api/v1/program-week" && method === "PUT") {
      const clock = programClock(db.state.profile, day);
      const start = addDays(clock, -weekdayOf(clock) - (body.week - 1) * 7);
      db.state.profile = { ...db.state.profile, startDate: start, week: body.week };
      db.version += 1;
      return ok({ ok: true, startDate: start, version: db.version }, { state: true });
    }
    if (p === "/api/backup") return ok(backup(db));
    if (p === "/api/v1/restore" && method === "POST") return ok(restore(db, body, when), { state: true, daily: true, sessions: "all" });
    if (p === "/api/v1/sync/snapshot") {
      return ok({ as_of: when, since: addDays(day, -59), ...Object.fromEntries(Object.keys(normalizeDb({})).map((k) => [k, db.daily[k]])) });
    }
    if (p === "/api/v1/client-logs") return ok({ ok: true }); // senza server il diario resta solo sul telefono

    const heart = /^\/api\/v1\/workout-heart\/([^/]+)$/.exec(p);
    if (heart && method === "PUT") {
      const s = db.sessions.find((x) => x.id === decodeURIComponent(heart[1]));
      if (!s) throw new LocalError(404, "Seduta non trovata");
      if (s.deleted_at) return ok({ ok: true, kept: true });
      s.heart = { avg_bpm: body.avg_bpm, max_bpm: body.max_bpm, samples: body.samples, curve: body.curve || null };
      return ok({ ok: true }, { sessions: [s.id] });
    }
    const set = /^\/api\/v1\/workout-sessions\/([^/]+)\/sets\/([^/]+)\/(\d+)$/.exec(p);
    if (set) {
      const [id, ex, idx] = [decodeURIComponent(set[1]), decodeURIComponent(set[2]), Number(set[3])];
      if (method === "PUT") return ok(putSet(db, id, ex, idx, body, when), { sessions: [id] });
      if (method === "DELETE") {
        const s = db.sessions.find((x) => x.id === id);
        if (s) Object.assign(s, { sets: s.sets.filter((x) => !(x.exercise_id === ex && x.set_index === idx)), rev: revOf(s) + 1 });
      }
      return ok({ ok: true }, { sessions: [id] });
    }
    const layout = /^\/api\/v1\/workout-sessions\/([^/]+)\/layout$/.exec(p);
    if (layout && method === "PUT") return ok(putLayout(db, decodeURIComponent(layout[1]), body, when), { sessions: [decodeURIComponent(layout[1])] });
    const one = /^\/api\/v1\/workout-sessions\/([^/]+)$/.exec(p);
    if (one) {
      const id = decodeURIComponent(one[1]);
      if (method === "GET") return ok(outward(findSession(db, id)));
      if (method === "PATCH") return ok(outward(patchSession(db, id, body, when)), { sessions: [id] });
      if (method === "DELETE") {
        Object.assign(findSession(db, id), { deleted_at: when, updated_at: when });
        return ok({ ok: true }, { sessions: [id] });
      }
    }
    if (p === "/api/v1/workout-sessions") {
      if (method === "GET") return ok({ items: listSessions(db, url.searchParams) });
      if (method === "POST") return ok(outward(createSession(db, body, when)), { sessions: [body.id] });
    }
    if (method === "GET") {
      const data = readLocal(path, db.daily, { now, state: db.state, sessions: live(db) });
      if (data !== undefined) return ok(data);
    } else {
      const next = applyWrite(db.daily, { method, path, body, at: when });
      if (next !== db.daily) {
        db.daily = next;
        return ok({ ok: true }, { daily: true });
      }
    }
    throw new LocalError(404, "Non disponibile senza server");
  } catch (e) {
    if (!(e instanceof LocalError)) throw e;
    return { status: e.status, data: { detail: e.message }, saved: {} };
  }
}

