export const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
export const DAYSHORT = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
// Calendario dell'autore (lun A, mer B, ven C): vale finché l'utente non ne sceglie uno (`schedule` nel blob,
// D-053). Deve coincidere con app/domain.py DEFAULT_SCHEDULE.
export const DEFAULT_SCHEDULE = { 0: "A", 2: "B", 4: "C" };
/** Giorno della settimana (0 = lunedì) → giornata della scheda. */
export const scheduleOf = (state) =>
  state?.schedule ? Object.fromEntries(Object.entries(state.schedule).map(([d, r]) => [Number(d), r])) : DEFAULT_SCHEDULE;
/** Rotazione libera (D-054), come app/domain.py next_in_rotation: la giornata dopo l'ultima seduta fatta, nell'ordine
 *  della scheda; all'inizio la prima. `sessions` dalla più recente, come le restituisce il server. */
export function nextInRotation(order, sessions) {
  const last = sessions.find((s) => s.status === "done" && order.includes(s.routine))?.routine; // non le libere (D-071)
  return order.length ? order[(order.indexOf(last) + 1) % order.length] : null;
}
/** Giornata proposta per ogni giorno della settimana: dal calendario, o la stessa per tutti in rotazione. */
export const dayPlan = (state, sessions) =>
  state?.rotation ? Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, nextInRotation(Object.keys(state.routines), sessions)])) : scheduleOf(state);
/** Giorni in cui cade una giornata, abbreviati: "Lun · Gio" (vuoto se non è in calendario). */
export const routineDays = (schedule, r) => Object.keys(schedule).filter((d) => schedule[d] === r).map((d) => DAYSHORT[d]).join(" · ");
export const ROUTINES = {
  A: { focus: "Schiena · spalle · tricipiti · femorali", cardio: "Cyclette" },
  B: { focus: "Petto · quadricipiti · bicipiti", cardio: "Tapis roulant inclinato" },
  C: { focus: "Spinta · trazione · gambe · polpacci", cardio: "Vogatore" },
};
/** La scheda del PDF dell'autore c'è (installazione esistente) o no (installazione nuova, D-058). */
export const isAuthorProgram = (state) => state?.authorProgram !== false;
/** Focus e cardio della giornata: esistono solo nella scheda dell'autore. */
export const routineInfo = (state, r) => (isAuthorProgram(state) ? ROUTINES[r] || null : null);
/** Nome della giornata scelto dall'utente (D-059), altrimenti "Giorno A". */
// Allenamento libero (D-071): una seduta senza giornata del programma; le chiavi delle giornate sono lettere, quindi
// non può coincidere. Non conta nella rotazione (`nextInRotation`, `/today` in app/workouts.py).
export const FREE_ROUTINE = "libero";
export const dayLabel = (state, r) => (r === FREE_ROUTINE ? "Allenamento libero" : state?.dayNames?.[r] || `Giorno ${r}`);
/** Nome della giornata di una seduta: quello fissato all'avvio (D-061), altrimenti quello di oggi nel programma. */
export const sessionLabel = (state, s) => s?.plan?.day || dayLabel(state, s?.routine);
export const firstRoutine = (state) => Object.keys(state?.routines || {})[0] || null;
export const CARDIO_MIN = 10;
// Riferimento del PDF, non obiettivo personalizzato.
export const cardioBpm = (week) => (week <= 4 ? "130–150" : "150–170");
export const PROGRAM_WEEKS = 8; // scheda dell'autore: vale finché l'utente non sceglie una durata (D-055)
export const weeksOf = (state) => state?.programWeeks || PROGRAM_WEEKS;
/** Settimana di scarico scelta dall'utente per il programma in uso (`deloadWeeks`, D-111). */
export const isDeload = (state, week) => (state?.deloadWeeks || []).includes(week);
/** Serie previste di un esercizio nella settimana; in scarico la metà, per eccesso. Uguale a planned_sets in app/domain.py. */
export function weekSets(state, ex, week) {
  const n = Number(ex.sets[Math.min(Math.max(week, 1), ex.sets.length) - 1]) || 0;
  return isDeload(state, week) ? Math.ceil(n / 2) : n;
}

// Promemoria di funzioni uscite dal prodotto (pasti e spesa, D-049): restano nei dati, ma l'app non li mostra,
// non apre più i loro flussi e non li programma come notifiche.
const RETIRED_REMINDER_KINDS = new Set(["meal", "shopping"]);

// Cosa l'utente sceglie di seguire oltre all'allenamento (piano §3.2, D-052). Senza scelta salvata (installazioni
// precedenti alla 1.23.4) vale tutto attivo, come prima; un'installazione nuova parte con tutto spento.
export const OPTIONAL_TRACKING = [["weight", "Peso corporeo"], ["sleep", "Sonno"], ["watch", "Orologio (Health Connect)"]];
export const tracks = (features, name) => features?.[name] !== false;
const KIND_FEATURE = { weigh_in: "weight", sleep: "sleep" };

/** Promemoria da mostrare e programmare: non dismesso e della cosa che l'utente segue. */
export const activeReminder = (r, features) =>
  !RETIRED_REMINDER_KINDS.has(r.kind) && (!KIND_FEATURE[r.kind] || tracks(features, KIND_FEATURE[r.kind]));
