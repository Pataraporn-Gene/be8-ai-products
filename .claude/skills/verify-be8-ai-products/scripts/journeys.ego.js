// UI half of the verify skill. Run through ego-browser with BASE and OUT put in front of it:
//   { printf 'const BASE=%s, OUT=%s;\n' "'$BASE'" "'$OUT'"; cat scripts/journeys.ego.js; } | ego-browser nodejs
// Prints one PASS/FAIL line per journey x width and writes OUT/ui.json. Loopback only.
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE)) throw new Error("BASE must be http://127.0.0.1:<port>");
const fs = await import("node:fs/promises");
const task = await createTaskSpace(`verify-be8-ai-products ${BASE.split(":").pop()}`);
const page = task.page("p1");
const PAGES = ["meet8", "agent8", "voice8", "insight8", "space8", "pulse8", "collab8", "ask8", "data8", "signature8"];
const results = [];
const check = (list, ok, what) => ok || list.push(what);

const open = async (path) => {
  await page.goto("about:blank"); // a hash-only change would not load the page again
  await page.goto(BASE + path);
};
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
// Elements that stick out past the screen, and the document's own sideways scroll.
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const hydrated = (selector) =>
  page.waitForFunction((s) => { const el = document.querySelector(s); return !!el && Object.keys(el).some((k) => k.startsWith("__react")); }, selector, { timeout: 20000 });
const digits = (text) => Number((text ?? "").replace(/[^\d]/g, ""));

async function home(width, bad) {
  await open("/en");
  const cards = await page.evaluate(() => [...document.querySelectorAll("ul.grid a.sol")].map((a) => a.getAttribute("href")));
  check(bad, cards.length === 11, `home shows ${cards.length} cards, expected 11`);
  for (const p of PAGES) check(bad, cards.includes(`/en/${p}`), `no card for /en/${p}`);
  check(bad, cards.includes("https://connect8.np.promptserve.tech/home"), "no live Connect8 card");
  check(bad, (await overflow()) <= 0, "/en scrolls sideways");
  await shot(`home-en-${width}`);
  await hydrated('a[hreflang="th"]');
  await page.click('a[hreflang="th"]');
  await page.waitForURL("**/th", { timeout: 10000 });
  await page.waitForFunction(() => /[ก-๙]/.test(document.querySelector("h1")?.textContent ?? ""), undefined, { timeout: 10000 });
  await shot(`home-th-${width}`);
}

async function products(width, bad) {
  for (const lang of ["en", "th"])
    for (const p of PAGES) {
      await open(`/${lang}/${p}`);
      const seen = await page.evaluate(() => ({
        h1: document.querySelector("h1")?.innerText.trim() ?? "",
        prices: (document.body.innerText.match(/(฿|US\$|THB ?)\s?\d[\d,.]*/g) ?? []),
      }));
      check(bad, seen.h1.length > 0, `/${lang}/${p} has no h1`);
      // SHOW_PRICING is off: only the Voice8 plans are announced. Pulse8's sample chat order has shop prices of its own.
      const prices = seen.prices.filter((x) => !(p === "pulse8" && ["฿390", "฿650", "฿120"].includes(x)));
      if (p !== "voice8") check(bad, prices.length === 0, `/${lang}/${p} shows a price: ${prices.join(" ")}`);
      const over = await overflow();
      check(bad, over <= 0, `/${lang}/${p} scrolls sideways by ${over}px`);
      if (lang === "en") await shot(`page-${p}-${width}`);
    }
}

