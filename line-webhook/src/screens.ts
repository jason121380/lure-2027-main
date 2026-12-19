// 畫面：靜態畫面直接沿用設計稿 data/flex/*.json（移除非 LINE 欄位、替換 PENDING-HOST），
// 動態畫面用 data/copy.json（已套用 copy-review-edits.json 的校對）與 flex.ts 組件產生。
import fs from "node:fs";
import path from "node:path";
import { COL, OG, SITE, bubble, btn, carousel, clone, flex, kv, navQR, pb, text, uri, type Msg } from "./flex";
import type { AuditResult } from "./audit";

const DATA = path.join(import.meta.dir, "..", "data");
export const COPY: any = JSON.parse(fs.readFileSync(path.join(DATA, "copy.json"), "utf8"));

export const SCREEN_IDS = [
  "01-welcome", "02-guide-home", "02-guide-tools", "02-guide-team", "03-audit-intro",
  "04-audit-q1", "04-audit-q2", "04-audit-q3", "04-audit-q4", "04-audit-q5",
  "05-audit-result", "06-audit-share", "07-grow", "08-shop", "09-pricing-carousel", "10-price-image",
  "11-apply", "12-support", "13-tools-carousel", "14-tool-feature", "15-services-carousel", "16-cases-carousel",
  "17-quote-intro", "18-quote-q1", "18-quote-q2", "18-quote-q3", "18-quote-q4", "19-quote-summary",
  "20-handoff", "21-unknown",
] as const;

export const RAW: Record<string, Msg[]> = Object.fromEntries(
  SCREEN_IDS.map((id) => [id, JSON.parse(fs.readFileSync(path.join(DATA, "flex", id + ".json"), "utf8"))]),
);

export const DEFAULT_BASE = "https://lure-master.up.railway.app";
const PENDING = "https://PENDING-HOST/line-oa/";

/** 移除 `_note` 等非 LINE 規格欄位，並把 PENDING-HOST 改成 PUBLIC_BASE_URL/assets/。 */
export function sanitize<T>(x: T, base: string): T {
  const walk = (o: any): any => {
    if (Array.isArray(o)) return o.map(walk);
    if (typeof o === "string") return o.startsWith(PENDING) ? base + "/assets/" + o.slice(PENDING.length) : o;
    if (!o || typeof o !== "object") return o;
    const out: any = {};
    for (const [k, v] of Object.entries(o)) if (!k.startsWith("_")) out[k] = walk(v);
    return out;
  };
  return walk(x);
}

// ---------- 對照表（與 build-flex.mjs 相同順序） ----------
export const PLAN_IDS = ["lurechat", "lurebot", "luredash", "lurebiz", "meimate-mobile", "meimate-store", "designer-pro", "store-pro", "team"];
export const PLAN_NAMES: Record<string, string> = Object.fromEntries(PLAN_IDS.map((id, i) => [id, COPY.pricing.cards[i].name]));
/** 可申請試用／訂閱的方案（「代操與專人服務」走需求評估）。 */
export const SELLABLE = PLAN_IDS.filter((p) => p !== "team");

export const TOOL_KEYS = ["chat", "bot", "booking", "dash", "biz", "store"];
const TOOL_IMG = ["lurechat", "lurebot", "meimate-b", "luredash", "lurebiz", "beautyos"];
const TOOL_ACCENT = [COL.lurechat, COL.lurebot, COL.meimate, COL.luredash, COL.lurebiz, COL.meimate];
const TOOL_PATH = ["lurechat/", "lurebot/", "meimate-b/", "luredash/", "lurebiz/", "beautyos/"];
export const TOOL_PLAN = ["lurechat", "lurebot", "meimate-mobile", "luredash", "lurebiz", "meimate-store"];
/** 工具 → 方案輪播卡（價格文字來源）的索引。 */
const TOOL_PRICE_CARD = [0, 1, 4, 2, 3, 5];

export const TEAM_KEYS = ["ads", "social", "coach", "web", "seo"];
export const CASE_KEYS = ["garden", "sweeskin", "egroom", "museher", "scalp", "eyelash"];

/** 7 張價目圖（素材包 03），以 ASCII 檔名提供在 /assets/。 */
export const PRICE_IMAGES = [
  "01-lurechat.png", "02-lurebot.png", "03-lurebiz.png", "04-luredash.png",
  "05-meimate-designer.png", "06-meimate-customer.png", "07-meimate-store.png",
];
/** 原有 webhook 資產別名保留給已送出的訊息。 */
export const PLAN_PRICE_IMAGE: Record<string, string> = {
  lurechat: "01-lurechat.png",
  lurebot: "02-lurebot.png",
  lurebiz: "03-lurebiz.png",
  luredash: "04-luredash.png",
  "meimate-mobile": "05-meimate-designer.png",
  "meimate-customer": "06-meimate-customer.png",
  "meimate-store": "07-meimate-store.png",
};

