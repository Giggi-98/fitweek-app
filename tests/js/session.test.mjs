// La seduta come dato persistente (D-102): stesse regole di merge_layout (tests/test_session_layout.py).
import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_LAYOUT, addToday, choicesOf, close, exerciseStatus, extraSets, fromDeviceEdits, later, mergeLayout, move, nextExercise, progressOf, repsToday, restToday, skipToday, swap, validChange } from "../../static/js/workout/session.js";

const t = (m) => `2026-12-10T18:${String(m).padStart(2, "0")}:00.000Z`;
const exs = [{ id: "a1", planned: 3 }, { id: "a2", planned: 3 }, { id: "a3", planned: 2 }];
const set = (exercise_id, set_index, extra = {}) => ({ exercise_id, set_index, kg: 50, reps: 8, completed: true, kind: "normal", ...extra });
const apply = (layout, changes, at) => mergeLayout(layout, changes, at).layout;

test("ogni voce vince con la sua modifica più recente; null toglie e ricorda l'orario", () => {
  let l = apply(EMPTY_LAYOUT, { "closed.a1": true }, t(5));
  l = apply(l, { "later.a2": true }, t(1)); // altro dispositivo, voce diversa, più vecchia: si applica
  const { layout, stale } = mergeLayout(l, { "closed.a1": null }, t(2));
  assert.deepEqual(stale, ["closed.a1"]);
  assert.deepEqual(layout.v, { "closed.a1": true, "later.a2": true });
  const removed = apply(layout, { "later.a2": null }, t(6));
  assert.deepEqual(removed.v, { "closed.a1": true });
  assert.deepEqual(apply(removed, { "later.a2": true }, t(3)).v, removed.v, "il valore più vecchio non torna");
  assert.deepEqual(apply(removed, { "later.a2": null }, t(6)), removed, "ripetere non cambia nulla");
});

test("le voci valide sono le stesse del server", () => {
  assert.ok(validChange("closed.a1", true) && validChange("order", ["a1"]) && validChange("extra.a1", -2) && validChange("swapped.a1", "x9"));
  for (const [k, v] of [["closed.a1", "sì"], ["boh.a1", true], ["extra.a1", 99], ["order", "a1"], ["swapped.a1", true], ["order", null]]) assert.ok(!validChange(k, v), k);
});

test("ripetizioni e recupero solo per oggi (D-118)", () => {
  assert.ok(validChange("reps.a1", "6-8") && validChange("rest.a1", 150) && validChange("rest.a1", null));
  for (const [k, v] of [["reps.a1", ""], ["reps.a1", 8], ["reps.a1", "x".repeat(21)], ["rest.a1", 901], ["rest.a1", "90"], ["rest.a1", 1.5]]) assert.ok(!validChange(k, v), k);
  const c = choicesOf(mergeLayout(EMPTY_LAYOUT, { ...repsToday("a1", "6-8"), ...restToday("a1", 150) }, "2026-12-23T10:00:00.000Z").layout);
  assert.deepEqual([c.reps.a1, c.rest.a1], ["6-8", 150]);
  assert.deepEqual({ ...repsToday("a1", ""), ...restToday("a1", null) }, { "reps.a1": null, "rest.a1": null });
});

test("fuori ordine: aprire o registrare un altro esercizio non chiude né salta il primo", () => {
  const sets = [set("a1", 1), set("a3", 1), set("a1", 2)];
  const c = choicesOf(EMPTY_LAYOUT);
  assert.deepEqual(exs.map((e) => exerciseStatus(c, sets, e.id)), ["partial", "not_started", "partial"]);
  assert.equal(nextExercise(exs, c, sets).id, "a1");
});

test("Dopo resta da riprendere, Salta oggi chiude il resto senza togliere le serie", () => {
  const sets = [set("a1", 1)];
  let l = apply(EMPTY_LAYOUT, later("a1"), t(1));
  let c = choicesOf(l);
  assert.equal(exerciseStatus(c, sets, "a1"), "later");
  assert.equal(nextExercise(exs, c, sets).id, "a2", "si propone prima un esercizio aperto");
  l = apply(l, { ...close("a2"), ...close("a3") }, t(2));
  assert.equal(nextExercise(exs, choicesOf(l), sets).id, "a1", "poi quello lasciato a Dopo");
  l = apply(l, skipToday(exs[0], sets), t(3));
  c = choicesOf(l);
  assert.deepEqual([exerciseStatus(c, sets, "a1"), c.later.a1], ["skipped", undefined]);
  assert.equal(progressOf(exs, c, sets).planned, 1 + 3 + 2, "a1 conta solo la serie fatta");
});

