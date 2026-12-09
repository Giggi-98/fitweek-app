import test from "node:test";
import assert from "node:assert/strict";
import { localAgenda, localToday, mergeState, programWeek } from "../../static/js/sync.js";

const state = (over = {}) => ({
  profile: { name: "", budget: 50, proteinTarget: null },
  weights: [{ id: "w1", date: "2026-11-01", weight: 90 }],
  groceries: [{ id: "g1", name: "Banane", checked: false }, { id: "g2", name: "Riso", checked: false }],
  inventory: [],
  meals: { Lunedì: { lunch: "a", pre: "b", dinner: "c" } },
  routines: { A: [{ id: "a1" }] },
  ...over,
});

test("fusione: modifiche solo locali o solo sul server passano intatte", () => {
  const base = state();
  const local = state({ weights: [...base.weights, { id: "w2", date: "2026-11-10", weight: 89 }] });
  const server = state({ inventory: [{ id: "i1", name: "Pasta" }] });
  const out = mergeState(base, local, server);
  assert.deepEqual(out.weights.map((w) => w.id), ["w1", "w2"]);
  assert.deepEqual(out.inventory, [{ id: "i1", name: "Pasta" }]);
  assert.deepEqual(out.groceries, base.groceries);
});

test("fusione: stesso elenco cambiato da entrambe le parti → nessuna pesata persa", () => {
  const base = state();
  const local = state({ weights: [...base.weights, { id: "w-tel", date: "2026-11-10", weight: 89 }] });
  const server = state({ weights: [...base.weights, { id: "w-pc", date: "2026-11-09", weight: 89.5 }] });
  assert.deepEqual(mergeState(base, local, server).weights.map((w) => w.id), ["w1", "w-pc", "w-tel"]);
});

test("fusione: eliminazioni e modifiche locali valgono, il resto segue il server", () => {
  const base = state();
  const local = state({ groceries: [{ id: "g2", name: "Riso", checked: true }] }); // g1 tolto, g2 spuntato
  const server = state({ groceries: [{ id: "g1", name: "Banane", checked: false }, { id: "g2", name: "Riso", checked: false }, { id: "g3", name: "Uova", checked: false }] });
  assert.deepEqual(mergeState(base, local, server).groceries, [
    { id: "g2", name: "Riso", checked: true },
    { id: "g3", name: "Uova", checked: false },
  ]);
});

test("fusione: una voce modificata solo sul server non viene riportata indietro", () => {
  const base = state();
  const local = state({ groceries: [...base.groceries, { id: "g9", name: "Pane", checked: false }] });
  const server = state({ groceries: [{ id: "g1", name: "Banane", checked: true }, base.groceries[1]] });
  const out = mergeState(base, local, server).groceries;
  assert.equal(out.find((g) => g.id === "g1").checked, true);
  assert.ok(out.some((g) => g.id === "g9"));
});

test("fusione: profilo e piano pasti campo per campo", () => {
  const base = state();
  const local = state({ profile: { ...base.profile, proteinTarget: 130 }, meals: { Lunedì: { lunch: "a", pre: "banana", dinner: "c" } } });
  const server = state({ profile: { ...base.profile, budget: 45 }, meals: { Lunedì: { lunch: "a", pre: "b", dinner: "c" }, Martedì: { lunch: "x", pre: "", dinner: "" } } });
  const out = mergeState(base, local, server);
  assert.deepEqual(out.profile, { name: "", budget: 45, proteinTarget: 130 });
  assert.equal(out.meals.Lunedì.pre, "banana");
  assert.equal(out.meals.Martedì.lunch, "x");
});

test("fusione: non modifica gli oggetti in ingresso", () => {
  const base = state(), local = state({ weights: [] }), server = state();
  const snapshot = JSON.stringify([base, local, server]);
  mergeState(base, local, server);
  assert.equal(JSON.stringify([base, local, server]), snapshot);
});

