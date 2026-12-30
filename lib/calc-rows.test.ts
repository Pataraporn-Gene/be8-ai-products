// Three calculator rows as a customer gets them from the server call: Voice8 AI minutes at the announced baht price, Meet8 bought
// through Beryl8 as one monthly row, and Ask8's AI when the customer's own provider bills it. Expected values are worked out by hand.
// Run: node --import ./scripts/server-only-hook.mjs --test lib/calc-rows.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import * as client from "./estimate.ts";
import { DEFAULT_SETTINGS, newItem, type Item } from "./pricing.ts";
import { answerQuote, linkFor } from "./quote.ts";

type Terms = { rate?: number; cud?: boolean };
const item = (pid: string, inputs: Record<string, number> = {}, patch: Partial<Item> = {}): Item => {
  const it = newItem(pid, "a");
  return { ...it, ...patch, inputs: { ...it.inputs, ...inputs } };
};
/** The answer as text, so a check on it covers every field. */
const askText = async (e: string, extra: object = {}) => {
  const res = await answerQuote(new Request("http://localhost/en/calculator/estimate", { method: "POST", body: JSON.stringify({ e, ...extra }) }));
  assert.equal(res.status, 200);
  return res.text();
};
const ask = async (items: Item[], s: Terms = {}): Promise<client.Quote> => JSON.parse(await askText(linkFor(items, { ...DEFAULT_SETTINGS, ...s })));
/** Every way to ask: a customer, a customer asking for the staff view, and the staff view on a server that has it. */
async function everyAnswer(items: Item[], s: Terms = {}) {
  const e = linkFor(items, { ...DEFAULT_SETTINGS, ...s });
  const before = process.env.CALC_INTERNAL;
  try {
    delete process.env.CALC_INTERNAL;
    const plain = [await askText(e), await askText(e, { internal: true })];
    process.env.CALC_INTERNAL = "1";
    const staff = await askText(e, { internal: true });
    assert.match(staff, /"staff":/);
    return [...plain, staff];
  } finally {
    if (before === undefined) delete process.env.CALC_INTERNAL;
    else process.env.CALC_INTERNAL = before;
  }
}
/** The amounts, plain or with thousands separators, that stand on their own in the text. */
const found = (text: string, amounts: number[]) =>
  amounts.filter((v) => [String(v), v.toLocaleString("en-US", { maximumFractionDigits: 4 })].some((t) => new RegExp(`(?<![\\d.,])${t.replace(/\./g, "\\.")}(?![\\d]|[.,]\\d)`).test(text)));

/* ---- Voice8 ---- */

test("Voice8 defaults: 90,000 AI minutes × ฿2.5 = ฿225,000 a month at ฿33.5 and at ฿36 per US$", async () => {
  for (const rate of [33.5, 36, 31.37]) {
    const a = await ask([item("voice8")], { rate });
    assert.equal(a.THB.items[0].lines.find((l) => l.id === "min")?.sell, 225000, `rate ${rate}`);
    assert.equal(a.THB.month.ai, 225000, `rate ${rate}`);
    const row = a.items[0].lines.find((l) => l.id === "min");
    assert.equal(row?.payer, "beryl8");
    assert.deepEqual(row?.detail, {
      en: "1,000 calls × 3 min × 30 days = 90,000 min × ฿2.5",
      th: "1,000 สาย × 3 นาที × 30 วัน = 90,000 นาที × ฿2.5",
    });
  }
  assert.equal((await ask([item("voice8")], { rate: 36 })).USD.items[0].lines.find((l) => l.id === "min")?.sell, 6250); // 225,000 / 36
});

test("Voice8 half baht rounds up at any rate: 1 min = ฿2.50 → ฿3, 3 min = ฿7.50 → ฿8", async () => {
  for (const rate of [31.37, 33.5, 34.2, 36])
    for (const [callMin, baht] of [[1, 3], [3, 8], [2, 5]])
      assert.equal((await ask([item("voice8", { calls: 1, callMin, days: 1 })], { rate })).THB.items[0].lines.find((l) => l.id === "min")?.sell, baht, `${callMin} min at ${rate}`);
});

test("Voice8 minutes with many decimals are the same whole baht at any rate; the defaults stay ฿225,000", async () => {
  const min = async (inputs: Record<string, number>, rate: number) => (await ask([item("voice8", inputs)], { rate })).THB.items[0].lines.find((l) => l.id === "min")?.sell;
  // 438,258 × 3.0001 × 31 × ฿2.5 = ฿101,898,381.4995
  for (const rate of [33.5, 36, 36.17]) assert.equal(await min({ calls: 438258, callMin: 3.0001, days: 31 }, rate), 101898381, `rate ${rate}`);
  for (const rate of [33.5, 36]) assert.equal(await min({}, rate), 225000, `rate ${rate}`);
});

