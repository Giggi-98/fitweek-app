// Import ed export dei programmi nel formato `fitweek.program` v1 (F4, D-068). Regole pure, senza interfaccia:
// leggere un file (JSON, schema, riferimenti), dire cosa va verificato e cosa FitWeek non sa ancora rappresentare,
// convertirlo in un programma salvato (mai attivo) e convertire un programma in file.
import { validate } from "../jsonschema.js";
import { dayLabel, weeksOf } from "../constants.js";
import { DAY_KEYS, groupRun, muscleOf, norm, plannedSets, restoreRevision, revisionChanges } from "./program.js";
import { FORMAT, MAX_FILE_CHARS, READABLE_VERSIONS, SCHEMA_VERSION, schemaFor } from "./programformat.js";

const MAX_SETS = 20; // serie per settimana, come Exercise.sets in app/schemas.py
const REST = [15, 600]; // recupero ammesso, come Exercise.rest in app/schemas.py
const MAX_CHECKS = 200; // come ProgramFileInfo.checks in app/schemas.py
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

const refuse = (message) => ({ errors: [{ where: "", path: "", message }] });
const isWork = (g) => g.kind !== "warmup";
const weekList = (ws) => (ws.length === 1 ? `settimana ${ws[0]}` : `settimane ${ws.join(", ")}`);

/** Una chat incolla spesso il JSON dentro ```json … ```: si tiene solo il blocco tra la prima { e l'ultima }. */
const jsonPart = (text) => {
  const s = text.trim();
  return s.startsWith("{") ? s : s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1);
};

// ---- percorsi leggibili: "Seduta A → Lat machine", non program.days[0].exercises[0] ----
const PATH_RE = /^program\.days\[(\d+)\](?:\.exercises\[(\d+)\](?:\.prescriptions\[(\d+)\])?)?|^catalog\[(\d+)\]/;
export function describePath(file, path) {
  const m = PATH_RE.exec(path || "");
  if (!m) return "";
  if (m[4] != null) return file.catalog?.[m[4]]?.name ? `Esercizio «${file.catalog[m[4]].name}»` : `Esercizio ${Number(m[4]) + 1} del catalogo`;
  const day = file.program?.days?.[m[1]];
  const parts = [day?.title || `Giornata ${Number(m[1]) + 1}`];
  if (m[2] != null) {
    const occ = day?.exercises?.[m[2]];
    parts.push(file.catalog?.find?.((c) => c.key === occ?.exerciseKey)?.name || `esercizio ${Number(m[2]) + 1}`);
    const p = m[3] != null ? occ?.prescriptions?.[m[3]] : null;
    if (p?.weeks?.length) parts.push(weekList(p.weeks));
  }
  return parts.join(" → ");
}

const issue = (file, path, message) => ({ where: describePath(file, path), path, message });

/** Errori che rendono il file inutilizzabile: chiavi doppie, riferimenti mancanti, settimane oltre la durata. */
function referenceErrors(file) {
  const out = [];
  const seen = (list, what, path) => {
    const keys = new Set();
    list.forEach((x, i) => (keys.has(x.key) ? out.push(issue(file, path(i), `${what}: la key «${x.key}» è usata più volte`)) : keys.add(x.key)));
    return keys;
  };
  const catalog = seen(file.catalog, "Catalogo", (i) => `catalog[${i}]`);
  seen(file.program.days, "Giornate", (i) => `program.days[${i}]`);
  const occurrences = file.program.days.flatMap((d, i) => d.exercises.map((o, j) => ({ ...o, path: `program.days[${i}].exercises[${j}]` })));
  seen(occurrences, "Esercizi", (i) => occurrences[i].path);
  const weeks = file.program.weeks;
  for (const o of occurrences) {
    if (!catalog.has(o.exerciseKey)) out.push(issue(file, o.path, `l'esercizio «${o.exerciseKey}» non è nel catalogo`));
    o.prescriptions.forEach((p, k) => {
      const beyond = p.weeks.filter((w) => weeks && w > weeks);
      if (beyond.length) out.push(issue(file, `${o.path}.prescriptions[${k}]`, `${weekList(beyond)} oltre la durata del programma (${weeks})`));
      const g = p.setGroups.find((x) => x.target.type === "reps" && x.target.min > x.target.max);
      if (g) out.push(issue(file, `${o.path}.prescriptions[${k}]`, `ripetizioni da ${g.target.min} a ${g.target.max}: il minimo supera il massimo`));
    });
  }
  return out;
}