test("settimana del programma come sul server", () => {
  assert.equal(programWeek("2026-11-09", "2026-11-09"), 1);
  assert.equal(programWeek("2026-11-09", "2026-11-15"), 1);
  assert.equal(programWeek("2026-11-09", "2026-11-16"), 2);
  assert.equal(programWeek("2026-11-09", "2026-11-01"), 1);
  assert.equal(programWeek("2026-11-09", "2027-06-01"), 8);
});

test("oggi senza rete: un giorno nuovo ricalcola giornata e settimana, la seduta in corso resta", () => {
  const cached = { date: "2026-11-10", weekday: 1, routine: null, program_week: 1, program_weeks: 8, active_session: { id: "s1" }, done_today: [{ id: "x" }] };
  const schedule = { 0: "A", 2: "B", 4: "C" };
  assert.equal(localToday(cached, { startDate: "2026-11-09" }, "2026-11-10", schedule), cached);
  const wed = localToday(cached, { startDate: "2026-11-09" }, "2026-11-18", schedule);
  assert.deepEqual([wed.date, wed.weekday, wed.routine, wed.program_week], ["2026-11-18", 2, "B", 2]);
  assert.deepEqual(wed.done_today, []);
  assert.equal(wed.active_session.id, "s1");
});

test("agenda senza rete: promemoria attivi del giorno, in ordine, con lo scaduto calcolato sull'ora", () => {
  const reminders = [
    { id: "b", weekday: 2, time: "19:30", enabled: true, title: "Palestra" },
    { id: "a", weekday: 2, time: "13:00", enabled: true, title: "Pranzo" },
    { id: "c", weekday: 2, time: "08:00", enabled: false, title: "Spento" },
    { id: "d", weekday: 3, time: "08:00", enabled: true, title: "Giovedì" },
  ];
  const out = localAgenda(reminders, "2026-11-18", "14:00");
  assert.deepEqual(out.map((i) => [i.id, i.state, i.due]), [["a", "pending", true], ["b", "pending", false]]);
  assert.equal(out[1].due_at, "2026-11-18T19:30");
});

test("fusione: stessa voce cambiata da entrambe le parti → vale la locale e il conflitto viene segnalato", () => {
  const base = { groceries: [{ id: "g1", name: "Riso", qty: "1 kg" }], profile: { budget: 40, week: 1 } };
  const local = { groceries: [{ id: "g1", name: "Riso", qty: "2 kg" }], profile: { budget: 45, week: 1 } };
  const server = { groceries: [{ id: "g1", name: "Riso", qty: "500 g" }], profile: { budget: 50, week: 2 } };
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.equal(out.groceries[0].qty, "2 kg");
  assert.deepEqual(out.profile, { budget: 45, week: 2 });
  assert.deepEqual(conflicts, [{ section: "groceries", what: "Riso" }, { section: "profile", what: "budget" }]);
});

test("fusione: nessun conflitto se le due parti hanno fatto la stessa modifica o toccato voci diverse", () => {
  const base = { groceries: [{ id: "g1", name: "Riso", qty: "1 kg" }, { id: "g2", name: "Uova", qty: "6" }] };
  const local = { groceries: [{ id: "g1", name: "Riso", qty: "2 kg" }, { id: "g2", name: "Uova", qty: "6" }] };
  const server = { groceries: [{ id: "g1", name: "Riso", qty: "2 kg" }, { id: "g2", name: "Uova", qty: "12" }] };
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.deepEqual(out.groceries.map((g) => g.qty), ["2 kg", "12"]);
  assert.deepEqual(conflicts, []);
});

test("fusione: voce modificata in locale ma eliminata sul server → resta, con segnalazione", () => {
  const base = { inventory: [{ id: "i1", name: "Ceci", qty: "1" }] };
  const conflicts = [];
  const out = mergeState(base, { inventory: [{ id: "i1", name: "Ceci", qty: "3" }] }, { inventory: [] }, conflicts);
  assert.deepEqual(out.inventory, [{ id: "i1", name: "Ceci", qty: "3" }]);
  assert.equal(conflicts.length, 1);
});

