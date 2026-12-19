// Postback 解析：同時相容舊三頁圖文選單（v=1）與互動版 Flex（v=2）。
// 只接受白名單內的欄位與值；其他一律回 null（不回覆）。
import { COVER_KEYS, introForAction } from "./intro";
import { CASE_KEYS, PLAN_IDS, SEGMENTS, SELLABLE, TEAM_KEYS, TOOL_KEYS, PLAN_PRICE_IMAGE } from "./screens";

export type Postback = {
  v: 1 | 2;
  act: string;
  tab?: string;
  src?: string;
  plan?: string;
  seg?: string;
  img?: string;
  tool?: string;
  svc?: string;
  case?: string;
  q?: string;
  a?: number;
  n?: number;
  confirm?: boolean;
};

const TABS = ["home", "tools", "team"];

// v=1：舊三頁圖文選單（rich menu）與 v1 快速回覆
export const V1_ACTS: Record<string, string[]> = {
  home: ["guide", "audit", "grow", "shop", "prices", "apply", "support"],
  tools: ["guide", "chat", "bot", "booking", "dash", "biz", "store"],
  team: ["guide", "ads", "social", "coach", "web", "seo", "quote"],
};

// v=2：互動版 Flex 的 act
export const V2_ACTS = new Set([
  "tab", "guide", "menu", "back", "restart", "human", "handoff", "stop", "noop", "profile",
  "audit", "audit_start", "audit_ans", "audit_next", "audit_share", "audit_share_yes", "audit_share_no",
  "grow", "shop", "prices", "price_image", "apply", "trial", "buy", "ticket",
  "support", "support_progress", "support_refund",
  "tools_all", "feature", "view_image", "bundle_images", "more_videos", "team_all", "cases",
  "quote", "quote_start", "quote_ans", "quote_edit",
]);

const QUOTE_KEYS = ["service", "goal", "budget", "timeline"];
const TOOL_PARAM = new Set([...TOOL_KEYS, ...SELLABLE, "meimate"]);
const PRODUCT_KEYS = new Set([...PLAN_IDS, ...Object.keys(PLAN_PRICE_IMAGE)]);

export function parsePostback(data: unknown): Postback | null {
  if (typeof data !== "string" || data.length > 300) return null;
  const q = new URLSearchParams(data);
  const seen = new Set<string>();
  for (const k of q.keys()) { if (seen.has(k)) return null; seen.add(k); }
  const v = q.get("v");
  if (v === "1") return parseV1(q);
  if (v === "2") return parseV2(q);
  return null;
}

function parseV1(q: URLSearchParams): Postback | null {
  const allowed = new Set(["v", "act", "tab", "src", "plan"]);
  for (const k of q.keys()) if (!allowed.has(k)) return null;
  const tab = q.get("tab") ?? "";
  const act = q.get("act") ?? "";
  const src = q.get("src");
  const plan = q.get("plan");
  if (!TABS.includes(tab)) return null;
  if (src !== null && src !== "welcome") return null;
  const base = { v: 1 as const, act, tab, ...(src ? { src } : {}) };
  if (act === "tab" || act === "ticket") return plan === null ? base : null;
  if (act === "trial" || act === "buy") return plan && SELLABLE.includes(plan) ? { ...base, plan } : null;
  if (plan !== null) return null;
  return V1_ACTS[tab].includes(act) ? base : null;
}

function parseV2(q: URLSearchParams): Postback | null {
  if (q.get("act") === "view_image") {
    const img = q.get("img");
    return img && q.size === 3 && COVER_KEYS.has(img) ? { v: 2, act: "view_image", img } : null;
  }
  if (q.get("act") === "bundle_images") {
    return q.size === 3 && q.get("plan") === "designer-pro" ? { v: 2, act: "bundle_images", plan: "designer-pro" } : null;
  }
  const allowed = new Set(["v", "act", "tab", "src", "plan", "seg", "tool", "svc", "case", "q", "a", "n", "confirm"]);
  for (const k of q.keys()) if (!allowed.has(k)) return null;
  const act = q.get("act") ?? "";
  if (!V2_ACTS.has(act)) return null;
  const out: Postback = { v: 2, act };
  const tab = q.get("tab");
  if (tab !== null) { if (!TABS.includes(tab)) return null; out.tab = tab; }
  const src = q.get("src");
  if (src !== null) { if (src !== "welcome") return null; out.src = src; }
  const plan = q.get("plan");
  if (plan !== null) { if (!PRODUCT_KEYS.has(plan)) return null; out.plan = plan; }
  const seg = q.get("seg");
  if (seg !== null) { if (!SEGMENTS.includes(seg)) return null; out.seg = seg; }
  const tool = q.get("tool");
  if (act === "feature" || act === "audit_next" || act === "more_videos") {
    const intro = introForAction(tool ?? undefined);
    if (!tool || !intro) return null;
    if (act === "more_videos" && (intro === "booking" || intro === "meimate")) return null;
    out.tool = tool;
  } else if (tool !== null) { if (!TOOL_PARAM.has(tool)) return null; out.tool = tool; }
  const svc = q.get("svc");
  if (svc !== null) { if (!TEAM_KEYS.includes(svc)) return null; out.svc = svc; }
  const cs = q.get("case");
  if (cs !== null) { if (!CASE_KEYS.includes(cs)) return null; out.case = cs; }
  const qk = q.get("q");
  if (qk !== null) { if (!QUOTE_KEYS.includes(qk)) return null; out.q = qk; }
  const a = q.get("a");
  if (a !== null) { if (!/^\d{1,2}$/.test(a)) return null; out.a = Number(a); }
  const n = q.get("n");
  if (n !== null) { if (!/^\d{1,10}$/.test(n)) return null; out.n = Number(n); }
  const confirm = q.get("confirm");
  if (confirm !== null) { if (confirm !== "1") return null; out.confirm = true; }

  // 必要參數
  if (act === "profile" && !out.seg) return null;
  if ((act === "trial" || act === "buy") && !(out.plan && SELLABLE.includes(out.plan))) return null;
  if (act === "apply" && out.plan && !SELLABLE.includes(out.plan)) return null;
  if (act === "quote_ans" && (out.q === undefined || out.a === undefined)) return null;
  if (act === "audit_ans" && out.n === undefined) return null;
  if (act === "more_videos") {
    if (!n || !/^[2-5]$/.test(n)) return null;
    for (const field of q.keys()) if (!["v", "act", "tool", "n"].includes(field)) return null;
  }
  return out;
}
