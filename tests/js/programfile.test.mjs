// Formato `fitweek.program` v2 (F4, D-068; v2 con le superserie, D-085): schema = contratto dell'importatore, esempio valido, file rifiutati con
// un messaggio utile, punti da verificare, limiti dichiarati, round trip della scheda dell'autore senza perdite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validate } from "../../static/js/jsonschema.js";
import { conversionPrompt, EXAMPLE, SCHEMA } from "../../static/js/workout/programformat.js";
import { fingerprint, fixMessage, keepIds, readProgramFile, sameImport, toProgramFile, toSavedProgram, updateChanges, updateFromFile } from "../../static/js/workout/programfile.js";
import { muscleOf, plannedSets } from "../../static/js/workout/program.js";

const author = JSON.parse(readFileSync(new URL("./fixtures/author-program.json", import.meta.url), "utf8"));
let n = 0;
const ids = () => `x${++n}`;
const read = (obj) => readProgramFile(JSON.stringify(obj));
const clone = (o) => structuredClone(o);
const messages = (r) => (r.errors || r.checks || r.limits).map((e) => e.message).join(" | ");

test("l'esempio consegnato alla chat rispetta lo schema e si importa senza punti da verificare", () => {
  assert.deepEqual(validate(SCHEMA, EXAMPLE), []);
  const r = read(EXAMPLE);
  assert.deepEqual([r.errors, r.checks, r.limits.map((l) => l.where)], [undefined, [], ["Seduta A → Plank"]]);
  assert.match(r.limits[0].message, /durata al posto delle ripetizioni/);
  const p = toSavedProgram(r.file, r.checks, ids, () => "p1", "2026-12-10");
  assert.deepEqual(p.routines.A.map((e) => [e.name, e.reps, e.sets, e.rest]), [["Lat machine", "8–10", [3, 4], null], ["Plank", "30 s", [2, 2], 60]]);
  assert.deepEqual([p.name, p.dayNames, p.programWeeks, p.rotation], ["Esempio del formato", { A: "Seduta A" }, 2, true]);
});

test("il validatore non accetta parole chiave dello schema che non controlla", () => {
  assert.throws(() => validate({ type: "object", patternProperties: {} }, {}), /non supportata: patternProperties/);
});

test("file rifiutati con il motivo: non JSON, altro formato, altra versione, campi estranei, riferimenti rotti", () => {
  assert.match(messages(readProgramFile("ciao")), /JSON leggibile/);
  assert.match(messages(read({ ...EXAMPLE, format: "altro" })), /Non è un programma per Adnixus/);
  assert.match(messages(read({ ...EXAMPLE, schemaVersion: 3 })), /Versione del formato 3 non supportata: questa app legge le versioni 1 e 2/);
  assert.match(messages(read({ ...EXAMPLE, __proto__x: 1 })), /campo non previsto: __proto__x/);
  const bad = clone(EXAMPLE);
  bad.program.days[0].exercises[0].prescriptions[0].setGroups[0].target = { type: "reps", min: 8 };
  assert.match(messages(read(bad)), /manca il campo max/);
  const ref = clone(EXAMPLE);
  ref.program.days[0].exercises[1].exerciseKey = "squat";
  ref.program.days[0].exercises[1].key = "giornata_a_lat";
  ref.program.days[0].exercises[0].prescriptions[1].weeks = [3];
  ref.program.days[0].exercises[0].prescriptions[0].setGroups[0].target.min = 12;
  assert.match(messages(read(ref)), /key «giornata_a_lat» è usata più volte/);
  assert.match(messages(read(ref)), /«squat» non è nel catalogo/);
  assert.match(messages(read(ref)), /settimana 3 oltre la durata del programma \(2\)/);
  assert.match(messages(read(ref)), /il minimo supera il massimo/);
});

test("JSON incollato dalla chat dentro un blocco ```json si legge lo stesso", () => {
  assert.equal(readProgramFile("Ecco il file:\n```json\n" + JSON.stringify(EXAMPLE) + "\n```").errors, undefined);
});

