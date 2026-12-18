// Tempi e identità di una serie (D-101): le stesse regole di put_set in app/workouts.py (tests/test_set_times.py).
import test from "node:test";
import assert from "node:assert/strict";
import { momentOf, nextSet, putBody } from "../../static/js/workout/setrecord.js";
import { setHeart } from "../../static/js/health.js";

const slot = { exercise_id: "a1", set_index: 1 };
const t = (m) => `2026-12-10T18:${String(m).padStart(2, "0")}:00.000Z`;

test("correggere RIR o carico cambia la revisione, non il momento della serie né il suo id", () => {
  const first = nextSet(undefined, { kg: 50, reps: 8, set_id: "s-1" }, t(0), slot);
  assert.deepEqual([first.logged_at, first.updated_at, first.rev, first.set_id], [t(0), t(0), 1, "s-1"]);
  const fixed = nextSet(first, { kg: 50, reps: 8, rir: 2, set_id: "s-other" }, t(20), slot);
  assert.deepEqual([fixed.logged_at, fixed.updated_at, fixed.rev, fixed.set_id, fixed.rir], [t(0), t(20), 2, "s-1", 2]);
});

test("una serie tolta dalle completate e segnata di nuovo prende il nuovo momento", () => {
  const first = nextSet(undefined, { kg: 50, reps: 8 }, t(0), slot);
  const off = nextSet(first, { kg: 50, reps: 8, completed: false }, t(2), slot);
  assert.equal(off.logged_at, t(0));
  assert.equal(nextSet(off, { kg: 50, reps: 8 }, t(5), slot).logged_at, t(5));
});

test("il momento della serie: segnata, dichiarata, stimata o sconosciuta", () => {
  assert.equal(momentOf({ logged_at: t(1) }), t(1));
  assert.equal(momentOf({ logged_at: t(9), performed_at: t(1), time_basis: "declared" }), t(1));
  assert.equal(momentOf({ logged_at: t(9), performed_at: t(1), time_basis: "estimated" }), t(1));
  assert.equal(momentOf({ logged_at: t(9), time_basis: "unknown" }), null);
});

test("il corpo del PUT rimanda id e tempi, così il server non li azzera", () => {
  const s = nextSet(undefined, { kg: 40, reps: 10, set_id: "s-9", performed_at: t(1), time_basis: "declared" }, t(30), slot);
  assert.deepEqual(putBody(s), { kg: 40, reps: 10, rir: null, completed: true, kind: "normal", set_id: "s-9", logged_at: t(30), performed_at: t(1), time_basis: "declared", note: "" });
});

test("nota della serie (P2.18): un corpo senza nota la lascia, una vuota la toglie", () => {
  const first = nextSet(undefined, { kg: 40, reps: 10, note: "presa larga" }, t(1), slot);
  const kept = nextSet(first, { kg: 42.5, reps: 10 }, t(2), slot);
  assert.equal(kept.note, "presa larga");
  assert.equal(nextSet(kept, { kg: 42.5, reps: 10, note: "" }, t(3), slot).note, "");
  assert.equal(putBody(kept).note, "presa larga");
});

test("battito: una correzione fatta più tardi non sposta la serie su un altro tratto della curva", () => {
  const start = t(0);
  const curve = [[30, 140, 150], [600, 150, 170]]; // alle 18:10 il battito è di un'altra serie
  const set = nextSet(undefined, { kg: 50, reps: 8 }, t(1) /* 18:01 */, slot);
  const fixed = nextSet(set, { kg: 50, reps: 8, rir: 1 }, t(10) /* corretta alle 18:10 */, slot);
  assert.equal(setHeart(curve, start, [fixed]).get("a1:1").peak, 150);
  const unknown = { ...fixed, time_basis: "unknown" };
  assert.equal(setHeart(curve, start, [unknown]).size, 0, "senza orario noto la serie non prende il battito");
});
