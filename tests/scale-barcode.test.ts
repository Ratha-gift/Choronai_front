import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizePlu,
  parseWeightBarcode,
  type ScaleRule,
} from "../src/features/scale/barcode";

const rule: ScaleRule = {
  enabled: true,
  prefix: "22",
  pluDigits: 5,
  weightDigits: 5,
  weightDecimals: 3,
};

test("reads a 13-digit weight label with its check digit", () => {
  // 22 | 00007 | 01250 (+ EAN-13 check digit 3)
  assert.deepEqual(parseWeightBarcode("2200007012503", rule), {
    plu: "7",
    weight: 1.25,
  });
});

test("reads the 12 data digits without a check digit", () => {
  assert.deepEqual(parseWeightBarcode("220000701250", rule), {
    plu: "7",
    weight: 1.25,
  });
});

test("ignores other prefixes, wrong lengths and zero weight", () => {
  assert.equal(parseWeightBarcode("9900007012503", rule), null);
  assert.equal(parseWeightBarcode("22000070", rule), null);
  assert.equal(parseWeightBarcode("2200007000005", rule), null);
});

test("a 13-digit label needs a valid EAN-13 check digit", () => {
  assert.equal(parseWeightBarcode("2200007012504", rule), null);
});

test("nothing is read while the rule is switched off", () => {
  assert.equal(
    parseWeightBarcode("2200007012503", { ...rule, enabled: false }),
    null,
  );
});

test("PLUs compare without leading zeros", () => {
  assert.equal(normalizePlu("00007"), "7");
  assert.equal(normalizePlu(" 7 "), "7");
  assert.equal(normalizePlu(null), "");
});