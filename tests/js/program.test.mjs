import test from "node:test";
import assert from "node:assert/strict";
import { duplicateProgram, setsFromWeek, findExercise, library, moveExercise, muscleOf, removeExercise, repeatExercise, replaceExercise, restoreRevision, restoreRoutine, revisionChanges, revisionsOf, routineChanges, saveExercise, sessionExercises, setVideo, withRevision } from "../../static/js/workout/program.js";

const ex = (id, name, extra = {}) => ({ id, name, reps: "8–10", sets: [3, 3, 4], video: "", ...extra });
const ORIGINAL = [ex("a1", "Lat machine"), ex("a2", "Face pull"), ex("a3", "Military press")];
const state = () => ({ routines: { A: ORIGINAL.map((e) => ({ ...e })), B: [ex("b1", "Chest press")] } });
const ids = (s, r = "A") => s.routines[r].map((e) => e.id);
const archived = (s) => (s.exerciseArchive || []).map((e) => e.id);

test("modificare, aggiungere e togliere: chi esce dalla scheda va in archivio, chi rientra ne esce", () => {
  let s = saveExercise(state(), "A", { ...ORIGINAL[0], sets: [4, 4, 4], rest: 120 });
  assert.deepEqual([ids(s), s.routines.A[0].sets, archived(s)], [["a1", "a2", "a3"], [4, 4, 4], []]);
  s = saveExercise(s, "A", ex("x-1", "Rematore"));
  assert.deepEqual(ids(s), ["a1", "a2", "a3", "x-1"]);
  s = removeExercise(s, "A", "a2");
  assert.deepEqual([ids(s), archived(s)], [["a1", "a3", "x-1"], ["a2"]]);
  s = saveExercise(s, "A", findExercise(s, "a2"));
  assert.deepEqual([ids(s), archived(s)], [["a1", "a3", "x-1", "a2"], []]);
});

test("sostituire tiene il posto; l'esercizio sostituito resta trovabile per lo storico", () => {
  const s = replaceExercise(state(), "A", "a2", ex("x-2", "Alzate posteriori"));
  assert.deepEqual([ids(s), archived(s)], [["a1", "x-2", "a3"], ["a2"]]);
  assert.equal(findExercise(s, "a2").name, "Face pull");
  assert.equal(findExercise(s, "nessuno"), null);
  assert.deepEqual(library(s, ids(s)).map((e) => e.id), ["b1", "a2"]); // altre giornate e archivio, non quelli già presenti
});

test("spostare: un posto alla volta, ai bordi non succede nulla", () => {
  let s = moveExercise(state(), "A", "a3", -1);
  assert.deepEqual(ids(s), ["a1", "a3", "a2"]);
  s = moveExercise(s, "A", "a1", -1);
  assert.deepEqual(ids(s), ["a1", "a3", "a2"]);
  assert.deepEqual(ids(moveExercise(s, "A", "a2", 1)), ["a1", "a3", "a2"]);
});

test("confronto con il PDF e ripristino della giornata", () => {
  assert.equal(routineChanges(state().routines.A, ORIGINAL).modified, false);
  let s = saveExercise(state(), "A", { ...ORIGINAL[0], reps: "6–8" });
  s = replaceExercise(s, "A", "a2", ex("x-2", "Alzate posteriori"));
  s = moveExercise(s, "A", "a3", -1);
  const c = routineChanges(s.routines.A, ORIGINAL);
  assert.deepEqual([c.modified, [...c.status], c.removed.map((e) => e.id)], [true, [["a1", "changed"], ["x-2", "added"]], ["a2"]]);
  assert.equal(routineChanges(moveExercise(state(), "A", "a1", 1).routines.A, ORIGINAL).reordered, true);
  const back = restoreRoutine(s, "A", ORIGINAL);
  assert.deepEqual([back.routines.A, archived(back)], [ORIGINAL, ["x-2"]]);
  assert.deepEqual(back.routines.B, state().routines.B); // le altre giornate non si toccano
});

test("gruppo muscolare: quello scelto dall'utente, altrimenti quello predefinito della scheda", () => {
  assert.deepEqual([muscleOf({ id: "a1" }), muscleOf({ id: "a1", muscle: "Bicipiti" }), muscleOf({ id: "x-9" }), muscleOf(null)], ["Dorsali", "Bicipiti", "", ""]);
});

