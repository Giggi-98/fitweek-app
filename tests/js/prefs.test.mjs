// Preferenze della seduta sul dispositivo (§7.4): vibrazione spegnibile, valori predefiniti per chi non ha mai scelto.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeBrowser } from "./helpers.mjs";

fakeBrowser();
const buzz = [];
Object.defineProperty(globalThis, "navigator", { value: { vibrate: (p) => buzz.push(p) }, configurable: true });
const { prefs, setPrefs } = await import("../../static/js/workout/timer.js");
const { haptic } = await import("../../static/js/motion.js");

test("preferenze: predefinite senza scelta; vibrazione spenta = nessuna vibrazione", () => {
  assert.deepEqual(
    { vibrate: prefs().vibrate, awake: prefs().awake, goals: prefs().goals, compareWith: prefs().compareWith },
    { vibrate: true, awake: true, goals: true, compareWith: "movement" },
  );
  haptic(15);
  assert.deepEqual(buzz, [15]);
  setPrefs({ vibrate: false });
  haptic(15);
  assert.deepEqual(buzz, [15], "spenta: nessuna vibrazione in più");
  assert.equal(prefs().awake, true, "le altre scelte restano");
});
