// Diario dell'app (D-067, D-117): regole pure che trasformano ciò che l'utente fa in voci leggibili. Le serie entrano
// con i loro valori (scelta dell'autore, D-117); mai token, password o segreti (`scrub` in applog.js li toglie comunque).

const KIND = { normal: "normale", warmup: "riscaldamento", drop: "drop", failure: "cedimento" };
const LAYOUT = {
  closed: "chiuso", later: "dopo", skipped: "saltato oggi", added: "aggiunto oggi", extra: "serie in più",
  swapped: "sostituito con", replaced: "sostituito da qui con", order: "nuovo ordine", owner: "seduta condotta da",
};

const named = (id, nameOf) => {
  const name = id && nameOf(id);
  return name ? `${name} (${id})` : id;
};

function setText(body) {
  const parts = [`${body.kg ?? "—"} kg × ${body.reps ?? "—"}`, KIND[body.kind] || body.kind || "normale"];
  if (body.rir != null) parts.push(`RIR ${body.rir}`);
  if (body.completed === false) parts.push("non confermata");
  return parts.join(", ");
}

function layoutText(changes, nameOf) {
  return Object.entries(changes).map(([entry, value]) => {
    const [kind, id] = entry.split(".");
    const label = LAYOUT[kind] || kind;
    const what = id ? `${named(id, nameOf)} ` : "";
    if (value === null) return `${what}${label}: annullato`;
    if (kind === "order") return `${label}: ${value.join(", ")}`;
    if (kind === "swapped" || kind === "replaced") return `${what}${label} ${named(value, nameOf)}`;
    if (kind === "extra") return `${what}${label}: ${value > 0 ? "+" : ""}${value}`;
    if (kind === "owner") return `${label} questo dispositivo`;
    return `${what}${label}`;
  }).join("; ");
}

function sessionPatch(body) {
  if (body.status === "done") return `Seduta conclusa${body.duration_min != null ? ` (${Math.round(body.duration_min)} min)` : ""}`;
  if (body.status) return `Seduta: stato ${body.status}`;
  return `Seduta modificata: ${Object.keys(body).join(", ")}`;
}

/** Una scrittura messa in coda (queue.js `enqueue`) come voce del diario.
 *  @param nameOf id esercizio → nome (o null) @returns { source, message, detail } */
export function describeWrite(method, path, body, nameOf = () => null) {
  const p = path.split("?")[0].replace(/^\/api\/v1\//, "").split("/").map(decodeURIComponent);
  const detail = body === undefined ? "" : JSON.stringify(body);
  const [domain, id, sub, exId, idx] = p;
  if (domain === "workout-sessions") {
    if (!id) return { source: "session", message: body?.status === "skipped" ? `Giornata ${body.routine} segnata saltata (${body.date})` : `Seduta iniziata: giornata ${body?.routine}, settimana ${body?.week}, ${body?.date}`, detail: `id ${body?.id}` };
    if (sub === "sets") {
      const what = `serie ${idx} di ${named(exId, nameOf)}`; // indice dal 1, come nel percorso
      return method === "DELETE"
        ? { source: "set", message: `Eliminata ${what}`, detail: `seduta ${id}` }
        : { source: "set", message: `Registrata ${what}: ${setText(body)}`, detail: `seduta ${id}\n${detail}` };
    }
    if (sub === "layout") return { source: "session", message: `Seduta: ${layoutText(body?.changes || {}, nameOf)}`, detail: `seduta ${id}` };
    if (method === "DELETE") return { source: "session", message: "Seduta eliminata", detail: `seduta ${id}` };
    return { source: "session", message: sessionPatch(body), detail: `seduta ${id}\n${detail}` };
  }
  if (domain === "workout-heart") return { source: "watch", message: `Battito della seduta: media ${body?.avg_bpm}, massimo ${body?.max_bpm}`, detail: `seduta ${id}, ${body?.samples} campioni` };
  if (domain === "exercise-notes") return { source: "program", message: `Nota di ${named(id, nameOf)} salvata`, detail };
  if (domain === "weights") return { source: "weight", message: method === "DELETE" ? `Pesata del ${id} eliminata` : `Pesata del ${id}: ${body?.weight} kg`, detail };
  if (domain === "sleep") return { source: "sleep", message: method === "DELETE" ? `Notte del ${id} eliminata` : `Notte del ${id}: ${body?.bed_time ?? "?"}–${body?.wake_time ?? "?"}`, detail };
  if (domain === "reminders") return { source: "reminder", message: sub === "ack" ? `Promemoria ${id}: ${body?.state}` : method === "DELETE" ? `Promemoria ${id} eliminato` : `Promemoria ${id} salvato`, detail };
  return { source: "write", message: `${method} ${p.join("/")}`, detail };
}

// Parti del blob dello stato (/api/state) che descrivono il programma; le altre sono profilo e preferenze.
const PROGRAM_KEYS = new Set(["routines", "programs", "dayNames", "schedule", "rotation", "programWeeks", "deloadWeeks", "exerciseArchive", "exerciseLinks", "authorProgram", "programFile", "programId", "programName"]);

// Le versioni del programma le scrive `persistState` stesso (D-064): non sono una modifica dell'utente.
const DERIVED = new Set(["programRevisions"]);

/** Parti dello stato cambiate tra due fotografie (oggetti di stringhe JSON per chiave, vedi `stateParts`).
 *  @returns { source, message } o null se nulla è cambiato */
export function describeStateChange(before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !DERIVED.has(k) && before[k] !== after[k]).sort();
  if (!keys.length) return null;
  const program = keys.filter((k) => PROGRAM_KEYS.has(k));
  const other = keys.filter((k) => !PROGRAM_KEYS.has(k));
  if (program.length && !other.length) return { source: "program", message: `Programma modificato: ${program.join(", ")}` };
  return { source: program.length ? "program" : "prefs", message: `Dati modificati: ${keys.join(", ")}` };
}

/** Lo stato come { chiave: JSON } per confrontare parti senza tenere copie degli oggetti. */
export const stateParts = (state) => Object.fromEntries(Object.entries(state || {}).map(([k, v]) => [k, JSON.stringify(v)]));

/** Etichetta di un elemento toccato: il pulsante e cosa fa, mai il contenuto dei campi. */
export function tapLabel(el) {
  const data = Object.entries(el.dataset || {}).map(([k, v]) => (v ? `${k}=${v}` : k)).join(" ");
  const text = (el.getAttribute?.("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
  return [text && `"${text}"`, data].filter(Boolean).join(" ") || el.tagName?.toLowerCase() || "?";
}
