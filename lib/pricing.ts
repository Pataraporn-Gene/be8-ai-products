import "server-only";
import type { Localized } from "./i18n";
import {
  DEFAULT_RATE, L, LINE_OA, MEET8_HOST, MEET8_HOURS, PRODUCTS, SQL_SHARED_CORE_GIB, VOICE8_MIN_THB,
  billedUsers, choiceIndex, clamp, isMeet8Sub, isPriced, licenseOf, meet8Host, n, optionIndex, roundMoney, roundPrice, setupDaysOf, toDisplay, values,
  DEFAULT_SETTINGS as CUSTOMER_SETTINGS, decode as decodeLink,
  type Display, type Item, type Kind, type Payer, type Product, type RowText, type SellGrid, type SellItem, type Size,
  type Saved as Link, type Settings as LinkSettings,
} from "./estimate.ts";

export * from "./estimate.ts";

/* ------------------------------------------------------------------
   Pricing model for the estimate calculator.
   Rules agreed in "AI Pricing and Licensing" (2026-11-09):
   - Perpetual license per named user, minimum 20 users per customer.
   - MA 22% of the license per year, mandatory from year 2.
   - License excludes AI, cloud and implementation. Exceptions billed by
     Beryl8: Voice AI at ฿2.5 per minute and the Ask 8 AI Pack (draft, about
     ฿4 per credit at ฿33.5/US$).
   - Meet8 transcription + summary is priced at measured cost (US$0.53/h,
     replacing the US$2.5/h agreed on 2026-11-09, user decision 2026-11-11).
   - Meet8 is sold three ways: perpetual with the customer paying Google
     Cloud, perpetual with Google Cloud billed through Beryl8 at cost plus
     HOST_MARKUP, or a per-user subscription on Beryl8's shared multi-tenant
     cloud priced from measured cost at MEET8_SUB.margin (all draft).
   - Insight8 US$480 per named user (US$20 x 24 months).
   Every other number is a draft (`draft: true`) until finance confirms.
   Server only: the import above fails the build of any browser code
   that reaches this file. What the browser may know is in estimate.ts.
   All money here is USD; the page converts with the rate the user sets.
   ------------------------------------------------------------------ */

export const MA_RATE = 0.22;
export const YEARS = 5;
export const DEFAULT_PARTNER = 30;
/** Markup on Google Cloud and AI billed through Beryl8 (Meet8 perpetual). Draft until finance confirms. */
export const HOST_MARKUP = 0.2;

/** One monthly running cost. `sell` is what the customer pays, `cost` what it costs Beryl8 (same as sell when paid direct).
 *  `detail` shows how the amount was worked out, e.g. "20 users × 80 questions × US$0.30". */
export type Line = RowText & {
  sell: number; cost: number;
  /** Share taken off by a 1-year Google Cloud committed-use discount, when the customer buys one. */
  cud?: number;
  /** The rows behind one combined row. Each is rounded as if it were on screen, then added up. They stay on the server. */
  parts?: Line[];
  /** The customer's own provider bills this row and the page shows no amount: `sell` is 0, `cost` the expected bill, kept on the server. */
  ownBill?: boolean;
};

/** 1-year committed-use discounts: Cloud SQL 25%, Cloud Run about 17%. Only compute rows carry one.
 *  runInstance: Cloud Run services with instance-based billing (formerly "CPU always allocated") get 28% for a 1-year
 *  commitment, request-based billing 17% (docs.cloud.google.com/run/cud, read 2026-11-21). Only rows that are all
 *  instance-based Cloud Run in prod use it; mixed rows and every Meet8/Insight8 row keep `run`. */
export const CUD = { run: 0.17, runInstance: 0.28, sql: 0.25 } as const;

export type ProductPricing = Product & {
  /** `rate` = THB per US$ (Settings.rate), for rows priced in baht such as the LINE OA plan. `pids` = every product in the same
   *  estimate (this one included), for Collab8's agent runtime base, which Space8 carries when it is there. */
  lines: (v: Record<string, number>, users: number, size: Size, rate: number, pids: readonly string[]) => Line[];
};

const blocks = (n: number, size: number) => Math.max(1, Math.ceil(n / size));

/* Ask 8 per answered question, all draft. Cost is Sonnet 5.5 at a 60% cache hit, not yet measured from real usage. */
const ASK8 = {
  creditSell: 4 / DEFAULT_RATE, // ฿4 at the default rate
  infra: 0.003,
  ask: { credits: 1, cost: 0.0389 },
  data: { credits: 2, cost: 0.0792 },
  action: { credits: 4, cost: 0.1805 },
};

/** Voice8 AI per conversation minute, US$ (conversational-ai docs/cost.md). Sold at VOICE8_MIN_THB; this figure stays on the server. */
const VOICE8_AI_MIN = 0.0218;

/* Voice8 Pipeline, from the Voice8 cost calculator (prod config + load test 2026-10-20). */
const VOICE8 = {
  callsPerVoice: 4,
  voiceBuffer: 1, // one spare voice instance on top of concurrent ÷ 4
  // ~60 calls per Asterisk VM: load test on prod Asterisk B (e2-standard-2), conversational-ai
  // docs/superpowers/specs/2026-11-10-asterisk-unbuffered-design.md: 60 calls rtt p95 414–433 ms, 90 calls 0.93–1.2 s;
  // the Voice8 page also says about 60 calls per Asterisk server (was 80).
  callsPerAsterisk: 60,
  // Extra call-runtime + system pair per 80 concurrent calls: the threshold it shared with Asterisk before 2026-11-21.
  // Kept until the runtime has a load test of its own.
  callsPerRuntime: 80,
  voiceHour: 0.1728, // 2 vCPU / 2 GiB always-on
  runtimeHour: 0.0864, // 1 vCPU / 1 GiB always-on
  idleTail: 0.25, // instances stay ~15 min after the last call
  warmUp: 1 / 6, // outbound only: pre-warmed ~10 min before calling starts
  mbPerMin: 0.5, // MB (10^6 bytes) of call audio per minute: G.711 64 kbps = 0.48 MB payload
  /** Region list prices. Singapore = prod bill (docs/cost.md) with Asterisk on e2-standard-2; Jakarta = Cloud Billing Catalog 2026-11-09,
   *  except jkt.ops 12.5, an estimate with no itemised source.
   *  egressGiB = Premium internet egress per GiB (the SKU unit), first-TiB tier, Cloud Billing Catalog 2026-11-21: Singapore to APAC
   *  (excl. Korea, Indonesia) 0.12 (SKU 400E-0B94-6FB4); Jakarta 0.19 to APAC (13AA-71ED-4A85) and to Indonesia (8827-24AC-FFAC) alike (was 0.12).
   *  ponytail: one tier only; from 1 to 10 TiB a month (1 TiB is about 2.2M call minutes at 0.5 MB) Google charges 0.11 / 0.18 on that part, so the row runs slightly high there. */
  region: {
    sg: { asterisk: 131.5, qdrant: 117.5, valkey: 55.3, ops: 12, asteriskVm: 67.3, egressGiB: 0.12 },
    jkt: { asterisk: 143.5, qdrant: 128.7, valkey: 60.3, ops: 12.5, asteriskVm: 73.3, egressGiB: 0.19 },
  },
};

/** One Google Cloud service: label, US$ per month for one set of servers. */
type Svc = [en: string, th: string, usd: number, cud?: keyof typeof CUD];

/**
 * Google Cloud services as separate rows, `sets` copies of the stack (more users → more sets).
 * With `markup`, Beryl8 bills the rows at cost × (1 + markup); the text shows only the sell price.
 */
function gcp(svcs: Svc[], sets: number, draft: boolean, markup?: number): Line[] {
  const hosted = markup !== undefined;
  const k = hosted ? 1 + markup : 1;
  return svcs.map(([en, th, usd, family]) => {
    const m = n(roundPrice(usd * k)); // a monthly amount shows cents only: 73.78 × 1.2 = 88.536 → 88.54
    return {
      id: "gcp-" + en.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      label: L(`Google Cloud · ${en}`, `Google Cloud · ${th}`),
      payer: hosted ? ("beryl8" as const) : ("direct" as const),
      kind: "cloud" as const,
      sell: usd * k * sets,
      cost: usd * sets,
      draft: draft || hosted,
      cud: family ? CUD[family] : undefined,
      detail: L(sets > 1 ? `${sets} sets × US$${m} / month` : `US$${m} / month`, sets > 1 ? `${sets} ชุด × US$${m} ต่อเดือน` : `US$${m} ต่อเดือน`),
    };
  });
}

