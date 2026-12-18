// Storico in CSV (F5): solo sedute concluse, dalla più vecchia; nome dalla fotografia della seduta; virgola decimale,
// ";" come separatore e testo con ";" o virgolette tra virgolette.
import test from "node:test";
import assert from "node:assert/strict";
import { historyCsv } from "../../static/js/historycsv.js";

const state = { routines: { A: [{ id: "a1", name: "Lat machine", reps: "8", sets: [3] }] }, dayNames: { A: "Tirata" }, exerciseArchive: [] };
const set = (exercise_id, set_index, kg, reps, extra = {}) => ({ exercise_id, set_index, kg, reps, rir: null, completed: true, kind: "normal", logged_at: `2026-12-0${set_index}T10:00:00Z`, ...extra });

test("una riga per serie delle sedute concluse, dalla più vecchia, con nomi e tipi leggibili", () => {
  const sessions = [
    { id: "s2", date: "2026-12-08", status: "done", routine: "A", week: 2, duration_min: 50, plan: { program: "Forza", day: "Tirata pesante", exercises: [{ id: "a1", name: "Lat machine; presa stretta" }] }, sets: [set("a1", 1, 42.5, 8, { rir: 2 })] },
    { id: "s1", date: "2026-12-01", status: "done", routine: "A", week: 1, duration_min: null, sets: [set("a1", 2, 40, 10), set("a1", 1, 20, 12, { kind: "warmup", completed: false })] },
    { id: "s0", date: "2026-12-05", status: "skipped", routine: "A", week: 1, sets: [] },
    { id: "s3", date: "2026-12-09", status: "in_progress", routine: "A", week: 2, sets: [set("a1", 1, 45, 8)] },
  ];
  const lines = historyCsv(state, sessions).split("\r\n");
  assert.equal(lines[0], "﻿Data;Programma;Giornata;Settimana;Durata (min);Esercizio;Serie;Tipo;Kg;Ripetizioni;RIR;Confermata;Nota");
  assert.deepEqual(lines.slice(1), [
    "2026-12-01;;Tirata;1;;Lat machine;1;riscaldamento;20;12;;no;",
    "2026-12-01;;Tirata;1;;Lat machine;2;normale;40;10;;sì;",
    '2026-12-08;Forza;Tirata pesante;2;50;"Lat machine; presa stretta";1;normale;42,5;8;2;sì;',
    "",
  ]);
});
