// Every sell price stays what the calculator showed before prices moved to the server (lib/sell-snapshot.json, written from 3826b3a).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sellPrices } from "../app/[lang]/insight8/pricing-model.ts";
import { money } from "../app/[lang]/insight8/prices.ts";
import { PRICING } from "./pricing.ts";
import { pickerRow, sellCases, sellRow } from "./sell-cases.ts";

const snapshot = JSON.parse(readFileSync(new URL("./sell-snapshot.json", import.meta.url), "utf8"));
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

test("product picker prices are identical", () => assert.deepEqual(plain(Object.keys(PRICING).map(pickerRow)), snapshot.picker));

test("every option of every product, THB and USD, VAT, committed use, discount, single and mixed: identical sell figures", () => {
  const cases = sellCases();
  assert.equal(cases.length, snapshot.cases.length);
  cases.forEach((c, n) => assert.deepEqual(plain(sellRow(c)), snapshot.cases[n], c.key));
});

test("Insight8 page prices are identical", () => {
  assert.deepEqual(sellPrices(), {
    cur: "THB", usd: 33, serverIncluded: true, setup: 45000,
    priced: {
      standard: { q: 2000, year: 1250000, extra: 50, month: 104167 },
      premium: { q: 6000, year: 3560000, extra: 45, month: 296667 },
    },
  });
  assert.equal(money(sellPrices(), sellPrices().setup), "฿45,000");
});

test("Meet8 page prices are identical", async () => {
  const { getMeet8Content } = await import("../app/[lang]/meet8/content.ts");
  const { standard, premium } = getMeet8Content("en").bar.plans;
  assert.deepEqual([standard.price, standard.monthly, premium.price, premium.monthly], ["฿640,000 / year", "Avg. ฿53,333 /month", "฿1,020,000 / year", "Avg. ฿85,000 /month"]);
});
