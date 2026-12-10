// Stessi casi di tests/test_write_validation.py (D-103): il telefono accetta e rifiuta come il server.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invalidWrite } from "../../static/js/validate.js";

const { cases } = JSON.parse(readFileSync(new URL("../fixtures/write-validation.json", import.meta.url)));

test("la validazione delle scritture della seduta coincide con quella del server", () => {
  const wrong = cases.filter((c) => (invalidWrite(c.method, c.path, c.body) === null) !== c.ok);
  assert.deepEqual(wrong.map((c) => `${c.method} ${c.path} ${JSON.stringify(c.body)} → ${invalidWrite(c.method, c.path, c.body)}`), []);
});
