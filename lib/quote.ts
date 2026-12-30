import "server-only";
import type { Localized } from "./i18n";
import { L, PRODUCTS, billedUsers, encode, setupDaysOf, values, type CompareRow, type Cur, type Item, type Quote, type RowText, type SellGrid, type SellItem, type Staff } from "./estimate.ts";
import { decode, displayGrid, totals, type Grid, type Settings, type ShownItem, type Totals } from "./pricing.ts";

/* ------------------------------------------------------------------
   The calculator's server call: a share link in, sell figures out.
   Every field of the answer is named here one by one, so a new field in
   pricing.ts does not reach the browser by itself.
   ------------------------------------------------------------------ */

/** Largest request accepted, in bytes. 50 products with every input filled in are about 20 KB. */
export const MAX_BODY = 65536;

/** The share-link text of an estimate, as the page sends it. */
export const linkFor = (items: Item[], s: Settings) => encode({ v: 1, items, s, cur: "THB", vat: false });

const sellItem = (i: ShownItem): SellItem => ({
  uid: i.uid, unitPrice: i.unitPrice, license: i.license, setup: i.setup, ma: i.ma,
  lines: i.lines.map(({ id, sell, payer, kind }) => ({ id, sell, payer, kind })),
  monthlyBeryl8: i.monthlyBeryl8, monthlyDirect: i.monthlyDirect, years: i.years, year1: i.year1, total: i.total, perUser: i.perUser,
});
const sellGrid = (g: Grid): SellGrid => ({
  items: g.items.map(sellItem), years: g.years, foot: g.foot, year1: g.year1, tco: g.tco, monthly: g.monthly, hosting: g.hosting, month: g.month,
});

const gridFor = (t: Totals, s: Settings, cur: Cur) => displayGrid(t, { cur, rate: s.rate, vat: false }, s);

/** The item bought every other way for the usage it has now, rounded exactly as its card would show it. */
function compareRows(item: Item, s: Settings, cur: Cur): CompareRow[] | null {
  const p = PRODUCTS[item.pid];
  const choices = p.inputs.find((i) => i.compare)?.choices;
  if (!choices || !p.switchTo) return null;
  return choices.map((_, k) => {
    const other = { ...item, inputs: p.switchTo!(values(item), billedUsers(item), k) };
    const g = gridFor(totals([other], s), s, cur).items[0];
    return { monthly: g.monthlyBeryl8 + g.monthlyDirect, year1: g.year1, total: g.total, perUser: g.perUser?.monthly ?? null };
  });
}

/** What the staff view adds. Sent only by a server started with CALC_INTERNAL=1 (never production), see `answerQuote`. */
function staffView(t: Totals, s: Settings): Staff {
  const view = (cur: Cur) => {
    const g = gridFor(t, s, cur);
    const whole = (n: number) => (cur === "THB" ? "฿" : "$") + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
    const note = (rows: { sell: number | null; cost: number }[]): Localized => {
      const [sell, cost] = [rows.reduce((a, r) => a + (r.sell ?? 0), 0), rows.reduce((a, r) => a + r.cost, 0)];
      const margin = sell > 0 ? Math.round(((sell - cost) / sell) * 100) : 0;
      return L(`Cost ${whole(cost)} · Margin ${margin}%`, `ต้นทุน ${whole(cost)} · Margin ${margin}%`);
    };
    const { revenue, partnerShare, usageCost, net } = g.internal;
    return {
      rows: [
        { label: L("Billed by Beryl8", "รายได้ที่ Beryl8 เรียกเก็บ"), value: whole(revenue) },
        ...(s.viaPartner ? [{ label: L("Partner share", "ส่วนแบ่ง partner"), value: `−${whole(partnerShare)}` }] : []),
        { label: L("Cost of billed usage", "ต้นทุนค่าใช้งานที่เรียกเก็บ"), value: `−${whole(usageCost)}` },
        { label: L("Beryl8 net", "Beryl8 ได้สุทธิ"), value: whole(net), strong: true },
        ...(t.internal.usageCost > 0 ? [{ label: L("Usage gross margin", "Gross margin ค่าใช้งาน"), value: `${Math.round(t.internal.usageMargin * 100)}%` }] : []),
      ],
      // Only rows Beryl8 bills. "cloud" is the folded Google Cloud group.
      notes: g.items.map((i) => {
        const billed = i.lines.filter((l) => l.payer === "beryl8");
        return Object.fromEntries([...billed.map((l) => [l.id, note([l])]), ["cloud", note(billed.filter((l) => l.kind === "cloud"))]]);
      }),
    };
  };
  return {
    title: L("Internal view", "มุมมองภายใน"),
    hint: L("Shows Beryl8 cost, margin and partner share. Send customers the link from Copy customer link, not the address bar.",
      "แสดงต้นทุน margin และส่วนแบ่ง partner ของ Beryl8 ส่งลูกค้าด้วยปุ่มคัดลอกลิงก์สำหรับลูกค้า ห้ามคัดลอกจากแถบที่อยู่"),
    heading: L("Beryl8 over 5 years", "Beryl8 ตลอด 5 ปี"),
    fields: [
      { key: "viaPartner", label: L("Sold through a partner", "ขายผ่าน partner"), value: s.viaPartner },
      ...(s.viaPartner ? [{ key: "partner", label: L("Partner share of license and MA (%)", "ส่วนแบ่ง partner จาก license และ MA (%)"), value: s.partner, max: 100, step: 5 }] : []),
    ],
    THB: view("THB"),
    USD: view("USD"),
  };
}

export function quote(items: Item[], s: Settings, staff = false): Quote {
  const t = totals(items, s);
  const view = (cur: Cur) => ({ ...sellGrid(gridFor(t, s, cur)), compare: items.map((i) => compareRows(i, s, cur)) });
  return {
    items: t.items.map(({ item, cost }) => ({
      pid: item.pid, seats: billedUsers(item), setupDays: setupDaysOf(item),
      lines: cost.lines.map(({ id, label, detail, payer, kind, draft, estimate }): RowText => ({ id, label, detail, payer, kind, draft, estimate })),
    })),
    discount: s.discount,
    THB: view("THB"),
    USD: view("USD"),
    ...(staff && { staff: staffView(t, s) }),
  };
}

/** The body as text, or null once it is larger than `MAX_BODY` (a chunked body has no Content-Length to go by). */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let [text, size] = ["", 0];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Request body `{ e, internal? }`, `e` = share-link text. Checked and held to limits by `decode`, as a share link is. Estimates are
 *  never logged. `internal` only asks: the staff view also needs CALC_INTERNAL=1 on the server. */
export async function answerQuote(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const bad = () => Response.json({ error: "invalid_request" }, { status: 400, headers });
  let body: unknown;
  try {
    body = JSON.parse((await readBody(request)) ?? "");
  } catch {
    return bad();
  }
  if (!body || typeof body !== "object" || !("e" in body) || typeof body.e !== "string") return bad();
  const saved = decode(body.e);
  if (!saved) return bad();
  const staff = process.env.CALC_INTERNAL === "1" && "internal" in body && body.internal === true;
  return Response.json(quote(saved.items, saved.s, staff), { headers });
}
