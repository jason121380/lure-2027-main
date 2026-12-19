// 輸出所有畫面的 LINE 訊息 JSON 到 stdout：[{ name, messages }]
// 內容：30 個設計稿畫面（已移除非規格欄位、替換 PENDING-HOST），以及動態畫面：
// 健檢結果卡、需求摘要卡、6 張工具功能卡、7 張價目圖、依店型的 07／08、輪播排序範例、轉交卡各類型。
// 用法：bun run scripts/export-all-messages.ts > messages.json
//   然後逐一 POST https://api.line.me/v2/bot/message/validate/reply（body: {"messages": [...]}）。
import { attachCoverView, bundlePictures, coverImage, COVER_KEYS, bundleIntro, introduction } from "../src/intro";
import { computeAudit } from "../src/audit";
import { createScreens, DEFAULT_BASE, planEdition, PLAN_PRICE_IMAGE, SCREEN_IDS, TEAM_KEYS, TOOL_KEYS } from "../src/screens";

export function allMessages(base = (process.env.PUBLIC_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "")) {
  const V = createScreens(base);
  const out: { name: string; messages: any[] }[] = [];
  for (const id of SCREEN_IDS) out.push({ name: id, messages: V.get(id) });

  // 健檢結果卡（官網範例數字、各建議類別、分母為 0）
  const samples: [string, any][] = [
    ["05-audit-result:unbooked", { budget: 30000, messages: 120, bookings: 60, visits: 42, ticket: 1500 }],
    ["05-audit-result:no_messages", { budget: 10000, messages: 0, bookings: 0, visits: 0, ticket: 1500 }],
    ["05-audit-result:high_no_show", { budget: 10000, messages: 100, bookings: 90, visits: 30, ticket: 1500 }],
    ["05-audit-result:high_cac", { budget: 50000, messages: 100, bookings: 90, visits: 85, ticket: 500 }],
    ["05-audit-result:all_arrived", { budget: 10000, messages: 30, bookings: 30, visits: 30, ticket: 1500 }],
  ];
  for (const [name, v] of samples) out.push({ name, messages: V.auditResult(computeAudit(v)) });

  // 需求摘要卡
  out.push({ name: "19-quote-summary:options", messages: V.quoteSummary({ service: 0, goal: 0, budget: 1, timeline: 1 }, "salon") });
  out.push({ name: "19-quote-summary:custom-goal", messages: V.quoteSummary({ service: 3, goal: "想讓新客更快找到預約方式", budget: 3, timeline: 3 }, null) });
  out.push({ name: "18-quote-custom", messages: V.quoteCustom() });

  // 6 張工具功能卡
  for (const k of TOOL_KEYS) out.push({ name: "14-tool-feature:" + k, messages: V.feature(k) });

  // 7 款產品各含五組原生圖影與功能卡，另含兩種版本選擇畫面
  for (const key of ["chat", "bot", "dash", "biz", "store", "designer", "customer", "meimate", "booking"] as const) {
    out.push({ name: "14-intro:" + key, messages: introduction(V, key) });
    if (key !== "meimate" && key !== "booking") {
      for (const batch of [2, 3, 4, 5]) out.push({ name: "14-more:" + key + ":" + batch, messages: introduction(V, key, batch) });
    }
  }

  // 7 張價目圖
  for (const [plan] of Object.entries(PLAN_PRICE_IMAGE)) out.push({ name: "10-price-image:" + plan, messages: V.priceImage(plan) });

  // 實際送出的價目、申請及組合方案，包含短片與介紹圖。
  for (const plan of Object.keys(PLAN_PRICE_IMAGE)) {
    const key = planEdition(plan)!;
    out.push({ name: "14-image-pack:" + plan, messages: introduction(V, key, 1, "price_image") });
    if (key !== "customer") out.push({ name: "14-apply-pack:" + plan, messages: introduction(V, key, 1, "apply") });
  }
  for (const plan of ["designer-pro", "store-pro"]) {
    for (const apply of [false, true]) out.push({
      name: "14-bundle:" + plan + (apply ? ":apply" : ":prices"), messages: bundleIntro(V, plan, apply, true),
    });
  }

  // 店型個人化
  for (const seg of [null, "designer", "salon", "chain"]) {
    out.push({ name: "07-grow:" + (seg ?? "none"), messages: V.grow(seg) });
    out.push({ name: "08-shop:" + (seg ?? "none"), messages: V.shop(seg) });
  }

  // 輪播排序與方案
  out.push({ name: "09-pricing-carousel:default", messages: V.pricing() });
  out.push({ name: "09-pricing-carousel:salon", messages: V.pricing({ segment: "salon" }) });
  out.push({ name: "13-tools-carousel:biz-first", messages: V.tools("biz") });
  out.push({ name: "15-services-carousel:web-first", messages: V.services("web") });
  for (const plan of ["lurechat", "designer-pro", "meimate-store"]) out.push({ name: "11-apply:" + plan, messages: V.apply(plan) });

  // 轉交卡各類型
  out.push({ name: "20-handoff:trial", messages: V.handoff("trial", "lurechat") });
  out.push({ name: "20-handoff:buy", messages: V.handoff("buy", "Store Pro") });
  out.push({ name: "20-handoff:human", messages: V.handoff("human") });
  out.push({ name: "20-handoff:pending", messages: V.handoff("pending") });
  out.push({ name: "20-handoff:failed", messages: V.handoff("failed") });
  for (const key of COVER_KEYS) out.push({ name: "cover:" + key, messages: coverImage(key) });
  out.push({ name: "designer-pro:photos", messages: bundlePictures() });
  for (const entry of out) attachCoverView(entry.messages);
  return out;
}

if (import.meta.main) {
  process.stdout.write(JSON.stringify(allMessages(), null, 2) + "\n");
}
