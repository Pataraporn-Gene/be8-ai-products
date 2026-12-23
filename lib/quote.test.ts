// The calculator's server call: what it answers, what it refuses, and what it never says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as client from "./estimate.ts";
import { DEFAULT_SETTINGS, costItem, newItem } from "./pricing.ts";
import { MAX_BODY, answerQuote, linkFor } from "./quote.ts";
import { CURS, gridNumbers, sellCases } from "./sell-cases.ts";

const snapshot = JSON.parse(readFileSync(new URL("./sell-snapshot.json", import.meta.url), "utf8"));
const post = (body: BodyInit, init: RequestInit = {}) => answerQuote(new Request("http://localhost/en/calculator/estimate", { method: "POST", body, ...init }));
const ask = async (e: string, extra: object = {}): Promise<client.Quote> => {
  const res = await post(JSON.stringify({ e, ...extra }));
  assert.equal(res.status, 200);
  return res.json();
};
const withFlag = async (value: string | undefined, run: () => Promise<void>) => {
  const before = process.env.CALC_INTERNAL;
  if (value === undefined) delete process.env.CALC_INTERNAL;
  else process.env.CALC_INTERNAL = value;
  try {
    await run();
  } finally {
    if (before === undefined) delete process.env.CALC_INTERNAL;
    else process.env.CALC_INTERNAL = before;
  }
};
const keysOf = (x: unknown): string[] => (x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => [...(Array.isArray(x) ? [] : [k]), ...keysOf(v)]) : []);
const PRIVATE = /cost|margin|markup|partner|internal|staff|net$/i;

test("every snapshot case: the server answer has identical sell figures, comparison table and row text", async () => {
  const cases = sellCases();
  for (const [n, c] of cases.entries()) {
    const a = await ask(linkFor(c.items, { ...DEFAULT_SETTINGS, ...c.s }));
    const want = snapshot.cases[n];
    for (const cur of CURS) {
      assert.deepEqual(gridNumbers(a[cur]), want[cur], `${c.key} ${cur}`);
      assert.deepEqual(a[cur].compare.map((rows) => rows && rows.map((r) => [r.monthly, r.year1, r.total, r.perUser])), want.compare[cur], `${c.key} ${cur} compare`);
    }
    if (want.text)
      assert.deepEqual(JSON.parse(JSON.stringify(a.items.map((i) => i.lines.map((l) => [l.id, l.payer, l.kind, l.draft ? 1 : 0, l.estimate ? 1 : 0, l.label.en, l.label.th, l.detail?.en, l.detail?.th])))), want.text, c.key);
  }
});

test("flag off: no private key in any answer, also when the request asks for them", async () => {
  for (const flag of [undefined, "", "0", "true"])
    await withFlag(flag, async () => {
      for (const c of sellCases())
        for (const extra of [{}, { internal: true }, { internal: 1, CALC_INTERNAL: "1", staff: true }]) {
          const bad = keysOf(await ask(linkFor(c.items, { ...DEFAULT_SETTINGS, ...c.s, viaPartner: true, partner: 25 }), extra)).filter((k) => PRIVATE.test(k));
          assert.deepEqual(bad, [], `${c.key} ${JSON.stringify(extra)} CALC_INTERNAL=${flag}`);
        }
    });
});

test("flag on: the staff block comes only when asked for, and its numbers are right", async () => {
  await withFlag("1", async () => {
    // Meet8 subscription at defaults: billed 14,660 a month, 50% of it kept (see M5 in pricing.money.test.ts).
    const sub = { ...newItem("meet8", "a"), inputs: { ...newItem("meet8", "a").inputs, host: 2 } };
    const e = linkFor([sub, newItem("insight8", "b")], { ...DEFAULT_SETTINGS, viaPartner: true, partner: 30 });
    assert.equal((await ask(e)).staff, undefined);
    const { staff } = await ask(e, { internal: true });
    assert.ok(staff);
    assert.equal(staff.THB.notes[0].sub.en, "Cost ฿7,330 · Margin 50%");
    // Insight8 license ฿321,600 + 4 × MA ฿70,752 = ฿604,608; 30% = ฿181,382
    assert.equal(staff.THB.rows.find((r) => r.label.en === "Partner share")?.value, "−฿181,382");
    assert.deepEqual(staff.fields.map((f) => [f.key, f.value]), [["viaPartner", true], ["partner", 30]]);
  });
});

test("malformed or oversized request: 400, no crash", async () => {
  const good = linkFor([newItem("meet8", "a")], DEFAULT_SETTINGS);
  const b64 = (x: unknown) => btoa(JSON.stringify(x));
  const bad: [string, BodyInit][] = [
    ["empty", ""], ["not JSON", "{"], ["null", "null"], ["a number", "7"], ["an array", "[]"], ["no estimate", "{}"],
    ["estimate not text", JSON.stringify({ e: { v: 1 } })], ["junk link", JSON.stringify({ e: "not-base64!!" })],
    ["wrong version", JSON.stringify({ e: b64({ v: 2, i: [] }) })], ["items not a list", JSON.stringify({ e: b64({ v: 1, i: {} }) })],
    ["binary", new Uint8Array([0xff, 0xfe, 0x00])],
    ["too many bytes", JSON.stringify({ e: good, pad: "x".repeat(MAX_BODY) })],
  ];
  for (const [name, body] of bad) assert.equal((await post(body)).status, 400, name);
  // A body sent in pieces has no Content-Length: it is cut off at the limit too, without reading the rest.
  let pulled = 0;
  const endless = new ReadableStream({ pull: (c) => void (pulled++, c.enqueue(new Uint8Array(16384).fill(120))) });
  assert.equal((await post(endless, { duplex: "half" } as RequestInit)).status, 400);
  assert.ok(pulled * 16384 < MAX_BODY * 3, `read ${pulled} chunks`);
});

