// Words of the calculator's price date and price sentence, on screen and in the printed estimate.
// Run: node --import ./scripts/server-only-hook.mjs --test lib/calc-print.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { getCalcCopy, longDate } from "../app/[lang]/calculator/copy.ts";

test("The price check date has words before it, in the date format of the Prepared line", () => {
  assert.equal(getCalcCopy("en").checkedOn(longDate("en", new Date("2026-11-10"), "UTC")), "Prices checked 10 November 2026");
  assert.equal(getCalcCopy("th").checkedOn(longDate("th", new Date("2026-11-10"), "UTC")), "ตรวจราคาเมื่อ 10 พฤศจิกายน 2569");
});

test("The price sentence starts with a capital when no user count is in front; Thai is the same either way", () => {
  assert.equal(getCalcCopy("en").sayPay(0), "Pay");
  assert.equal(getCalcCopy("en").sayPay(20), "pay");
  assert.equal(getCalcCopy("th").sayPay(0), "จ่าย");
  assert.equal(getCalcCopy("th").sayPay(20), "จ่าย");
});