test("fusione: scheda esercizio per esercizio, non l'intera sezione", () => {
  const ex = (id, video) => ({ id, name: id, video, sets: [3] });
  const base = { routines: { A: [ex("a1", ""), ex("a2", "")], B: [ex("b1", "")] } };
  const local = { routines: { A: [ex("a1", "https://x/1"), ex("a2", "")], B: [ex("b1", "")] } };
  const server = { routines: { A: [ex("a1", ""), ex("a2", "https://x/2")], B: [ex("b1", "https://x/3")] } };
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.deepEqual(out.routines.A.map((e) => e.video), ["https://x/1", "https://x/2"]);
  assert.equal(out.routines.B[0].video, "https://x/3");
  assert.deepEqual(conflicts, []);
});

test("fusione: una sola pesata per giorno quando i due dispositivi ne aggiungono una ciascuno", () => {
  const base = { weights: [{ id: "w0", date: "2026-11-09", weight: 90 }] };
  const local = { weights: [...base.weights, { id: "wl", date: "2026-11-12", weight: 88.7 }] };
  const server = { weights: [...base.weights, { id: "ws", date: "2026-11-12", weight: 88.9 }, { id: "w3", date: "2026-11-11", weight: 89 }] };
  const out = mergeState(base, local, server);
  assert.deepEqual(out.weights.map((w) => w.id).sort(), ["w0", "w3", "wl"]);
});

// ---- review indipendente: FW-REV-003 (piano pasti) e FW-REV-008 (eliminata qui, modificata altrove) ----
const day = (over = {}) => ({ lunch: "Primo", pre: "Banana", dinner: "Secondo", items: [{ name: "Riso", amount: 80, unit: "g", category: "Primi", slot: "dinner" }], ...over });

test("FW-REV-003: pranzo cambiato sul telefono e cena cambiata sul PC nello stesso giorno → restano entrambe", () => {
  const base = { meals: { Lunedì: day(), Martedì: day() } };
  const local = { meals: { Lunedì: day({ lunch: "Pasta al pesto" }), Martedì: day() } };
  const server = { meals: { Lunedì: day({ dinner: "Pollo e patate" }), Martedì: day() } };
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.equal(out.meals.Lunedì.lunch, "Pasta al pesto");
  assert.equal(out.meals.Lunedì.dinner, "Pollo e patate");
  assert.equal(out.meals.Lunedì.pre, "Banana");
  assert.deepEqual(conflicts, []);
});

test("FW-REV-003: lo stesso pasto cambiato da entrambe le parti → vale il locale, con conflitto che lo nomina", () => {
  const base = { meals: { Lunedì: day() } };
  const local = { meals: { Lunedì: day({ dinner: "Tonno" }) } };
  const server = { meals: { Lunedì: day({ dinner: "Pollo", pre: "Yogurt" }) } };
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.equal(out.meals.Lunedì.dinner, "Tonno");
  assert.equal(out.meals.Lunedì.pre, "Yogurt", "ciò che ho lasciato com'era segue il server");
  assert.deepEqual(conflicts, [{ section: "meals", what: "Lunedì · cena" }]);
});

test("FW-REV-003: ingredienti del giorno fusi voce per voce", () => {
  const riso = { name: "Riso", amount: 80, unit: "g", category: "Primi", slot: "dinner" };
  const uova = { name: "Uova", amount: 2, unit: "pz", category: "Secondi", slot: "dinner" };
  const yogurt = { name: "Yogurt", amount: 1, unit: "pz", category: "Altro", slot: "pre" };
  const base = { meals: { Sabato: day({ items: [riso] }) } };
  const local = { meals: { Sabato: day({ items: [{ ...riso, amount: 100 }, uova] }) } }; // quantità + aggiunta
  const server = { meals: { Sabato: day({ items: [riso, yogurt] }) } }; // un'altra aggiunta
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts).meals.Sabato.items;
  assert.deepEqual(out.map((i) => [i.name, i.amount]).sort(), [["Riso", 100], ["Uova", 2], ["Yogurt", 1]]);
  assert.deepEqual(conflicts, []);
  const both = mergeState(base, { meals: { Sabato: day({ items: [{ ...riso, amount: 100 }] }) } }, { meals: { Sabato: day({ items: [{ ...riso, amount: 60 }] }) } }, conflicts);
  assert.equal(both.meals.Sabato.items[0].amount, 100);
  assert.deepEqual(conflicts, [{ section: "meals", what: "Sabato · Riso" }]);
});