/** A row with no measured spec or price source yet: verdict UNSOURCEABLE, or a SPEC-QUESTION not fixed since, in the cost audit
 *  of 2026-11-21 (~/.claude/reports/be8-ai-products-bot-2026-11-21-other-products-cost-audit.md). The amount is unchanged and the
 *  row stays draft; the page labels it "Estimate (unverified)" / "ราคาประมาณการ". */
const unverified = (l: Line): Line => ({ ...l, estimate: true });

/** A usage-driven Google Cloud row with its formula. */
const gcpUsage = (id: string, en: string, th: string, usd: number, detail: Localized, family?: keyof typeof CUD): Line => ({
  id, label: L(`Google Cloud · ${en}`, `Google Cloud · ${th}`), payer: "direct", kind: "cloud", sell: usd, cost: usd, draft: true, detail,
  cud: family ? CUD[family] : undefined,
});

/* Meet8 Google Cloud, measured on production: sizes and fixed rows from the 2026-11-03 cost model
   (~/Desktop/meet8-concurrent-cost-2026-11-03.html, SIZES/COMMON_FIXED), checked against prod on
   2026-11-11 (Cloud SQL db-custom-2-7680, 2 × Redis BASIC 1 GB, e2-small runner). Hourly Cloud Run =
   (US$216 − US$97 floor and warm) / 805 recorded hours, Cloud Monitoring 4–10 Nov 2026. L/XL unmeasured.
   S/M sql, redis and vm re-priced 2026-11-18 from the Cloud Billing Catalog (asia-southeast1, on-demand, × 730 h):
   S and M specs = be8-brain lib/tenant/deploy-size.ts (S db-custom-1-3840 + 20 GB SSD, M db-custom-2-7680 + 50 GB SSD,
   both ZONAL) = prod be8-brain-pg-prod for M. Cloud SQL Zonal vCPU 0.0578/h (SKU DE86-B401-E60F), RAM 0.0098/GiB-h
   (EF83-F6A8-8EA7), SSD 0.238/GiB-mo (45B3-606F-EE91); backups (0.112/GiB-mo, 5C0F-D226-757F) are usage and not included.
   Redis: 2 × 1 GiB Basic M1 at 0.065/GiB-h (D7B2-9EA7-8B11) = 94.9. vm: prod atrium-runner-1 = e2-small (0.5 core ×
   0.02690931/h 7102-B9AA-2ACF + 2 GiB × 0.00360594/h E277-7DC2-2C7D) + 100 GB pd-balanced boot disk × 0.11 (16D2-FC49-A127).
   Decision 2026-11-18 (คุณเมิน): vm is priced as actually used (e2-small + 100 GB boot = 26.09, not a right-sized disk).
   Chat sessions run in the Cloud Run sandbox, and that cost stays in the Cloud Run rows (floor/warm/perHour), not in vm,
   so it is not counted twice.
   L/XL sql (decision 2026-11-18): L db-custom-4-15360, XL db-custom-8-30720, zonal SSD. Storage GB = maxRooms, the S→M
   pattern (S 20 GB / 20 rooms, M 50 GB / 50 rooms), so L 100 GB, XL 200 GB. Same SKUs as S/M (checked 2026-11-18):
   DE86-B401-E60F 0.0578/vCPU-h, EF83-F6A8-8EA7 0.0098/GiB-h, 45B3-606F-EE91 0.238/GiB-mo. L/XL redis and vm are still the
   2026-11-03 model estimates (no tier is defined for them), so L/XL rows stay draft. */
const MEET8_SIZES = [
  // sql 1 × 0.0578 × 730 + 3.75 × 0.0098 × 730 + 20 × 0.238 = 73.78 (was 85); vm 15.09 + 11.00 = 26.09 (was 20)
  { name: "S", maxRooms: 20, sql: 73.78, redis: 95, vm: 26.09 },
  // sql 2 × 0.0578 × 730 + 7.5 × 0.0098 × 730 + 50 × 0.238 = 149.94 (was 155); vm same e2-small runner = 26.09 (was 25)
  { name: "M", maxRooms: 50, sql: 149.94, redis: 95, vm: 26.09 },
  // sql 4 × 0.0578 × 730 + 15 × 0.0098 × 730 + 100 × 0.238 = 168.776 + 107.31 + 23.8 = 299.89 (was 320)
  { name: "L", maxRooms: 100, sql: 299.89, redis: 143, vm: 40 },
  // sql 8 × 0.0578 × 730 + 30 × 0.0098 × 730 + 200 × 0.238 = 337.552 + 214.62 + 47.6 = 599.77 (was 655)
  { name: "XL", maxRooms: 200, sql: 599.77, redis: 190, vm: 60 },
] as const;
/** Transcription + meeting AI per recorded hour, measured on prod 4–10 Nov 2026: STT 0.196 + AI 0.335 (list prices). */
const MEET8_STT_PER_HOUR = 0.53;
/** Meet8 chat answer, Gemini Flash at 2027 list price (US$0.048 a message, measured 2026-11-03; was US$0.012). */
const MEET8_ASK_COST = 0.048;
/* floor 61 is measured on prod with Cloud Run minScale 3, which is the correct prod value (decision 2026-11-18);
   be8-brain DEPLOY.md saying min 0 is stale. */
const MEET8_RUN = { floor: 61, warm: 18, roomsPerInstance: 4, perHour: 0.148, storagePerHour: 0.04 };
/* Meet8 subscription on Beryl8's shared multi-tenant cloud, from prod 4–10 Nov 2026 (× 30/7, 111 users active in 30 days):
   fixed US$3.74 per user = (servers US$311.03 + Cloud Run floor and warm US$97 + chat US$7.5) / 111, servers = size M
   rows (sql 149.94 + redis 95 + vm 26.09) + NAT/build/other 40; no Load Balancer or Cloud Armor, prod has none (gcloud
   2026-11-18: be8-brain is served by a Cloud Run domain mapping, no forwarding rule or security policy). Was US$4.10 =
   (351 = 155 + 95 + 25 + LB 20 + Armor 16 + 40 + 97 + 7.5) / 111. Decision 2026-11-18 (คุณเมิน): subscription keeps
   LB and Armor out, because it runs on Beryl8's own prod, which has neither. Per recorded hour
   US$0.72 = Cloud Run 0.148 + storage 0.04 + STT 0.196 (stt_usage_log) + AI 0.335 (ai_usage_log, catalog list prices).
   Priced as if the whole pool is used. */
const MEET8_SUB = { fixedPerUser: 3.74, perHour: 0.72, margin: 0.5 };

/** Meetings at the same time, and the server size that carries them. */
function meet8Size(users: number, conc: number) {
  const rooms = Math.max(1, Math.ceil(+((users * conc) / 100).toFixed(6)));
  return { rooms, size: MEET8_SIZES.find((x) => rooms <= x.maxRooms) ?? MEET8_SIZES[MEET8_SIZES.length - 1] };
}

