import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, fold, matches, videoSearch } from "../../static/js/workout/catalog.js";
import { MUSCLES } from "../../static/js/workout/program.js";

test("catalogo: nomi unici anche senza accenti e maiuscole, gruppi tra quelli dell'app, nomi entro 120 caratteri", () => {
  assert.ok(CATALOG.length >= 180);
  assert.equal(new Set(CATALOG.map((c) => fold(c.name))).size, CATALOG.length);
  for (const c of CATALOG) {
    assert.ok(MUSCLES.includes(c.muscle), c.name);
    assert.ok(c.name.length <= 120, c.name);
  }
});

test("video: ricerca su YouTube del nome, link https entro i 300 caratteri del campo", () => {
  const url = videoSearch("Curl a martello con corda ai cavi");
  assert.equal(url, "https://www.youtube.com/results?search_query=Curl%20a%20martello%20con%20corda%20ai%20cavi%20esecuzione");
  const allowed = /^(https:\/\/[^\s"'<>]{1,300})?$/; // HttpsUrl in app/schemas.py
  for (const c of CATALOG) assert.match(videoSearch(c.name), allowed, c.name);
});

test("ricerca: tutte le parole, in qualunque ordine, senza badare ad accenti e maiuscole, anche sul gruppo", () => {
  const panca = { name: "Panca inclinata con manubri", muscle: "Petto" };
  assert.ok(matches(panca, "manubri PANCA"));
  assert.ok(matches(panca, "petto inclinata"));
  assert.ok(!matches(panca, "panca bilanciere"));
  assert.ok(matches({ name: "Sollevamento gambe alla captain's chair", muscle: "Addome" }, "captains"));
  assert.ok(matches({ name: "Crunch", muscle: "Addome" }, "  "), "ricerca vuota: tutto");
});