test("esercizi della seduta: salta, sostituisci e aggiungi valgono solo per oggi", () => {
  const s = { ...state(), exerciseArchive: [ex("x-7", "Pulldown al cavo")] };
  const names = (plan, logged = []) => sessionExercises(s, "A", 3, plan, logged).map((e) => `${e.id}:${e.planned}`);
  assert.deepEqual(names({}), ["a1:4", "a2:4", "a3:4"]);
  assert.deepEqual(names({ skipped: { a2: true } }), ["a1:4", "a3:4"]);
  const swapped = sessionExercises(s, "A", 1, { swapped: { a1: "x-7" } });
  assert.deepEqual([swapped[0].id, swapped[0].name, swapped[0].planned, swapped[0].swappedFor], ["x-7", "Pulldown al cavo", 3, "a1"]);
  assert.deepEqual(names({ added: ["b1"] }), ["a1:4", "a2:4", "a3:4", "b1:4"]);
  assert.deepEqual(names({ order: ["a3", "a1"] }), ["a3:4", "a1:4", "a2:4"]);
  // serie registrate altrove: l'esercizio compare comunque, anche se saltato o non in scheda
  assert.deepEqual(names({ skipped: { a2: true } }, ["a2", "zz"]), ["a1:4", "a2:4", "a3:4", "zz:0"]);
  assert.equal(sessionExercises(s, "A", 1, {}, ["zz"]).pop().name, "Esercizio non più in scheda");
  assert.deepEqual(s.routines.A.map((e) => e.id), ["a1", "a2", "a3"]); // la scheda non cambia
});

test("più programmi: si passa dall'uno all'altro senza perdere esercizi né nomi dello storico (D-060)", async () => {
  const { activateProgram, dropProgram, findExercise, EMPTY_PROGRAM, programNameOf } = await import("../../static/js/workout/program.js");
  let n = 0;
  const newId = () => `p${++n}`;
  const squat = { id: "x1", name: "Squat", reps: "5", sets: [5], video: "", rest: 180, muscle: "Quadricipiti" };
  const pdf = { routines: { A: [squat] }, schedule: { 0: "A" }, programWeeks: 8, profile: { startDate: "2026-01-05", week: 3, pausedSince: "2026-02-01" }, exerciseArchive: [] };
  assert.equal(programNameOf(pdf), "Programma del PDF");
  const fresh = activateProgram(pdf, { name: "Forza", ...EMPTY_PROGRAM }, newId, "2026-12-09");
  assert.deepEqual(fresh.routines, { A: [] });
  assert.deepEqual(fresh.schedule, {});
  assert.notEqual(fresh.schedule, EMPTY_PROGRAM.schedule);
  assert.equal(fresh.programWeeks, undefined);
  assert.deepEqual(fresh.profile, { startDate: "2026-12-09", week: 1 });
  assert.equal(programNameOf(fresh), "Forza");
  assert.equal(findExercise(fresh, "x1").name, "Squat"); // il vecchio programma resta e dà i nomi allo storico
  const saved = fresh.programs[0];
  assert.equal(saved.authorProgram, true);
  const back = activateProgram(fresh, saved, newId, "2026-12-10");
  assert.deepEqual([back.routines, back.schedule, back.programWeeks, back.authorProgram], [pdf.routines, pdf.schedule, 8, true]);
  assert.deepEqual(back.programs.map((p) => p.name), ["Forza"]);
  const dropped = dropProgram(fresh, saved.id);
  assert.deepEqual([dropped.programs, findExercise(dropped, "x1")?.name], [[], "Squat"]);
});

test("fotografia del programma nella seduta: nomi e serie dell'epoca restano (D-061)", async () => {
  const { sessionPlan, planExercise } = await import("../../static/js/workout/program.js");
  const { sessionLabel } = await import("../../static/js/constants.js");
  const state = { programName: "Forza", dayNames: { A: "Spinta" }, routines: { A: [{ id: "a1", name: "Panca", reps: "6–8", sets: [3, 4, 5], video: "", rest: 120, muscle: "" }] } };
  const plan = sessionPlan(state, "A", 2);
  assert.deepEqual(plan, { program: "Forza", day: "Spinta", exercises: [{ id: "a1", name: "Panca", reps: "6–8", sets: 4, rest: 120, muscle: "Dorsali" }] });
  const later = { ...state, dayNames: { A: "Gambe" }, routines: { A: [] } };
  assert.equal(sessionLabel(later, { routine: "A", plan }), "Spinta");
  assert.equal(sessionLabel(later, { routine: "A", plan: null }), "Gambe");
  assert.equal(planExercise([{ plan: null }, { plan }], "a1").name, "Panca");
  assert.equal(planExercise([{ plan }], "zz"), null);
});

