// Una serie registrata (D-101): identità, revisione e tempi. Regole pure, le stesse di `put_set` in
// app/workouts.py; le usano il logger (scrittura ottimistica), il server nel telefono (localserver.js) e il
// battito per serie (health.js).
//
// Tre tempi distinti:
//  - `logged_at`: quando la serie è stata segnata come fatta (non cambia con una correzione di carico o RIR);
//  - `performed_at` + `time_basis`: quando è stata fatta davvero, se l'utente l'ha inserita dopo
//    (`declared` = orario scritto, `estimated` = stimato, `unknown` = non si sa; `logged` = coincide con logged_at);
//  - `updated_at` + `rev`: ultima modifica e revisione (la sincronizzazione confronta questi, non logged_at).

/** Quando è stata fatta la serie, per il battito e la linea del tempo; null se non si sa. */
export function momentOf(set) {
  const basis = set.time_basis || "logged";
  if (basis === "logged") return set.logged_at || null;
  if (basis === "unknown") return null;
  return set.performed_at || null;
}

/** La serie salvata dopo una scrittura (PUT), come la salva il server.
 *  @param saved riga già salvata o undefined @param body corpo del PUT @param at orario della modifica (ISO)
 *  Una serie nuova senza `set_id` nel corpo prende "esercizio.indice", come sul server. */
export function nextSet(saved, body, at, { exercise_id, set_index }) {
  const recompleted = saved && !saved.completed && body.completed !== false;
  return {
    exercise_id, set_index,
    kg: body.kg ?? null, reps: body.reps ?? null, rir: body.rir ?? null,
    completed: body.completed !== false, kind: body.kind || "normal",
    logged_at: body.logged_at || (saved && !recompleted ? saved.logged_at : at),
    set_id: saved?.set_id || body.set_id || `${exercise_id}.${set_index}`,
    performed_at: body.performed_at ?? null,
    time_basis: body.time_basis || "logged",
    updated_at: at,
    rev: saved ? (saved.rev || 1) + 1 : 1,
    note: body.note ?? saved?.note ?? "", // assente = resta quella salvata, come sul server (P2.18)
  };
}

/** Corpo del PUT per una serie: rimanda tutto ciò che il server deve conservare (RIR, tipo, tempi, id). */
export const putBody = (s) => ({
  kg: s.kg, reps: s.reps, rir: s.rir, completed: s.completed, kind: s.kind,
  set_id: s.set_id, logged_at: s.logged_at, performed_at: s.performed_at ?? null, time_basis: s.time_basis || "logged",
  note: s.note || "",
});
