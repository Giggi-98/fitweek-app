// Unità del peso (piano §7.3, D-094). I dati restano SEMPRE in kg (server, backup, CSV, orologio): le libbre servono
// solo a mostrare e a scrivere. Regole pure, a parte `massUnit()` che legge la preferenza del dispositivo.
import { fmtNum, storage } from "./util.js";

export const LB = 0.45359237; // kg in una libbra (definizione internazionale)
const PREFS = "fitweek.prefs.v1"; // le stesse preferenze di workout/timer.js

export const massUnit = () => (storage.get(PREFS, {})?.massUnit === "lb" ? "lb" : "kg");

/** kg → numero nell'unità scelta, senza arrotondare. */
export const toUnit = (kg, unit = massUnit()) => (kg == null ? null : unit === "lb" ? kg / LB : kg);

/** Numero nell'unità scelta → kg, con 4 decimali (un decimo di grammo: abbastanza per tornare allo stesso numero). */
export const fromUnit = (value, unit = massUnit()) => (value == null ? null : unit === "lb" ? Math.round(value * LB * 10000) / 10000 : value);

/** Peso da leggere: solo il numero, nell'unità scelta. */
export const fmtW = (kg, digits = 1, unit = massUnit()) => fmtNum(toUnit(kg, unit), digits);

/** Valore per un campo di testo (virgola decimale, al massimo due decimali). */
export const inputW = (kg, unit = massUnit()) => (kg == null ? "" : String(Math.round(toUnit(kg, unit) * 100) / 100).replace(".", ","));

/**
 * Valore scritto in un campo → kg. Se è ancora quello che il campo mostrava per `original` (kg), resta `original`:
 * aprire e confermare una serie in libbre non riscrive i kg con un arrotondamento (piano §7.3).
 */
export function typedKg(typed, original, unit = massUnit()) {
  if (typed == null) return null;
  if (original != null && Math.abs(typed - Math.round(toUnit(original, unit) * 100) / 100) < 1e-9) return original;
  return fromUnit(typed, unit);
}

/** Passi del peso proposti, nell'unità; il predefinito è il secondo dalla fine (2,5 kg o 5 lb). */
export const STEPS = { kg: [0.5, 1, 1.25, 2, 2.5, 5], lb: [1, 2.5, 5, 10] };
const DEFAULT_STEP = { kg: 2.5, lb: 5 };

/** Il passo (kg) se è uno di quelli dell'unità scelta, altrimenti `null`: un passo pensato in kg non diventa 5,51 lb. */
export const stepOfUnit = (stepKg, unit = massUnit()) =>
  stepKg && STEPS[unit].some((s) => Math.abs(fromUnit(s, unit) - stepKg) < 0.001) ? stepKg : null;

export const defaultStep = (unit = massUnit()) => fromUnit(DEFAULT_STEP[unit], unit);