/** Settimane del programma: quelle dichiarate, altrimenti l'ultima citata. */
const weeksIn = (file) => file.program.weeks ?? Math.max(1, ...file.program.days.flatMap((d) => d.exercises.flatMap((o) => o.prescriptions.flatMap((p) => p.weeks))));

/** Prescrizione che vale nella settimana `w`: la prima che la cita. */
const prescriptionAt = (o, w) => o.prescriptions.find((p) => p.weeks.includes(w)) || null;

/** Cosa va verificato prima di usare il programma (dubbi della chat, settimane senza indicazione o doppie) e cosa
 *  FitWeek non sa ancora rappresentare e quindi non importa (carichi, riscaldamento, note, ripetizioni per settimana). */
function reviewOf(file) {
  const checks = file.unresolved.map((u) => ({
    ...issue(file, u.path, u.reason),
    original: u.original,
    page: u.page,
  }));
  const limits = [];
  const weeks = weeksIn(file);
  if (file.program.weeks == null) checks.push(issue(file, "", `Durata non indicata: Adnixus considera ${weeks} ${weeks === 1 ? "settimana" : "settimane"}, l'ultima citata. Puoi cambiarla dopo.`));
  file.program.days.forEach((d, i) =>
    d.exercises.forEach((o, j) => {
      const path = `program.days[${i}].exercises[${j}]`;
      const all = Array.from({ length: weeks }, (_, k) => k + 1);
      const missing = all.filter((w) => !prescriptionAt(o, w));
      const twice = all.filter((w) => o.prescriptions.filter((p) => p.weeks.includes(w)).length > 1);
      if (missing.length) checks.push(issue(file, path, `${weekList(missing)}: nessuna indicazione, considerata senza serie`));
      if (twice.length) checks.push(issue(file, path, `${weekList(twice)} indicata più volte: vale la prima`));
      const groups = o.prescriptions.flatMap((p) => p.setGroups);
      const work = groups.filter(isWork);
      const lost = new Set();
      if (new Set(work.map((g) => repsText(g.target))).size > 1) lost.add(`ripetizioni diverse tra serie o settimane (Adnixus ne tiene una: ${repsText(work[0].target)})`);
      if (new Set(work.map((g) => g.restSeconds)).size > 1) lost.add("recuperi diversi tra serie o settimane (resta il primo)");
      if (work.some((g) => g.restSeconds != null && (g.restSeconds < REST[0] || g.restSeconds > REST[1]))) lost.add(`recupero fuori da ${REST[0]}–${REST[1]} secondi`);
      if (groups.some((g) => g.load)) lost.add("carichi indicati");
      if (groups.some((g) => !isWork(g))) lost.add("serie di riscaldamento");
      if (work.some((g) => g.kind !== "normal")) lost.add("tipo delle serie (drop, cedimento: si sceglie in seduta)");
      if (work.some((g) => g.target.type === "time")) lost.add("durata al posto delle ripetizioni (resta come testo)");
      if (o.prescriptions.some((p) => p.setGroups.filter(isWork).reduce((n, g) => n + g.count, 0) > MAX_SETS)) lost.add(`più di ${MAX_SETS} serie in una settimana`);
      // superserie (v2): lo stesso group su esercizi non vicini non lega nulla (D-078): va detto
      if (o.group && !(d.exercises[j - 1]?.group === o.group || d.exercises[j + 1]?.group === o.group)) lost.add(`superserie "${o.group}" senza un esercizio vicino dello stesso gruppo: si fa da solo`);
      if (lost.size) limits.push(issue(file, path, [...lost].join("; ")));
    }),
  );
  return { checks, limits };
}

