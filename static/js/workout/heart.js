// Battito di una seduta mostrato in Palestra (riepilogo) e in Progressi (storico): curva con le serie segnate e
// picco per serie. I dati vengono dall'orologio (Health Connect, D-040/D-041); qui solo la presentazione, nessuna
// soglia né zona (regola 4).
import { lineChart } from "../chart.js";
import { setHeart, setPeaks } from "../health.js";
import { momentOf } from "./setrecord.js";
import { esc } from "../util.js";
import { fmtW, massUnit } from "../units.js";
import { niceTicks } from "../stats.js";

/** Picchi per serie della seduta (Map "esercizio:indice" → bpm), vuota senza curva. */
export const sessionPeaks = (s) => setPeaks(s.heart?.curve, s.started_at, s.sets || []);

/** Grafico della curva del battito, con una tacca per ogni serie segnata; "" se la curva non c'è. */
export function heartChart(s, nameOf) {
  const curve = s.heart?.curve;
  if (!curve?.length || curve.length < 2 || !s.started_at) return "";
  const t0 = new Date(s.started_at).getTime();
  const marks = (s.sets || []).filter((x) => x.completed && momentOf(x)).map((x) => ({
    t: (new Date(momentOf(x)).getTime() - t0) / 60000,
    label: `${nameOf(x.exercise_id) || x.exercise_id} #${x.set_index}`,
  }));
  const values = curve.map(([, avg]) => avg);
  return lineChart({
    axis: "minutes", dots: "none", unit: "bpm", marks,
    points: curve.map(([sec, avg, max]) => ({ t: sec / 60, value: avg, tip: `max ${max}` })),
    ticks: niceTicks(Math.min(...values) - 5, Math.max(...values) + 5),
    format: (v) => String(Math.round(v)),
    label: `Battito durante la seduta: media ${s.heart.avg_bpm}, massimo ${s.heart.max_bpm} bpm; le tacche sono le serie.`,
  });
}

/** Battito di ogni serie nell'ordine in cui è stata segnata (D-098): da dove è partito, il picco e quanto è sceso
 *  in un minuto. "" senza curva. */
export function setHeartList(s, nameOf) {
  const byKey = setHeart(s.heart?.curve, s.started_at, s.sets || []);
  const rows = (s.sets || []).filter((x) => byKey.has(`${x.exercise_id}:${x.set_index}`))
    .sort((a, b) => momentOf(a).localeCompare(momentOf(b)))
    .map((x) => {
      const h = byKey.get(`${x.exercise_id}:${x.set_index}`);
      const what = `${esc(nameOf(x.exercise_id) || x.exercise_id)} #${esc(x.set_index)}<small>${esc(fmtW(x.kg))} ${esc(massUnit())} × ${esc(x.reps)}</small>`;
      const heart = [h.from != null && h.from < h.peak ? `da ${h.from} a ${h.peak}` : `picco ${h.peak}`, h.drop != null ? `−${h.drop} in 1′` : ""].filter(Boolean).join(" · ");
      return `<li><span>${what}</span><strong>${esc(heart)}</strong></li>`;
    });
  return rows.length ? `<details class="set-heart"><summary>Battito di ogni serie</summary><ul class="ex-history">${rows.join("")}</ul>
    <p class="subtle">Letto dall'orologio intorno all'orario in cui hai segnato la serie: da dove è partito il battito, il picco e quanto è sceso nel minuto dopo il picco.</p></details>` : "";
}