test("punti da verificare: dubbi della chat con percorso leggibile, settimane senza indicazione o doppie, durata assente", () => {
  const f = clone(EXAMPLE);
  f.program.weeks = 3;
  f.program.days[0].exercises[1].prescriptions[0].weeks = [1, 2, 2];
  f.unresolved = [{ path: "program.days[0].exercises[0].prescriptions[1]", original: "4x8-10?", page: 2, reason: "Numero di serie illeggibile" }];
  const r = read(f);
  assert.deepEqual(r.checks.map((c) => [c.where, c.message]), [
    ["Seduta A → Lat machine → settimana 2", "Numero di serie illeggibile"],
    ["Seduta A → Lat machine", "settimana 3: nessuna indicazione, considerata senza serie"],
    ["Seduta A → Plank", "settimana 3: nessuna indicazione, considerata senza serie"],
  ]);
  const p = toSavedProgram(r.file, r.checks, ids, () => "p", "2026-12-10");
  assert.deepEqual(p.routines.A[0].sets, [3, 4, 0]);
  assert.equal(p.programFile.checks[0], "Seduta A → Lat machine → settimana 2: Numero di serie illeggibile");
  assert.match(fixMessage(r.checks), /program\.days\[0\]\.exercises\[0\]\.prescriptions\[1\]: Numero di serie illeggibile \(testo originale: «4x8-10\?», pagina 2\)/);
  const open = clone(EXAMPLE);
  open.program.weeks = null;
  assert.match(messages(read(open)), /Durata non indicata: Adnixus considera 2 settimane/);
  const twice = clone(EXAMPLE);
  twice.program.days[0].exercises[0].prescriptions[1].weeks = [1, 2];
  assert.match(messages(read(twice)), /settimana 1 indicata più volte: vale la prima/);
});

test("ciò che FitWeek non rappresenta ancora è dichiarato, non perso in silenzio", () => {
  const f = clone(EXAMPLE);
  const groups = f.program.days[0].exercises[0].prescriptions[0].setGroups;
  groups.unshift({ count: 1, kind: "warmup", target: { type: "reps", min: 15, max: 15 }, restSeconds: null, load: { value: 20, unit: "kg", basis: "total" } });
  f.program.days[0].exercises[0].prescriptions[1].setGroups[0].target = { type: "reps", min: 6, max: 8 };
  f.program.days[0].exercises[0].notes = "gomiti stretti";
  const lat = read(f).limits.find((l) => l.where === "Seduta A → Lat machine");
  for (const what of [/ripetizioni diverse .* 8–10/, /carichi indicati/, /serie di riscaldamento/]) assert.match(lat.message, what);
  assert.doesNotMatch(lat.message, /note/, "le note diventano istruzioni del programma (D-074)");
  const r = read(f);
  assert.equal(toSavedProgram(r.file, r.checks, ids, () => "p", "x").routines.A[0].notes, "gomiti stretti");
  assert.deepEqual(toSavedProgram(r.file, r.checks, ids, () => "p", "x").routines.A[0].sets, [3, 4], "il riscaldamento non conta tra le serie");
});

test("scheda dell'autore: esportata e reimportata senza perdite (serie per settimana, ripetizioni, video, gruppo, giornate)", () => {
  const file = JSON.parse(JSON.stringify(toProgramFile({ name: "Programma del PDF", ...author })));
  assert.deepEqual(validate(SCHEMA, file), []);
  const r = read(file);
  assert.deepEqual([r.errors, r.checks, r.limits], [undefined, [], []]);
  const back = toSavedProgram(r.file, r.checks, ids, () => "p", "2026-12-10");
  const view = (routines) =>
    Object.values(routines).map((list) => list.map((e) => [e.name, e.reps, e.video || "", muscleOf(e), e.rest ?? null, Array.from({ length: 8 }, (_, w) => plannedSets(e, w + 1))]));
  assert.deepEqual(view(back.routines), view(author.routines));
  assert.deepEqual(Object.values(back.dayNames), ["Giorno A", "Giorno B", "Giorno C"]);
  assert.equal(back.programWeeks, 8);
  assert.ok(view(author.routines).flat().every((e) => e[3]), "ogni esercizio del PDF ha il suo gruppo muscolare");
});

test("lo stesso movimento due volte nella giornata resta tale (D-063); il file non porta ids o dati personali", () => {
  const prog = { name: "Due volte", routines: { A: [{ id: "a", name: "Panca", reps: "8", sets: [3], notes: "fermo al petto" }, { id: "b", name: "Panca · 2ª", reps: "12", sets: [2], of: "a" }] }, programWeeks: 1 };
  const file = toProgramFile(prog);
  assert.deepEqual(file.catalog.map((c) => c.name), ["Panca"]);
  assert.deepEqual(file.program.days[0].exercises.map((o) => o.exerciseKey), ["panca", "panca"]);
  const back = toSavedProgram(read(file).file, [], ids, () => "p", "x").routines.A;
  assert.equal(back[1].of, back[0].id);
  assert.deepEqual(back.map((e) => [e.name, e.notes]), [["Panca", "fermo al petto"], ["Panca · 2ª", ""]]);
  assert.doesNotMatch(JSON.stringify(file), /startDate|sessions|serverUrl|profile/);
});

