// Every buying option of every product, as the calculator shows it: the cases behind lib/sell-snapshot.json.
// The snapshot was written from the browser-side calculator (commit 3826b3a); prices on screen must stay identical to it.
// Write it again only for an intended price change: node --import ./scripts/server-only-hook.mjs lib/sell-snapshot.write.ts
import { DEFAULT_SETTINGS, PRICING, displayGrid, newItem, totals, vatOf, type Grid, type Item, type ShownItem } from "./pricing.ts";

type CaseSettings = { rate: number; dayRate: number; discount: number; cud: boolean };
export type SellCase = { key: string; items: Item[]; s: CaseSettings };
export const CURS = ["THB", "USD"] as const;

const BASE: CaseSettings = { rate: DEFAULT_SETTINGS.rate, dayRate: DEFAULT_SETTINGS.dayRate, discount: 0, cud: false };

/** Every combination of the choices one product offers (ways to buy, package, region, call type, payer, plan, server size). */
function options(pid: string): Item[] {
  const p = PRICING[pid];
  let out: Item[] = [newItem(pid, "a")];
  for (const inp of p.inputs) {
    if (inp.choices) out = out.flatMap((it) => inp.choices!.map((_, k) => ({ ...it, inputs: { ...it.inputs, [inp.id]: k } })));
  }
  return p.sizes ? out.flatMap((it) => (["lean", "standard"] as const).map((size) => ({ ...it, size }))) : out;
}

const nameOf = (it: Item) =>
  [it.pid, ...PRICING[it.pid].inputs.filter((i) => i.choices).map((i) => `${i.id}${it.inputs[i.id]}`), ...(PRICING[it.pid].sizes ? [it.size] : [])].join("/");
/** Typed usage well above the defaults, with decimals, so size steps, minimums and rounding are all hit. */
const busy = (it: Item): Item => ({
  ...it,
  inputs: Object.fromEntries(PRICING[it.pid].inputs.map((i) => [i.id, i.choices ? it.inputs[i.id] : Math.min(i.max, i.id === "extra" ? 55.5 : i.def * 3.7)])),
});

export function sellCases(): SellCase[] {
  const cases: SellCase[] = [];
  const add = (key: string, items: Item[], s: Partial<CaseSettings> = {}) =>
    cases.push({ key, items: items.map((it, n) => ({ ...it, uid: `i${n}` })), s: { ...BASE, ...s } });
  const pids = Object.keys(PRICING);
  for (const pid of pids) {
    for (const it of options(pid)) {
      const k = nameOf(it);
      add(k, [it]);
      add(`${k} users5`, [{ ...it, users: 5 }], { cud: true });
      add(`${k} users137 busy`, [{ ...busy(it), users: 137 }]);
      add(`${k} users137 busy cud disc12.5 rate36.17`, [{ ...busy(it), users: 137 }], { cud: true, discount: 12.5, rate: 36.17, dayRate: 17250 });
      add(`${k} nosetup disc100`, [{ ...it, setup: false }], { discount: 100 });
    }
  }
  const all = pids.map((p) => newItem(p, p));
  add("mixed all", all);
  add("mixed all cud disc7 rate31.9", all.map(busy), { cud: true, discount: 7, rate: 31.9 });
  add("mixed all standard no setup", all.map((it) => ({ ...it, size: "standard" as const, setup: false })));
  add("mixed collab8+space8", [newItem("collab8", "a"), newItem("space8", "b")]);
  add("mixed meet8 three ways", [0, 1, 2].map((host) => ({ ...newItem("meet8", "m"), users: 60, inputs: { ...newItem("meet8", "m").inputs, host } })));
  for (const [n, pid] of pids.entries()) add(`mixed pair ${pid}`, [newItem(pid, "a"), { ...busy(newItem(pids[(n + 3) % pids.length], "b")), users: 48 }], { cud: n % 2 === 1 });
  return cases;
}

/** The sell side of one shown product, as a flat list of numbers. */
const itemNumbers = (i: ShownItem) => [
  i.unitPrice, i.license, i.setup, i.ma, i.monthlyBeryl8, i.monthlyDirect, i.year1, i.total, i.perUser?.monthly ?? null, i.perUser?.avgMonthly ?? null,
  ...i.years.flatMap((y) => [y.beryl8, y.direct]), ...i.lines.map((l) => l.sell),
];
/** The sell side of the whole estimate: totals, VAT on the totals, split by kind, hosting table, then each product. */
export const gridNumbers = (g: Pick<Grid, "monthly" | "year1" | "tco" | "foot" | "month" | "hosting" | "years"> & { items: ShownItem[] }) => [
  [g.monthly, g.year1, g.tco, vatOf(g.year1), vatOf(g.tco), g.foot.beryl8, g.foot.direct, g.foot.total, g.month.cloud, g.month.ai, g.month.other, g.month.total,
    ...[g.hosting.total, ...g.hosting.rows].flatMap((h) => [h.cloud, h.ai, h.other, h.total]), ...g.years.flatMap((y) => [y.beryl8, y.direct, y.total])],
  ...g.items.map(itemNumbers),
];

/** The comparison table: the same item bought every other way, for the same usage. */
export function compareNumbers(it: Item, s: CaseSettings, cur: "THB" | "USD") {
  const p = PRICING[it.pid];
  const inp = p.inputs.find((i) => i.compare);
  if (!inp?.choices || !p.switchTo) return undefined;
  const full = { ...DEFAULT_SETTINGS, ...s };
  return inp.choices.map((_, k) => {
    const inputs = p.switchTo!(it.inputs, Math.max(20, it.users), k);
    const v = displayGrid(totals([{ ...it, inputs }], full), { cur, rate: s.rate, vat: false }, full).items[0];
    return [v.monthlyBeryl8 + v.monthlyDirect, v.year1, v.total, v.perUser?.monthly ?? null];
  });
}

export function sellRow(c: SellCase) {
  const s = { ...DEFAULT_SETTINGS, ...c.s };
  const t = totals(c.items, s);
  return {
    key: c.key,
    ...Object.fromEntries(CURS.map((cur) => [cur, gridNumbers(displayGrid(t, { cur, rate: s.rate, vat: false }, s))])),
    compare: Object.fromEntries(CURS.map((cur) => [cur, c.items.map((it) => compareNumbers(it, c.s, cur) ?? null)])),
    // Row text (labels and formulas) once per default and busy case; the numbers above cover the rest.
    text: /cud|disc/.test(c.key) && !/12\.5/.test(c.key) ? undefined : t.items.map(({ cost }) => cost.lines.map((l) => [l.id, l.payer, l.kind, l.draft ? 1 : 0, l.estimate ? 1 : 0, l.label.en, l.label.th, l.detail?.en, l.detail?.th])),
  };
}

/** Prices in the product picker, before anything is added. */
export const pickerRow = (pid: string) => {
  const p = PRICING[pid];
  return [pid, p.license, p.perMinute ?? null, p.fromMonthly === undefined ? null : Number(p.fromMonthly.toPrecision(12)), p.licenseDraft, p.setupDays];
};
