import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, EQUIPMENT, catalogInfo, equipmentOf, fold, matches, videoSearch } from "../../static/js/workout/catalog.js";
import { INFO } from "../../static/js/workout/catalog-info.js";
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

test("scheda: ogni esercizio del catalogo ha tecnica e secondari validi, e nessuna voce in più", () => {
  assert.deepEqual(Object.keys(INFO).sort(), CATALOG.map((c) => c.name).sort());
  for (const c of CATALOG) {
    const info = catalogInfo(c.name);
    assert.ok(info.technique.length >= 30 && info.technique.length <= 200, c.name);
    for (const m of info.secondary) assert.ok(MUSCLES.includes(m) && m !== c.muscle, `${c.name}: ${m}`);
    assert.ok(EQUIPMENT.includes(info.equipment), c.name);
  }
  assert.equal(catalogInfo("panca PIANA con bilanciere").name, "Panca piana con bilanciere", "stesso nome senza badare alle maiuscole");
  assert.equal(catalogInfo("Il mio esercizio"), null);
});

test("attrezzo dal nome: la macchina guidata vince sul bilanciere, corpo libero quando nulla corrisponde", () => {
  assert.equal(equipmentOf("Panca piana al multipower"), "Macchina");
  assert.equal(equipmentOf("Panca piana con bilanciere"), "Bilanciere");
  assert.equal(equipmentOf("Push down ai cavi con corda"), "Cavi");
  assert.equal(equipmentOf("Salto con la corda"), "Cardio");
  assert.equal(equipmentOf("Rematore inverso alla sbarra"), "Corpo libero");
  assert.equal(equipmentOf("Trazioni assistite"), "Macchina");
  assert.equal(equipmentOf("Curl su panca inclinata"), "Manubri");
  for (const e of EQUIPMENT) assert.ok(CATALOG.some((c) => equipmentOf(c.name) === e), `nessun esercizio con ${e}`);
});

test("video scelto: la ricerca proposta dall'app si riconosce, un video vero no", async () => {
  const { isVideoSearch } = await import("../../static/js/workout/catalog.js");
  assert.ok(isVideoSearch(videoSearch("Face pull")));
  assert.ok(!isVideoSearch("https://youtu.be/abc123"));
  assert.ok(!isVideoSearch("https://www.youtube.com/watch?v=abc123"));
  assert.ok(!isVideoSearch(""));
});