export const INTRO_BASE = "https://www.lure.com.tw/assets/line-intro/";
export const EDITION_PLAN = {
  chat: "lurechat", bot: "lurebot", dash: "luredash", biz: "lurebiz",
  store: "meimate-store", designer: "meimate-mobile", customer: "meimate-customer",
} as const;
export const MEDIA_FILE: Record<keyof typeof EDITION_PLAN, string> = {
  chat: "lurechat", bot: "lurebot", dash: "luredash", biz: "lurebiz",
  store: "meistore", designer: "meidesign", customer: "meiclient",
};
export function planEdition(plan?: string | null) {
  return (Object.keys(EDITION_PLAN) as (keyof typeof EDITION_PLAN)[]).find(k => EDITION_PLAN[k] === plan);
}

export const SEGMENTS = ["designer", "salon", "chain", "skip"];
const SEGMENT_LABEL: Record<string, string> = Object.fromEntries(
  ["designer", "salon", "chain"].map((s, i) => [s, COPY.profile_question.options[i]]),
);

/** 方案輪播依店型排序（設計稿 09 備註）。 */
const SEGMENT_PLAN_ORDER: Record<string, string[]> = {
  designer: ["designer-pro", "lurechat"],
  salon: ["store-pro"],
  chain: ["team"],
};

function moveToFront<T>(items: T[], keys: string[], wanted: (string | undefined)[]): T[] {
  const order: number[] = [];
  for (const w of wanted) {
    const i = w ? keys.indexOf(w) : -1;
    if (i >= 0 && !order.includes(i)) order.push(i);
  }
  keys.forEach((_, i) => { if (!order.includes(i)) order.push(i); });
  return order.map((i) => items[i]);
}