test("storico collegato: le serie di prima contano per l'esercizio di adesso, senza cambiare nulla (D-062)", async () => {
  const { linkExercise, unlinkExercise, linkedSessions, linkedTo, linkTarget, sameName } = await import("../../static/js/workout/program.js");
  const { exerciseSessions } = await import("../../static/js/workout/calc.js");
  const set = (id, kg) => ({ exercise_id: id, set_index: 1, kg, reps: 8, completed: true, kind: "normal" });
  const sessions = [
    { id: "s1", date: "2026-01-05", week: 1, status: "done", sets: [set("old", 50)] },
    { id: "s2", date: "2026-02-05", week: 1, status: "done", sets: [set("new", 55)] },
    { id: "s3", date: "2026-02-07", week: 1, status: "in_progress", sets: [set("old", 60)] },
  ];
  const base = { routines: { A: [{ id: "new", name: "Panca piana", reps: "8", sets: [3], video: "" }] }, exerciseArchive: [{ id: "old", name: "Panca", reps: "8", sets: [3], video: "" }] };
  assert.equal(linkedSessions(base, sessions), sessions);
  const linked = linkExercise(base, "old", "new");
  assert.deepEqual(exerciseSessions(linkedSessions(linked, sessions), "new").map((h) => h.top.kg), [50, 55]); // la seduta in corso no
  assert.equal(sessions[0].sets[0].exercise_id, "old"); // nessuna serie cambiata
  assert.deepEqual(linkedTo(linked, "new"), ["old"]);
  assert.equal(linkExercise(linked, "new", "old"), linked); // niente giri
  assert.equal(linkExercise(linked, "new", "new"), linked);
  assert.equal(linkTarget({ a: "b", b: "c" }, "a"), "c");
  assert.deepEqual(unlinkExercise(linked, "old").exerciseLinks, {});
  assert.equal(sameName(base, "  panca   PIANA ").id, "new");
  assert.equal(sameName(base, "Squat"), null);
});

test("lo stesso movimento due volte nella giornata: id proprio, serie separate, riferimento al movimento (D-063)", () => {
  let s = state();
  const again = repeatExercise(s, "A", s.routines.A[0], "x-a1b");
  assert.deepEqual([again.id, again.of, again.name, again.muscle], ["x-a1b", "a1", "Lat machine · 2ª", "Dorsali"]);
  s = saveExercise(s, "A", again);
  const third = repeatExercise(s, "A", again, "x-a1c"); // ripetere una ripetizione resta lo stesso movimento
  assert.deepEqual([third.of, third.name], ["a1", "Lat machine · 3ª"]);
  s = saveExercise(s, "A", { ...third, sets: [1, 1, 1] });
  const today = sessionExercises(s, "A", 1, {}, ["a1", "x-a1b"]);
  assert.deepEqual(today.map((e) => [e.id, e.planned]), [["a1", 3], ["a2", 3], ["a3", 3], ["x-a1b", 3], ["x-a1c", 1]]);
});

test("versioni del programma: quella di prima resta, una al giorno, non per un cambio di programma (D-064)", () => {
  let n = 0;
  const newId = () => `p-${++n}`;
  const base = state();
  const edited = saveExercise(base, "A", { ...ORIGINAL[0], reps: "6–8" });
  let s = withRevision(base, edited, "2026-12-09", newId);
  assert.equal(s.programId, "p-1");
  assert.deepEqual(revisionsOf(s).map((r) => [r.savedAt, r.routines.A[0].reps]), [["2026-12-09", "8–10"]]);
  const sameDay = saveExercise(s, "A", { ...ORIGINAL[1], reps: "15" });
  assert.equal(withRevision(s, sameDay, "2026-12-09", newId), sameDay); // stesso giorno: nessuna versione in più
  const later = withRevision(s, removeExercise(s, "A", "a3"), "2026-12-10", newId);
  assert.deepEqual(revisionsOf(later).map((r) => r.savedAt), ["2026-12-10", "2026-12-09"]);
  const notProgram = { ...s, profile: { week: 2 } };
  assert.equal(withRevision(s, notProgram, "2026-12-11", newId), notProgram);
  const switched = { ...edited, programId: "p-other", routines: { A: [] } };
  assert.equal(withRevision(base, switched, "2026-12-09", newId), switched);
});