test("impronta: stessa per lo stesso contenuto anche con chiavi in altro ordine; ritrova il programma già importato", () => {
  const reverse = (v) => (Array.isArray(v) ? v.map(reverse) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)])) : v);
  const reordered = reverse(EXAMPLE);
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(EXAMPLE));
  assert.equal(fingerprint(reordered), fingerprint(EXAMPLE));
  const changed = clone(EXAMPLE);
  changed.catalog[0].name = "Lat machine presa stretta";
  assert.notEqual(fingerprint(changed), fingerprint(EXAMPLE));
  const p = toSavedProgram(EXAMPLE, [], ids, () => "p9", "x");
  assert.equal(sameImport({ programs: [p] }, fingerprint(EXAMPLE)).name, "Esempio del formato");
  assert.equal(sameImport({ programs: [p] }, fingerprint(changed)), null);
});

test("il prompt per la chat contiene lo schema e l'esempio veri", () => {
  const prompt = conversionPrompt();
  assert.ok(prompt.includes(JSON.stringify(SCHEMA, null, 1)) && prompt.includes(JSON.stringify(EXAMPLE, null, 1)));
  assert.match(prompt, /Non creare, ottimizzare o correggere la scheda/);
});

test("aggiornare il programma in uso: stesso nome = stesso id (storico intatto), versione di prima salvata, usciti in archivio", () => {
  const state = {
    programId: "p1",
    programName: "Forza",
    routines: { A: [{ id: "a1", name: "Lat machine", reps: "8–10", sets: [3, 3] }, { id: "a2", name: "Curl", reps: "12", sets: [2, 2] }], B: [{ id: "b1", name: "Squat", reps: "5", sets: [5, 5] }] },
    dayNames: { A: "Tirata", B: "Gambe" },
    programWeeks: 2,
    schedule: { 0: "A", 2: "B" },
    programRevisions: [],
    exerciseArchive: [],
  };
  const r = read(EXAMPLE);
  const saved = toSavedProgram(r.file, r.checks, ids, () => "p9", "2026-12-10");
  const c = updateChanges(state, saved);
  assert.deepEqual([c.added.map((e) => e.name), c.gone.map((e) => e.name), c.changed.map((e) => e.name)], [["Plank"], ["Curl", "Squat"], ["Lat machine"]]);
  const out = updateFromFile(state, saved, "2026-12-10", ids);
  assert.deepEqual(out.routines.A.map((e) => [e.id, e.name, e.sets]), [["a1", "Lat machine", [3, 4]], [saved.routines.A[1].id, "Plank", [2, 2]]]);
  assert.deepEqual([out.programName, out.dayNames, out.schedule, out.programFile.fingerprint], ["Forza", { A: "Seduta A" }, { 0: "A" }, fingerprint(EXAMPLE)]);
  assert.deepEqual(out.programRevisions.map((v) => [v.programId, Object.keys(v.routines)]), [["p1", ["A", "B"]]]);
  assert.deepEqual(out.exerciseArchive.map((e) => e.id).sort(), ["a2", "b1"]);
});

test("id ripresi: prima nella stessa giornata, poi in un'altra; la seconda presenza punta all'id ripreso", () => {
  const current = { A: [{ id: "x", name: "Panca" }], B: [{ id: "y", name: "Panca" }, { id: "z", name: "Panca · 2ª", of: "y" }] };
  const incoming = { A: [{ id: "n1", name: "Rematore" }], B: [{ id: "n2", name: "panca " }, { id: "n3", name: "Panca · 2ª", of: "n2" }, { id: "n4", name: "Panca" }] };
  const out = keepIds(current, incoming);
  assert.deepEqual(out.B.map((e) => [e.id, e.of ?? null]), [["y", null], ["z", "y"], ["x", null]]);
  assert.equal(out.A[0].id, "n1");
});

