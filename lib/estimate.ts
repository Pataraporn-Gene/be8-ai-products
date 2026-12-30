import type { Localized } from "./i18n";

/* ------------------------------------------------------------------
   The browser's half of the price estimate: product inputs and list
   prices, share links, rounding, and the types of the server's answer.
   How amounts are worked out lives in pricing.ts, on the server; the
   page asks for them through the calculator's estimate route (quote.ts).
   Everything in this file can be read by any visitor.
   ------------------------------------------------------------------ */

export const MIN_USERS = 20;
export const VAT = 0.07;
export const DEFAULT_RATE = 33.5; // THB per USD
export const DEFAULT_DAY_RATE_THB = 15000;
/** Products one estimate can hold, on the page, in a share link and in a request. */
export const MAX_ITEMS = 50;

export type Payer = "beryl8" | "direct";
/** `managed`: cloud and AI sold together as one row, so it counts as neither. */
export type Kind = "usage" | "ai" | "cloud" | "telco" | "managed";

export type Input = {
  id: string;
  label: Localized;
  unit: Localized;
  def: number;
  max: number;
  step?: number;
  help?: Localized;
  /** Choice stored as its index (0, 1, 2…). Radio buttons show the last option first; a `dropdown` shows them in order. */
  choices?: Localized[];
  /** Show `choices` as a drop-down in the field grid, in their own order, instead of radio buttons. */
  dropdown?: boolean;
  /** Shown only when this returns true; a hidden input keeps its value but the lines ignore it. */
  when?: (v: Record<string, number>) => boolean;
  /** A choice between ways of buying: the card shows every option side by side for the same usage. */
  compare?: boolean;
  /** One line per choice: who that option suits. */
  hints?: Localized[];
};

export type Badge = "estimate" | "draft";
/** Badges for one row, or for a folded group of rows: "estimate" if any row is unverified, "draft" if any other row is a draft. */
export const badgesOf = (lines: Pick<RowText, "draft" | "estimate">[]): Badge[] => [
  ...(lines.some((l) => l.estimate) ? (["estimate"] as const) : []),
  ...(lines.some((l) => l.draft && !l.estimate) ? (["draft"] as const) : []),
];

export type Size = "lean" | "standard";

export type Product = {
  id: string;
  /** US$ per named user, perpetual. null = no per-user license (priced by usage). */
  license: number | null;
  /** Per-item license when it depends on the inputs (Meet8 subscription has none); see `licenseOf`. */
  licenseFor?: (v: Record<string, number>) => number | null;
  licenseDraft: boolean;
  /** Baht per minute shown in the product picker for products priced by the minute (no license). */
  perMinuteThb?: number;
  /** Cheapest monthly price per user (US$) when the product can also be bought monthly. */
  fromMonthly?: number;
  /** True when this way of buying has no setup fee (Meet8 subscription runs on Beryl8's cloud). */
  noSetup?: (v: Record<string, number>) => boolean;
  /** Meeting hours a month the estimate assumes, so ways of buying can be compared on the same usage. */
  monthlyHours?: (v: Record<string, number>, users: number) => number;
  /** Inputs for buying option `k` of the `compare` choice with the same monthly usage as `v`. */
  switchTo?: (v: Record<string, number>, users: number, k: number) => Record<string, number>;
  unitLabel: Localized;
  setupDays: number;
  /** Implementation man-days worked out from the inputs; overrides `setupDays`. */
  setupDaysFor?: (v: Record<string, number>) => number;
  inputs: Input[];
  /** A red warning under the inputs when they cannot work together, e.g. more call minutes than the lines can carry. */
  warning?: (v: Record<string, number>) => Localized | null;
  /** Products with a measured cheaper server setup offer a size choice. */
  sizes?: Record<Size, Localized>;
  notes: Localized[];
  /** Date the prices were checked, shown centred under the breakdown. */
  asOf?: string;
};

/** One monthly row as the page describes it; its amounts are in the grids. `detail` shows how the amount was worked out. */
export type RowText = {
  id: string; label: Localized; payer: Payer; kind: Kind; draft?: boolean; detail?: Localized;
  /** No measured spec or price source yet. Such rows are also `draft`; the badge says "Estimate" instead of "Draft". */
  estimate?: boolean;
};

export const L = (en: string, th: string): Localized => ({ en, th });
/** Which option of an `n`-way choice a stored value means. A hand-edited share link can hold any number. */
export const choiceIndex = (x: number, n = 2) => Math.min(n - 1, Math.max(0, Math.round(x) || 0));
/** Index of a drop-down option; a hand-edited link can hold anything. */
export const optionIndex = (x: number, count: number) => choiceIndex(x, count);

