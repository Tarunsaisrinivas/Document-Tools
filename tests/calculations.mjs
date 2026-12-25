// node --experimental-strip-types --test tests/calculations.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { evaluate, convert, gst, investment } from "../components/math.ts";

test("keypad precedence, signs and percentages", () => {
  assert.equal(evaluate("3+4×5"), 23);
  assert.equal(evaluate("−6÷2"), -3);
  assert.equal(evaluate("200×15%"), 30);
  assert.ok(!Number.isFinite(evaluate("1÷0")));
  assert.ok(Number.isNaN(evaluate("2+")));
});

test("land area and temperature conversions", () => {
  assert.equal(convert(1, "Area", "Acres", "Square feet"), 43560);
  assert.equal(convert(1, "Area", "Square feet", "Square metres"), 0.09290304);
  assert.equal(convert(32, "Temperature", "°F", "K"), 273.15);
});

test("inclusive and exclusive tax", () => {
  for (const included of [true, false]) {
    const result = gst(included ? 1180 : 1000, 18, included);
    assert.deepEqual(result, { base: 1000, tax: 180, total: 1180 });
  }
});

test("SIP payments at start of month and lump sums", () => {
  assert.equal(investment(100, 0, 12, true).total, 1200);
  assert.equal(investment(100, 12, 2, true).total.toFixed(2), "203.01");
  assert.equal(investment(100, 12, 2, false).total.toFixed(2), "102.01");
});
