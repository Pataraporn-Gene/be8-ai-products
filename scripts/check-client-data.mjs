// Fails when anything that only the server should know is in what a browser can download.
// Usage: npm run build && node scripts/check-client-data.mjs
// Scans every JS file under .next/static, every prerendered page and RSC payload under .next/server/app, and sample answers of
// the calculator's server call. The numbers and row names to look for are read from the server modules, so they follow the tables.
import "./server-only-hook.mjs";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (f) => readFileSync(join(root, f), "utf8");
const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);

/* ---- what to look for ---- */

// Property names, assignments and accesses. `margin` alone is also CSS: only a bare number that is not 0 counts.
const NAMES = /(?<![\w$-])(?:cost|monthlyCost|usageCost|unitCost|usageMargin|partner|viaPartner|partnerShare|markup|HOST_MARKUP|MARGIN|fixedPerUser|thbQ)\\?["']?\s*:(?!:)|\.(?:monthlyCost|usageCost|usageMargin|partner|viaPartner|partnerShare|markup|fixedPerUser|thbQ)(?![\w$-])|(?<![\w$-])margin\\?["']?\s*:\s*(?!0(?![.\d]))(?:\d*\.)?\d+(?=\s*[,})])/g;
// Wording of the staff view.
const WORDS = /partner share|gross margin|cost of billed usage|Beryl8 net|Beryl8 cost|ส่วนแบ่ง partner|ต้นทุนค่าใช้งาน|ต้นทุน margin/gi;

/** Decimal numbers inside a top-level `const NAME = …;` of a source file. Throws when the constant is gone, so a rename cannot hide it. */
function numbersOf(file, name) {
  const block = read(file).match(new RegExp(`(?:^|\\n)(?:export )?const ${name}\\b[\\s\\S]*?;(?: *//[^\\n]*)?\\n`))?.[0];
  if (!block) throw new Error(`${file} has no const ${name}: update scripts/check-client-data.mjs`);
  const code = block.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/"[^"]*"/g, "");
  return code.match(/(?<![\w.])\d+(?:\.\d+)?/g) ?? [];
}
const tables = [
  ["lib/pricing.ts", ["ASK8", "MEET8_SIZES", "MEET8_ASK_COST", "MEET8_RUN", "MEET8_SUB", "SPACE8_GKE"]],
  ["app/[lang]/insight8/pricing-model.ts", ["ITEMS", "DEF"]],
  ["app/[lang]/meet8/content.ts", ["DEF", "PREMIUM_EXTRAS"]],
];
// Only numbers with three or more significant digits and a fraction: short ones (0.5, 20) are everywhere.
const values = new Set(tables.flatMap(([f, names]) => names.flatMap((n) => numbersOf(f, n))).filter((v) => v.includes(".") && v.replace(/^0\.0*|\./g, "").length >= 2 && v !== "0.003"));
// As a JS number: minifiers drop the leading zero. Not inside words, versions or SVG paths ("M3.74 4").
const VALUES = new RegExp(`(?<=[:=(,\\[*+?] ?)(?:${[...values].map((v) => v.replace(/^0/, "0?").replace(/\./g, "\\.")).join("|")})(?=[,})\\]*+;:])`, "g");

const { PRICING, DEFAULT_SETTINGS, costItem, newItem } = await import("../lib/pricing.ts");
const { sellCases } = await import("../lib/sell-cases.ts");
const cases = sellCases();
// Names of the monthly rows. They come with the server's answer; one inside a JS file means the table itself was bundled.
const rowNames = new Set(cases.flatMap((c) => c.items.flatMap((i) => costItem(i, { ...DEFAULT_SETTINGS, ...c.s }).lines.map((l) => l.label.en.replace(/^Google Cloud · /, "")))).filter((x) => x.includes("(")));

/* ---- build output ---- */