/** Meet8's own Google Cloud project, sized by meetings at the same time. With `markup`, billed through Beryl8. */
function meet8Gcp(users: number, conc: number, hours: number, markup?: number): Line[] {
  const { rooms, size } = meet8Size(users, conc);
  const warm = Math.max(0, Math.ceil(rooms / MEET8_RUN.roomsPerInstance) - 1) * MEET8_RUN.warm;
  const draft = size.name === "L" || size.name === "XL";
  const k = 1 + (markup ?? 0);
  const perHour = (id: string, en: string, th: string, usd: number): Line => ({
    id, label: L(`Google Cloud · ${en}`, `Google Cloud · ${th}`), payer: markup === undefined ? "direct" : "beryl8", kind: "cloud",
    sell: hours * usd * k, cost: hours * usd, draft: true,
    detail: L(`${n(hours)} h × US$${n(usd * k)}`, `${n(hours)} ชม. × US$${n(usd * k)}`),
  });
  return [
    ...gcp([["Cloud Run (app and API)", "Cloud Run (แอปและ API)", MEET8_RUN.floor + warm, "run"]], 1, draft, markup),
    perHour("gcp-run-hours", "Cloud Run (per meeting hour)", "Cloud Run (ตามชั่วโมงประชุม)", MEET8_RUN.perHour),
    ...gcp([
      [`Cloud SQL (database, size ${size.name})`, `Cloud SQL (ฐานข้อมูล ขนาด ${size.name})`, size.sql, "sql"],
      ["Memorystore (2 × Redis)", "Memorystore (Redis 2 ตัว)", size.redis],
      ["Compute Engine (chat runner)", "Compute Engine (ตัวรันแชต)", size.vm],
      // Decision 2026-11-18 (คุณเมิน): perpetual keeps LB and Armor, recommended for enterprise production (WAF, custom
      // domain); Beryl8's own prod runs without them (Cloud Run domain mapping), so the subscription leaves them out.
      // Global forwarding rule minimum 0.025/h (DEE3-C42E-3E4D) = 18.25 + data; Armor policy 5 (4B13-E64F-4A2B) + rules
      // 1 each (A321-89BD-F5BC) + 0.75/M requests.
      ["Load Balancer", "Load Balancer", 20],
      ["Cloud Armor", "Cloud Armor", 16],
      ["NAT, build and other", "NAT, build และอื่นๆ", 40],
    ], 1, draft, markup),
    perHour("gcp-storage-hours", "Storage, egress and logs (per meeting hour)", "Storage, egress และ log (ตามชั่วโมงประชุม)", MEET8_RUN.storagePerHour),
  ];
}

/** Space8 GKE Autopilot agent runtime, US$ a month: cluster fee and the always-on runner + egress pods (sources at the row). */
const SPACE8_GKE = { clusterFee: 73, pods: 49.32 };

/** The always-on GKE Autopilot agent runtime row: Space8's, and Collab8's when sold without Space8 (decision 2026-11-21, final five
 *  item 4: the same base, cluster fee + runner/egress pods = US$122.32, sources at Space8's row). `inSpace8`: Space8 is in the same
 *  estimate and carries it, so this row is US$0 and says so. */
function gkeAgentsRow(inSpace8 = false): Line {
  return gcpUsage("gcp-gke-agents", "GKE Autopilot (agent runtime)", "GKE Autopilot (ระบบรัน agent)", inSpace8 ? 0 : roundPrice(SPACE8_GKE.clusterFee + SPACE8_GKE.pods),
    inSpace8
      ? L("included in Space8: one always-on runtime for both products", "รวมอยู่ใน Space8: ระบบที่เปิดตลอดชุดเดียวใช้ร่วมกันทั้งสอง product")
      : L(`cluster fee US$${SPACE8_GKE.clusterFee} + always-on runner and egress pods US$${SPACE8_GKE.pods} / month`,
        `ค่า cluster US$${SPACE8_GKE.clusterFee} + pod runner และ egress ที่เปิดตลอด US$${SPACE8_GKE.pods} ต่อเดือน`));
}
/** Cloud SQL disks are whole GB, so a typed size is rounded up and held at the 10 GiB minimum. */
const billedSqlGiB = (gib: number) => Math.max(SQL_SHARED_CORE_GIB.min, Math.ceil(gib));

/** Pulse8's LINE OA row: plan fee + extra messages in THB, divided by the user's rate (as the setup fee is) so the row shows the
 *  same baht at any rate while the US$ totals move with it. Messages are whole: a typed 35,000.5 bills one extra. */
function lineOaRow(messages: number, rate: number, plan: number): Line {
  const p = LINE_OA[choiceIndex(plan, LINE_OA.length)];
  const extra = Math.max(0, Math.ceil(messages) - p.included);
  const usd = (p.fee + extra * p.extra) / rate;
  const [fee, inc, x, per] = [`฿${n(p.fee)}`, n(p.included), n(extra), `฿${n(p.extra)}`];
  return {
    id: "line", label: L("LINE OA messages", "ค่าส่ง LINE OA"), payer: "direct", kind: "telco", sell: usd, cost: usd, draft: true,
    detail: L(`${p.name} plan ${fee} (${inc} messages included) + ${x} extra × ${per} · excl. 7% VAT`,
      `แพ็กเกจ ${p.name} ${fee} (รวม ${inc} ข้อความ) + ส่วนเกิน ${x} ข้อความ × ${per} · ไม่รวม VAT 7%`),
  };
}

/** credits × baht per credit in satang, half up, exact (decision 2026-11-21, final five item 1: credits × the full-precision price,
 *  half up to the satang; the page then shows whole baht half up). The price is taken in its shortest decimal form, the one the
 *  formula on screen prints (`String`), and multiplied in BigInt, so no digit is dropped before the rounding: `roundPrice` keeps
 *  only 12 significant digits (99,999,999 × ฿0.505001 = 50,500,099.494999 became ฿50,500,099.50 there instead of .49), and a
 *  12-decimal read would make 1,000 × ฿0.0124949999996 = ฿12.4949999996 ฿12.50. Inputs are clamped to 0 or more. */
function smsSatang(credits: number, thbPerCredit: number): number {
  const [mantissa, exp = "0"] = String(thbPerCredit).split("e");
  const [int, frac = ""] = mantissa.split(".");
  const scale = frac.length - Number(exp); // price = digits × 10^-scale
  const digits = BigInt(int + frac + "0".repeat(Math.max(0, -scale)));
  const den = BigInt("1" + "0".repeat(Math.max(0, scale)));
  return Number((BigInt(credits) * digits * BigInt(200) + den) / (den * BigInt(2))); // floor(credits × price × 100 + 1/2)
}

/** Pulse8's SMS row: credits × the baht price per credit, divided by the user's rate like the LINE row, before VAT.
 *  Credits are whole, as providers sell them: a typed 10,000.5 bills 10,001. The baht amount is rounded to the satang (0.01)
 *  first (`smsSatang`): a typed price with many decimals could otherwise land on a ...x.49995 amount that the US$ round trip and
 *  the page's 12-digit rounding turn into a different whole baht at different rates. */
function smsRow(credits: number, thbPerCredit: number, rate: number): Line {
  const c = Math.ceil(credits);
  const usd = smsSatang(c, thbPerCredit) / 100 / rate;
  return {
    id: "sms", label: L("SMS (your provider)", "ค่าส่ง SMS (ผู้ให้บริการของคุณ)"), payer: "direct", kind: "telco", sell: usd, cost: usd, draft: true,
    // The price as typed (String, not `n`, which rounds to 4 decimals): the formula on screen must multiply out to the row.
    detail: L(`${n(c)} credits × ฿${String(thbPerCredit)} · excl. 7% VAT`, `${n(c)} เครดิต × ฿${String(thbPerCredit)} · ไม่รวม VAT 7%`),
  };
}

