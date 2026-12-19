// 事件處理：postback（v1／v2）、文字、follow。狀態存在 Store（oa_state），以 friend_code 識別。
import crypto from "node:crypto";
import { AUDIT_KEYS, checkAnswer, computeAudit, parseNumber, type AuditInput } from "./audit";
import { buttonRecord, learnButtons } from "./buttons";
import { attachCoverView, bundlePictures, coverImage, bundleIntro, introduction, introForAction, introForText } from "./intro";
import { parsePostback, type Postback } from "./postback";
import { COPY, PLAN_NAMES, EDITION_PLAN, planEdition, type Screens } from "./screens";
import { emptyState, type CaseRow, type State, type Store } from "./store";
import type { Msg } from "./flex";

export type LineApi = {
  reply(replyToken: string, messages: Msg[]): Promise<void>;
  loading(chatId: string, seconds?: number): Promise<void>;
  push?(to: string, messages: Msg[]): Promise<void>;
  displayName?(userId: string): Promise<string | null>;
  groupName?(groupId: string): Promise<string | null>;
  groupMemberName?(groupId: string, userId: string): Promise<string | null>;
  /** 本月訊息則數：limit 是上限（null＝沒有上限），used 是已用。 */
  quota?(): Promise<{ limit: number | null; used: number } | null>;
  /** 群組人數：推播到群組時，LINE 用人數計算訊息則數。 */
  groupMemberCount?(groupId: string): Promise<number | null>;
};
export type Log = (event: string, fields?: Record<string, unknown>) => void;
export type EventResult = { result: string; act?: string };

export function friendCode(userId: string, salt: string) {
  return "f_" + crypto.createHmac("sha256", salt).update(userId).digest("hex").slice(0, 20);
}

/** 畫面描述（存在 back_stack，供「上一步」重畫）。不含健檢原始數字。 */
type Desc = { k: string; [p: string]: any };

const WEBSITE_TRIAL = /^您好[，,]\s*我想申請試用/;
const EXPLICIT_BUY = /^(我想|我要|想要|我)(直接)?訂閱/;
const HUMAN_WORDS = new Set(["真人", "聯繫客服", "我想聯繫客服"]);
/** 官網的 LINE 草稿結尾會帶「（來源代碼：頁面/按鈕）」。 */
const WEB_SOURCE = /來源代碼[：:]\s*([A-Za-z0-9/_-]{1,60})/;
const STACK_MAX = 15;
/** 同一件事在這段時間內重複送出就擋下；超過就當成新的一次詢問。 */
const SESSION_GAP = 30 * 60_000;
const QUOTE_KEYS = ["service", "goal", "budget", "timeline"];
const CUSTOM_MAX = 100;

