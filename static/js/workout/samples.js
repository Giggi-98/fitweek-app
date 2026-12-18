// Programmi di esempio (P2.17): scritti per Adnixus come punto di partenza generico, non una prescrizione e non la
// scheda di nessuno. Passano dall'importazione (anteprima, poi salvati tra i programmi, mai attivati da soli).
// I nomi sono quelli del catalogo, così ogni esercizio ha tecnica, muscoli e attrezzo.
import { FORMAT, SCHEMA_VERSION } from "./programformat.js";

const WEEKS = 8;
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);

/** [nome del catalogo, serie, ripetizioni min, max, recupero in s]: solo ripetizioni, che il programma rappresenta. */
const SAMPLES = [
  {
    title: "Full body 3 giorni",
    description: "Tre sedute a corpo intero, ad esempio lunedì, mercoledì e venerdì. Per chi comincia o ha poco tempo.",
    days: [
      ["Full body A", [["Squat con bilanciere", 3, 6, 8, 150], ["Panca piana con bilanciere", 3, 6, 8, 150], ["Rematore con bilanciere", 3, 8, 10, 120], ["Lento avanti con manubri seduto", 2, 8, 12, 90], ["Curl con manubri alternato", 2, 10, 12, 60], ["Crunch inverso", 3, 10, 15, 60]]],
      ["Full body B", [["Stacco rumeno con bilanciere", 3, 8, 10, 150], ["Lat machine avanti", 3, 8, 12, 90], ["Panca inclinata con manubri", 3, 8, 12, 90], ["Affondi con manubri", 2, 10, 12, 90], ["Push down ai cavi con corda", 2, 10, 15, 60], ["Crunch", 3, 12, 15, 60]]],
      ["Full body C", [["Leg press 45 gradi", 3, 10, 12, 120], ["Trazioni assistite", 3, 6, 10, 120], ["Panca piana con manubri", 3, 8, 12, 90], ["Pulley basso presa stretta", 3, 10, 12, 90], ["Alzate laterali con manubri", 2, 12, 15, 60], ["Calf raise in piedi alla macchina", 3, 12, 15, 60]]],
    ],
  },
  {
    title: "Upper/Lower 4 giorni",
    description: "Due sedute per la parte alta e due per le gambe, ad esempio lunedì, martedì, giovedì e venerdì.",
    days: [
      ["Upper 1", [["Panca piana con bilanciere", 4, 6, 8, 150], ["Rematore con bilanciere", 4, 6, 8, 150], ["Lento avanti con manubri seduto", 3, 8, 10, 90], ["Lat machine avanti", 3, 8, 12, 90], ["Curl con bilanciere EZ", 2, 10, 12, 60], ["Push down ai cavi con barra", 2, 10, 12, 60]]],
      ["Lower 1", [["Squat con bilanciere", 4, 6, 8, 180], ["Stacco rumeno con bilanciere", 3, 8, 10, 150], ["Leg press 45 gradi", 3, 10, 12, 120], ["Leg curl seduto", 3, 10, 12, 90], ["Calf raise in piedi alla macchina", 3, 10, 15, 60]]],
      ["Upper 2", [["Panca inclinata con manubri", 3, 8, 10, 120], ["Trazioni alla sbarra presa neutra", 3, 6, 10, 120], ["Chest press", 3, 10, 12, 90], ["Pulley basso presa stretta", 3, 10, 12, 90], ["Alzate laterali con manubri", 3, 12, 15, 60], ["Face pull", 2, 12, 15, 60]]],
      ["Lower 2", [["Stacco da terra", 3, 5, 6, 180], ["Split squat bulgaro", 3, 8, 10, 90], ["Hip thrust con bilanciere", 3, 8, 12, 120], ["Leg extension", 3, 12, 15, 60], ["Sollevamento gambe alla captain's chair", 3, 10, 15, 60]]],
    ],
  },
  {
    title: "Push/Pull/Legs 3 giorni",
    description: "Spinta, tirata e gambe una volta a settimana; si può fare due volte di fila per sei giorni.",
    days: [
      ["Push", [["Panca piana con bilanciere", 4, 6, 8, 150], ["Lento avanti con manubri seduto", 3, 8, 10, 120], ["Panca inclinata con manubri", 3, 8, 12, 90], ["Alzate laterali con manubri", 3, 12, 15, 60], ["Push down ai cavi con corda", 3, 10, 12, 60], ["Estensioni sopra la testa ai cavi", 2, 10, 12, 60]]],
      ["Pull", [["Trazioni assistite", 4, 6, 10, 120], ["Rematore con bilanciere", 3, 8, 10, 120], ["Lat machine presa stretta", 3, 10, 12, 90], ["Face pull", 3, 12, 15, 60], ["Curl con bilanciere EZ", 3, 8, 12, 60], ["Curl a martello", 2, 10, 12, 60]]],
      ["Legs", [["Squat con bilanciere", 4, 6, 8, 180], ["Stacco rumeno con bilanciere", 3, 8, 10, 150], ["Leg press 45 gradi", 3, 10, 12, 120], ["Leg curl sdraiato", 3, 10, 12, 90], ["Calf raise in piedi alla macchina", 4, 10, 15, 60], ["Crunch ai cavi", 3, 10, 15, 60]]],
    ],
  },
];

function prescription([, count, min, max, rest]) {
  const target = { type: "reps", min, max };
  return [{ weeks: Array.from({ length: WEEKS }, (_, i) => i + 1), setGroups: [{ count, kind: "normal", target, restSeconds: rest, load: null }] }];
}

/** Un esempio come file `fitweek.program`, uguale a quelli importati. */
function toFile({ title, description, days }) {
  const names = [...new Set(days.flatMap(([, exs]) => exs.map(([n]) => n)))];
  return {
    format: FORMAT,
    schemaVersion: SCHEMA_VERSION,
    program: {
      title,
      description,
      weeks: WEEKS,
      days: days.map(([dayTitle, exs], d) => ({
        key: `g${d + 1}`,
        title: dayTitle,
        exercises: exs.map((e, i) => ({ key: `g${d + 1}_${i + 1}`, exerciseKey: slug(e[0]), group: null, prescriptions: prescription(e), notes: "" })),
      })),
    },
    catalog: names.map((name) => ({ key: slug(name), name, modality: "strength", equipment: null, muscleGroup: null, videoUrl: null, notes: "" })),
    source: { kind: "example", fileName: null },
    unresolved: [],
  };
}

export const SAMPLE_PROGRAMS = SAMPLES.map((s) => ({ title: s.title, description: s.description, days: s.days.length, file: toFile(s) }));