/** Legge un file `fitweek.program`. @returns { errors } se non si può importare, altrimenti { file, checks, limits } */
export function readProgramFile(text) {
  if (text.length > MAX_FILE_CHARS) return refuse(`Il file è troppo grande: al massimo ${MAX_FILE_CHARS / 1024} KB.`);
  let file;
  try {
    file = JSON.parse(jsonPart(text));
  } catch {
    return refuse("Non è un JSON leggibile: controlla di aver copiato tutto il blocco, dalla prima { all'ultima }.");
  }
  if (file?.format !== FORMAT) return refuse(`Non è un programma per Adnixus: manca "format": "${FORMAT}".`);
  if (!READABLE_VERSIONS.includes(file.schemaVersion)) return refuse(`Versione del formato ${JSON.stringify(file.schemaVersion)} non supportata: questa app legge le versioni ${READABLE_VERSIONS.join(" e ")}.`);
  const invalid = validate(schemaFor(file.schemaVersion), file);
  if (invalid.length) return { errors: invalid.slice(0, 30).map((e) => issue(file, e.path, `${e.path}: ${e.message}`)) };
  const errors = referenceErrors(file);
  return errors.length ? { errors } : { file, ...reviewOf(file) };
}

// ---- dal file al programma ----
function repsText(target) {
  if (target.type === "reps") return target.min === target.max ? String(target.min) : `${target.min}–${target.max}`;
  if (target.type === "time") return `${target.seconds} s`;
  return target.text;
}

/** Impronta del contenuto (programma + catalogo): riconosce lo stesso file importato di nuovo. FNV-1a a 2×32 bit:
 *  serve a trovare doppioni, non a proteggere nulla (crypto.subtle manca fuori da HTTPS). */
export function fingerprint(file) {
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const s = JSON.stringify(canon({ program: file.program, catalog: file.catalog }));
  const hash = (seed) => {
    let h = seed;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return h.toString(16).padStart(8, "0");
  };
  return hash(2166136261) + hash(33554467);
}

export const checkText = (c) => [c.where, c.message].filter(Boolean).join(": ").slice(0, 300);

/** L'esercizio del programma in uso a cui si riferisce un punto da verificare (piano §6.6, D-088): il testo
 *  comincia con "Giornata → Esercizio" (`describePath`). Vince il nome più lungo ("Panca piana" su "Panca");
 *  null se giornata o esercizio nel frattempo sono stati rinominati o tolti. */
export function checkTarget(state, text) {
  let found = null, len = 0;
  for (const [routine, list] of Object.entries(state.routines)) {
    for (const ex of list) {
      const prefix = `${dayLabel(state, routine)} → ${ex.name}`;
      if (prefix.length > len && text.startsWith(prefix) && /^(:| →|$)/.test(text.slice(prefix.length))) (found = { routine, id: ex.id }), (len = prefix.length);
    }
  }
  return found;
}

/** Il file come programma salvato, da attivare dopo (piano §6.1: l'importazione non sostituisce quello in uso).
 *  Ids nuovi per giornate ed esercizi; la seconda presenza di un movimento nella giornata ha `of` (D-063). */
export function toSavedProgram(file, checks, newId, newProgramId, today) {
  const weeks = weeksIn(file);
  const catalog = new Map(file.catalog.map((c) => [c.key, c]));
  const routines = {};
  const dayNames = {};
  file.program.days.forEach((d, i) => {
    const r = DAY_KEYS[i];
    dayNames[r] = d.title;
    const first = new Map(); // exerciseKey → esercizio della prima presenza
    routines[r] = d.exercises.map((o) => {
      const c = catalog.get(o.exerciseKey);
      const work = o.prescriptions.flatMap((p) => p.setGroups).filter(isWork);
      const rest = work[0]?.restSeconds;
      const sets = Array.from({ length: weeks }, (_, k) => Math.min(MAX_SETS, (prescriptionAt(o, k + 1)?.setGroups || []).filter(isWork).reduce((n, g) => n + g.count, 0)));
      // progression "none": un programma importato non riceve obiettivi automatici solo perché l'app sa calcolarli
      // (piano §7.5, D-093); si accendono esercizio per esercizio dal menu in seduta.
      const ex = { progression: "none", id: newId(), name: c.name, reps: work[0] ? repsText(work[0].target) : "", sets, video: c.videoUrl || "", rest: rest >= REST[0] && rest <= REST[1] ? rest : null, muscle: c.muscleGroup || "", notes: [c.notes, o.notes].filter(Boolean).join(" · ").slice(0, 500), of: null };
      if (o.prescriptions.some((p) => p.setGroups.some((g) => g.load?.basis === "perDumbbell"))) ex.load = "perDumbbell"; // il valore non entra, il significato sì (D-091)
      if (o.group && (d.exercises[d.exercises.indexOf(o) - 1]?.group === o.group || d.exercises[d.exercises.indexOf(o) + 1]?.group === o.group)) ex.group = `g-${r}-${o.group}`; // superserie della giornata (D-078, D-085)
      const main = first.get(o.exerciseKey);
      if (!main) first.set(o.exerciseKey, ex);
      else {
        const n = d.exercises.slice(0, d.exercises.indexOf(o) + 1).filter((x) => x.exerciseKey === o.exerciseKey).length;
        Object.assign(ex, { of: main.id, name: `${c.name.slice(0, 112)} · ${n}ª` });
      }
      return ex;
    });
  });
  return {
    id: newProgramId(),
    name: file.program.title,
    routines,
    dayNames,
    schedule: {},
    rotation: true,
    programWeeks: weeks,
    authorProgram: false,
    savedAt: today,
    programFile: { fingerprint: fingerprint(file), importedAt: today, checks: checks.slice(0, MAX_CHECKS).map(checkText) },
  };
}

