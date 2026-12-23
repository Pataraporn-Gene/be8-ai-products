/* Insight8 plan names, sell prices as the page receives them, and how they are written. Any visitor can read this file. */

export type PlanKey = "standard" | "premium";
export type PlanId = PlanKey | "customize";
export const PLAN_NAMES: Record<PlanId, string> = { standard: "Standard", premium: "Premium", customize: "Customize" };
export const PLAN_KEY = "i8-pricing-v1";

/** One plan: questions a month, price a year, price per extra question, average a month (THB). */
export type Priced = { q: number; year: number; extra: number; month: number };
/** Final prices, worked out on the server (`sellPrices` in pricing-model.ts). */
export type SellPrices = Money & { serverIncluded: boolean; setup: number; priced: Record<PlanKey, Priced> };
/** Currency to show and THB per US$. */
type Money = { cur: "THB" | "USD"; usd: number };

export function money(cfg: Money, n: number) {
  if (cfg.cur === "USD") {
    let u = n / cfg.usd;
    u = u >= 10000 ? Math.round(u / 100) * 100 : Math.round(u);
    return "$" + u.toLocaleString("en-US");
  }
  return "฿" + n.toLocaleString("en-US");
}
/* per-question prices are small, so USD keeps cents */
export const moneyQ = (cfg: Money, n: number) =>
  cfg.cur === "USD" ? "$" + (n / cfg.usd).toFixed(2) : "฿" + n.toLocaleString("en-US");
export const fmt = (n: number) => n.toLocaleString("en-US");

/** Replace {key} placeholders in a template string. */
export const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
