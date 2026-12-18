import assert from "node:assert/strict";
import { test } from "node:test";
import { SAMPLE_PROGRAMS } from "../../static/js/workout/samples.js";
import { readProgramFile, toSavedProgram } from "../../static/js/workout/programfile.js";
import { catalogInfo } from "../../static/js/workout/catalog.js";

test("programmi di esempio: file validi senza punti da verificare, esercizi tutti dal catalogo", () => {
  assert.equal(SAMPLE_PROGRAMS.length, 3);
  for (const s of SAMPLE_PROGRAMS) {
    const r = readProgramFile(JSON.stringify(s.file));
    assert.ok(!r.errors, `${s.title}: ${JSON.stringify(r.errors)}`);
    assert.deepEqual([r.checks, r.limits], [[], []], s.title);
    let n = 0;
    const prog = toSavedProgram(r.file, r.checks, () => `x${++n}`, () => "p1", "2026-12-18");
    assert.equal(Object.keys(prog.routines).length, s.days);
    for (const ex of Object.values(prog.routines).flat()) {
      assert.ok(catalogInfo(ex.name), `${s.title}: ${ex.name} non è nel catalogo`);
      assert.ok(ex.sets.length === 8 && ex.sets.every((x) => x > 0) && ex.rest >= 30, ex.name);
    }
  }
});
