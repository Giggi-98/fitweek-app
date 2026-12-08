export const DAYS = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
export const DAYSHORT = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
// Deve coincidere con app/domain.py SCHEDULE.
export const GYM = { Lunedì: "A", Mercoledì: "B", Venerdì: "C" };
export const ROUTINES = {
  A: { day: "Lunedì", focus: "Schiena · spalle · tricipiti · femorali", cardio: "Cyclette" },
  B: { day: "Mercoledì", focus: "Petto · quadricipiti · bicipiti", cardio: "Tapis roulant inclinato" },
  C: { day: "Venerdì", focus: "Spinta · trazione · gambe · polpacci", cardio: "Vogatore" },
};
export const CARDIO_MIN = 10;
// Riferimento del PDF, non obiettivo personalizzato.
export const cardioBpm = (week) => (week <= 4 ? "130–150" : "150–170");
export const PROGRAM_WEEKS = 8;
export const todayName = () => DAYS[(new Date().getDay() + 6) % 7];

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