/** Programma (attivo o salvato) già importato da questo stesso file, se c'è. */
export function sameImport(state, fp) {
  if (state.programFile?.fingerprint === fp) return { id: state.programId, name: state.programName, active: true };
  return (state.programs || []).find((p) => p.programFile?.fingerprint === fp) || null;
}

// ---- aggiornare il programma in uso da un file (piano §6.7) ----
/** Un esercizio del file con lo stesso nome di uno del programma in uso ne prende l'id, così storico, record e
 *  collegamenti continuano: prima nella stessa giornata, poi in un'altra. `of` segue gli id ripresi. */
export function keepIds(current, routines) {
  const free = Object.entries(current).flatMap(([r, list]) => list.map((e) => ({ r, e })));
  const take = (r, name) => {
    const i = [free.findIndex((x) => x.r === r && norm(x.e.name) === norm(name)), free.findIndex((x) => norm(x.e.name) === norm(name))].find((k) => k >= 0);
    return i == null ? null : free.splice(i, 1)[0].e;
  };
  const ids = new Map();
  const out = Object.fromEntries(Object.entries(routines).map(([r, list]) => [r, list.map((ex) => {
    const old = take(r, ex.name);
    ids.set(ex.id, old?.id ?? ex.id);
    // ciò che il file non descrive resta come l'aveva scelto l'utente (D-093): passo, obiettivo, per lato, manubrio
    return old ? { ...ex, id: old.id, step: old.step ?? null, progression: old.progression ?? null, perSide: old.perSide ?? null, load: ex.load ?? old.load ?? null } : ex;
  })]));
  for (const list of Object.values(out)) for (const ex of list) if (ex.of) ex.of = ids.get(ex.of) ?? ex.of;
  return out;
}

/** Il programma in uso con giornate, esercizi e durata del file. La versione di prima resta tra le versioni
 *  (D-064), gli esercizi che escono vanno in archivio, nome, calendario e settimana in corso restano. */
export function updateFromFile(state, saved, today, newId) {
  const next = { routines: keepIds(state.routines, saved.routines), dayNames: saved.dayNames, programWeeks: saved.programWeeks };
  return { ...restoreRevision(state, next, today, newId), programFile: saved.programFile };
}

/** Cosa cambia aggiornando il programma in uso: esercizi nuovi, che escono e che cambiano. */
export function updateChanges(state, saved) {
  const c = revisionChanges(state, { routines: keepIds(state.routines, saved.routines) });
  return { added: c.back, gone: c.gone, changed: c.changed };
}

// ---- dal programma al file ----
function targetOf(reps) {
  const s = String(reps || "").trim();
  let m = /^(\d+)$/.exec(s);
  if (m) return { type: "reps", min: Number(m[1]), max: Number(m[1]) };
  m = /^(\d+)\s*[–-]\s*(\d+)$/.exec(s);
  if (m && Number(m[1]) <= Number(m[2])) return { type: "reps", min: Number(m[1]), max: Number(m[2]) };
  m = /^(\d+) s$/.exec(s);
  if (m) return { type: "time", seconds: Number(m[1]) };
  return { type: "text", text: s.slice(0, 20) || "?" };
}