const USERS = L("users", "คน");
export const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** Meet8 packages, meeting hours per user a month. Index order makes the radios read 5, 10, 20. */
export const MEET8_HOURS = [20, 10, 5];
const MEET8_LICENSE = 360;
/** `host` options: 0 your own Google Cloud, 1 Google Cloud through Beryl8, 2 subscription. */
export const MEET8_HOST = { options: 3, viaBeryl8: 1, subscription: 2 };
export const meet8Host = (v: Record<string, number>) => choiceIndex(v.host, MEET8_HOST.options);
export const isMeet8Sub = (v: Record<string, number>) => meet8Host(v) === MEET8_HOST.subscription;
/** Voice8 AI, baht per conversation minute billed by Beryl8 at any exchange rate: the price on the Voice8 page (option 3). */
export const VOICE8_MIN_THB = 2.5;
/** Cloud SQL storage limits for a shared-core machine, GiB (sources at the Data8 input). */
export const SQL_SHARED_CORE_GIB = { min: 10, max: 3054 };

/* LINE OA Thailand, Pulse8's LINE row: the plan picked in the `linePlan` input (Pro by default), in THB.
   Pricing table https://lineforbusiness.com/th/service/line-oa-features/broadcast-message (read 2026-11-21, re-read 2026-11-21 for
   Basic): Basic (เบสิก) "1,280 บาท" a month with "15,000 ข้อความ", "ค่าบริการข้อความเพิ่มเติม" "0.1 บาท/ข้อความ"; Pro (โปร) ฿1,780 with
   35,000 messages, then ฿0.06 per message; Free 300 messages; "ราคาที่ระบุในตาราง ยังไม่รวมภาษีมูลค่าเพิ่ม (VAT) 7%". The Help Center
   https://lineforbusiness.com/th/helpcenter/line-oa (read 2026-11-21) gives the Pro overage as "0.6 บาท/ข้อความ" ("ประมาณ 600 บาท
   ต่อ 1,000 ข้อความ") and Basic's as 0.1; neither page is dated.
   Pro overage ฿0.06 per message beyond 35,000 a month, before 7% VAT (decision 2026-11-21, final five item 5, GPT-6.2 Astra on
   คุณเมิน's behalf). Sources, both checked 2026-11-21: the price table above (Pro "0.06 บาท/ข้อความ") and LINE's package-change
   notice https://lineforbusiness.com/th/news/20240619_1 ("แจ้งปรับเปลี่ยนแพ็กเกจรายเดือน LINE Official Account", dated 18 มิ.ย. 2024:
   Pro "1,780 บาทต่อเดือน", "35,000 ข้อความต่อเดือน", overage "จากเดิม 0.04 บาทต่อข้อความเป็น 0.06 บาทต่อข้อความ"). The Help Center's
   ฿0.6 was judged an error: it disagrees with both LINE price pages and would be 6 times Basic's ฿0.1.
   Messages count per recipient (Help Center: Target Reach, active followers who have not blocked the account; broadcasts, step
   messages and Push/Multicast/Broadcast API count; chats, auto-replies, AI replies, greetings and Reply API do not).
   Net of VAT like every other row: the page adds VAT once, on the totals. Index order = the `linePlan` choices. */
export const LINE_OA = [
  { name: "Basic", fee: 1280, included: 15000, extra: 0.1 },
  { name: "Pro", fee: 1780, included: 35000, extra: 0.06 },
] as const;
/** The default plan: share links and saved estimates from before the plan choice existed open as Pro, the plan they were priced on. */
const LINE_PRO = 1;

/* Pulse8 SMS, sent through the customer's own provider account (ThaiBulkSMS or Twilio, Pulse8 packages/channels/src/sms.ts),
   priced in THB per credit. Default ฿0.32 = ThaiBulkSMS Standard SMS, the ฿30,000 package: "฿ 0.32 / เครดิต", "93,750 เครดิต",
   "ราคาแพ็กเกจยังไม่รวมภาษีมูลค่าเพิ่ม" (https://www.thaibulksms.com/pricing/sms/?lang=th, read 2026-11-21; the same as the audit's
   reading). Credits (https://www.thaibulksms.com/credit-calculation/, read 2026-11-21): Thai "70 ตัวอักษร คิดเป็น 1 เครดิต", up to
   134 characters = 2 credits, English 160 = 1, mixed Thai and English counts as Thai. Was US$0.0075 a message, which had no source. The input keeps its id `sms`, so a link saved with messages reads them as 1 credit each. */
const SMS_THB_PER_CREDIT = 0.32;