const walk = (dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name))) : []);
const js = walk(".next/static").filter((f) => /\.(js|map|json)$/.test(f));
const pages = walk(".next/server/app").filter((f) => /\.(html|rsc|meta|body|json)$/.test(f) && !/manifest/.test(f));
if (!js.length || !pages.length) throw new Error("No build found: run npm run build first");

const context = (s, m) => s.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, " ");
function scan(file, text, where, rows) {
  for (const re of [NAMES, WORDS, VALUES]) for (const m of text.matchAll(re)) fail(where, `"${m[0]}" in …${context(text, m)}…`);
  if (rows) for (const r of rowNames) if (text.includes(r)) fail(where, `row name "${r}"`);
}
for (const f of js) scan(f, read(f), f, true);
for (const f of pages) scan(f, read(f), f, false);

/* ---- sample server answers ---- */

const answers = await import("../lib/quote.ts").catch(() => null);
if (!answers) fail("server answer", "lib/quote.ts is missing: the page works prices out in the browser");
else {
  const ask = async (c, extra) => {
    const e = answers.linkFor(c.items, { ...DEFAULT_SETTINGS, ...c.s });
    return (await answers.answerQuote(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ e, ...extra }) }))).text();
  };
  const before = process.env.CALC_INTERNAL;
  delete process.env.CALC_INTERNAL;
  for (const c of cases)
    for (const extra of [{}, { internal: true }]) {
      const text = await ask(c, extra);
      scan("", text, `answer ${c.key} ${JSON.stringify(extra)}`, false);
      // A row that Beryl8 bills above what it pays: the amount it pays must not be in the answer, in either currency or per unit.
      // Except when the same estimate also has a row the customer pays at that amount (Meet8 on their own Google Cloud): that is a price.
      const s = { ...DEFAULT_SETTINGS, ...c.s };
      const rows = c.items.flatMap((i) => costItem(i, s, c.items.map((x) => x.pid)).lines);
      const both = (usd) => [usd, usd * s.rate].map(Math.round);
      const prices = new Set(rows.flatMap((l) => both(l.sell)));
      for (const l of rows) {
        if (Math.abs(l.cost - l.sell) < 0.005) continue;
        for (const v of both(l.cost)) if (v >= 1000 && !prices.has(v) && new RegExp(`(?<![\\d.])${v}(?![\\d.])`).test(text)) fail(`answer ${c.key}`, `amount ${v} of row ${l.id}`);
      }
    }
  // The same scan must find the staff figures when the server does send them, or it proves nothing.
  process.env.CALC_INTERNAL = "1";
  const found = problems.length;
  scan("", await ask({ items: [{ ...newItem("meet8", "a"), inputs: { ...newItem("meet8", "a").inputs, host: 1 } }], s: {} }, { internal: true }), "control", false);
  if (problems.length === found) fail("self-check", "the scan does not see the staff figures when CALC_INTERNAL=1");
  else problems.length = found;
  if (before === undefined) delete process.env.CALC_INTERNAL;
  else process.env.CALC_INTERNAL = before;
}

/* ---- result ---- */

const perPage = {};
for (const f of pages) {
  const page = f.replace(/^\.next\/server\/app\//, "").replace(/\.segments\/.*|\.(html|rsc|meta|body|json)$/g, "");
  perPage[page] = (perPage[page] ?? 0) + problems.filter((p) => p.startsWith(`${f}:`)).length;
}
console.log(`${js.length} client files, ${pages.length} page files, ${cases.length * 2} answers; ${values.size} numbers and ${rowNames.size} row names looked for (${Object.keys(PRICING).length} products)`);
for (const [p, n] of Object.entries(perPage).sort()) console.log(`  ${n ? "FOUND" : "clean"}  /${p}${n ? ` (${n})` : ""}`);
console.log(`  ${problems.some((p) => p.startsWith(".next/static")) ? "FOUND" : "clean"}  client JS`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.slice(0, 60).map((p) => `- ${p.slice(0, 260)}`).join("\n")}`);
  process.exit(1);
}
console.log("OK: nothing server-only reaches the browser");