export function createScreens(base = DEFAULT_BASE) {
  const S: Record<string, Msg[]> = Object.fromEntries(Object.entries(RAW).map(([k, v]) => [k, sanitize(v, base)]));
  // Old -preview aliases are host-specific. New outbound messages use the same
  // static JPEG for both fields. Each price JPEG is smaller than 1 MB.
  const introPrice = (file: string) => {
    const url = INTRO_BASE + file + "-price.jpg";
    return { type: "image", originalContentUrl: url, previewImageUrl: url };
  };
  S["10-price-image"][0] = introPrice("lurechat");
  const NAV = COPY.nav;
  const nav = (extra: [string, string][] = []) => navQR(NAV, extra);
  const get = (id: string) => clone(S[id]);

  const guide = (tab: string) => get("02-guide-" + (["home", "tools", "team"].includes(tab) ? tab : "home"));

  function grow(segment?: string | null): Msg[] {
    const label = segment ? SEGMENT_LABEL[segment] : undefined;
    const body = label ? COPY.grow.variants[segment!] : COPY.grow.body;
    return [flex(COPY.grow.title, bubble({ image: OG("marketing"), kicker: "找方向" + (label ? " · " + label : ""), title: COPY.grow.title, lines: [body], buttons: [
      btn(pb("免費健檢", "v=2&act=audit&tab=home", "免費健檢"), true),
      btn(pb("看工具", "v=2&act=tools_all&tab=tools", "看工具")),
      btn(pb("交給我們", "v=2&act=team_all&tab=team", "交給我們")),
    ] }), nav())];
  }

  function shop(segment?: string | null): Msg[] {
    const label = segment ? SEGMENT_LABEL[segment] : undefined;
    const body = label ? COPY.shop.variants[segment!] : COPY.shop.body;
    // 沙龍門市推薦 Store Pro（設計稿 08）；其他店型用 copy.shop.buttons。
    const buttons = segment === "salon"
      ? [
        btn(pb("看 Store Pro", "v=2&act=prices&tab=home&plan=store-pro", "看 Store Pro"), true),
        btn(uri("看官網", SITE("systems/", "oa_api_systems"))),
        btn(pb(NAV.human, "v=2&act=human", NAV.human)),
      ]
      : [
        btn(pb(COPY.shop.buttons[0], "v=2&act=tools_all&tab=tools", COPY.shop.buttons[0]), true),
        btn(pb(COPY.shop.buttons[1], "v=2&act=prices&tab=home", COPY.shop.buttons[1])),
        btn(pb(COPY.shop.buttons[2], "v=2&act=human", COPY.shop.buttons[2])),
      ];
    return [flex(COPY.shop.title, bubble({ image: OG("systems"), kicker: "找方向" + (label ? " · " + label : ""), title: COPY.shop.title, lines: [body], buttons }), nav())];
  }

  function pricing(opts: { plan?: string | null; segment?: string | null } = {}): Msg[] {
    const m = get("09-pricing-carousel");
    const bubbles = m[0].contents.contents;
    // A carousel's swipe position is never sent to the webhook. Bind the plan
    // to each bubble before reordering it. Avoid a global button tied to card 1.
    for (const [i, b] of bubbles.entries()) {
      const id = PLAN_IDS[i];
      if (id === "team") continue;
      const single = planEdition(id);
      const label = single ? "看價目圖" : "看組合介紹";
      const price = "v=2&act=" + (single ? "price_image" : "prices") + "&plan=" + id;
      b.footer.contents.unshift(btn(pb(label, price, label + "：" + PLAN_NAMES[id])));
      const tool = id === "meimate-mobile" ? "booking" : single;
      if (tool) {
        b.hero.action = pb("了解產品細節", "v=2&act=feature&tool=" + tool, "了解產品細節：" + PLAN_NAMES[id]);
        b.footer.contents.splice(1, 0, btn(b.hero.action));
      }
    }
    const wanted = [opts.plan ?? undefined, ...(opts.segment ? SEGMENT_PLAN_ORDER[opts.segment] ?? [] : [])];
    m[0].contents.contents = moveToFront(bubbles, PLAN_IDS, wanted);
    return m;
  }

  function priceImage(plan?: string | null): Msg[] {
    const edition = planEdition(plan);
    if (!edition || !plan) return pricing({ plan });
    const m = get("10-price-image");
    m[0] = introPrice(MEDIA_FILE[edition]);
    const actions: [string, string][] = edition === "customer"
      ? [["看設計師版", "v=2&act=feature&tool=meimate-designer"]]
      : [["申請試用", "v=2&act=apply&tab=home&plan=" + plan]];
    m[1].quickReply = nav(actions);
    m[1].text = edition === "customer" ? "Meimate 客戶版搭配設計師版免費使用。" :
      PLAN_NAMES[plan] + " · " + COPY.pricing.cards[PLAN_IDS.indexOf(plan)].price_line.split("\n")[0] + "。正式價格由客服確認。";
    return m;
  }

  function apply(plan: string, tab = "home"): Msg[] {
    const name = PLAN_NAMES[plan];
    return [flex("申請試用", bubble({ kicker: "申請試用 · 不用綁卡", title: COPY.apply.title.replace("{方案}", name), lines: [COPY.apply.body], buttons: [
      btn(pb(COPY.apply.buttons[0], "v=2&act=trial&tab=" + tab + "&plan=" + plan, "試用找客服：" + name), true),
      btn(pb(COPY.apply.buttons[1], "v=2&act=prices&tab=home", COPY.apply.buttons[1])),
      btn(pb(COPY.apply.buttons[2], "v=2&act=human", COPY.apply.buttons[2])),
    ] }), nav())];
  }

  function tools(first?: string | null): Msg[] {
    const m = get("13-tools-carousel");
    for (const b of m[1].contents.contents) {
      const feature = b.footer.contents[0].action;
      b.hero.action = pb("了解產品更多", feature.data, feature.displayText);
    }
    m[1].contents.contents = moveToFront(m[1].contents.contents, TOOL_KEYS, [first ?? undefined]);
    return m;
  }

  function feature(tool: string, title?: string): Msg[] {
    const i = TOOL_KEYS.indexOf(tool);
    const t = COPY.tools[tool];
    const card = COPY.pricing.cards[TOOL_PRICE_CARD[i]];
    const priceLine: string = card.price_line.split("\n")[0];
    const sp = priceLine.indexOf(" ");
    const lines: any[] = [t.desc, kv(priceLine.slice(0, sp), priceLine.slice(sp + 1))];
    const fit = /^適用 ([^。]+)。/.exec(card.desc);
    if (fit) lines.push(kv("適用", fit[1]));
    const short = t.name.split(" ")[0];
    return [flex((title ?? short) + " 功能", bubble({ image: OG(TOOL_IMG[i]), accent: TOOL_ACCENT[i], kicker: t.tagline, kickerColor: TOOL_ACCENT[i], title: title ?? t.name, lines, buttons: [
      btn(pb("申請試用", "v=2&act=apply&tab=tools&plan=" + TOOL_PLAN[i], "申請試用：" + short), true),
      btn(uri("看官網", SITE(TOOL_PATH[i], "oa_api_" + tool))),
      btn(pb("比較方案", "v=2&act=prices&tab=home", "比較方案")),
    ] }), nav())];
  }

  function services(first?: string | null): Msg[] {
    const m = get("15-services-carousel");
    m[1].contents.contents = moveToFront(m[1].contents.contents, TEAM_KEYS, [first ?? undefined]);
    return m;
  }

  function auditQuestion(n: number): Msg[] { return get("04-audit-q" + n); }

  function auditResult(r: AuditResult): Msg[] {
    const A = COPY.audit;
    const ins = A.insights.find((x: any) => x.key === r.insight);
    const title = A.result.title_template.replace("{insight}", ins.title);
    const body = r.insight === "unbooked" ? ins.body.replace("有些顧客", "有 " + r.unbooked + " 位顧客") : ins.body;
    const scoreRow = r.score === null
      ? [{ type: "box", layout: "horizontal", margin: "lg", alignItems: "flex-end", contents: [
        { type: "text", text: A.result.score_label, size: "sm", color: COL.sub, flex: 0 },
        { type: "text", text: "無法計算", size: "md", weight: "bold", color: COL.ink, align: "end" },
      ] }]
      : [
        { type: "box", layout: "horizontal", margin: "lg", alignItems: "flex-end", contents: [
          { type: "text", text: A.result.score_label, size: "sm", color: COL.sub, flex: 0 },
          { type: "text", text: String(r.score), size: "3xl", weight: "bold", color: COL.ink, align: "end" },
          { type: "text", text: "/100", size: "sm", color: COL.sub, flex: 0, margin: "sm" },
        ] },
        { type: "box", layout: "vertical", margin: "sm", height: "6px", backgroundColor: COL.soft, cornerRadius: "3px", contents: [
          { type: "box", layout: "vertical", contents: [], width: Math.max(1, r.score) + "%", height: "6px", backgroundColor: COL.orange, cornerRadius: "3px" },
        ] },
      ];
    return [flex("健檢結果：" + ins.title, bubble({
      kicker: "健檢結果", title,
      lines: [
        ...scoreRow,
        kv("預約轉換率", r.bookingRate), kv("到店率", r.visitRate), kv("每位新客成本", r.cac), kv("ROAS", r.roas),
        body,
        { type: "text", text: A.result.score_rule_note, size: "xxs", color: COL.sub, wrap: true, margin: "md" },
      ],
      buttons: [
        btn(pb(A.result.buttons[0], "v=2&act=audit_next&tool=" + r.tool, A.result.buttons[0]), true),
        btn(pb(A.result.buttons[1], "v=2&act=audit_share", A.result.buttons[1])),
        btn(pb(A.result.buttons[2], "v=2&act=audit_start", A.result.buttons[2])),
      ],
    }), { items: [
      { type: "action", action: uri("開官網健檢", SITE("audit/", "oa_api_audit")) },
      ...nav().items,
    ] })];
  }

  function quoteQuestion(n: number): Msg[] { return get("18-quote-q" + n); }

  function quoteCustom(): Msg[] {
    const q = COPY.quote.questions.find((x: any) => x.custom_prompt);
    return [text(q.custom_prompt, { items: [
      { type: "action", action: pb(NAV.back, "v=2&act=back") },
      { type: "action", action: pb(NAV.human, "v=2&act=human", NAV.human) },
    ] })];
  }

  /** answers：{service, goal, budget, timeline} 的選項索引；goal 可為自訂文字。 */
  function quoteSummary(ans: Record<string, any>, segment?: string | null): Msg[] {
    const Q = COPY.quote.questions;
    const pick = (key: string) => {
      const q = Q.find((x: any) => x.key === key);
      const v = ans[key];
      return typeof v === "number" ? q.options[v] : String(v ?? "");
    };
    const rows = [kv("服務", pick("service")), kv("目標", pick("goal")), kv("預算", pick("budget")), kv("時程", pick("timeline"))];
    if (segment && SEGMENT_LABEL[segment]) rows.push(kv("店型", SEGMENT_LABEL[segment]));
    return [flex(COPY.quote.summary.title, bubble({ kicker: "需求評估 · 確認", title: COPY.quote.summary.title, lines: [
      ...rows,
      { type: "separator", margin: "lg", color: COL.line },
      { type: "text", text: "確認送出後，Lulu 會把這些內容交給顧問。", size: "sm", color: COL.body, wrap: true, margin: "md" },
    ], buttons: [
      btn(pb("確認送出", "v=2&act=ticket&tab=team&confirm=1", "確認送出需求"), true),
      btn(pb("修改", "v=2&act=quote_edit", "修改")),
      btn(pb(NAV.human, "v=2&act=human", NAV.human)),
    ] }), nav())];
  }

  /** 轉交卡（20）：沿用 20-handoff 的結構，文字依 copy.handoff 的類型。 */
  function handoff(kind: "trial" | "buy" | "ticket" | "human" | "pending" | "failed", planName?: string): Msg[] {
    const m = get("20-handoff");
    m[0].text = String(COPY.handoff[kind]).replace("{方案}", planName ?? "");
    return m;
  }

  const plain = (t: string): Msg[] => [text(t, nav())];

  return {
    S, get, nav, guide, grow, shop, pricing, priceImage, apply, tools, feature, services,
    auditQuestion, auditResult, quoteQuestion, quoteCustom, quoteSummary, handoff, plain,
  };
}

export type Screens = ReturnType<typeof createScreens>;