/** The monthly rows of each product; the rest of the product (inputs, list price, notes) is PRODUCTS in estimate.ts. */
const LINES: Record<string, Pick<ProductPricing, "lines">> = {
  meet8: {
    lines: (v, users) => {
      if (isMeet8Sub(v)) {
        const pkgHours = MEET8_HOURS[choiceIndex(v.pkg, MEET8_HOURS.length)];
        const unitCost = MEET8_SUB.fixedPerUser + pkgHours * MEET8_SUB.perHour;
        const unitSell = unitCost / (1 - MEET8_SUB.margin);
        const hourSell = MEET8_SUB.perHour / (1 - MEET8_SUB.margin);
        const sub: Line = { id: "sub", label: L(`Meet8 subscription, ${pkgHours} hours per user`, `Meet8 แบบ subscription ${pkgHours} ชั่วโมงต่อคน`), payer: "beryl8", kind: "usage", draft: true,
          sell: users * unitSell, cost: users * unitCost,
          detail: L(`${n(users)} users × US$${n(unitSell)} / month · ${n(users * pkgHours)} hours shared`, `${n(users)} คน × US$${n(unitSell)} ต่อเดือน · รวม ${n(users * pkgHours)} ชั่วโมงทั้งบริษัท`) };
        if (!(v.extra > 0)) return [sub];
        return [sub, { id: "extra", label: L("Extra hours beyond the package", "ชั่วโมงที่ใช้เกินแพ็กเกจ"), payer: "beryl8", kind: "usage", draft: true,
          sell: v.extra * hourSell, cost: v.extra * MEET8_SUB.perHour,
          detail: L(`${n(v.extra)} h × US$${n(hourSell)}`, `${n(v.extra)} ชม. × US$${n(hourSell)}`) }];
      }
      const markup = meet8Host(v) === MEET8_HOST.viaBeryl8 ? HOST_MARKUP : undefined;
      const perAsk = MEET8_ASK_COST * (1 + (markup ?? 0)); // sell price per question
      const rows: Line[] = [
        { id: "stt", label: L("Transcription and summary (AI, at measured cost)", "ถอดเสียงและสรุป (AI ตามต้นทุนจริง)"), payer: markup === undefined ? "direct" : "beryl8", kind: "ai", draft: true,
          sell: v.hours * MEET8_STT_PER_HOUR * (1 + (markup ?? 0)), cost: v.hours * MEET8_STT_PER_HOUR,
          detail: L(`${n(v.hours)} h × US$${n(MEET8_STT_PER_HOUR * (1 + (markup ?? 0)))}`, `${n(v.hours)} ชม. × US$${n(MEET8_STT_PER_HOUR * (1 + (markup ?? 0)))}`) },
        { id: "ai", label: L("AI model for questions", "ค่าโมเดล AI สำหรับถาม-ตอบ"), payer: markup === undefined ? "direct" : "beryl8", kind: "ai", sell: users * v.asks * perAsk, cost: users * v.asks * MEET8_ASK_COST, draft: true,
          detail: L(`${n(users)} users × ${n(v.asks)} questions × US$${n(perAsk)}`, `${n(users)} คน × ${n(v.asks)} คำถาม × US$${n(perAsk)}`) },
        ...meet8Gcp(users, v.conc, v.hours, markup),
      ];
      if (markup === undefined) return rows;
      // Through Beryl8 the customer buys one service: one row with the usage it covers, and no amount or unit price of a part.
      const { name } = meet8Size(users, v.conc).size;
      return [{ id: "managed", label: L("Google Cloud and AI, managed by Beryl8", "Google Cloud และ AI รวมบริการดูแลโดย Beryl8"), payer: "beryl8", kind: "managed", draft: true,
        sell: 0, cost: 0, parts: rows, // `costItem` adds the parts up
        detail: L(`${n(users)} users · ${n(v.hours)} meeting hours · ${n(users * v.asks)} questions · size ${name}`,
          `${n(users)} คน · ${n(v.hours)} ชั่วโมงประชุม · ${n(users * v.asks)} คำถาม · ขนาด ${name}`) }];
    },
  },
  agent8: {
    // Every Agent8 row is UNSOURCEABLE (audit 2026-11-21): no prod on GCP to measure and the model is unknown; draft prices kept
    // until the real system is identified (decision 8).
    lines: (v, users) => [
      { id: "ai", label: L("AI model usage (your provider key)", "ค่าโมเดล AI (key ของคุณเอง)"), payer: "direct", kind: "ai", sell: (v.runs * v.tokens * v.price) / 1e6, cost: (v.runs * v.tokens * v.price) / 1e6, draft: true, estimate: true,
        detail: L(`${n(v.runs)} runs × ${n(v.tokens)} tokens × US$${n(v.price)} per 1M`, `${n(v.runs)} ครั้ง × ${n(v.tokens)} token × US$${n(v.price)} ต่อ 1 ล้าน`) },
      ...gcp([
        ["Cloud Run (gateway and agents)", "Cloud Run (เกตเวย์และ Agent)", 120, "run"],
        ["Cloud SQL (database and logs)", "Cloud SQL (ฐานข้อมูลและ log)", 110, "sql"],
        ["Memorystore (rate limits, cache)", "Memorystore (rate limit, cache)", 40],
        ["Load Balancer", "Load Balancer", 20],
        ["Storage, logging and other", "Storage, logging และอื่นๆ", 10],
      ], blocks(users, 500), true).map(unverified),
    ],
  },
  voice8: {
    lines: (v, _users, _size, rate) => {
      const V = VOICE8;
      const jkt = choiceIndex(v.region) === 1;
      const R = V.region[jkt ? "jkt" : "sg"];
      const daily = v.calls * v.callMin;
      const minutes = daily * v.days;
      // Billed hours per day are rounded up to the next half hour, as in the customer specs (5 h 25 min → 5.5 h).
      const halfUp = (h: number) => Math.ceil(Number((h * 2).toPrecision(12))) / 2;
      const dayHours = halfUp(v.hours + V.idleTail);
      const billedHours = dayHours * v.days;
      const voices = Math.max(1, Math.ceil(v.concurrent / V.callsPerVoice)) + V.voiceBuffer;
      // Inbound can ring at any hour, so one voice instance stays warm all month (min 1).
      // Outbound only dials in calling hours: min 0, every instance pre-warmed before calling starts.
      const outbound = optionIndex(v.direction, 3) === 1;
      const voiceExtra = outbound ? voices : voices - 1;
      const voiceDay = outbound ? halfUp(v.hours + V.warmUp + V.idleTail) : dayHours;
      const voiceHours = voiceDay * v.days;
      const asteriskExtra = Math.max(0, Math.ceil(v.concurrent / V.callsPerAsterisk) - 1);
      const runtimeExtra = Math.max(0, Math.ceil(v.concurrent / V.callsPerRuntime) - 1);
      const egressGiB = (minutes * V.mbPerMin * 1e6) / 2 ** 30; // MB → GiB, the unit Google bills egress in
      return [
        { id: "min", label: L("AI conversation minutes", "นาทีสนทนา AI"), payer: "beryl8", kind: "ai",
          // Whole baht first, then ÷ the user's rate: rounded only after the US$ round trip, ฿101,898,381.4995 gave another baht at some rates.
          sell: roundMoney(minutes * VOICE8_MIN_THB) / rate, cost: minutes * VOICE8_AI_MIN,
          detail: L(`${n(v.calls)} calls × ${n(v.callMin)} min × ${n(v.days)} days = ${n(minutes)} min × ฿${VOICE8_MIN_THB}`, `${n(v.calls)} สาย × ${n(v.callMin)} นาที × ${n(v.days)} วัน = ${n(minutes)} นาที × ฿${VOICE8_MIN_THB}`) },
        // Fixed stack: prod in docs/cost.md (~$640) with both Asterisk VMs on e2-standard-2; Cloud Run and LB cost the same in both regions.
        // CUD (gcloud run services describe, 2026-11-21): the 207.9 row mixes instance-based services (call-runtime, business,
        // system) with request-based ones (engine, studio), so it keeps 17%; voice, and the extra voice and runtime rows below,
        // are instance-based only (run.googleapis.com/cpu-throttling: false), so 28%.
        ...gcp([
          ["Cloud Run (call runtime, business, system, engine, studio)", "Cloud Run (call runtime, business, system, engine, studio)", 207.9, "run"],
          ...(outbound ? [] : [["Cloud Run (voice, 1 instance always on)", "Cloud Run (voice, 1 instance เปิดตลอด)", V.voiceHour * 730, "runInstance"] as Svc]),
          ["Compute Engine (Asterisk active/standby, e2-standard-2 × 2)", "Compute Engine (Asterisk active/standby, e2-standard-2 × 2)", R.asterisk],
          ["Compute Engine (Qdrant cluster, 3 VMs + internal LB)", "Compute Engine (Qdrant cluster, 3 VM + internal LB)", R.qdrant],
          ["Memorystore Valkey (HA)", "Memorystore Valkey (HA)", R.valkey],
          ["Load Balancer and Cloud Armor", "Load Balancer และ Cloud Armor", 50.3],
        ], 1, true),
        // Singapore ops 12 is itemised in docs/cost.md (NAT 4.7 + build 3.8 + registry 1.2 + storage 1.2 + secrets 1); Jakarta 12.5 has
        // no itemised source (audit 2026-11-21: UNSOURCEABLE), so only the Jakarta row is an estimate.
        ...gcp([["NAT, build, storage and other", "NAT, build, storage และอื่นๆ", R.ops]], 1, true).map((l) => (jkt ? unverified(l) : l)),
        gcpUsage("gcp-voice", outbound ? "Cloud Run (voice instances in calling hours)" : "Cloud Run (extra voice instances)", outbound ? "Cloud Run (voice instance ช่วงโทร)" : "Cloud Run (voice instance ที่เพิ่ม)", voiceExtra * V.voiceHour * voiceHours,
          outbound
            ? L(`${voiceExtra} × US$${V.voiceHour}/h × ${n(voiceDay)} h (10 min warm-up + ${n(v.hours)} h + 15 min, rounded up) × ${n(v.days)} days · ${V.callsPerVoice} calls per instance + ${V.voiceBuffer} spare · min 0 outside calling hours`, `${voiceExtra} × US$${V.voiceHour}/ชม. × ${n(voiceDay)} ชม. (warm-up 10 นาที + ${n(v.hours)} ชม. + 15 นาที ปัดขึ้น) × ${n(v.days)} วัน · ${V.callsPerVoice} สายต่อ instance + เผื่อ ${V.voiceBuffer} · min 0 นอกเวลาโทร`)
            : L(`${voiceExtra} × US$${V.voiceHour}/h × ${n(voiceDay)} h (${n(v.hours)} h + 15 min, rounded up) × ${n(v.days)} days · ${V.callsPerVoice} calls per instance + ${V.voiceBuffer} spare`, `${voiceExtra} × US$${V.voiceHour}/ชม. × ${n(voiceDay)} ชม. (${n(v.hours)} ชม. + 15 นาที ปัดขึ้น) × ${n(v.days)} วัน · ${V.callsPerVoice} สายต่อ instance + เผื่อ ${V.voiceBuffer}`), "runInstance"),
        ...(runtimeExtra > 0 ? [
          gcpUsage("gcp-runtime", "Cloud Run (extra call runtime and system)", "Cloud Run (call runtime และ system ที่เพิ่ม)", runtimeExtra * 2 * V.runtimeHour * billedHours,
            L(`${runtimeExtra} × 2 × US$${V.runtimeHour}/h × ${n(billedHours)} h`, `${runtimeExtra} × 2 × US$${V.runtimeHour}/ชม. × ${n(billedHours)} ชม.`), "runInstance"),
        ] : []),
        ...(asteriskExtra > 0 ? [
          gcpUsage("gcp-asterisk", "Compute Engine (extra Asterisk VMs)", "Compute Engine (Asterisk VM ที่เพิ่ม)", asteriskExtra * R.asteriskVm,
            L(`${asteriskExtra} × US$${R.asteriskVm} · ${V.callsPerAsterisk} calls per VM`, `${asteriskExtra} × US$${R.asteriskVm} · ${V.callsPerAsterisk} สายต่อ VM`)),
        ] : []),
        gcpUsage("gcp-egress", "Network egress (call audio)", "Network egress (เสียงออก internet)", egressGiB * R.egressGiB,
          L(`${n(minutes)} min × ${V.mbPerMin} MB ≈ ${n(roundPrice(egressGiB))} GiB × US$${R.egressGiB}/GiB`, `${n(minutes)} นาที × ${V.mbPerMin} MB ≈ ${n(roundPrice(egressGiB))} GiB × US$${R.egressGiB}/GiB`)),
      ];
    },
  },
  insight8: {
    lines: (v, users, size) => [
      { id: "ai", label: L("AI model for questions and dashboards", "ค่าโมเดล AI สำหรับคำถามและ dashboard"), payer: "direct", kind: "ai", sell: users * v.asks * v.aiQ, cost: users * v.asks * v.aiQ, draft: true,
        detail: L(`${n(users)} users × ${n(v.asks)} questions × US$${n(v.aiQ)}`, `${n(users)} คน × ${n(v.asks)} คำถาม × US$${n(v.aiQ)}`) },
      // Standard = the stack in app/[lang]/insight8/pricing-model.ts. Lean = the cost review of 2026-11-09:
      // Studio 1 vCPU / 1 GiB (−฿2,300), sandbox CPU only while answering (−฿3,000), Cloud SQL 1 vCPU / 3.75 GB (−฿2,400).
      ...gcp(
        size === "standard"
          ? [
              ["Cloud Run (Studio, 2 vCPU / 2 GiB)", "Cloud Run (Studio, 2 vCPU / 2 GiB)", 138.76, "run"],
              ["Cloud Run (gVisor sandbox, 2 vCPU / 4 GiB always on)", "Cloud Run (sandbox gVisor, 2 vCPU / 4 GiB เปิดค้าง)", 149.86, "run"],
              ["Cloud Run (agent tools)", "Cloud Run (tools ของ Agent)", 45.6, "run"],
              ["Cloud Run jobs (refresh, Pulse)", "Cloud Run jobs (refresh, Pulse)", 15.86],
              ["Cloud SQL (2 vCPU / 8 GB)", "Cloud SQL (2 vCPU / 8 GB)", 141.62, "sql"],
              ["Cloud SQL storage", "พื้นที่ Cloud SQL", 7.56],
              ["Networking", "Network", 16.22],
              ["Other", "อื่นๆ", 6.1],
            ]
          : [
              ["Cloud Run (Studio, 1 vCPU / 1 GiB)", "Cloud Run (Studio, 1 vCPU / 1 GiB)", 70.1, "run"],
              ["Cloud Run (gVisor sandbox, CPU only while answering)", "Cloud Run (sandbox gVisor, ใช้ CPU เฉพาะตอนตอบ)", 60.31, "run"],
              ["Cloud Run (agent tools)", "Cloud Run (tools ของ Agent)", 45.6, "run"],
              ["Cloud Run jobs (refresh, Pulse)", "Cloud Run jobs (refresh, Pulse)", 15.86],
              ["Cloud SQL (1 vCPU / 3.75 GB)", "Cloud SQL (1 vCPU / 3.75 GB)", 69.98, "sql"],
              ["Cloud SQL storage", "พื้นที่ Cloud SQL", 7.56],
              ["Networking", "Network", 16.22],
              ["Other", "อื่นๆ", 6.1],
            ],
        blocks(users, 200),
        size !== "standard",
      ),
    ],
  },
  connect8: {
    // Every Connect8 row is UNSOURCEABLE or an open SPEC-QUESTION (audit 2026-11-21): no repo or confirmed prod; the connect8 /
    // connect8-pg resources in be8-ai-research are not confirmed as its prod and are not used (decision 8).
    lines: (v, users) => [
      { id: "ai", label: L("AI steps", "ขั้นตอน AI"), payer: "direct", kind: "ai", sell: v.runs * (v.aiShare / 100) * 0.004, cost: v.runs * (v.aiShare / 100) * 0.004, draft: true, estimate: true,
        detail: L(`${n(v.runs)} runs × ${n(v.aiShare)}% × US$0.004`, `${n(v.runs)} ครั้ง × ${n(v.aiShare)}% × US$0.004`) },
      ...gcp([
        ["Cloud Run (workflow engine)", "Cloud Run (ตัวรัน workflow)", 90, "run"],
        ["Cloud SQL (database)", "Cloud SQL (ฐานข้อมูล)", 70, "sql"],
        ["Pub/Sub and Cloud Tasks", "Pub/Sub และ Cloud Tasks", 26],
        ["Storage, logging and other", "Storage, logging และอื่นๆ", 14],
      ], blocks(v.runs, 500000), true).map(unverified),
      unverified(gcpUsage("gcp-users", "Cloud Run (per user)", "Cloud Run (ตามจำนวนผู้ใช้)", users * 0.2, L(`${n(users)} users × US$0.20`, `${n(users)} คน × US$0.20`))),
    ],
  },
  space8: {
    lines: () => [
      // Space8 prod, gcloud/kubectl 2026-11-21 (Space8 docs/architecture.md): no Cloud Run. Cloud Billing Catalog asia-southeast1,
      // on-demand, × 730 h, prices checked 2026-11-21.
      // VM (web, realtime/Colyseus, LiveKit and its egress, redis on docker compose; was "Cloud Run (app and realtime)" 60):
      // e2-standard-2 = 2 cores × 0.02690931 (7102-B9AA-2ACF) × 730 + 8 GiB × 0.00360594 (E277-7DC2-2C7D) × 730 = 39.2876 + 21.0587,
      // + 20 GB pd-standard boot × 0.044/GiB-mo (0572-568A-4FC4) = 0.88, + in-use static external IP 0.005/h (C054-7F72-A02E) × 730
      // = 3.65 → 64.88. Space8's doc lists 69.26 for the VM; the 4.38 more is not itemised there, so it is not used.
      // Cloud SQL re-priced 2026-11-21 (db-custom-1-3840 zonal + 20 GB SSD): 1 × 0.0578 (DE86-B401-E60F) × 730 + 3.75 GiB × 0.0098
      // (EF83-F6A8-8EA7) × 730 + 20 GiB × 0.238/GiB-mo (45B3-606F-EE91) = 42.194 + 26.8275 + 4.76 = 73.78 (was 50); backups are usage, not included.
      ...gcp([
        ["Compute Engine (VM: app, realtime and LiveKit)", "Compute Engine (VM: แอป, realtime และ LiveKit)", 64.88],
        ["Cloud SQL (database)", "Cloud SQL (ฐานข้อมูล)", 73.78, "sql"],
      ], 1, true),
      // GKE Autopilot space8-agents (agent runtime from Collab8), pod-based billing at the pods' requests, sidecars counted as in
      // Space8's doc: runner 550 mCPU (500 + cloud-sql-proxy 50), 1.0625 GiB, 4.25 GiB ephemeral; egress 500 mCPU (caddy 450 +
      // vertex-token 50), 0.5 GiB, 2 GiB ephemeral. Pods = (1,050 mCPU × 0.0000549 (589B-F840-EC19) + 1.5625 GiB × 0.0060729
      // (6500-7637-6ACA) + 6.25 GiB × 0.0000676 (3577-D694-91BC)) per hour × 730 = 42.0809 + 6.9269 + 0.3084 = 49.32 (runner 26.96,
      // egress 22.35, as in the doc). Cluster fee 0.10/h (F52D-A61F-C7D1) × 730 = 73. Agent session pods run only while a session
      // does and are not here. GKE free tier: US$74.40 a month per billing account, about one free Autopilot or zonal cluster
      // (cloud.google.com/kubernetes-engine/pricing, read 2026-11-21); Space8's doc says another cluster on its billing account
      // already uses it. Not subtracted: a customer's own billing account may or may not have it free.
      // Counted once with Collab8: this row is the always-on runtime only; Collab8's gcp-sandbox row prices the per-session pods,
      // and Collab8's own base row is US$0 while a Space8 is in the estimate.
      gkeAgentsRow(),
      // Cloud NAT, Cloud Storage, Artifact Registry and Secret Manager: ~3 a month at small volumes (Space8 docs/architecture.md
      // cost table, list prices 2026-11-09); was "Storage, logging and other" 40 with no source. The GKE row above holds the rest.
      ...gcp([["Cloud NAT, storage and other", "Cloud NAT, storage และอื่นๆ", 3]], 1, true),
    ],
  },
  pulse8: {
    lines: (v, _users, _size, rate) => [
      { id: "email", label: L("Email sending (your provider)", "ค่าส่งอีเมล (ผู้ให้บริการของคุณ)"), payer: "direct", kind: "telco", sell: v.email * 0.0001, cost: v.email * 0.0001, draft: true,
        detail: L(`${n(v.email)} emails × US$0.0001`, `${n(v.email)} ฉบับ × US$0.0001`) },
      smsRow(v.sms, v.smsPrice, rate),
      lineOaRow(v.line, rate, v.linePlan),
      // Cloud SQL and Memorystore re-priced 2026-11-21 from the Cloud Billing Catalog (asia-southeast1, on-demand, × 730 h)
      // for the Pulse8 prod stack (gcloud 2026-11-21: Cloud SQL db-g1-small zonal + 10 GB SSD, Redis Basic 1 GB):
      // sql 0.049/h (FB2B-BC59-824D) × 730 + 10 GiB × 0.238/GiB-mo (45B3-606F-EE91) = 35.77 + 2.38 = 38.15 (was 110), backups
      // (0.112/GiB-mo, 5C0F-D226-757F) are usage and not included; redis 1 GiB × 0.065/h (D7B2-9EA7-8B11) × 730 = 47.45 (was 40).
      // No Cloud SQL committed-use discount: shared-core tiers (db-g1-small) are not eligible
      // (docs.cloud.google.com/sql/docs/postgres/cud, read 2026-11-21).
      // Cloud Run 120 (audit: worker pool 39.35 + unmeasured web/public requests) and storage/logging 30 (LB minimum 18.25 + unmeasured
      // usage) are UNSOURCEABLE; SQL and Redis above are sourced.
      ...gcp([["Cloud Run (app and sending)", "Cloud Run (แอปและระบบส่ง)", 120, "run"]], 1, true).map(unverified),
      ...gcp([
        ["Cloud SQL (database)", "Cloud SQL (ฐานข้อมูล)", 38.15],
        ["Memorystore (queues)", "Memorystore (คิว)", 47.45],
      ], 1, true),
      ...gcp([["Storage, logging and other", "Storage, logging และอื่นๆ", 30]], 1, true).map(unverified),
      // UNSOURCEABLE: no evidence that the Cloud SQL tier or disk grows with contacts (prod is still db-g1-small, 10 GB).
      unverified(gcpUsage("gcp-contacts", "Cloud SQL (per 100,000 contacts)", "Cloud SQL (ทุก 100,000 รายชื่อ)", blocks(v.contacts, 100000) * 100,
        L(`${blocks(v.contacts, 100000)} × US$100`, `${blocks(v.contacts, 100000)} × US$100`))),
    ],
  },
  collab8: {
    // Every Collab8 row is UNSOURCEABLE or an open SPEC-QUESTION (audit 2026-11-21): no Collab8 prod to measure; kept as a labelled
    // draft (decision 6).
    // Agent runtime (Space8 docs/architecture.md): the always-on part is the cluster fee + runner and egress pods, priced as Space8's
    // gcp-gke-agents; gcp-sandbox here is the per-session pods only. Decision 2026-11-21 (final five, item 4): Collab8 sold without
    // Space8 carries that same base itself, one per Collab8 item ("one set of servers per product"); with any Space8 item in the
    // estimate, Space8 carries it and Collab8's row is US$0, so the base is never counted twice.
    // Cloud SQL (item 3): sold with Space8, both products keep a Cloud SQL row for now (not under-quoted) until the team confirms
    // a shared database (see the note).
    lines: (v, users, _size, _rate, pids) => {
      const inSpace8 = pids.includes("space8");
      return [
        { id: "ai", label: L("AI model for agent sessions", "ค่าโมเดล AI สำหรับ session ของ Agent"), payer: "direct", kind: "ai", sell: users * v.sessions * 0.15, cost: users * v.sessions * 0.15, draft: true, estimate: true,
          detail: L(`${n(users)} users × ${n(v.sessions)} sessions × US$0.15`, `${n(users)} คน × ${n(v.sessions)} session × US$0.15`) },
        ...gcp([
          ["Cloud Run (chat and API)", "Cloud Run (แชตและ API)", 130, "run"],
          ["Cloud SQL (database)", "Cloud SQL (ฐานข้อมูล)", 110, "sql"],
          ["Memorystore (realtime)", "Memorystore (realtime)", 40],
          ["Cloud Storage (files)", "Cloud Storage (ไฟล์)", 30],
          ["Logging and other", "Logging และอื่นๆ", 40],
        ], 1, true).map(unverified),
        unverified(gkeAgentsRow(inSpace8)),
        // GKE Autopilot, not Cloud Run: each session's workspace is a gVisor pod on the agent cluster (Space8 docs/architecture.md;
        // Collab8 docs/DEPLOY.md). Label fixed 2026-11-21; the amount is unchanged.
        unverified(gcpUsage("gcp-sandbox", "GKE Autopilot (agent workspaces)", "GKE Autopilot (พื้นที่ทำงานของ Agent)", users * v.sessions * 0.02,
          inSpace8
            ? L(`${n(users)} users × ${n(v.sessions)} sessions × US$0.02 · per-session pods; the always-on runtime is in Space8`,
              `${n(users)} คน × ${n(v.sessions)} session × US$0.02 · pod ต่อ session ส่วนระบบที่เปิดตลอดอยู่ใน Space8`)
            : L(`${n(users)} users × ${n(v.sessions)} sessions × US$0.02 · per-session pods; the always-on runtime is in the agent runtime row`,
              `${n(users)} คน × ${n(v.sessions)} session × US$0.02 · pod ต่อ session ส่วนระบบที่เปิดตลอดอยู่ในแถวระบบรัน agent`))),
      ];
    },
  },
  ask8: {
    lines: (v, users) => {
      const data = Math.min(v.data, 100 - v.action);
      const ask = Math.max(0, 100 - data - v.action); // float noise can land just below zero
      const mix = `${n(ask)}/${n(data)}/${n(v.action)}%`;
      const perQuestion = (k: "credits" | "cost") => (ask * ASK8.ask[k] + data * ASK8.data[k] + v.action * ASK8.action[k]) / 100;
      const questions = users * v.asks;
      const model = questions * perQuestion("cost");
      // Every Ask8 row is UNSOURCEABLE or an open SPEC-QUESTION (audit 2026-11-21): the cost per question has no token mix behind it
      // ("estimate until measured") and there is no Ask8 prod; prices kept as drafts (decision 7).
      // AI Pack only (decision 2026-11-21, final five item 2): the row keeps its label and "Estimate" badge and says the credits are
      // the expected number; the shared notes and the pay-your-provider row do not mention credits.
      const ai: Line = choiceIndex(v.pack) === 1
        ? { id: "ai", label: L("AI Pack (≈฿4 per credit at ฿33.5/US$)", "AI Pack (≈฿4 ต่อ credit ที่ ฿33.5/US$)"), payer: "beryl8", kind: "usage", draft: true, estimate: true,
            sell: questions * perQuestion("credits") * ASK8.creditSell, cost: model + questions * ASK8.infra,
            detail: L(`${n(users)} users × ${n(v.asks)} questions × ${n(perQuestion("credits"))} credits · answers/data/actions ${mix} · Estimated from the expected number of credits`,
              `${n(users)} คน × ${n(v.asks)} คำถาม × ${n(perQuestion("credits"))} credit · ถามตอบ/ดึงข้อมูล/สั่งงาน ${mix} · ประมาณจากจำนวนเครดิตที่คาดว่าจะใช้`) }
        : { id: "ai", label: L("AI model for answers (your provider)", "ค่าโมเดล AI สำหรับคำตอบ (ผู้ให้บริการของคุณ)"), payer: "direct", kind: "ai", ownBill: true,
            sell: 0, cost: model,
            detail: L(`${n(users)} users × ${n(v.asks)} questions · answers/data/actions ${mix}`, `${n(users)} คน × ${n(v.asks)} คำถาม · ถามตอบ/ดึงข้อมูล/สั่งงาน ${mix}`) };
      return [
        ai,
        ...gcp([
          ["Cloud Run (widget and API)", "Cloud Run (widget และ API)", 60, "run"],
          ["Cloud SQL with pgvector", "Cloud SQL พร้อม pgvector", 70, "sql"],
          ["Logging and other", "Logging และอื่นๆ", 20],
        ], 1, true).map(unverified),
        unverified(gcpUsage("gcp-docs", "Storage and search index", "Storage และดัชนีค้นหา", v.gb * 0.5, L(`${n(v.gb)} GB × US$0.50`, `${n(v.gb)} GB × US$0.50`))),
      ];
    },
  },
  data8: {
    lines: (v) => [
      // Cloud Run and Cloud SQL re-priced 2026-11-21 from the Cloud Billing Catalog (asia-southeast1, on-demand, × 730 h) for the
      // Data8 prod stack (gcloud 2026-11-21, Data8 infra main.tf): Cloud Run 1 vCPU / 1 GiB, min = max 1, CPU always allocated
      // (instance-based) = 2,628,000 s × (2.16e-05 CPU 4D3C-D63E-1DF1 + 2.4e-06 GiB 7550-6D11-4653) = 56.7648 + 6.3072 = 63.072
      // → 63.07 (was 60); Cloud SQL db-g1-small zonal = 0.049/h (FB2B-BC59-824D) × 730 = 35.77, its SSD storage a separate row:
      // provisioned GiB × 0.238/GiB-mo (45B3-606F-EE91), prod 10 GiB (auto-resize on) = 2.38, so the two rows are the earlier
      // 38.15 at defaults. Backups and PITR logs are usage and not included. No Cloud SQL committed-use discount: shared-core
      // tiers (db-g1-small) and storage are not eligible (docs.cloud.google.com/sql/docs/postgres/cud, read 2026-11-21).
      ...gcp([
        ["Cloud Run (app and pipelines)", "Cloud Run (แอปและ pipeline)", 63.07, "runInstance"], // instance-based only: 28% CUD
        ["Cloud SQL (database server)", "Cloud SQL (เครื่องฐานข้อมูล)", 35.77],
      ], 1, true),
      gcpUsage("gcp-sql-storage", "Cloud SQL storage (SSD)", "พื้นที่ Cloud SQL (SSD)", billedSqlGiB(v.sqlGiB) * 0.238,
        L(`${n(billedSqlGiB(v.sqlGiB))} GiB × US$0.238 per GiB-month · growth per profile not measured`,
          `${n(billedSqlGiB(v.sqlGiB))} GiB × US$0.238 ต่อ GiB ต่อเดือน · ยังไม่ได้วัดการโตต่อโปรไฟล์`)),
      // Logging and other: the earlier estimate, unchanged; no usage was measured for it in the 2026-11-21 audit (UNSOURCEABLE).
      ...gcp([["Logging and other", "Logging และอื่นๆ", 50]], 1, true).map(unverified),
    ],
  },
};

