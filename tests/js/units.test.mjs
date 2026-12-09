import test from "node:test";
import assert from "node:assert/strict";
import { LB, defaultStep, fmtW, fromUnit, inputW, stepOfUnit, toUnit, typedKg } from "../../static/js/units.js";

test("kg/lb: i dati restano in kg, le libbre solo per mostrare e scrivere (D-094)", () => {
  assert.equal(toUnit(40, "kg"), 40);
  assert.equal(fmtW(40, 1, "lb"), "88,2");
  assert.equal(inputW(40, "lb"), "88,18");
  assert.equal(fromUnit(100, "lb"), 45.3592);
  assert.equal(fmtW(fromUnit(100, "lb"), 1, "lb"), "100");
  assert.equal(toUnit(null, "lb"), null);
});

test("kg/lb: confermare il valore mostrato non riscrive i kg; uno cambiato si converte", () => {
  assert.equal(typedKg(88.18, 40, "lb"), 40); // proposto 40 kg, mostrato 88,18 lb, confermato così
  assert.equal(typedKg(90, 40, "lb"), Math.round(90 * LB * 10000) / 10000);
  assert.equal(typedKg(42.5, 40, "kg"), 42.5);
  assert.equal(typedKg(40, 40, "kg"), 40);
  assert.equal(typedKg(null, 40, "lb"), null);
});

test("kg/lb: il passo del peso vale solo nella sua unità", () => {
  assert.equal(stepOfUnit(2.5, "kg"), 2.5);
  assert.equal(stepOfUnit(2.5, "lb"), null); // 2,5 kg sarebbero 5,51 lb
  assert.equal(stepOfUnit(defaultStep("lb"), "lb"), defaultStep("lb"));
  assert.equal(fmtW(defaultStep("lb"), 2, "lb"), "5");
  assert.equal(stepOfUnit(null, "kg"), null);
});