test("sostituire dopo alcune serie: le serie restano all'originale, il nuovo eredita il lavoro rimasto", () => {
  const sets = [set("a1", 1), set("a1", 2)];
  const changes = swap(exs, sets, exs[0], "x9");
  assert.deepEqual(changes, { "replaced.a1": "x9", "added.x9": true, order: ["a1", "x9", "a2", "a3"], "later.a1": null });
  const c = choicesOf(apply(EMPTY_LAYOUT, changes, t(1)));
  const withNew = [exs[0], { id: "x9", planned: 4, added: true }, exs[1], exs[2]];
  assert.equal(exerciseStatus(c, sets, "a1"), "replaced");
  assert.deepEqual(progressOf(withNew, c, sets), { planned: 2 + 1 + 3 + 2, done: 2 });
  assert.equal(swap(withNew, sets, exs[1], "x9"), null, "già nella seduta");
  assert.deepEqual(swap(exs, [], exs[1], "x8"), { "swapped.a2": "x8" }, "prima di iniziarlo è la scelta di sempre");
});

test("riscaldamento ed extra non riempiono le serie previste; le previste sono un conteggio, non un limite", () => {
  const sets = [set("a1", 1, { kind: "warmup" }), set("a1", 2), set("a1", 3), set("a1", 4), set("a1", 5), set("a2", 1)];
  assert.deepEqual(progressOf(exs, choicesOf(EMPTY_LAYOUT), sets), { planned: 8, done: 3 + 1 });
  const c = choicesOf(apply(EMPTY_LAYOUT, extraSets(choicesOf(EMPTY_LAYOUT), "a1", 1), t(1)));
  assert.deepEqual(progressOf(exs, c, sets), { planned: 9, done: 4 + 1 });
  assert.deepEqual(extraSets(c, "a1", -1), { "extra.a1": null });
});

test("aggiunta, riordino e salto di un aggiunto mai iniziato", () => {
  assert.equal(addToday(exs, "a2"), null);
  assert.deepEqual(move(exs, "a2", -1), { order: ["a2", "a1", "a3"] });
  assert.equal(move(exs, "a1", -1), null);
  assert.deepEqual(skipToday({ id: "x9", added: true }, []), { "added.x9": null });
  assert.deepEqual(skipToday({ id: "x8", swappedFor: "a2" }, []), { "skipped.a2": true, "later.x8": null, "swapped.a2": null });
});

test("le scelte rimaste sul telefono da un'app vecchia diventano voci della seduta", () => {
  const changes = fromDeviceEdits({ plan: { skipped: { a3: true }, swapped: { a2: "x9", a1: undefined }, added: ["x7"], order: ["a2", "a1"] }, closed: { a1: true, a2: false }, extra: { a1: 2 }, values: { "a1:1": {} } });
  assert.deepEqual(changes, { "skipped.a3": true, "swapped.a2": "x9", "added.x7": true, order: ["a2", "a1"], "closed.a1": true, "extra.a1": 2 });
});

test("più sedute aperte: ogni dispositivo lavora su quella che conduce, le altre restano visibili (D-106)", async () => {
  const { ownSession } = await import("../../static/js/workout/session.js");
  const a = { id: "a", layout: { v: { owner: "pc" }, at: {} } };
  const b = { id: "b", layout: { v: { owner: "tel" }, at: {} } };
  const today = { date: "2026-12-10", active_session: a, other_open: [b] };
  assert.deepEqual([ownSession(today, "tel").active_session.id, ownSession(today, "tel").other_open.map((s) => s.id)], ["b", ["a"]]);
  assert.equal(ownSession(today, "pc").active_session.id, "a");
  assert.equal(ownSession(today, "nuovo").active_session.id, "a", "nessuna sua: quella più recente");
  assert.deepEqual(ownSession({ active_session: null }, "tel"), { active_session: null, other_open: [] });
});

test("la voce owner non è una scelta su un esercizio: choicesOf la ignora", async () => {
  const { choicesOf } = await import("../../static/js/workout/session.js");
  const c = choicesOf({ v: { owner: "d-1", "closed.a1": true }, at: {} });
  assert.deepEqual(c.closed, { a1: true });
});