export const PRICING: Record<string, ProductPricing> = Object.fromEntries(Object.entries(PRODUCTS).map(([id, p]) => [id, { ...p, ...LINES[id] }]));

/* ---------------------------- estimate ---------------------------- */

/** The customer's settings plus the partner ones, which only the server's staff view uses. */
export type Settings = LinkSettings & { partner: number; viaPartner: boolean };
export type Saved = Omit<Link, "s"> & { s: Settings };

export const DEFAULT_SETTINGS: Settings = { ...CUSTOMER_SETTINGS, partner: DEFAULT_PARTNER, viaPartner: false };

/** A share link with its partner settings checked too; null when malformed. */
export function decode(hash: string): Saved | null {
  const d = decodeLink(hash);
  return d && { ...d, s: { ...d.s, partner: clamp(d.s.partner, 0, 100, DEFAULT_PARTNER), viaPartner: d.s.viaPartner === true } };
}

export type ItemCost = {
  license: number; // one-time, after discount
  listLicense: number; // before discount
  ma: number; // per year from year 2
  setup: number; // one-time
  lines: Line[]; // monthly
  monthlyBeryl8: number;
  monthlyDirect: number;
  monthlyCost: number; // Beryl8's own cost of the usage it bills
  years: { beryl8: number; direct: number }[];
};

