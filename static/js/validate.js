// Validazione delle scritture della seduta sul telefono (D-103): le stesse regole dei modelli Pydantic del server
// (`SetLogPut`, `SessionCreate`, `SessionPatch`, `SessionLayoutPut` in app/schemas.py e `check_slot` in
// app/workouts.py), confrontate sugli stessi casi da tests/fixtures/write-validation.json (pytest e node).
// Le usano il server nel telefono (localserver.js) e la coda prima di accettare una scrittura (queue.js): un dato
// non valido si rifiuta subito, non dopo essere stato salvato o inviato.
// Più severe del server su un punto: i numeri devono essere numeri (Pydantic accetterebbe anche "8").
import { validChange } from "./workout/session.js";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SET_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}:\d{2}|Z)?$/;
const KINDS = ["normal", "warmup", "drop", "failure"];
const BASES = ["logged", "declared", "estimated", "unknown"];
const STATUSES = ["in_progress", "done", "skipped"];

const isNum = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const opt = (check) => (v) => v === undefined || v === null || check(v);
const isDate = (v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const text = (max) => (v) => typeof v === "string" && v.length <= max;

/** Campi ammessi e controllo di ognuno; `required` = campi obbligatori. */
function fields(body, rules, required = []) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "corpo non valido";
  for (const k of Object.keys(body)) if (!(k in rules)) return `campo non ammesso: ${k}`;
  for (const k of required) if (body[k] === undefined) return `campo mancante: ${k}`;
  for (const [k, check] of Object.entries(rules)) if (body[k] !== undefined && !check(body[k])) return `campo non valido: ${k}`;
  return null;
}

const SET = {
  kg: opt((v) => isNum(v, 0, 1000)), reps: opt((v) => isInt(v, 0, 500)), rir: opt((v) => isInt(v, 0, 10)),
  completed: (v) => typeof v === "boolean", kind: (v) => KINDS.includes(v),
  set_id: opt((v) => typeof v === "string" && SET_ID.test(v)),
  logged_at: opt((v) => typeof v === "string" && DATETIME.test(v)), performed_at: opt((v) => typeof v === "string" && DATETIME.test(v)),
  time_basis: (v) => BASES.includes(v),
};
const CREATE = {
  id: (v) => typeof v === "string" && ID.test(v), routine: (v) => typeof v === "string" && v.length >= 1 && v.length <= 20,
  week: (v) => isInt(v, 1, 52), date: isDate, status: (v) => v === "in_progress" || v === "skipped",
  plan: opt((v) => typeof v === "object" && !Array.isArray(v)), // la forma della fotografia la controlla il server
};
const PATCH = {
  status: opt((v) => STATUSES.includes(v)), routine: opt((v) => typeof v === "string" && v.length >= 1 && v.length <= 20),
  week: opt((v) => isInt(v, 1, 52)), date: opt(isDate), ended_at: opt((v) => typeof v === "string" && DATETIME.test(v)),
  duration_min: opt((v) => isNum(v, 0, 1440)), cardio_min: opt((v) => isNum(v, 0, 300)), notes: opt(text(5000)),
};

function layout(body) {
  const bad = fields(body, { changes: (v) => v && typeof v === "object" && !Array.isArray(v) }, ["changes"]);
  if (bad) return bad;
  const entries = Object.entries(body.changes);
  if (!entries.length || entries.length > 100) return "da 1 a 100 voci";
  const wrong = entries.find(([k, v]) => !validChange(k, v));
  return wrong ? `Voce della seduta non valida: ${wrong[0]}` : null;
}

/** @returns null se la scrittura è valida (o non è tra quelle controllate qui), altrimenti il motivo del rifiuto. */
export function invalidWrite(method, path, body) {
  const p = new URL(path, "http://local").pathname;
  const set = /^\/api\/v1\/workout-sessions\/([^/]+)\/sets\/([^/]+)\/(\d+)$/.exec(p);
  if (set) {
    const ex = decodeURIComponent(set[2]), idx = Number(set[3]);
    if (!(idx >= 1 && idx <= 50) || !/^[A-Za-z0-9]+$/.test(ex.replace(/[-_]/g, ""))) return "Serie non valida";
    return method === "PUT" ? fields(body, SET) : null;
  }
  if (/^\/api\/v1\/workout-sessions\/[^/]+\/layout$/.test(p) && method === "PUT") return layout(body);
  if (/^\/api\/v1\/workout-sessions\/[^/]+$/.test(p) && method === "PATCH") return fields(body, PATCH);
  if (p === "/api/v1/workout-sessions" && method === "POST") return fields(body, CREATE, ["id", "routine", "week", "date"]);
  return null;
}