async function calculator(width, bad) {
  const figures = () => page.evaluate(() => ({
    monthly: document.querySelector(".calc-run-main strong")?.textContent,
    big: [...document.querySelectorAll(".calc-big dd:not(.calc-vatline)")].map((d) => d.textContent),
  }));
  const settled = () => page.waitForFunction(() => {
    const grid = document.querySelector(".calc-grid");
    return !!grid && !grid.hasAttribute("data-stale") && /\d/.test(document.querySelector(".calc-run-main strong")?.textContent ?? "");
  }, undefined, { timeout: 20000 });
  // What the server says for the link in the address bar: the screen must show the same numbers.
  const server = async () => {
    const e = await page.evaluate(() => location.hash.slice(1));
    const res = await page.fetch(`${BASE}/en/calculator/estimate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e }), timeout: 10000 });
    return typeof res.body === "string" ? JSON.parse(res.body) : res.body;
  };
  const same = async (step, cur, withVat) => {
    await settled();
    const [ui, api] = [await figures(), (await server())[cur]];
    const vat = (n) => (withVat ? n + Math.round(Number((n * 0.07).toPrecision(12))) : n);
    const got = [digits(ui.monthly), ...ui.big.map(digits)];
    const want = [api.monthly, vat(api.year1), vat(api.tco)];
    check(bad, got.join() === want.join(), `${step}: screen ${got.join("/")} != server ${want.join("/")}`);
    results.push({ note: `calculator-${width} ${step}: screen ${got.join("/")} server ${want.join("/")}` });
    return got;
  };
  await open("/en/calculator");
  await hydrated("button.calc-pick");
  await page.click('button.calc-pick[aria-label$=" ASK8"]');
  await page.click('button.calc-pick[aria-label$=" MEET8"]');
  const first = await same("add ASK8 + MEET8", "THB");
  check(bad, (await page.evaluate(() => document.querySelectorAll("article.calc-item").length)) === 2, "expected 2 items");

  const input = 'section.calc-items article.calc-item input:not([type="radio"]):not([type="checkbox"]) >> nth=0';
  const value = await page.evaluate(() => document.querySelector('article.calc-item input:not([type="radio"]):not([type="checkbox"])').value);
  await page.fill(input, String(digits(value) * 2 || 100));
  await page.press(input, "Tab");
  await page.waitForFunction((before) => document.querySelector(".calc-big dd")?.textContent.replace(/[^\d]/g, "") !== before, String(first[1]), { timeout: 20000 });
  const edited = await same("double first input", "THB");

  await page.click('.calc-seg button:text-is("USD")');
  await page.waitForFunction(() => document.querySelector(".calc-run-main strong")?.textContent.startsWith("$"), undefined, { timeout: 10000 });
  await same("USD", "USD");
  await page.click('.calc-seg button:text-is("THB")');
  await page.click('label.calc-check:has-text("VAT")');
  await page.waitForSelector(".calc-vatline", { timeout: 10000 });
  await same("VAT on", "THB", true);

  const link = await page.evaluate(() => location.pathname + location.hash);
  await open(link);
  await settled();
  const again = await same("reload the link", "THB", true);
  check(bad, again[0] === edited[0], `reload changed the monthly figure ${edited[0]} -> ${again[0]}`);
  check(bad, (await overflow()) <= 0, "calculator scrolls sideways");
  await page.evaluate(() => document.querySelector("#summary").scrollIntoView());
  await shot(`calculator-${width}`);

  await open("/en/calculator?internal=1");
  await hydrated("button.calc-pick");
  await page.click('button.calc-pick[aria-label$=" ASK8"]');
  await settled();
  const staff = await page.evaluate(() => !!document.querySelector(".calc-internal") || /margin|Beryl8 cost|partner share/i.test(document.body.innerText));
  check(bad, !staff, "?internal=1 opens the staff view in a normal build");
  await shot(`calculator-internal-${width}`);
}

for (const [width, height, mobile] of [[1440, 900, false], [375, 812, true]]) {
  await page.cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  for (const [name, run] of [["home", home], ["calculator", calculator], ["products", products]]) {
    const bad = [];
    try {
      await run(width, bad);
    } catch (e) {
      bad.push(`BLOCKED: ${String(e.message ?? e).slice(0, 300)}`);
      await shot(`blocked-${name}-${width}`).catch(() => {});
    }
    results.push({ journey: name, width, status: bad.length ? "FAIL" : "PASS", problems: bad });
    console.log(`${bad.length ? "FAIL" : "PASS"} ${name} ${width}${bad.length ? "\n  - " + bad.join("\n  - ") : ""}`);
  }
}
await fs.writeFile(`${OUT}/ui.json`, JSON.stringify(results, null, 1));
await task.finish({ keep: [] });