/** All money in USD. `pids`: the products in the same estimate (`totals` passes them); on its own an item is priced as sold alone. */
export function costItem(item: Item, s: Settings, pids: readonly string[] = [item.pid]): ItemCost {
  const p = PRICING[item.pid];
  const users = billedUsers(item);
  const listLicense = (licenseOf(item) ?? 0) * users;
  const license = listLicense * (1 - clamp(s.discount, 0, 100, 0) / 100);
  const ma = license * MA_RATE;
  const setup = item.setup && !p.noSetup?.(values(item)) ? (setupDaysOf(item) * s.dayRate) / s.rate : 0;
  const priced = (l: Line): Line => {
    if (l.parts) {
      const parts = l.parts.map(priced);
      return { ...l, parts, sell: parts.reduce((a, x) => a + x.sell, 0), cost: parts.reduce((a, x) => a + x.cost, 0) };
    }
    const k = s.cud && l.cud ? 1 - l.cud : 1;
    const detail = k !== 1 && l.detail ? L(`${l.detail.en} − ${Math.round(l.cud! * 100)}% committed use`, `${l.detail.th} − ส่วนลดผูกสัญญา ${Math.round(l.cud! * 100)}%`) : l.detail;
    return { ...l, detail, sell: Math.max(0, l.sell * k), cost: Math.max(0, l.cost * k) };
  };
  const lines = p.lines(values(item), users, item.size === "standard" ? "standard" : "lean", s.rate, pids).map(priced);
  const sum = (payer: Payer, k: "sell" | "cost") => lines.reduce((a, l) => a + (l.payer === payer ? l[k] : 0), 0);
  const monthlyBeryl8 = sum("beryl8", "sell");
  const monthlyDirect = sum("direct", "sell");
  const years = Array.from({ length: YEARS }, (_, y) => ({
    beryl8: (y === 0 ? license + setup : ma) + monthlyBeryl8 * 12,
    direct: monthlyDirect * 12,
  }));
  return { license, listLicense, ma, setup, lines, monthlyBeryl8, monthlyDirect, monthlyCost: sum("beryl8", "cost"), years };
}

