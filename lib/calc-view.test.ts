import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateUrl, localView } from "./calc-view.ts";
import { DEFAULT_SETTINGS, decode, displayGrid, encode, newItem, totals, type Saved } from "./pricing.ts";

const PAGE = "https://example.com/th/calculator";
const raw = (hash: string) => atob(hash.replace(/^#/, "").replace(/-/g, "+").replace(/_/g, "/"));
const open = (hash: string): Saved => {
  const saved = decode(hash.replace(/^#/, ""));
  assert.ok(saved);
  return saved;
};
/** Everything a customer reads on the page: rows, prices and totals. */
const sellSide = ({ items, s, cur }: Saved) => {
  const g = displayGrid(totals(items, s), { cur, rate: s.rate, vat: false }, s);
  return {
    items: g.items.map((i) => ({ ...i, lines: i.lines.map((l) => ({ id: l.id, sell: l.sell })) })),
    monthly: g.monthly,
    year1: g.year1,
    foot: g.foot,
    hosting: g.hosting,
  };
};
const old: Saved = {
  v: 1,
  items: [{ ...newItem("insight8", "a"), users: 45 }, newItem("pulse8", "b"), { ...newItem("meet8", "c"), setup: false }],
  s: { ...DEFAULT_SETTINGS, discount: 5, viaPartner: true, partner: 30 },
  cur: "THB",
  vat: true,
};

test("local view needs both the server flag and the URL", () => {
  assert.equal(localView(false, "?internal=1"), false, "flag off");
  assert.equal(localView(true, "?internal=1"), true, "flag on");
  assert.equal(localView(true, ""), false, "flag on, not asked for");
  assert.equal(localView(true, "?internal=0"), false, "flag on, other value");
  assert.equal(localView(false, ""), false, "flag off, not asked for");
});

test("flag off: an old link opens with the same items and sell totals, and its new URL is a customer URL", () => {
  const href = `${PAGE}?internal=1&add=ask8&utm_source=x#${encode(old)}`;
  assert.match(raw(new URL(href).hash), /"partner":30,"viaPartner":true/, "the old link carries the settings");
  const before = open(new URL(href).hash);
  const url = estimateUrl(href, before, localView(false, new URL(href).search));
  assert.equal(url.search, "?utm_source=x");
  assert.doesNotMatch(raw(url.hash), /partner/i);
  const after = open(url.hash);
  assert.deepEqual(after.items, before.items);
  assert.deepEqual({ cur: after.cur, vat: after.vat, discount: after.s.discount }, { cur: "THB", vat: true, discount: 5 });
  assert.deepEqual(sellSide(after), sellSide(before));
});

test("flag off: an empty estimate also gets a clean URL", () => {
  assert.equal(estimateUrl(`${PAGE}?internal=1`, null, localView(false, "?internal=1")).toString(), PAGE);
});

test("flag on: the local view keeps its URL and settings", () => {
  const href = `${PAGE}?internal=1#${encode(old)}`;
  const url = estimateUrl(href, old, localView(true, new URL(href).search));
  assert.equal(url.search, "?internal=1");
  assert.equal(open(url.hash).s.partner, 30);
  assert.equal(open(url.hash).s.viaPartner, true);
});