test("tornare a una versione: giornate e nomi di allora, la versione attuale resta, il calendario perde solo le giornate sparite", () => {
  let n = 0;
  const newId = () => `p-${++n}`;
  const rev = { id: "r-old", programId: "p-1", savedAt: "2026-12-01", routines: { A: [ex("a1", "Lat machine"), ex("x-old", "Pulley")] }, dayNames: { A: "Tirata" } };
  const s = { ...state(), programId: "p-1", programRevisions: [rev], schedule: { 0: "A", 2: "B" }, dayNames: { B: "Spinta" } };
  assert.deepEqual(revisionChanges(s, rev), { back: [rev.routines.A[1]], gone: [s.routines.A[1], s.routines.A[2], s.routines.B[0]], changed: [] });
  const out = restoreRevision(s, rev, "2026-12-09", newId);
  assert.deepEqual([Object.keys(out.routines), ids(out), out.dayNames, out.schedule], [["A"], ["a1", "x-old"], { A: "Tirata" }, { 0: "A" }]);
  assert.deepEqual(archived(out).sort(), ["a2", "a3", "b1"]);
  assert.deepEqual(revisionsOf(out).map((r) => [r.savedAt, Object.keys(r.routines).join()]), [["2026-12-09", "A,B"], ["2026-12-01", "A"]]);
  assert.deepEqual(ids(restoreRevision(out, revisionsOf(out)[0], "2026-12-09", newId), "B"), ["b1"]); // il ritorno si annulla
});

test("duplica: copia del programma in uso tra i salvati, stessi esercizi e id (storico continuo), senza dati d'importazione", () => {
  const state = { programId: "p1", programName: "Forza", routines: { A: [{ id: "a1", name: "Panca", reps: "8", sets: [3] }] }, dayNames: { A: "Spinta" }, programWeeks: 6, programFile: { fingerprint: "0123456789abcdef", importedAt: "2026-12-01", checks: [] }, programs: [] };
  let n = 0;
  const out = duplicateProgram(state, () => `n${++n}`, "2026-12-10");
  const copy = out.programs[0];
  assert.deepEqual([copy.name, copy.routines, copy.dayNames, copy.programWeeks, "programFile" in copy, copy.id === "p1"], ["Forza (copia)", state.routines, { A: "Spinta" }, 6, false, false]);
  assert.notEqual(copy.routines, state.routines, "una copia vera, non lo stesso oggetto");
  assert.equal(out.programId, "p1");
});

test("allenamento libero salvato come giornata: ordine della seduta, serie fatte senza riscaldamento, stesso id (D-077)", async () => {
  const { dayFromSession } = await import("../../static/js/workout/program.js");
  const state = { routines: { A: [{ id: "a1", name: "Panca", reps: "8", sets: [3, 3] }] }, exerciseArchive: [{ id: "x9", name: "Curl", reps: "12", sets: [2, 2] }] };
  const sets = [
    { exercise_id: "a1", set_index: 1, completed: true, kind: "warmup" },
    { exercise_id: "a1", set_index: 2, completed: true, kind: "normal" },
    { exercise_id: "a1", set_index: 3, completed: false, kind: "normal" },
    { exercise_id: "x9", set_index: 1, completed: true, kind: "drop" },
    { exercise_id: "x9", set_index: 2, completed: true },
    { exercise_id: "zz", set_index: 1, completed: false },
  ];
  const r = dayFromSession(state, [{ id: "x9" }, { id: "a1" }, { id: "zz" }], sets, 2);
  assert.equal(r.key, "B");
  assert.deepEqual(r.state.routines.B.map((e) => [e.id, e.sets]), [["x9", [2, 2]], ["a1", [1, 1]]]);
  assert.deepEqual(r.state.routines.A, state.routines.A, "la giornata da cui viene l'esercizio non cambia");
  assert.deepEqual(r.state.exerciseArchive, [], "l'esercizio archiviato torna nel programma");
  assert.equal(dayFromSession(state, [{ id: "zz" }], sets, 2), null, "nessuna serie fatta: nessuna giornata");
});

