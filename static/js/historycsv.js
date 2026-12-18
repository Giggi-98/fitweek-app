// Storico degli allenamenti in CSV (F5, piano §7.1 "Portabilità"): da leggere in un foglio di calcolo, NON un backup
// (per quello c'è "Scarica backup"). Separatore ";" e virgola decimale, con BOM UTF-8: Excel in italiano lo apre
// in colonne senza importazione guidata.
import { findExercise } from "./workout/program.js";
import { sessionLabel } from "./constants.js";

const HEAD = ["Data", "Programma", "Giornata", "Settimana", "Durata (min)", "Esercizio", "Serie", "Tipo", "Kg", "Ripetizioni", "RIR", "Confermata", "Nota"];
const KIND = { normal: "normale", warmup: "riscaldamento", drop: "drop", failure: "cedimento" };

const cell = (v) => {
  const s = v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Una riga per serie registrata delle sedute concluse, dalla più vecchia. Il nome dell'esercizio è quello della
 *  fotografia della seduta (D-061), altrimenti quello attuale; le saltate e quelle in corso non ci sono. */
export function historyCsv(state, sessions) {
  const rows = sessions
    .filter((s) => s.status === "done")
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.started_at || "").localeCompare(String(b.started_at || "")))
    .flatMap((s) => {
      const names = new Map((s.plan?.exercises || []).map((e) => [e.id, e.name]));
      return [...s.sets]
        .sort((a, b) => String(a.logged_at || "").localeCompare(String(b.logged_at || "")) || a.set_index - b.set_index)
        .map((x) => [s.date, s.plan?.program || "", sessionLabel(state, s), s.week, s.duration_min, names.get(x.exercise_id) || findExercise(state, x.exercise_id)?.name || x.exercise_id, x.set_index, KIND[x.kind] || x.kind, x.kg, x.reps, x.rir, x.completed ? "sì" : "no", x.note || ""]);
    });
  return `﻿${[HEAD, ...rows].map((r) => r.map(cell).join(";")).join("\r\n")}\r\n`;
}