export const PRODUCTS: Record<string, Product> = {
  meet8: {
    id: "meet8",
    license: MEET8_LICENSE,
    licenseFor: (v) => (isMeet8Sub(v) ? 0 : MEET8_LICENSE),
    noSetup: isMeet8Sub,
    monthlyHours: (v, users) =>
      isMeet8Sub(v) ? users * MEET8_HOURS[choiceIndex(v.pkg, MEET8_HOURS.length)] + Math.max(0, v.extra) : v.hours,
    // A subscription is priced as if its package is used in full, so its usage is the package plus extra hours.
    switchTo: (v, users, k) => {
      const pool = users * MEET8_HOURS[choiceIndex(v.pkg, MEET8_HOURS.length)];
      const usage = isMeet8Sub(v) ? pool + Math.max(0, v.extra) : v.hours;
      return k === MEET8_HOST.subscription ? { ...v, host: k, extra: Math.max(0, usage - pool) } : { ...v, host: k, hours: usage };
    },
    fromMonthly: 14.68, // the 5-hour subscription; quote.test.ts checks it against the server
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 3,
    inputs: [
      { id: "host", label: L("How you buy Meet8", "รูปแบบการซื้อ Meet8"), unit: L("", ""), def: 0, max: 2, compare: true,
        choices: [
          L("Buy once, you pay Google Cloud directly", "ซื้อขาด จ่ายค่า Google Cloud เอง"),
          L("Buy once, Google Cloud billed through Beryl8", "ซื้อขาด ซื้อ Google Cloud ผ่าน Beryl8"),
          L("Subscription, monthly per user on Beryl8's cloud", "Subscription รายเดือนต่อคน บน cloud ของ Beryl8"),
        ],
        hints: [
          L("Best if you already run Google Cloud and want Meet8 and its data in your own project.", "เหมาะถ้ามี Google Cloud อยู่แล้ว และอยากเก็บระบบและข้อมูลไว้ใน project ของตัวเอง"),
          L("Best if you want to own the license but get one invoice: Beryl8 bills the cloud and AI monthly.", "เหมาะถ้าอยากซื้อขาด แต่ได้บิลเดียว: Beryl8 เรียกเก็บค่า cloud และ AI รายเดือนให้"),
          L("Best to start fast with no upfront license or servers to run: package hours are shared across the company.", "เหมาะถ้าอยากเริ่มเร็ว ไม่จ่าย license ก้อนแรกและไม่ต้องดูแลเครื่อง ชั่วโมงในแพ็กเกจใช้ร่วมกันทั้งบริษัท"),
        ] },
      { id: "pkg", label: L("Meeting hours per user per month", "ชั่วโมงประชุมต่อคนต่อเดือน"), unit: L("", ""), def: 1, max: 2,
        choices: MEET8_HOURS.map((h) => L(`${h} hours`, `${h} ชั่วโมง`)), when: isMeet8Sub },
      { id: "hours", label: L("Meeting hours recorded per month, whole company", "ชั่วโมงประชุมที่อัดต่อเดือน รวมทั้งบริษัท"), unit: L("hours", "ชั่วโมง"), def: 200, max: 100000, step: 10,
        help: L("Typical: about 10 hours per user a month.", "ทั่วไปราว 10 ชั่วโมงต่อคนต่อเดือน"), when: (v) => !isMeet8Sub(v) },
      { id: "asks", label: L("Questions per user per month", "คำถามต่อคนต่อเดือน"), unit: L("questions", "คำถาม"), def: 30, max: 10000, step: 5,
        help: L("Questions about past meetings. Typical: 20–50.", "ถามย้อนหลังข้ามการประชุม ทั่วไป 20–50 คำถาม"), when: (v) => !isMeet8Sub(v) },
      { id: "conc", label: L("Meetings at the same time, as % of users", "ห้องประชุมพร้อมกัน คิดเป็น % ของผู้ใช้"), unit: L("%", "%"), def: 30, max: 100, step: 5,
        help: L("Sets the server size. Typical: 20–40%.", "ใช้เลือกขนาดเครื่อง ทั่วไป 20–40%"), when: (v) => !isMeet8Sub(v) },
      { id: "extra", label: L("Extra hours beyond the package per month", "ชั่วโมงที่ใช้เกินแพ็กเกจต่อเดือน"), unit: L("hours", "ชั่วโมง"), def: 0, max: 100000, step: 10,
        help: L("The package is shared across the company: users × hours per user.", "แพ็กเกจใช้ร่วมกันทั้งบริษัท = จำนวนคน × ชั่วโมงต่อคน"), when: isMeet8Sub },
    ],
    notes: [
      L("Buy once: servers sized from our production measurements by meetings at the same time (sizes S and M at Google list prices; L and XL are draft, with Cloud SQL at list prices).",
        "ซื้อขาด: ขนาดเครื่องคิดจากการวัดบน production ตามจำนวนห้องประชุมพร้อมกัน (ขนาด S และ M ใช้ราคา list ของ Google, L และ XL ยังเป็นร่าง โดย Cloud SQL ใช้ราคา list)"),
      L("Buy once: Load Balancer and Cloud Armor are recommended for enterprise production (WAF, custom domain). Meet8's own production runs without them.",
        "ซื้อขาด: แนะนำ Load Balancer และ Cloud Armor สำหรับ production ระดับองค์กร (WAF, custom domain) ส่วน production ของ Meet8 เองไม่ได้ใช้"),
    ],
  },
  agent8: {
    id: "agent8",
    license: 480,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 10,
    inputs: [
      { id: "runs", label: L("Agent runs per month", "จำนวนครั้งที่ Agent ทำงานต่อเดือน"), unit: L("runs", "ครั้ง"), def: 5000, max: 10000000, step: 500 },
      { id: "tokens", label: L("Tokens per run", "token ต่อครั้ง"), unit: L("tokens", "token"), def: 8000, max: 1000000, step: 1000 },
      { id: "price", label: L("Model price per 1M tokens (blended)", "ราคาโมเดลต่อ 1 ล้าน token (เฉลี่ย)"), unit: L("US$", "US$"), def: 3, max: 100, step: 0.5 },
    ],
    notes: [L("Model usage is paid directly to your provider. Runs on Cortex for now; recheck when Cortex starts charging.", "ค่าโมเดลจ่ายตรงกับผู้ให้บริการ ตอนนี้ใช้ Cortex ไปก่อน ต้องเทียบราคาใหม่เมื่อ Cortex เริ่มคิดเงิน")],
  },
  voice8: {
    id: "voice8",
    license: null,
    licenseDraft: false,
    perMinuteThb: VOICE8_MIN_THB,
    unitLabel: L("Studio users", "ผู้ใช้ Studio"),
    setupDays: 10,
    // Implementation = call flows × man-days per flow (Voice8 cost calculator).
    setupDaysFor: (v) => v.flows * v.flowDays,
    warning: (v) => {
      const daily = v.calls * v.callMin;
      const capacity = v.concurrent * v.hours * 60;
      return daily > capacity
        ? L(`${n(v.calls)} calls × ${n(v.callMin)} min = ${n(daily)} min a day, more than ${n(v.concurrent)} lines × ${n(v.hours)} h can carry (${n(capacity)} min). Add concurrent calls or calling hours.`,
            `${n(v.calls)} สาย × ${n(v.callMin)} นาที = ${n(daily)} นาที/วัน เกินที่ ${n(v.concurrent)} สายพร้อมกัน × ${n(v.hours)} ชม. รับได้ (${n(capacity)} นาที) เพิ่มสายพร้อมกันหรือชั่วโมงทำงาน`)
        : null;
    },
    inputs: [
      { id: "region", label: L("Google Cloud region", "Region ของ Google Cloud"), unit: L("", ""), def: 0, max: 1, dropdown: true,
        choices: [L("Singapore (asia-southeast1)", "Singapore (asia-southeast1)"), L("Jakarta (asia-southeast2)", "Jakarta (asia-southeast2)")] },
      { id: "direction", label: L("Call type", "ประเภทสาย"), unit: L("", ""), def: 0, max: 2, dropdown: true,
        choices: [L("Inbound", "Inbound (รับสายเข้า)"), L("Outbound", "Outbound (โทรออก)"), L("Inbound + outbound", "Inbound (รับสายเข้า) + Outbound (โทรออก)")] },
      { id: "concurrent", label: L("Concurrent calls", "สายพร้อมกัน (concurrent)"), unit: L("calls", "สาย"), def: 10, max: 10000, step: 1 },
      { id: "calls", label: L("Calls per day", "จำนวนสายต่อวัน"), unit: L("calls/day", "สาย/วัน"), def: 1000, max: 1000000, step: 100 },
      { id: "callMin", label: L("Minutes per call", "นาทีต่อสาย"), unit: L("minutes", "นาที"), def: 3, max: 60, step: 0.5 },
      { id: "hours", label: L("Calling hours per day", "ชั่วโมงทำงานต่อวัน"), unit: L("hours", "ชม."), def: 8, max: 23.75, step: 0.5,
        help: L("Hours with the full concurrent capacity open.", "ช่วงที่เปิดรับ concurrent เต็มจำนวน") },
      { id: "days", label: L("Days per month", "วันต่อเดือน"), unit: L("days", "วัน"), def: 30, max: 31, step: 1 },
      { id: "flows", label: L("Call flows to build", "จำนวน Call flow"), unit: L("flows", "flow"), def: 2, max: 1000, step: 1 },
      { id: "flowDays", label: L("Man-days per call flow", "Man-day ต่อ Call flow"), unit: L("man-days", "man-day"), def: 5, max: 100, step: 0.5 },
    ],
    notes: [],
    asOf: "2026-11-10",
  },
  insight8: {
    id: "insight8",
    license: 480,
    licenseDraft: false,
    unitLabel: USERS,
    setupDays: 5,
    inputs: [
      { id: "asks", label: L("Questions per user per month", "คำถามต่อผู้ใช้ต่อเดือน"), unit: L("questions", "คำถาม"), def: 80, max: 10000, step: 10 },
      { id: "aiQ", label: L("AI cost per question", "ค่า AI ต่อคำถาม"), unit: L("US$", "US$"), def: 0.3, max: 10, step: 0.01,
        help: L("Draft. Replace with the cost measured from your real bill.", "ราคาร่าง แก้เป็นค่าที่วัดจากบิลจริงได้") },
    ],
    sizes: {
      lean: L("Lean: right-sized for about 20–200 users", "ประหยัด: ขนาดพอดีสำหรับราว 20–200 คน"),
      standard: L("Standard: the larger always-on setup", "มาตรฐาน: เครื่องใหญ่ เปิดค้างตลอด"),
    },
    notes: [L("Compare: Tableau about US$35 per user per month.", "เทียบ: Tableau ราว US$35 ต่อผู้ใช้ต่อเดือน")],
  },
  connect8: {
    id: "connect8",
    license: 240,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 5,
    inputs: [
      { id: "runs", label: L("Workflow runs per month", "จำนวน workflow ที่รันต่อเดือน"), unit: L("runs", "ครั้ง"), def: 20000, max: 100000000, step: 1000 },
      { id: "aiShare", label: L("Runs with an AI step", "สัดส่วนที่มีขั้นตอน AI"), unit: L("%", "%"), def: 30, max: 100, step: 5 },
    ],
    notes: [],
  },
  space8: {
    id: "space8",
    license: 144,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 2,
    // No usage inputs: every Space8 row below is a fixed monthly cost. The "people online" input (US$1.50 per online user for
    // voice and video) was removed 2026-11-21: LiveKit runs on the VM priced in full below, and the one cost outside it that
    // grows with users, internet egress of call media (0.12/GiB for the first TiB Singapore → APAC, 400E-0B94-6FB4), has no measured GB per user.
    inputs: [],
    // Variable costs from Space8 docs/architecture.md: agent session ≈ US$0.011 per 10-minute session (1.1 vCPU, 1.125 GiB pod),
    // models billed per token; egress price as above.
    notes: [L("Voice and video run on the VM. Not included, as they grow with use: internet egress for calls (US$0.12/GiB from Singapore to Asia-Pacific for the first TiB), agent session pods (about US$0.011 per 10-minute session; Collab8's agent workspaces row prices them per session, so with both products they are counted once) and AI model tokens.",
      "เสียงและวิดีโอรันบน VM ไม่รวมค่าที่เพิ่มตามการใช้งาน: egress ออก internet ของการโทร (US$0.12/GiB จาก Singapore ไปเอเชียแปซิฟิกใน 1 TiB แรก), pod ของ session agent (ราว US$0.011 ต่อ session 10 นาที แถวพื้นที่ทำงานของ Agent ใน Collab8 คิดส่วนนี้ต่อ session จึงนับครั้งเดียวเมื่อเลือกทั้งสอง product) และค่า token ของโมเดล AI")],
  },
  pulse8: {
    id: "pulse8",
    license: 360,
    licenseDraft: true,
    unitLabel: L("marketing users", "ผู้ใช้ฝั่งการตลาด"),
    setupDays: 8,
    inputs: [
      { id: "contacts", label: L("Contacts", "จำนวนรายชื่อลูกค้า"), unit: L("contacts", "รายชื่อ"), def: 50000, max: 100000000, step: 5000 },
      { id: "email", label: L("Emails per month", "อีเมลต่อเดือน"), unit: L("emails", "ฉบับ"), def: 100000, max: 1000000000, step: 10000 },
      { id: "sms", label: L("SMS credits per month", "เครดิต SMS ต่อเดือน"), unit: L("credits", "เครดิต"), def: 10000, max: 100000000, step: 1000,
        help: L("A Thai message over 70 characters uses more than one credit (up to 134 characters = 2). Links saved earlier count each message as 1 credit.",
          "ข้อความภาษาไทยเกิน 70 ตัวอักษรใช้มากกว่า 1 เครดิต (ไม่เกิน 134 ตัวอักษร = 2 เครดิต) ลิงก์ที่บันทึกไว้ก่อนหน้านี้นับข้อความละ 1 เครดิต") },
      { id: "smsPrice", label: L("SMS price per credit", "ราคา SMS ต่อเครดิต"), unit: L("THB", "บาท"), def: SMS_THB_PER_CREDIT, max: 10, step: 0.01,
        help: L(`Default: ThaiBulkSMS Standard, ฿30,000 package, ฿${n(SMS_THB_PER_CREDIT)} a credit before VAT. Enter your provider's price.`,
          `ค่าเริ่มต้น: ThaiBulkSMS Standard แพ็กเกจ ฿30,000 เครดิตละ ฿${n(SMS_THB_PER_CREDIT)} ก่อน VAT ใส่ราคาของผู้ให้บริการที่ใช้จริงได้`) },
      { id: "line", label: L("LINE OA messages per month (per recipient)", "ข้อความ LINE OA ต่อเดือน (นับต่อผู้รับ)"), unit: L("messages", "ข้อความ"), def: 20000, max: 100000000, step: 1000,
        help: L("As LINE counts the plan's quota: one broadcast to 1,000 followers = 1,000 messages. Chats and auto-replies are not counted.",
          "ตามที่ LINE นับโควตาแพ็กเกจ: broadcast 1 ครั้งถึงเพื่อน 1,000 คน = 1,000 ข้อความ ข้อความแชทและตอบกลับอัตโนมัติไม่นับ") },
      { id: "linePlan", label: L("LINE OA plan", "แพ็กเกจ LINE OA"), unit: L("", ""), def: LINE_PRO, max: LINE_OA.length - 1,
        choices: LINE_OA.map((p) => L(`${p.name}: ฿${n(p.fee)} a month, ${n(p.included)} messages included`, `${p.name}: ฿${n(p.fee)} ต่อเดือน รวม ${n(p.included)} ข้อความ`)) },
    ],
    notes: [(() => {
      const [basic, pro] = LINE_OA;
      return L(`Assumed fees: SMS ฿${n(SMS_THB_PER_CREDIT)} a credit unless you change it (ThaiBulkSMS Standard), email US$0.10 per 1,000. LINE OA Basic ฿${n(basic.fee)} a month with ${n(basic.included)} messages, then ฿${n(basic.extra)} per extra message; Pro ฿${n(pro.fee)} with ${n(pro.included)}, then ฿${n(pro.extra)}. SMS and LINE prices exclude 7% VAT.`,
        `สมมติค่าส่ง: SMS เครดิตละ ฿${n(SMS_THB_PER_CREDIT)} ถ้าไม่ได้แก้ (ThaiBulkSMS Standard) อีเมล US$0.10 ต่อ 1,000 ฉบับ · LINE OA แพ็กเกจ Basic ฿${n(basic.fee)} ต่อเดือน รวม ${n(basic.included)} ข้อความ ส่วนเกินข้อความละ ฿${n(basic.extra)} · Pro ฿${n(pro.fee)} รวม ${n(pro.included)} ข้อความ ส่วนเกินข้อความละ ฿${n(pro.extra)} · ราคา SMS และ LINE ไม่รวม VAT 7%`);
    })()],
  },
  collab8: {
    id: "collab8",
    license: 216,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 5,
    inputs: [
      { id: "sessions", label: L("Agent sessions per user per month", "session ของ Agent ต่อผู้ใช้ต่อเดือน"), unit: L("sessions", "session"), def: 20, max: 10000, step: 5 },
    ],
    notes: [
      L("Compare: Slack about US$9 per user per month.", "เทียบ: Slack ราว US$9 ต่อผู้ใช้ต่อเดือน"),
      L("Agent runtime, always-on part (GKE cluster, runner and egress pods): each Collab8 carries its own when the estimate has no Space8; with Space8 in the estimate, Space8 carries it and Collab8's row is 0. The agent workspaces row covers only the pods each session starts.",
        "ระบบรัน agent ส่วนที่เปิดตลอด (GKE cluster, pod runner และ egress): ถ้าใบประมาณการไม่มี Space8 Collab8 แต่ละชุดคิดของตัวเอง ถ้ามี Space8 จะคิดใน Space8 และแถวนี้ของ Collab8 เป็น 0 ส่วนแถวพื้นที่ทำงานของ Agent คิดเฉพาะ pod ที่แต่ละ session เปิด"),
      L("With Space8 in the same estimate, Cloud SQL is counted in both products for now. Once the team confirms a shared database, it will be counted once, in Space8, sized for both.",
        "ถ้าใบประมาณการมี Space8 ด้วย ตอนนี้ยังคิด Cloud SQL ทั้งสอง product เมื่อทีมยืนยันว่าใช้ฐานข้อมูลร่วมกัน จะคิดครั้งเดียวใน Space8 โดยกำหนดขนาดให้รองรับทั้งสอง product"),
    ],
  },
  ask8: {
    id: "ask8",
    license: 120,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 3,
    inputs: [
      { id: "asks", label: L("Questions per user per month", "คำถามต่อผู้ใช้ต่อเดือน"), unit: L("questions", "คำถาม"), def: 40, max: 10000, step: 5 },
      { id: "gb", label: L("Documents indexed", "ขนาดเอกสารที่ให้ค้น"), unit: L("GB", "GB"), def: 10, max: 100000, step: 5 },
      { id: "data", label: L("Questions that look up data", "คำถามที่ดึงข้อมูล"), unit: L("%", "%"), def: 30, max: 100, step: 5 },
      { id: "action", label: L("Questions that update data, run a flow or send email", "คำถามที่อัปเดตข้อมูล สั่ง flow หรือส่งอีเมล"), unit: L("%", "%"), def: 10, max: 100, step: 5,
        help: L("The rest are plain answers.", "ส่วนที่เหลือนับเป็นถามตอบทั่วไป") },
      { id: "pack", label: L("How AI is paid for", "วิธีจ่ายค่า AI"), unit: L("", ""), def: 1, max: 1,
        choices: [L("Pay your AI provider directly", "จ่ายค่าโมเดลกับผู้ให้บริการเอง"), L("AI Pack billed by Beryl8, per credit", "AI Pack เรียกเก็บโดย Beryl8 ตาม credit")] },
    ],
    notes: [L("AI Pack: a plain answer is 1 credit, a data lookup 2, an update, flow or email 4. Failed answers are not charged.", "AI Pack: ถามตอบ 1 credit, ดึงข้อมูล 2 credit, อัปเดตข้อมูล สั่ง flow หรือส่งอีเมล 4 credit คำถามที่ตอบไม่สำเร็จไม่คิดเงิน")],
  },
  data8: {
    id: "data8",
    license: 480,
    licenseDraft: true,
    unitLabel: USERS,
    setupDays: 8,
    // No BigQuery rows (removed 2026-11-21, was US$80 per 100,000 profiles + US$15 per 1M events): Data8 prod has no BigQuery,
    // its data lake is Postgres (schemas lake/model/insight) and pipelines run as a job queue in the same Cloud Run service.
    // The profile and event counts drove only those rows, so they are gone too. Storage is an assumption the user sets:
    // the lake tables are created per data source, so their size per profile cannot be read from the schema and is not measured.
    inputs: [
      // Cloud SQL storage is 10 GB minimum, and shared-core machines (db-g1-small) take up to 3,054 GB
      // (docs.cloud.google.com/sql/docs/postgres/instance-settings and …/issues-updating-storage-capacity, read 2026-11-21).
      { id: "sqlGiB", label: L("Database storage (Cloud SQL SSD)", "พื้นที่ฐานข้อมูล (Cloud SQL SSD)"), unit: L("GiB", "GiB"), def: 10, max: SQL_SHARED_CORE_GIB.max, step: 10,
        help: L("Starts at production's 10 GiB; Cloud SQL takes 10 to 3,054 on this machine. Growth per customer profile is not measured yet: set the size you expect.",
          "เริ่มที่ 10 GiB เท่า production (Cloud SQL เครื่องรุ่นนี้รับ 10 ถึง 3,054) ยังไม่ได้วัดว่าโตเท่าไรต่อโปรไฟล์ลูกค้า ใส่ขนาดที่คาดไว้") },
    ],
    notes: [],
  },
};