/* Copied from the calculator at 7433bec: Voice8 at its defaults, with the per-minute input it had then (aiMin 0.0218). */
const OLD_VOICE8 = "eyJ2IjoxLCJpIjpbWyJ2b2ljZTgiLDAseyJyZWdpb24iOjAsImRpcmVjdGlvbiI6MCwiY29uY3VycmVudCI6MTAsImNhbGxzIjoxMDAwLCJjYWxsTWluIjozLCJob3VycyI6OCwiZGF5cyI6MzAsImFpTWluIjowLjAyMTgsImZsb3dzIjoyLCJmbG93RGF5cyI6NX0sMSwibCJdXSwicyI6eyJyYXRlIjozMy41LCJkYXlSYXRlIjoxNTAwMCwiZGlzY291bnQiOjAsImN1ZCI6ZmFsc2V9LCJjIjoiVEhCIiwidCI6MH0";

test("Voice8 share links saved with a per-minute value open, use ฿2.5 and are written back without it", async () => {
  assert.match(atob(OLD_VOICE8), /"aiMin":0\.0218/);
  const typed = btoa(JSON.stringify({ v: 1, i: [["voice8", 0, { aiMin: 0.9 }, 1]], s: {} }));
  for (const link of [OLD_VOICE8, typed]) {
    const a: client.Quote = JSON.parse(await askText(link));
    assert.equal(a.items.length, 1);
    assert.equal(a.THB.items[0].lines.find((l) => l.id === "min")?.sell, 225000);
    const opened = client.decode(link);
    assert.ok(opened);
    assert.doesNotMatch(atob(client.encode(opened)), /aiMin/);
  }
});

test("Voice8 has no per-minute input, and the browser's module holds the ฿2.5 price only", () => {
  assert.deepEqual(client.PRODUCTS.voice8.inputs.map((i) => i.id), ["region", "direction", "concurrent", "calls", "callMin", "hours", "days", "flows", "flowDays"]);
  assert.equal(client.PRODUCTS.voice8.perMinuteThb, 2.5);
  assert.doesNotMatch(JSON.stringify(client), /0\.0218/);
});

test("Voice8: no answer holds the former per-minute figure, also when the staff view is asked for", async () => {
  for (const text of await everyAnswer([item("voice8")])) assert.doesNotMatch(text, /0\.0218/);
});

/* ---- Meet8 through Beryl8 ---- */

test("Meet8 through Beryl8: one row with usage only, ฿20,995 a month within ฿1; the other two ways are as before", async () => {
  const a = await ask([item("meet8", { host: 1 })]);
  assert.deepEqual(a.items[0].lines, [{
    id: "managed", payer: "beryl8", kind: "managed", draft: true,
    label: { en: "Google Cloud and AI, managed by Beryl8", th: "Google Cloud และ AI รวมบริการดูแลโดย Beryl8" },
    detail: { en: "20 users · 200 meeting hours · 600 questions · size S", th: "20 คน · 200 ชั่วโมงประชุม · 600 คำถาม · ขนาด S" },
  }]);
  assert.equal(a.THB.items[0].lines.length, 1);
  assert.ok(Math.abs((a.THB.items[0].lines[0].sell ?? 0) - 20995) <= 1, `got ${a.THB.items[0].lines[0].sell}`);
  assert.ok(Math.abs((a.USD.items[0].lines[0].sell ?? 0) - 627) <= 1, `got ${a.USD.items[0].lines[0].sell}`); // US$626.72
  // The row is neither all cloud nor all AI, so the monthly split and the providers' table name no part of it.
  for (const cur of ["THB", "USD"] as const) {
    const g = a[cur];
    assert.deepEqual([g.month.cloud, g.month.ai, g.month.other], [0, 0, g.monthly]);
    assert.deepEqual(g.hosting.total, { cloud: 0, ai: 0, other: 0, total: 0 });
    assert.equal(g.monthly, g.items[0].lines[0].sell);
  }
  // Rows on screen before: ฿17,498 (17,495.6 before each row is rounded) and ฿14,660. The table lists all three ways.
  assert.deepEqual(a.THB.compare[0]?.map((r) => r.monthly), [17498, a.THB.monthly, 14660]);
  assert.equal((await ask([item("meet8", { host: 0 })])).THB.monthly, 17498);
  assert.equal((await ask([item("meet8", { host: 0 })])).items[0].lines.length, 11);
  assert.equal((await ask([item("meet8", { host: 2 })])).THB.monthly, 14660);
});

test("Meet8 through Beryl8: committed use lowers the one row, bigger teams change its size and usage", async () => {
  // Cloud Run base 94.8 × 0.83 and Cloud SQL 88.536 × 0.75, the rest as before: US$588.474 = ฿19,713.9
  const cud = await ask([item("meet8", { host: 1 })], { cud: true });
  assert.ok(Math.abs(cud.THB.monthly - 19714) <= 1, `got ${cud.THB.monthly}`);
  assert.doesNotMatch(JSON.stringify(cud.items), /%|US\$|฿/);
  const big = await ask([item("meet8", { host: 1, hours: 3000 }, { users: 300 })]);
  assert.equal(big.items[0].lines[0].detail?.en, "300 users · 3,000 meeting hours · 9,000 questions · size L");
  assert.ok(Math.abs(big.THB.monthly - 144796) <= 1, `got ${big.THB.monthly}`);
});