test("superserie: legare e slegare con il successivo, fila di vicini, nessun gruppo da solo (D-078)", async () => {
  const { toggleSuperset, groupRun, supersetNext } = await import("../../static/js/workout/program.js");
  const ex = (id) => ({ id, name: id, reps: "10", sets: [3] });
  let st = { routines: { A: ["a", "b", "c", "d"].map(ex), B: [ex("a")] }, exerciseArchive: [] };
  let n = 0;
  const id = () => `g${++n}`;
  st = toggleSuperset(st, "A", 0, id()); // a+b
  st = toggleSuperset(st, "A", 1, id()); // a+b+c
  assert.deepEqual(st.routines.A.map((e) => e.group ?? null), ["g1", "g1", "g1", null]);
  assert.equal(st.routines.B[0].group, undefined, "le altre giornate non cambiano");
  assert.deepEqual(groupRun(st.routines.A, 2), [0, 2]);
  st = toggleSuperset(st, "A", 0, id()); // slega a: b+c restano insieme, a resta solo
  assert.deepEqual(st.routines.A.map((e) => e.group ?? null), [null, "g3", "g3", null]);
  st = toggleSuperset(st, "A", 1, id()); // slega b da c: due soli, nessun gruppo
  assert.deepEqual(st.routines.A.map((e) => e.group ?? null), [null, null, null, null]);
  assert.equal(toggleSuperset(st, "A", 3, id()), st, "l'ultimo non ha un successivo");

  const exs = [{ id: "a", planned: 3, group: "g" }, { id: "b", planned: 2, group: "g" }, { id: "c", planned: 3 }];
  const set = (e, i) => ({ exercise_id: e, set_index: i, completed: true });
  assert.equal(supersetNext(exs, [set("a", 1)], "a", 1).id, "b", "dopo a1 si passa a b1, senza recupero");
  assert.equal(supersetNext(exs, [set("a", 1), set("b", 1)], "b", 1), null, "dopo l'ultimo della superserie: recupero");
  assert.equal(supersetNext(exs, [set("a", 3)], "a", 3), null, "b ha solo 2 serie: dopo a3 recupero");
  assert.equal(supersetNext(exs, [set("c", 1)], "c", 1), null, "fuori da una superserie: recupero");
});

test("giornata duplicata: stessi esercizi e id, nome con (copia), la giornata d'origine non cambia (D-083)", async () => {
  const { duplicateDay } = await import("../../static/js/workout/program.js");
  const st = { routines: { A: [{ id: "a1", name: "Panca", reps: "8", sets: [3, 4], group: "g" }, { id: "a2", name: "Rematore", reps: "10", sets: [3, 3], group: "g" }] }, dayNames: { A: "Spinta" }, exerciseArchive: [] };
  const r = duplicateDay(st, "A");
  assert.equal(r.key, "B");
  assert.deepEqual(r.state.routines.B, st.routines.A);
  assert.notEqual(r.state.routines.B[0].sets, st.routines.A[0].sets, "serie copiate, non condivise");
  assert.equal(r.state.dayNames.B, "Spinta (copia)");
  assert.deepEqual(r.state.routines.A, st.routines.A);
  const full = { routines: Object.fromEntries([..."ABCDEFGHIJKLMNOPQRST"].map((k) => [k, []])) };
  assert.equal(duplicateDay(full, "A"), null);
});

test("ordine delle giornate: moveDay sposta la giornata e con lei la rotazione (D-086)", async () => {
  const { moveDay } = await import("../../static/js/workout/program.js");
  const { nextInRotation } = await import("../../static/js/constants.js");
  const s = { routines: { A: [{ id: "a" }], B: [], C: [{ id: "c" }] } };
  const moved = moveDay(s, "C", -1);
  assert.deepEqual(Object.keys(moved.routines), ["A", "C", "B"]);
  assert.deepEqual(moved.routines.C, [{ id: "c" }]);
  assert.equal(nextInRotation(Object.keys(moved.routines), [{ status: "done", routine: "A" }]), "C");
  assert.equal(moveDay(s, "A", -1), s);
  assert.equal(moveDay(s, "C", 1), s);
  assert.deepEqual(Object.keys(s.routines), ["A", "B", "C"]);
});