export type Totals = {
  items: { item: Item; cost: ItemCost }[];
  years: { beryl8: number; direct: number; total: number }[];
  year1: number;
  tco: number;
  monthly: number; // running cost per month (usage + cloud + AI), excludes one-time and MA
  internal: { revenue: number; partnerShare: number; net: number; usageCost: number; usageMargin: number };
};

export function totals(items: Item[], s: Settings): Totals {
  const priced = items.filter((i) => isPriced(i.pid));
  const pids = priced.map((i) => i.pid);
  const rows = priced.map((item) => ({ item, cost: costItem(item, s, pids) }));
  const years = Array.from({ length: YEARS }, (_, y) => {
    const beryl8 = rows.reduce((a, r) => a + r.cost.years[y].beryl8, 0);
    const direct = rows.reduce((a, r) => a + r.cost.years[y].direct, 0);
    return { beryl8, direct, total: beryl8 + direct };
  });
  const revenue = years.reduce((a, y) => a + y.beryl8, 0);
  const licenseAndMa = rows.reduce((a, r) => a + r.cost.license + r.cost.ma * (YEARS - 1), 0);
  const partnerShare = s.viaPartner ? licenseAndMa * (clamp(s.partner, 0, 100, DEFAULT_PARTNER) / 100) : 0;
  const usageCost = rows.reduce((a, r) => a + r.cost.monthlyCost * 12 * YEARS, 0);
  const usageRevenue = rows.reduce((a, r) => a + r.cost.monthlyBeryl8 * 12 * YEARS, 0);
  return {
    items: rows,
    years,
    year1: years[0]?.total ?? 0,
    tco: years.reduce((a, y) => a + y.total, 0),
    monthly: rows.reduce((a, r) => a + r.cost.monthlyBeryl8 + r.cost.monthlyDirect, 0),
    internal: {
      revenue,
      partnerShare,
      net: revenue - partnerShare - usageCost,
      usageCost,
      usageMargin: usageRevenue > 0 ? (usageRevenue - usageCost) / usageRevenue : 0,
    },
  };
}