test("Meet8 through Beryl8: no amount of a single service in any answer", async () => {
  // Each service at ฿33.5 and in US$, as billed and as Google lists it, then the cloud and AI subtotals and the unit prices.
  const hidden = [4261, 1158, 3176, 1190, 2966, 3819, 1049, 804, 643, 1608, 322, 3551, 965, 2647, 992, 2472, 3183, 874, 670, 536, 1340, 268,
    127.2, 34.56, 94.8, 35.52, 88.54, 88.536, 31.308, 0.636, 0.0576, 0.1776, 73.78, 26.09, 0.53, 0.048, 0.148, 15577, 5419, 12982, 4516, 466, 162];
  for (const text of await everyAnswer([item("meet8", { host: 1 })])) {
    assert.deepEqual(found(text, hidden), []);
    assert.doesNotMatch(text, /Cloud Run|Cloud SQL|Memorystore|gcp-|"stt"/);
  }
  assert.deepEqual(found(JSON.stringify(await ask([item("meet8", { host: 0 })])), [3551, 965, 0.53]), [3551, 965, 0.53], "the search finds such amounts where they are shown");
});

/* ---- Ask8 with the customer's own provider ---- */

test("Ask8 paying the provider directly: the AI row has no amount and the month is ฿5,193; AI Pack is still ฿5,120", async () => {
  const own = await ask([item("ask8", { pack: 0 })]);
  for (const cur of ["THB", "USD"] as const) assert.equal(own[cur].items[0].lines.find((l) => l.id === "ai")?.sell, null, cur);
  const row = own.items[0].lines.find((l) => l.id === "ai");
  assert.equal(row?.payer, "direct");
  assert.deepEqual(client.badgesOf(row ? [row] : []), [], "no price tag on a row without a price");
  assert.deepEqual(row?.detail?.en, "20 users × 40 questions · answers/data/actions 60/30/10%");
  const g = own.THB;
  assert.equal(g.monthly, 5193); // Cloud Run 2,010 + Cloud SQL 2,345 + logging 670 + storage 168
  assert.deepEqual(g.month, { cloud: 5193, ai: 0, other: 0, total: 5193 });
  assert.deepEqual(g.hosting.total, { cloud: 5193, ai: 0, other: 0, total: 5193 });
  // license ฿80,400 + setup ฿45,000 + 12 × 5,193, then 4 × (MA ฿17,688 + 12 × 5,193)
  assert.deepEqual([g.year1, g.tco], [187716, 507732]);
  assert.deepEqual(g.items[0].perUser, { monthly: 260, avgMonthly: 423 });
  const pack = await ask([item("ask8", { pack: 1 })]);
  assert.equal(pack.THB.items[0].lines.find((l) => l.id === "ai")?.sell, 5120);
  assert.equal(pack.THB.monthly, 10313);
});

test("Ask8 paying the provider directly: the expected bill is in no answer, alone or beside other products", async () => {
  // US$52.12 = ฿1,746.02 a month, ฿20,952 a year; the month with it was ฿6,939
  const hidden = [52.12, 1746, 1746.02, 20952, 6939, 625];
  for (const items of [[item("ask8", { pack: 0 })], [item("ask8", { pack: 0 }), item("insight8")]])
    for (const text of await everyAnswer(items)) assert.deepEqual(found(text, hidden), []);
  const both = await ask([item("ask8", { pack: 0 }), item("insight8")]);
  assert.equal(both.THB.month.ai, 16080, "Insight8's AI only");
});

/* ---- The month split into cloud, AI and other ---- */

test("Ask8 AI Pack is in the AI group of the month: 5,193 cloud + 5,120 AI, nothing in other", async () => {
  const a = await ask([item("ask8", { pack: 1 }, { users: 20 })]);
  assert.deepEqual(a.THB.month, { cloud: 5193, ai: 5120, other: 0, total: 10313 });
  assert.deepEqual(a.USD.month, { cloud: 155, ai: 153, other: 0, total: 308 });
  // Beryl8 bills the pack, so the table of what the customer pays providers has no AI in it.
  assert.deepEqual(a.THB.hosting.total, { cloud: 5193, ai: 0, other: 0, total: 5193 });
});

test("Ask8 AI Pack beside Voice8: both are AI, 5,120 + 225,000 = 230,120", async () => {
  const { month } = (await ask([item("ask8", { pack: 1 }), item("voice8")])).THB;
  assert.deepEqual([month.ai, month.other], [230120, 0]);
});

test("Month groups that stay: Ask8 paying the provider directly has no AI, Pulse8 keeps its messages in other", async () => {
  const own = (await ask([item("ask8", { pack: 0 }, { users: 20 })])).THB;
  assert.deepEqual(own.month, { cloud: 5193, ai: 0, other: 0, total: 5193 });
  assert.equal(own.items[0].lines.find((l) => l.id === "ai")?.sell, null);
  assert.deepEqual((await ask([item("pulse8")])).THB.month, { cloud: 11243, ai: 0, other: 5315, total: 16558 });
});