test("FW-REV-003: un giorno presente solo da una parte o senza `items` non rompe la fusione", () => {
  const base = { meals: { Lunedì: { lunch: "a", pre: "b", dinner: "c" } } };
  const local = { meals: { Lunedì: { lunch: "a2", pre: "b", dinner: "c" } } };
  const server = { meals: { Lunedì: { lunch: "a", pre: "b", dinner: "c2" }, Domenica: day() } };
  const out = mergeState(base, local, server);
  assert.deepEqual(out.meals.Lunedì, { lunch: "a2", pre: "b", dinner: "c2" });
  assert.deepEqual(out.meals.Domenica, day());
});

test("FW-REV-008: voce eliminata qui ma modificata sull'altro dispositivo → resta, con segnalazione dedicata", () => {
  const base = { inventory: [{ id: "i1", name: "Ceci", amount: 1 }, { id: "i2", name: "Tonno", amount: 3 }] };
  const local = { inventory: [] }; // eliminate entrambe sul telefono
  const server = { inventory: [{ id: "i1", name: "Ceci", amount: 4 }, { id: "i2", name: "Tonno", amount: 3 }] }; // i1 cambiata dal PC
  const conflicts = [];
  const out = mergeState(base, local, server, conflicts);
  assert.deepEqual(out.inventory, [{ id: "i1", name: "Ceci", amount: 4 }], "la modifica remota non sparisce in silenzio");
  assert.deepEqual(conflicts, [{ section: "inventory", what: "Ceci", kind: "kept" }]);
});

test("FW-REV-008: vale anche per gli esercizi della scheda", () => {
  const ex = (id, video) => ({ id, name: id, video, sets: [3] });
  const base = { routines: { A: [ex("a1", ""), ex("a2", "")] } };
  const conflicts = [];
  const out = mergeState(base, { routines: { A: [ex("a1", "")] } }, { routines: { A: [ex("a1", ""), ex("a2", "https://x/2")] } }, conflicts);
  assert.deepEqual(out.routines.A.map((e) => e.id), ["a1", "a2"]);
  assert.deepEqual(conflicts, [{ section: "routines", what: "a2", kind: "kept" }]);
});

test("pausa del programma: settimane ferme senza rete, alla ripresa si riparte dalla stessa settimana (D-056)", async () => {
  const { programClock, programWeek } = await import("../../static/js/sync.js");
  const { resumedStart } = await import("../../static/js/util.js");
  const profile = { startDate: "2026-11-02", pausedSince: "2026-11-20" };
  assert.equal(programClock(profile, "2026-12-08"), "2026-11-20");
  const t = localToday({ date: "2026-12-07", program_weeks: 8, done_today: [] }, profile, "2026-12-08", { 1: "A" });
  assert.deepEqual([t.paused, t.routine, t.program_week], [true, null, 3]);
  const start = resumedStart(profile.startDate, profile.pausedSince, "2026-12-08");
  assert.equal(start, "2026-11-20");
  assert.equal(programWeek(start, "2026-12-08"), programWeek(profile.startDate, profile.pausedSince));
});

test("fusione: l'ordine delle giornate cambiato sul telefono resta, con le giornate nuove del server (D-086)", () => {
  const base = state({ routines: { A: [{ id: "a1" }], B: [] } });
  const local = state({ routines: { B: [], A: [{ id: "a1" }] } });
  const server = state({ routines: { A: [{ id: "a1" }, { id: "a2" }], B: [], C: [] } });
  const out = mergeState(base, local, server);
  assert.deepEqual(Object.keys(out.routines), ["B", "A", "C"]);
  assert.deepEqual(out.routines.A.map((e) => e.id), ["a1", "a2"]);
  const untouched = mergeState(base, base, server);
  assert.deepEqual(Object.keys(untouched.routines), ["A", "B", "C"]);
});