test("more products than an estimate can hold: the first 50 are priced, as in a share link", async () => {
  const many = btoa(JSON.stringify({ v: 1, i: Array.from({ length: client.MAX_ITEMS + 9 }, () => ["meet8", 20, {}, 1]) }));
  assert.equal((await ask(many)).items.length, client.MAX_ITEMS);
});

test("values out of range are held at the limits, as in a share link", async () => {
  const wild = btoa(JSON.stringify({ v: 1, i: [["meet8", -5, { hours: -100, asks: 1e99, host: 7 }, 1], ["nope", 1, {}, 1], ["__proto__", 1, {}, 1], ["pulse8", 1e99, { smsPrice: 5e-324, sms: 1e99 }, 1, "s"]], s: { rate: 0, dayRate: "x", discount: 900 } }));
  const a = await ask(wild);
  assert.deepEqual(a.items.map((i) => i.pid), ["meet8", "pulse8"]);
  assert.equal(a.discount, 100);
  assert.ok(!/null|NaN|Infinity/.test(JSON.stringify(a.THB.items.map((i) => i.total))));
});

/* Links copied from the calculator at 3826b3a: Meet8 through Beryl8 45 users, Ask8 30, Insight8 standard, Pulse8 without setup,
   ฿34.2, 8% discount, committed use, USD, VAT. The second is the same estimate from the staff view, with its extra settings. */
const OLD = "eyJ2IjoxLCJpIjpbWyJtZWV0OCIsNDUseyJob3N0IjoxLCJwa2ciOjEsImhvdXJzIjozMjAsImFza3MiOjMwLCJjb25jIjozMCwiZXh0cmEiOjB9LDEsImwiXSxbImFzazgiLDMwLHsiYXNrcyI6NDAsImdiIjoxMCwiZGF0YSI6MzAsImFjdGlvbiI6MTAsInBhY2siOjF9LDEsImwiXSxbImluc2lnaHQ4IiwyMCx7ImFza3MiOjgwLCJhaVEiOjAuM30sMSwicyJdLFsicHVsc2U4IiwyMCx7ImNvbnRhY3RzIjo1MDAwMCwiZW1haWwiOjEwMDAwMCwic21zIjoxMDAwMCwic21zUHJpY2UiOjAuMzIsImxpbmUiOjIwMDAwLCJsaW5lUGxhbiI6MX0sMCwibCJdXSwicyI6eyJyYXRlIjozNC4yLCJkYXlSYXRlIjoxNTAwMCwiZGlzY291bnQiOjgsImN1ZCI6dHJ1ZX0sImMiOiJVU0QiLCJ0IjoxfQ";
const OLD_STAFF = OLD.replace("ImN1ZCI6dHJ1ZX0sImMiOiJVU0QiLCJ0IjoxfQ", "ImN1ZCI6dHJ1ZSwicGFydG5lciI6MjUsInZpYVBhcnRuZXIiOnRydWV9LCJjIjoiVVNEIiwidCI6MX0");

test("old share links: same items and totals, and the customer link is written back unchanged", async () => {
  for (const link of [OLD, OLD_STAFF]) {
    const d = client.decode(link)!;
    assert.deepEqual(d.items.map((i) => [i.pid, i.users, i.setup, i.size]), [["meet8", 45, true, "lean"], ["ask8", 30, true, "lean"], ["insight8", 20, true, "standard"], ["pulse8", 20, false, "lean"]]);
    const { rate, dayRate, discount, cud } = d.s;
    assert.deepEqual([d.cur, d.vat, rate, dayRate, discount, cud], ["USD", true, 34.2, 15000, 8, true]);
    assert.equal(client.encode(d, { internal: false }), OLD);
    assert.equal(client.encode(d), link);
    const { USD } = await ask(link);
    assert.deepEqual([USD.monthly, USD.year1, USD.tco, client.vatOf(USD.tco)], [2508, 68593, 218609, 15303]);
    assert.deepEqual(USD.items.map((i) => [i.year1, i.total]), [[25472, 75596], [8912, 28964], [21933, 73337], [12276, 40712]]);
  }
});

test("the picker's lowest monthly Meet8 price is the 5-hour subscription's price per user", () => {
  const five = { ...newItem("meet8", "a"), inputs: { ...newItem("meet8", "a").inputs, host: 2, pkg: 2 } };
  assert.ok(Math.abs(costItem(five, DEFAULT_SETTINGS).monthlyBeryl8 / 20 - client.PRODUCTS.meet8.fromMonthly!) < 1e-9);
});

test("server modules stop a client import at build time, and the browser's pricing module imports none of them", () => {
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  for (const f of ["lib/pricing.ts", "lib/quote.ts", "app/[lang]/insight8/pricing-model.ts", "app/[lang]/meet8/content.ts"]) assert.match(src(f), /^import "server-only";$/m, f);
  assert.doesNotMatch(src("lib/estimate.ts"), /from "\.\/(pricing|quote)/);
});