test("v2: superserie importate tra esercizi vicini, esportate e rilette; un gruppo senza vicini è un limite dichiarato (D-085)", () => {
  const f = clone(EXAMPLE);
  f.program.days[0].exercises.forEach((o) => (o.group = "a"));
  const r = read(f);
  assert.deepEqual(r.limits.filter((l) => /superserie/.test(l.message)), []);
  const p = toSavedProgram(r.file, r.checks, ids, () => "p", "x");
  assert.deepEqual(p.routines.A.map((e) => e.group), ["g-A-a", "g-A-a"]);
  const back = toProgramFile(p);
  assert.deepEqual(back.program.days[0].exercises.map((o) => o.group), ["s1", "s1"]);
  assert.equal(back.schemaVersion, 2);
  const again = read(back);
  assert.deepEqual(toSavedProgram(again.file, again.checks, ids, () => "p", "x").routines.A.map((e) => e.group), ["g-A-s1", "g-A-s1"]);
  const lone = clone(EXAMPLE);
  lone.program.days[0].exercises[0].group = "b";
  const rl = read(lone);
  assert.match(messages({ limits: rl.limits }), /superserie "b" senza un esercizio vicino/);
  assert.equal(toSavedProgram(rl.file, rl.checks, ids, () => "p", "x").routines.A[0].group, undefined);
});

test("v1: un file della versione 1 (senza group) si legge ancora; con group è un campo non previsto", () => {
  const v1 = clone(EXAMPLE);
  v1.schemaVersion = 1;
  v1.program.days[0].exercises.forEach((o) => delete o.group);
  const r = read(v1);
  assert.equal(r.errors, undefined);
  assert.deepEqual(toSavedProgram(r.file, r.checks, ids, () => "p", "x").routines.A.map((e) => e.group), [undefined, undefined]);
  assert.match(messages(read({ ...clone(EXAMPLE), schemaVersion: 1 })), /campo non previsto: group/);
});

test("punti da verificare collegati all'esercizio del programma in uso (D-088)", async () => {
  const { checkTarget } = await import("../../static/js/workout/programfile.js");
  const state = { dayNames: { A: "Seduta A" }, routines: { A: [{ id: "p", name: "Panca" }, { id: "pp", name: "Panca piana" }] } };
  assert.deepEqual(checkTarget(state, "Seduta A → Panca piana → settimane 1–2: ripetizioni da verificare"), { routine: "A", id: "pp" });
  assert.deepEqual(checkTarget(state, "Seduta A → Panca: serie da verificare"), { routine: "A", id: "p" });
  assert.equal(checkTarget(state, "Seduta A → Pancake: altro"), null);
  assert.equal(checkTarget(state, "Seduta B → Panca: giornata rinominata"), null);
  assert.equal(checkTarget(state, "Durata non indicata"), null);
});

test("un carico per manubrio nel file diventa \"kg di un manubrio\" nell'esercizio; il valore resta un limite dichiarato (D-091)", () => {
  const f = clone(EXAMPLE);
  f.program.days[0].exercises[0].prescriptions[0].setGroups[0].load = { value: 12, unit: "kg", basis: "perDumbbell" };
  const r = read(f);
  assert.match(messages({ limits: r.limits }), /carichi indicati/);
  const p = toSavedProgram(r.file, r.checks, ids, () => "p", "x");
  assert.deepEqual(p.routines.A.map((e) => e.load), ["perDumbbell", undefined]);
});

test("aggiornare dal file tiene ciò che il file non descrive: passo, obiettivo, per lato, manubrio (D-093)", () => {
  const state = { programName: "Esempio del formato", dayNames: { A: "Seduta A" }, programWeeks: 2, exerciseArchive: [], programRevisions: [],
    routines: { A: [{ id: "lat", name: "Lat machine", reps: "8–10", sets: [3, 4], video: "", rest: null, muscle: "", step: 1, progression: null, perSide: true, load: "perDumbbell" }] } };
  const r = read(EXAMPLE);
  const saved = toSavedProgram(r.file, r.checks, ids, () => "p", "2026-12-10");
  const next = updateFromFile(state, saved, "2026-12-10", ids);
  const lat = next.routines.A.find((e) => e.name === "Lat machine");
  assert.deepEqual([lat.id, lat.step, lat.progression, lat.perSide, lat.load], ["lat", 1, null, true, "perDumbbell"]);
  assert.equal(next.routines.A.find((e) => e.name === "Plank").progression, "none"); // nuovo dal file: senza obiettivi
});