/* ------------------------- display rounding ------------------------- */

/** One product as it appears on screen, with what each row costs Beryl8 beside it. */
export type ShownItem = Omit<SellItem, "lines"> & { lines: (SellItem["lines"][number] & { cost: number })[]; monthlyCost: number };

export type Grid = Omit<SellGrid, "items"> & {
  items: ShownItem[];
  internal: { revenue: number; partnerShare: number; usageCost: number; net: number };
};

/** Customer-paid monthly rows grouped as Google Cloud, AI models, and other (phone lines, message fees). */
function hostingOf(items: ShownItem[]): Grid["hosting"] {
  const rows = items.map((i) => {
    const by = (k: (kind: Kind) => boolean) => i.lines.reduce((a, l) => a + (l.payer === "direct" && k(l.kind) ? (l.sell ?? 0) : 0), 0);
    const cloud = by((k) => k === "cloud");
    const ai = by((k) => k === "ai");
    const other = by((k) => k !== "cloud" && k !== "ai");
    return { uid: i.uid, cloud, ai, other, total: cloud + ai + other };
  });
  const total = rows.reduce((a, r) => ({ cloud: a.cloud + r.cloud, ai: a.ai + r.ai, other: a.other + r.other, total: a.total + r.total }), { cloud: 0, ai: 0, other: 0, total: 0 });
  return { rows, total };
}

/**
 * The estimate as shown. Each row on screen is rounded exactly once; every total on screen
 * (card header, year table, footer, running cost, internal net) is built from those rows,
 * so a reader adding up what they see always gets the total that is printed.
 * A combined row (`parts`) keeps the total its rows had one by one: each part is rounded, then added up.
 */
export function displayGrid(t: Totals, d: Display, s: Settings): Grid {
  const disc = 1 - clamp(s.discount, 0, 100, 0) / 100;
  const items: ShownItem[] = t.items.map(({ item, cost }) => {
    const lic = licenseOf(item);
    const unitPrice = lic === null ? 0 : roundPrice(toDisplay(lic, d));
    const license = roundMoney(billedUsers(item) * unitPrice * disc);
    const ma = roundMoney(license * MA_RATE);
    const setup = roundMoney(toDisplay(cost.setup, d));
    const rounded = (l: Line, k: "sell" | "cost"): number => (l.parts ? l.parts.reduce((a, x) => a + rounded(x, k), 0) : roundMoney(toDisplay(l[k], d)));
    const lines = cost.lines.map((l) => ({ id: l.id, sell: l.ownBill ? null : rounded(l, "sell"), cost: rounded(l, "cost"), payer: l.payer, kind: l.kind }));
    const sum = (payer: Payer, k: "sell" | "cost") => lines.reduce((a, l) => a + (l.payer === payer ? (l[k] ?? 0) : 0), 0);
    const monthlyBeryl8 = sum("beryl8", "sell");
    const monthlyDirect = sum("direct", "sell");
    const years = Array.from({ length: YEARS }, (_, y) => ({
      beryl8: (y === 0 ? license + setup : ma) + 12 * monthlyBeryl8,
      direct: 12 * monthlyDirect,
    }));
    const seats = billedUsers(item);
    const total = years.reduce((a, y) => a + y.beryl8 + y.direct, 0);
    return {
      uid: item.uid,
      unitPrice,
      license,
      setup,
      ma,
      lines,
      monthlyBeryl8,
      monthlyDirect,
      monthlyCost: sum("beryl8", "cost"),
      years,
      year1: years[0].beryl8 + years[0].direct,
      total,
      perUser: seats > 0
        ? { monthly: roundMoney((monthlyBeryl8 + monthlyDirect) / seats), avgMonthly: roundMoney(total / seats / (YEARS * 12)) }
        : null,
    };
  });
  const years = Array.from({ length: YEARS }, (_, y) => {
    const beryl8 = items.reduce((a, i) => a + i.years[y].beryl8, 0);
    const direct = items.reduce((a, i) => a + i.years[y].direct, 0);
    return { beryl8, direct, total: beryl8 + direct };
  });
  const foot = years.reduce((a, y) => ({ beryl8: a.beryl8 + y.beryl8, direct: a.direct + y.direct, total: a.total + y.total }), { beryl8: 0, direct: 0, total: 0 });
  const licenseAndMa = items.reduce((a, i) => a + i.license + i.ma * (YEARS - 1), 0);
  const partnerShare = s.viaPartner ? roundMoney(licenseAndMa * (clamp(s.partner, 0, 100, DEFAULT_PARTNER) / 100)) : 0;
  const usageCost = items.reduce((a, i) => a + i.monthlyCost * 12 * YEARS, 0);
  const monthly = items.reduce((a, i) => a + i.monthlyBeryl8 + i.monthlyDirect, 0);
  const byKind = (k: Kind) => items.reduce((a, i) => a + i.lines.reduce((b, l) => b + (l.kind === k ? (l.sell ?? 0) : 0), 0), 0);
  return {
    items,
    years,
    foot,
    year1: years[0].total,
    tco: foot.total,
    monthly,
    hosting: hostingOf(items),
    month: { cloud: byKind("cloud"), ai: byKind("ai"), other: monthly - byKind("cloud") - byKind("ai"), total: monthly },
    internal: { revenue: foot.beryl8, partnerShare, usageCost, net: foot.beryl8 - partnerShare - usageCost },
  };
}