const slug = (name) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 56) || "esercizio";
const uniqueKey = (base, used) => {
  let k = base;
  for (let n = 2; used.has(k); n++) k = `${base.slice(0, 60)}_${n}`;
  used.add(k);
  return k;
};

/** Programma → file `fitweek.program` v1. `prog` = { name, routines, dayNames, programWeeks }. Nessun dato
 *  personale: niente sedute, calendario, data d'inizio, server. */
export function toProgramFile(prog) {
  const weeks = weeksOf(prog);
  const catalog = [];
  const movement = new Map(); // firma del movimento → key del catalogo
  const usedCatalog = new Set();
  const usedDay = new Set();
  const usedOcc = new Set();
  const byId = new Map(Object.values(prog.routines).flat().map((e) => [e.id, e]));
  const catalogKey = (ex) => {
    const main = (ex.of && byId.get(ex.of)) || ex;
    const muscle = muscleOf(main); // la scheda del PDF ha il gruppo per id (DEFAULT_MUSCLE), non nell'esercizio
    const sign = JSON.stringify([main.name, main.video || "", muscle]);
    if (!movement.has(sign)) {
      const key = uniqueKey(slug(main.name), usedCatalog);
      movement.set(sign, key);
      catalog.push({ key, name: main.name, modality: "strength", equipment: null, muscleGroup: muscle || null, videoUrl: main.video || null, notes: "" });
    }
    return movement.get(sign);
  };
  // superserie: "s1", "s2"… per giornata, nell'ordine; null se l'esercizio è da solo
  const groupKey = (list, ex) => {
    const [a, b] = groupRun(list, list.indexOf(ex));
    return a === b ? null : `s${list.slice(0, a + 1).filter((e, k) => groupRun(list, k)[0] === k && groupRun(list, k)[1] > k).length}`;
  };
  const days = Object.entries(prog.routines).map(([r, list]) => ({
    key: uniqueKey(KEY_RE.test(r) ? r : slug(r), usedDay),
    title: dayLabel(prog, r).slice(0, 40),
    exercises: list.map((ex) => {
      const byCount = new Map();
      for (let w = 1; w <= weeks; w++) {
        const n = plannedSets(ex, w);
        byCount.set(n, [...(byCount.get(n) || []), w]);
      }
      return {
        key: uniqueKey(KEY_RE.test(ex.id) ? ex.id : slug(ex.id), usedOcc),
        exerciseKey: catalogKey(ex),
        group: groupKey(list, ex),
        prescriptions: [...byCount].map(([count, ws]) => ({
          weeks: ws,
          setGroups: count ? [{ count, kind: "normal", target: targetOf(ex.reps), restSeconds: ex.rest ?? null, load: null }] : [],
        })),
        notes: ex.notes || "",
      };
    }),
  }));
  return {
    format: FORMAT,
    schemaVersion: SCHEMA_VERSION,
    program: { title: String(prog.name || "Programma").slice(0, 60), description: "", weeks, days },
    catalog,
    source: { kind: "fitweek", fileName: null },
    unresolved: [],
  };
}

/** Nome del file da scaricare: "forza-3-giorni.fitweek.json". */
export const fileNameOf = (title) => `${slug(title).replace(/_/g, "-")}.fitweek.json`;

/** Messaggio da incollare nella chat che ha fatto la conversione: solo i punti da correggere, niente storico. */
export function fixMessage(found) {
  const lines = found.map((c) => `- ${c.path || "(intero file)"}: ${c.message}${c.original ? ` (testo originale: «${c.original}»${c.page ? `, pagina ${c.page}` : ""})` : ""}`);
  return `Il file ${FORMAT} v${SCHEMA_VERSION} che hai prodotto ha questi punti da correggere. Rileggi il PDF solo per questi punti, non cambiare il resto e restituisci di nuovo il file completo, soltanto JSON:\n${lines.join("\n")}`;
}