/** True only for our products; "constructor", "__proto__" etc. are not. */
export const isPriced = (id: unknown): id is string => typeof id === "string" && Object.hasOwn(PRODUCTS, id);

export type Item = { uid: string; pid: string; users: number; inputs: Record<string, number>; setup: boolean; size: Size };
/** `cud`: the customer buys 1-year Google Cloud committed-use discounts. Settings of the server's staff view ride along under their
 *  own names; the page passes them back without knowing them. */
export type Settings = { rate: number; dayRate: number; discount: number; cud: boolean; [staff: string]: number | boolean };

export const DEFAULT_SETTINGS: Settings = { rate: DEFAULT_RATE, dayRate: DEFAULT_DAY_RATE_THB, discount: 0, cud: false };

export function newItem(pid: string, uid: string): Item {
  const p = PRODUCTS[pid];
  return { uid, pid, users: p.license === null ? 0 : MIN_USERS, inputs: Object.fromEntries(p.inputs.map((i) => [i.id, i.def])), setup: true, size: "lean" };
}

export const clamp = (n: unknown, lo: number, hi: number, def: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;

/** Inputs as the calculation sees them: missing or bad values fall back to defaults. */
export function values(item: Item): Record<string, number> {
  const p = PRODUCTS[item.pid];
  return Object.fromEntries(p.inputs.map((i) => [i.id, clamp(item.inputs[i.id], 0, i.max, i.def)]));
}

/** The per-user license for this item (Meet8's depends on how it is bought); null = none, 0 = per-user but no license. */
export const licenseOf = (item: Item): number | null => {
  const p = PRODUCTS[item.pid];
  return p.licenseFor ? p.licenseFor(values(item)) : p.license;
};

export const setupDaysOf = (item: Item) => {
  const p = PRODUCTS[item.pid];
  return p.setupDaysFor ? p.setupDaysFor(values(item)) : p.setupDays;
};

/** Seats billed: the 20-user minimum applies to every per-user license (and to Meet8 subscriptions). */
export const billedUsers = (item: Item) =>
  licenseOf(item) === null ? 0 : Math.max(MIN_USERS, Math.round(clamp(item.users, 0, 1e6, MIN_USERS)));

/* ------------------------- display rounding ------------------------- */

export type Display = { cur: "THB" | "USD"; rate: number; vat: boolean };

/** USD → the currency on screen, VAT included when switched on. Not rounded. */
export const toDisplay = (usd: number, d: Display) => (d.cur === "THB" ? usd * d.rate : usd) * (d.vat ? 1 + VAT : 1);

/** Round half up to a whole unit, ignoring float noise (1.15 * 10 = 11.4999… must give 12). */
export const roundMoney = (n: number) => Math.round(Number(n.toPrecision(12)));

/** VAT on a total already in whole display units, computed once on the total as on a tax invoice. */
export const vatOf = (n: number) => roundMoney(n * VAT);

/** Unit prices keep two decimals so "units × price" on screen multiplies out to the amount shown. */
export const roundPrice = (n: number) => Math.round(Number((n * 100).toPrecision(12))) / 100;

type Pair = { beryl8: number; direct: number };
export type HostingSplit = { cloud: number; ai: number; other: number; total: number };

/** One product as it appears on screen: every row rounded once, in the display currency. */
export type SellItem = {
  uid: string;
  unitPrice: number; // per-user license price, 2 decimals
  license: number; // seats × unitPrice, less discount
  setup: number;
  ma: number; // 22% of the license row
  /** Per month. `sell: null`: the customer's own provider bills this row, and no total here includes it. */
  lines: { id: string; sell: number | null; payer: Payer; kind: Kind }[];
  monthlyBeryl8: number;
  monthlyDirect: number;
  years: Pair[];
  year1: number;
  total: number;
  /** Per billed user, whole display units; null for products with no per-user license. */
  perUser: { monthly: number; avgMonthly: number } | null;
};

export type SellGrid = {
  items: SellItem[];
  years: (Pair & { total: number })[];
  foot: Pair & { total: number };
  year1: number;
  tco: number;
  monthly: number;
  /** What the customer pays providers directly each month, split by provider type. */
  hosting: { rows: (HostingSplit & { uid: string })[]; total: HostingSplit };
  /** Everything paid each month (Beryl8 and providers), split into Google Cloud, AI and the rest; adds up to `monthly`. */
  month: HostingSplit;
};

export type Cur = "THB" | "USD";
/** The same product bought another way for the same usage: one row of the comparison table. */
export type CompareRow = { monthly: number; year1: number; total: number; perUser: number | null };
/** Rows, notes and settings the server adds in its staff view. The page prints them as they come. `notes`: per item, by row id. */
export type Staff = {
  title: Localized; hint: Localized; heading: Localized;
  fields: { key: string; label: Localized; value: number | boolean; max?: number; step?: number }[];
} & Record<Cur, { rows: { label: Localized; value: string; strong?: boolean }[]; notes: Record<string, Localized>[] }>;

/** The server's answer for one estimate, in both currencies so switching needs no new request. Items are in the order sent. */
export type Quote = {
  items: { pid: string; seats: number; setupDays: number; lines: RowText[] }[];
  discount: number;
  staff?: Staff;
} & Record<Cur, SellGrid & { compare: (CompareRow[] | null)[] }>;

/* ----------------------- share link encoding ----------------------- */

export type Saved = { v: 1; items: Item[]; s: Settings; cur: Cur; vat: boolean };

/** `internal: false` (customer links) leaves every setting but the four customer ones out of the link entirely. */
export function encode(saved: Saved, { internal = true }: { internal?: boolean } = {}): string {
  const { rate, dayRate, discount, cud, ...staff } = saved.s;
  const compact = {
    v: 1,
    i: saved.items.map((i) => [i.pid, i.users, i.inputs, i.setup ? 1 : 0, i.size === "standard" ? "s" : "l"]),
    s: { rate, dayRate, discount, cud, ...(internal ? staff : {}) },
    c: saved.cur,
    t: saved.vat ? 1 : 0,
  };
  return btoa(unescape(encodeURIComponent(JSON.stringify(compact)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decode a share link; anything malformed returns null so the page starts empty instead of crashing. */
export function decode(hash: string): Saved | null {
  try {
    const json = decodeURIComponent(escape(atob(hash.replace(/-/g, "+").replace(/_/g, "/"))));
    const o = JSON.parse(json);
    if (!o || o.v !== 1 || !Array.isArray(o.i)) return null;
    const items: Item[] = [];
    o.i.slice(0, MAX_ITEMS).forEach((row: unknown, n: number) => {
      if (!Array.isArray(row) || !isPriced(row[0])) return;
      const base = newItem(row[0], `i${n}`);
      const inputs = row[2] && typeof row[2] === "object" ? row[2] : {};
      PRODUCTS[row[0]].inputs.forEach((inp) => {
        base.inputs[inp.id] = clamp(inputs[inp.id], 0, inp.max, inp.def);
      });
      base.users = clamp(row[1], 0, 1e6, base.users);
      base.setup = row[3] !== 0;
      base.size = row[4] === "s" ? "standard" : "lean";
      items.push(base);
    });
    const so = o.s && typeof o.s === "object" ? o.s : {};
    const s: Settings = {
      ...Object.fromEntries(Object.entries(so).filter((e): e is [string, number | boolean] => typeof e[1] === "number" || typeof e[1] === "boolean")),
      rate: clamp(so.rate, 1, 1000, DEFAULT_RATE) || DEFAULT_RATE,
      dayRate: clamp(so.dayRate, 0, 1e7, DEFAULT_DAY_RATE_THB),
      discount: clamp(so.discount, 0, 100, 0),
      cud: so.cud === true,
    };
    return { v: 1, items, s, cur: o.c === "USD" ? "USD" : "THB", vat: o.t === 1 };
  } catch {
    return null;
  }
}