test("copia di una settimana: solo le settimane scelte delle giornate scelte, con l'anteprima (D-089)", async () => {
  const { copyWeek } = await import("../../static/js/workout/program.js");
  const s = { routines: { A: [{ id: "a", name: "Panca", sets: [3, 3, 4, 4] }, { id: "b", name: "Rematore", sets: [2] }], B: [{ id: "c", name: "Squat", sets: [3, 3, 3, 3] }] }, exerciseArchive: [] };
  const { state, changed } = copyWeek(s, ["A"], 3, 1, 2, 4);
  assert.deepEqual(state.routines.A[0].sets, [4, 4, 4, 4]);
  assert.equal(state.routines.A[1], s.routines.A[1]); // [2] vale per tutte: nulla da cambiare
  assert.equal(state.routines.B, s.routines.B);
  assert.deepEqual(changed, [{ routine: "A", name: "Panca", before: [3, 3, 4, 4], after: [4, 4, 4, 4] }]);
  assert.deepEqual(s.routines.A[0].sets, [3, 3, 4, 4]);
  const none = copyWeek(s, ["B"], 1, 2, 4, 4);
  assert.equal(none.state, s);
  assert.deepEqual(none.changed, []);
});

test("come si leggono le serie: kg di un manubrio e ripetizioni per lato sono solo etichette (D-091)", async () => {
  const { unitsOf, routineChanges } = await import("../../static/js/workout/program.js");
  assert.deepEqual(unitsOf({}), { kg: "kg", reps: "rip.", note: "" });
  assert.deepEqual(unitsOf({ load: "perDumbbell", perSide: true }), { kg: "kg per manubrio", reps: "rip. per lato", note: "carico di un manubrio · ripetizioni per lato" });
  const base = { id: "c", name: "Curl", reps: "10", sets: [3] };
  assert.equal(routineChanges([{ ...base, load: "perDumbbell" }], [base]).modified, true);
});

test("video scelto: cambia l'esercizio ovunque compaia (giornate, archivio, altri programmi), il resto resta uguale", () => {
  const state = {
    routines: { A: [ex("a1", "Lat machine"), ex("a2", "Face pull")], C: [ex("a1", "Lat machine")] },
    exerciseArchive: [ex("old", "Pulley"), ex("a1", "Lat machine")],
    programs: [{ id: "p2", routines: { A: [ex("a1", "Lat machine")] } }],
  };
  const next = setVideo(state, "a1", "https://youtu.be/abc");
  assert.equal(next.routines.A[0].video, "https://youtu.be/abc");
  assert.equal(next.routines.C[0].video, "https://youtu.be/abc");
  assert.equal(next.exerciseArchive[1].video, "https://youtu.be/abc");
  assert.equal(next.programs[0].routines.A[0].video, "https://youtu.be/abc");
  assert.equal(next.routines.A[1], state.routines.A[1], "gli altri esercizi restano gli stessi oggetti");
  assert.equal(state.routines.A[0].video, "", "lo stato di partenza non cambia");
  assert.equal(setVideo(state, "a1", "").routines.A[0].video, "");
});

test("settimana di scarico: metà serie per eccesso nella seduta e nella fotografia del programma, le altre settimane intatte", async () => {
  const { isDeload, weekSets } = await import("../../static/js/constants.js");
  const { sessionPlan } = await import("../../static/js/workout/program.js");
  const state = { routines: { A: [ex("a1", "Lat machine", { sets: [3, 4, 5] }), ex("a2", "Face pull", { sets: [1, 1, 1] })] }, deloadWeeks: [2] };
  assert.ok(isDeload(state, 2) && !isDeload(state, 1) && !isDeload({ routines: {} }, 2));
  assert.equal(weekSets(state, state.routines.A[0], 2), 2);
  assert.equal(weekSets(state, state.routines.A[1], 2), 1, "una serie resta una");
  assert.equal(weekSets(state, state.routines.A[0], 3), 5);
  assert.deepEqual(sessionExercises(state, "A", 2).map((e) => e.planned), [2, 1]);
  assert.deepEqual(sessionPlan(state, "A", 2).exercises.map((e) => e.sets), [2, 1]);
  assert.deepEqual(sessionExercises(state, "A", 1).map((e) => e.planned), [3, 1]);
});

test("serie dalla settimana in poi, prima invariate (D-118)", () => {
  assert.deepEqual(setsFromWeek([3, 3, 4, 4], 3, 5), [3, 3, 5, 5]);
  assert.deepEqual(setsFromWeek([3, 4], 4, 2), [3, 4, 4, 2], "una colonna mancante prende l'ultimo valore");
  assert.deepEqual(setsFromWeek([3], 1, 4), [4]);
});