export function createHandler(opts: {
  store: Store; line: LineApi; salt: string; screens: Screens; sendFollowWelcome?: boolean; log?: Log;
  /** 新案件建立後呼叫（通知員工群組）。失敗不影響回覆顧客。 */
  onCase?: (c: CaseRow, userId: string) => Promise<void>;
  /** 群組事件（記下官方帳號在哪些群組）。 */
  onGroup?: (ev: any) => Promise<EventResult>;
  /** 對話紀錄（後台「OA 對話」）。失敗不影響回覆顧客。 */
  record?: (m: { friend_code: string; userId: string; direction: "in" | "out"; text: string; groupId?: string; is_button?: boolean }) => Promise<void>;
}) {
  const { store, line, salt, screens: V } = opts;
  const log: Log = opts.log ?? (() => {});
  const sendFollowWelcome = !!opts.sendFollowWelcome;

  const segmentOf = (s: State) => (s.segment && s.segment !== "skip" ? s.segment : null);

  function render(d: Desc, s: State, fresh: boolean): Msg[] {
    switch (d.k) {
      case "welcome": return V.get("01-welcome");
      case "guide": return V.guide(d.tab);
      case "audit_intro": return V.get("03-audit-intro");
      case "audit_q": return V.auditQuestion(d.n);
      case "audit_share": return V.get("06-audit-share");
      case "grow": return V.grow(segmentOf(s));
      case "shop": return V.shop(segmentOf(s));
      case "prices": case "price_image": case "apply": {
        const edition = planEdition(d.plan);
        if (edition) return introduction(V, edition, fresh && !s.answers.opt_out ? 1 : 0, d.k, d.tab);
        if (d.plan === "designer-pro" || d.plan === "store-pro") {
          return bundleIntro(V, d.plan, d.k === "apply", fresh && !s.answers.opt_out);
        }
        return V.pricing({ plan: d.plan, segment: segmentOf(s) });
      }
      case "support": return V.get("12-support");
      case "support_progress": return V.plain(COPY.support.progress_reply);
      case "support_refund": return V.plain(COPY.support.refund_reply);
      case "tools": return V.tools(d.first);
      case "feature": {
        // A direct product button remains usable after a case has been created.
        // This neither closes the case nor resumes unsolicited or generic replies.
        const videos = fresh && !s.answers.opt_out;
        return introduction(V, d.tool, videos ? (d.batch ?? 1) : 0);
      }
      case "services": return V.services(d.first);
      case "cases": return V.get("16-cases-carousel");
      case "quote_intro": return V.get("17-quote-intro");
      case "quote_q": return V.quoteQuestion(d.n);
      case "quote_custom": return V.quoteCustom();
      case "quote_summary": return V.quoteSummary(s.answers.quote ?? {}, segmentOf(s));
      case "unknown": return V.get("21-unknown");
      default: return V.guide("home");
    }
  }

  /** 顯示畫面時同步流程狀態：離開健檢就清掉原始數字。 */
  function enter(d: Desc, s: State) {
    if (d.k === "audit_q") {
      s.flow = "audit"; s.step = d.n;
      const a = s.answers.audit ?? {};
      AUDIT_KEYS.forEach((k, i) => { if (i + 1 >= d.n) delete a[k]; });
      s.answers.audit = a;
      return;
    }
    if (s.answers.audit) delete s.answers.audit;
    if (d.k === "quote_q") { s.flow = "quote"; s.step = d.n; return; }
    if (d.k === "quote_custom") { s.flow = "quote_custom"; s.step = 2; return; }
    if (d.k === "quote_summary") { s.flow = "quote"; s.step = 5; return; }
    s.flow = null; s.step = null;
  }

  function show(d: Desc, s: State, push = true): Msg[] {
    enter(d, s);
    if (push) {
      const top = s.back_stack[s.back_stack.length - 1];
      if (!top || JSON.stringify(top) !== JSON.stringify(d)) s.back_stack.push(d);
      if (s.back_stack.length > STACK_MAX) s.back_stack.splice(0, s.back_stack.length - STACK_MAX);
    }
    return render(d, s, push);
  }

  async function handoff(s: State, userId: string, intent: string, o: { plan?: string | null; category?: string | null; summary?: Record<string, any> } = {}): Promise<Msg[]> {
    const plan = o.plan ?? null;
    try {
      const open = await store.findOpenCase(s.friend_code, intent, plan);
      // 30 分鐘內重複：擋下（只記次數）。超過 30 分鐘：當成新的一次詢問，照常建立並通知。
      if (open && Date.now() - Date.parse(open.pinged_at ?? open.created_at) < SESSION_GAP) {
        await store.pingCase(open.id);
        return V.handoff("pending");
      }
      const created = await store.createCase({ friend_code: s.friend_code, intent, plan, category: o.category ?? null, summary: o.summary ?? {} });
      s.handed_off = true;
      if (opts.onCase) await opts.onCase(created, userId).catch((e: any) => log("notify_failed", { err: String(e?.message ?? e).slice(0, 120) }));
      const kind = intent === "trial" || intent === "buy" || intent === "human" ? intent : intent === "inquiry" ? "human" : "ticket";
      const name = plan === "website" ? "官網選定的方案" : plan ? PLAN_NAMES[plan] ?? plan : undefined;
      return V.handoff(kind as any, name);
    } catch (e: any) {
      log("handoff_failed", { intent, err: String(e?.message ?? e).slice(0, 120) });
      return V.handoff("failed");
    }
  }

  function quoteSummaryFields(s: State) {
    const ans = s.answers.quote ?? {};
    const out: Record<string, string> = {};
    for (const key of QUOTE_KEYS) {
      const q = COPY.quote.questions.find((x: any) => x.key === key);
      const v = ans[key];
      if (v !== undefined) out[key] = typeof v === "number" ? q.options[v] : String(v);
    }
    const seg = segmentOf(s);
    if (seg) out.segment = seg;
    const ctx = s.answers.quote_ctx ?? {};
    if (ctx.svc) out.from_service = ctx.svc;
    if (ctx.case) out.from_case = ctx.case;
    return out;
  }

  function nextQuote(s: State, answeredIndex: number): Msg[] {
    const ans = s.answers.quote ?? {};
    for (let i = answeredIndex + 1; i < QUOTE_KEYS.length; i++) if (ans[QUOTE_KEYS[i]] === undefined || s.answers.quote_editing) return show({ k: "quote_q", n: i + 1 }, s);
    delete s.answers.quote_editing;
    return show({ k: "quote_summary" }, s);
  }

  async function auditAnswer(s: State, value: number | null, userId: string): Promise<Msg[]> {
    const n = s.step ?? 1;
    const a: Partial<AuditInput> = s.answers.audit ?? {};
    if (value === null) return [{ type: "text", text: COPY.audit.invalid }, ...V.auditQuestion(n)];
    if (!checkAnswer(n, value, a)) return V.auditQuestion(n);
    (a as any)[AUDIT_KEYS[n - 1]] = value;
    s.answers.audit = a;
    if (n < 5) return show({ k: "audit_q", n: n + 1 }, s);
    await line.loading(userId).catch(() => {});
    const r = computeAudit(a as AuditInput);
    // 送出結果卡後立即清除原始數字；只留下建議類別。
    delete s.answers.audit;
    s.answers.audit_insight = r.insight;
    s.flow = null; s.step = null;
    s.back_stack = s.back_stack.filter((d) => d.k !== "audit_q");
    if (s.back_stack[s.back_stack.length - 1]?.k !== "audit_intro") s.back_stack.push({ k: "audit_intro" });
    return V.auditResult(r);
  }

  function currentProduct(s: State) {
    const top = s.back_stack.at(-1);
    if (top?.k === "feature") return top;
    if (top && ["apply","prices","price_image"].includes(top.k)) {
      const tool = planEdition(top.plan);
      if (tool) return { k: "feature", tool, batch: 1 };
    }
  }

  const SLOW = new Set(["prices", "tools", "services", "cases"]);

  async function onPostback(pb: Postback, s: State, userId: string): Promise<Msg[] | null> {
    const go = async (d: Desc) => {
      if (SLOW.has(d.k)) await line.loading(userId).catch(() => {});
      return show(d, s);
    };
    if (pb.v === 1) {
      const tab = pb.tab!;
      switch (pb.act) {
        case "tab": return null;
        case "guide": return go({ k: "guide", tab });
        case "trial": case "buy": return handoff(s, userId, pb.act, { plan: pb.plan });
        case "ticket": return handoff(s, userId, "ticket");
        case "audit": return go({ k: "audit_intro" });
        case "grow": return go({ k: "grow" });
        case "shop": return go({ k: "shop" });
        case "prices": case "apply": return go({ k: "prices" });
        case "support": return go({ k: "support" });
        case "quote": return go({ k: "quote_intro" });
      }
      if (tab === "tools") {
        const tool = introForAction(pb.act);
        return tool ? go({ k: "feature", tool }) : go({ k: "tools" });
      }
      if (tab === "team") return go({ k: "services", first: pb.act });
      return null;
    }

    switch (pb.act) {
      case "tab": case "noop": return null;
      case "view_image": return s.answers.opt_out ? null : coverImage(pb.img!);
      case "bundle_images": return s.answers.opt_out ? null : bundlePictures();
      case "guide": return go({ k: "guide", tab: pb.tab ?? "home" });
      case "menu": delete s.answers.opt_out; return go({ k: "guide", tab: pb.tab ?? "home" });
      case "restart": {
        const keep = { segment: s.segment, opt_out: s.answers.opt_out };
        Object.assign(s, emptyState(s.friend_code), { segment: keep.segment });
        if (keep.opt_out) s.answers.opt_out = true;
        return go({ k: "guide", tab: "home" });
      }
      case "back": {
        s.back_stack.pop();
        const prev = s.back_stack[s.back_stack.length - 1];
        if (!prev) return go({ k: "guide", tab: "home" });
        return show(prev, s, false);
      }
      case "human": case "handoff": return handoff(s, userId, "human");
      case "stop": return stop(s);
      case "profile":
        s.segment = pb.seg!;
        return go({ k: "guide", tab: "home" });
      case "audit": return go({ k: "audit_intro" });
      case "audit_start": s.answers.audit = {}; return go({ k: "audit_q", n: 1 });
      case "audit_ans":
        if (s.flow !== "audit") return go({ k: "audit_intro" });
        return auditAnswer(s, parseNumber(String(pb.n)), userId);
      case "audit_next": case "feature": case "more_videos": {
        const tool = introForAction(pb.tool);
        if (!tool) return null;
        if (pb.act === "more_videos") {
          if (s.answers.opt_out || s.flow) return null;
          // 舊按鈕或重複點擊不可跨產品或跳過上一組。
          const current = currentProduct(s);
          if (current?.k !== "feature" || current.tool !== tool || pb.n !== (current.batch ?? 1) + 1) return null;
          return go({ k: "feature", tool, batch: pb.n });
        }
        return go({ k: "feature", tool });
      }
      case "audit_share":
        if (!s.answers.audit_insight) return go({ k: "audit_intro" });
        return go({ k: "audit_share" });
      case "audit_share_yes": {
        const category = s.answers.audit_insight;
        if (!category) return go({ k: "audit_intro" });
        // 只存建議類別，不存原始數字或分數
        return handoff(s, userId, "audit", { category, summary: { category } });
      }
      case "audit_share_no":
        delete s.answers.audit_insight;
        return go({ k: "guide", tab: "home" });
      case "grow": return go({ k: "grow" });
      case "shop": return go({ k: "shop" });
      case "prices": return go({ k: "prices", ...(pb.plan ? { plan: pb.plan } : {}) });
      case "price_image": return go({ k: "price_image", plan: pb.plan });
      case "apply":
        if (!pb.plan) return go({ k: "prices" });
        return go({ k: "apply", plan: pb.plan, tab: pb.tab ?? "home" });
      case "trial": case "buy": return handoff(s, userId, pb.act, { plan: pb.plan });
      case "ticket": {
        const confirmed = pb.confirm && s.answers.quote && QUOTE_KEYS.every((k) => s.answers.quote[k] !== undefined);
        if (pb.confirm && !confirmed) return go({ k: "quote_intro" });
        const summary = confirmed ? quoteSummaryFields(s) : {};
        const out = await handoff(s, userId, "ticket", { category: confirmed ? summary.service : null, summary });
        if (confirmed && s.handed_off) { s.flow = null; s.step = null; }
        return out;
      }
      case "support": return go({ k: "support" });
      case "support_progress": return go({ k: "support_progress" });
      case "support_refund": return go({ k: "support_refund" });
      case "tools_all": return go({ k: "tools" });
      case "team_all": return go({ k: "services" });
      case "cases": return go({ k: "cases" });
      case "quote":
        s.answers.quote_ctx = { ...(pb.svc ? { svc: pb.svc } : {}), ...(pb.case ? { case: pb.case } : {}) };
        return go({ k: "quote_intro" });
      case "quote_start":
        s.answers.quote = {};
        delete s.answers.quote_editing;
        return go({ k: "quote_q", n: 1 });
      case "quote_edit":
        s.answers.quote_editing = true;
        return go({ k: "quote_q", n: 1 });
      case "quote_ans": {
        const i = QUOTE_KEYS.indexOf(pb.q!);
        const q = COPY.quote.questions[i];
        if (pb.a! >= q.options.length) return null;
        s.answers.quote = s.answers.quote ?? {};
        if (q.custom_prompt && pb.a === q.options.length - 1) return go({ k: "quote_custom" });
        s.answers.quote[q.key] = pb.a;
        return nextQuote(s, i);
      }
    }
    return null;
  }

  function stop(s: State): Msg[] {
    s.answers.opt_out = true;
    delete s.answers.audit;
    s.flow = null; s.step = null;
    return V.plain(COPY.keywords["停止"]);
  }

  async function onText(raw: string, s: State, userId: string): Promise<{ msgs: Msg[] | null; act: string }> {
    const t = raw.trim();
    const K = COPY.keywords;
    const withText = (kw: string, msgs: Msg[]) => [{ type: "text", text: K[kw] }, ...msgs];
    if (t === "選單" || t === "回選單") delete s.answers.opt_out;
    if (t === "選單" || t === "回選單") return { act: "kw_menu", msgs: withText("選單", show({ k: "guide", tab: "home" }, s)) };
    if (t === "健檢") return { act: "kw_audit", msgs: withText("健檢", show({ k: "audit_intro" }, s)) };
    if (/^(?:直接看價格|方案與價格|看方案|看價格|比較方案|所有方案)$/.test(t)) return { act: "kw_prices", msgs: show({ k: "prices" }, s) };
    if (t === "價格" || t === "試用") {
      await line.loading(userId).catch(() => {});
      return { act: t === "價格" ? "kw_prices" : "kw_trial", msgs: withText(t, show({ k: "prices" }, s)) };
    }
    if (HUMAN_WORDS.has(t)) return { act: "kw_human", msgs: await handoff(s, userId, "human") };
    if (t === "停止") return { act: "kw_stop", msgs: stop(s) };
    const source = WEB_SOURCE.exec(t)?.[1];
    const web = source ? { source } : {};
    if (WEBSITE_TRIAL.test(t)) return { act: "web_trial", msgs: await handoff(s, userId, "trial", { plan: "website", summary: web }) };
    if (EXPLICIT_BUY.test(t)) return { act: "web_buy", msgs: await handoff(s, userId, "buy", { plan: "website", summary: web }) };
    if (source) {
      const reply = await handoff(s, userId, "inquiry", { summary: web });
      const named = t.split(/(?:來源代碼|諮詢編號|Inquiry ID)/)[0];
      const matches = named.match(/lure(?:dash|biz|chat|bot)|meimate(?:\s*(?:客戶|設計師|電腦|門市|手機|店家)[端版]?)?/gi);
      if (matches?.length === 1 && /了解|瞭解|介紹|功能|方案|細節/.test(named) && !s.answers.opt_out && !s.flow) {
        const tool = introForText(matches[0]);
        if (tool) {
          const media = show({ k: "feature", tool }, s);
          if (media.length === 5) {
            const note = reply.find(m => m.type === "text")?.text;
            if (note) media[4].contents.body.contents.push({ type: "text", text: note, size: "sm", wrap: true, margin: "md" });
          } else if (reply[0]?.type === "text") media.unshift({ type:"text", text:reply[0].text });
          return { act: "web_inquiry", msgs: media };
        }
      }
      return { act: "web_inquiry", msgs: reply };
    }

    if (s.flow === "audit" && s.step && s.step >= 1 && s.step <= 5) {
      return { act: "audit_input", msgs: await auditAnswer(s, parseNumber(t), userId) };
    }
    if (s.flow === "quote_custom") {
      const custom = t.slice(0, CUSTOM_MAX);
      if (!custom) return { act: "quote_custom", msgs: V.quoteCustom() };
      s.answers.quote = s.answers.quote ?? {};
      s.answers.quote.goal = custom;
      return { act: "quote_custom", msgs: nextQuote(s, QUOTE_KEYS.indexOf("goal")) };
    }

    const viewing = currentProduct(s);
    const choosing = viewing?.tool === "booking" || viewing?.tool === "meimate";
    if (viewing && !choosing && /^(?:再看\s*[3３三]\s*支|繼續看圖和影片)$/.test(t)) {
      const batch = (viewing.batch ?? 1) + 1;
      if (batch > 5 || s.answers.opt_out || s.flow) return { act: "intro_paused", msgs: null };
      return { act: "kw_more_videos", msgs: show({ k: "feature", tool: viewing.tool, batch }, s) };
    }
    const short = t.normalize("NFKC").replace(/\s+/g, "").replace(/[?!.。]+$/, "");
    const askPrice = /^(?:相關方案|看價目圖|價目圖|看相關方案)$/.test(short);
    const askDetail = /^(?:我想|想|請)?(?:看功能|了解產品更多|了解更多|了解產品細節|產品細節|看介紹影片|看產品介紹|更多介紹|產品介紹)$/.test(short);
    const explicit = /(?:^回覆私訊$|介紹|影片|圖卡|圖片|方案|價目|價格|多少錢|功能|月費|費用|了解|瞭解|細節)/.test(short);
    if (s.handed_off && !explicit && !choosing) return { act: "unknown", msgs: null };
    if (!s.flow && !s.answers.opt_out && (askPrice || askDetail)) {
      if (viewing && !choosing) {
        const d = askPrice ? { k: "price_image", plan: EDITION_PLAN[viewing.tool as keyof typeof EDITION_PLAN] } : { k: "feature", tool: viewing.tool };
        return { act:"kw_details", msgs:show(d, s) };
      }
      return { act:"kw_choices", msgs:show(choosing ? { k:"feature", tool:viewing!.tool } : { k:askPrice ? "prices" : "tools" },s) };
    }
    const tool = introForText(t, choosing);
    if (tool) {
      if (s.answers.opt_out || s.flow) return { act: "intro_paused", msgs: null };
      const price = /價目圖|相關方案/.test(short) && tool !== "booking" && tool !== "meimate";
      return { act: "kw_feature", msgs: show(price ? { k: "price_image", plan: EDITION_PLAN[tool as keyof typeof EDITION_PLAN] } : { k: "feature", tool }, s) };
    }
    if (s.handed_off || s.asked_once) return { act: "unknown", msgs: null };
    s.asked_once = true;
    return { act: "unknown", msgs: show({ k: "unknown" }, s) };
  }

  /** 回覆的文字版：文字訊息取原文，Flex／圖片取 altText。 */
  const summarize = (msgs: Msg[]) => msgs.map((m) => m.type === "text" ? m.text : m.altText ?? `［${m.type}］`).join("\n");
  async function record(code: string, userId: string, direction: "in" | "out", text: string, button = false) {
    if (!opts.record || !text) return;
    await opts.record({ friend_code: code, userId, direction, text: text.slice(0, 2000), ...(button ? { is_button: true } : {}) }).catch((e) => log("record_error", { err: String(e?.message ?? e).slice(0, 120) }));
  }

  return async function handleEvent(ev: any): Promise<EventResult> {
    if (ev?.source?.type === "group") {
      const g = ev.source.groupId;
      if (opts.record && typeof g === "string" && /^C[0-9a-f]{32}$/.test(g) && ev.type === "message" && ev.message?.type === "text")
        await opts.record({ friend_code: g, groupId: g, userId: String(ev.source.userId ?? ""), direction: "in", text: String(ev.message.text ?? "").slice(0, 2000) })
          .catch((e) => log("record_error", { err: String(e?.message ?? e).slice(0, 120) }));
      if (opts.onGroup) return opts.onGroup(ev);
    }
    if (ev?.source?.type !== "user" || !ev.source.userId) return { result: "ignored-source" };
    if (ev.mode && ev.mode !== "active") return { result: "ignored-standby" };
    if (!ev.webhookEventId) return { result: "ignored-noid" };
    if (!(await store.markEvent(ev.webhookEventId))) return { result: "duplicate" };
    const userId: string = ev.source.userId;
    const code = friendCode(userId, salt);

    if (ev.type === "follow") {
      await record(code, userId, "in", ev.follow?.isUnblocked ? "（解除封鎖）" : "（加入好友）");
      if (!sendFollowWelcome) return { result: "follow-no-reply" };
      if (ev.follow?.isUnblocked) return { result: "follow-returning" };
      if (!ev.replyToken) return { result: "no-token" };
      const s = await store.getState(code);
      const msgs = show({ k: "welcome" }, s);
      await store.saveState(s);
      await line.reply(ev.replyToken, attachCoverView(msgs));
      learnButtons(msgs);
      await record(code, userId, "out", summarize(msgs));
      return { result: "welcomed" };
    }
    if (ev.type === "unfollow") { await record(code, userId, "in", "（封鎖）"); return { result: "unfollow" }; }

    const s = await store.getState(code);
    const before = JSON.stringify(s);
    let msgs: Msg[] | null = null;
    let act: string | undefined;
    if (ev.type === "postback") {
      const pb = parsePostback(ev.postback?.data);
      if (!pb) return { result: "postback-rejected" };
      act = "v" + pb.v + ":" + pb.act;
      await record(code, userId, "in", buttonRecord(String(ev.postback.data)), true);
      msgs = await onPostback(pb, s, userId);
    } else if (ev.type === "message" && ev.message?.type === "text") {
      await record(code, userId, "in", String(ev.message.text ?? ""));
      // Only a LINE message received through the signed webhook confirms the draft was sent.
      const ticket = /(?:諮詢編號|Inquiry ID)[：:]\s*([a-f0-9]{24})(?![a-f0-9])/i.exec(String(ev.message.text ?? ""))?.[1];
      if (ticket) await store.activity.claimLine(ticket.toLowerCase(), "oa/" + code)
        .catch(() => log("inquiry_link_failed"));
      const r = await onText(String(ev.message.text ?? ""), s, userId);
      msgs = r.msgs; act = r.act;
    } else {
      if (ev.type === "message") await record(code, userId, "in", `［${ev.message?.type ?? "訊息"}］`);
      return { result: "ignored-type" };
    }
    if (JSON.stringify(s) !== before) await store.saveState(s);
    if (!msgs || !msgs.length) return { result: "no-reply", act };
    if (msgs.length > 5) msgs = msgs.slice(0, 5);
    if (!ev.replyToken) return { result: "no-token", act };
    await line.reply(ev.replyToken, attachCoverView(msgs));
    learnButtons(msgs);
    await record(code, userId, "out", summarize(msgs));
    return { result: "replied", act };
  };
}
