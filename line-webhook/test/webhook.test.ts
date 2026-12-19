import { beforeEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assetFor, createFetch, verifySignature } from "../src/app";
import { computeAudit, parseNumber } from "../src/audit";
import { attachCoverView } from "../src/intro";
import { createHandler, friendCode } from "../src/handler";
import { parsePostback, V1_ACTS } from "../src/postback";
import { COPY, createScreens, DEFAULT_BASE, PRICE_IMAGES, RAW, SCREEN_IDS, sanitize } from "../src/screens";
import { memoryStore, postgresStore, sslFor } from "../src/store";
import { allMessages } from "../scripts/export-all-messages";

const SECRET = "test-secret-0123456789abcdef";
const SALT = "test-salt";
const USER = "U" + "a".repeat(32);
const BASE = DEFAULT_BASE;
const ROOT = path.join(import.meta.dir, "..");

type Ctx = ReturnType<typeof setup>;
function setup(o: { sendFollowWelcome?: boolean; failCases?: boolean } = {}) {
  const store = memoryStore();
  if (o.failCases) store.createCase = async () => { throw new Error("db down"); };
  const replies: any[][] = [];
  const loadings: string[] = [];
  const logs: string[] = [];
  const line = {
    async reply(_t: string, m: any[]) { replies.push(m); },
    async loading(chatId: string) { loadings.push(chatId); },
  };
  const log = (event: string, f: any = {}) => logs.push(JSON.stringify({ event, ...f }));
  const handleEvent = createHandler({ store, line, salt: SALT, screens: createScreens(BASE), sendFollowWelcome: o.sendFollowWelcome, log });
  const fetch = createFetch({ secret: SECRET, store, handleEvent, log });
  let n = 0;
  const send = async (ev: any) => {
    const body = JSON.stringify({ destination: "Uxxx", events: [{ webhookEventId: "ev" + ++n + "-" + Math.random(), replyToken: "rt" + n, mode: "active", source: { type: "user", userId: USER }, timestamp: Date.now(), ...ev }] });
    const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
    const before = replies.length;
    const res = await fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": sig } }));
    expect(res.status).toBe(200);
    return replies.length > before ? replies[replies.length - 1] : null;
  };
  const pb = (data: string) => send({ type: "postback", postback: { data } });
  const say = (t: string) => send({ type: "message", message: { type: "text", id: "m", text: t } });
  const code = friendCode(USER, SALT);
  const state = () => store.states.get(code)!;
  return { store, replies, loadings, logs, fetch, send, pb, say, code, state };
}

const strip = (m: any) => JSON.parse(JSON.stringify(m));
const textOf = (msgs: any[] | null) => JSON.stringify(msgs ?? []);
const S = createScreens(BASE);
const raw = (id: string) => sanitize(RAW[id], BASE);
const flexTitle = (msgs: any[]) => msgs.filter((m) => m.type === "flex").map((m) => m.altText);

const PUBLIC_MEDIA = "https://www.lure.com.tw/assets/line-intro/";
const PRICE_FILES: Record<string, string> = {
  lurechat: "lurechat", lurebot: "lurebot", luredash: "luredash", lurebiz: "lurebiz",
  "meimate-mobile": "meidesign", "meimate-customer": "meiclient", "meimate-store": "meistore",
};
const priceMessage = (file: string) => ({
  type: "image",
  originalContentUrl: PUBLIC_MEDIA + file + "-price.jpg",
  previewImageUrl: PUBLIC_MEDIA + file + "-price.jpg",
});

function verifyMedia(messages: any[] | null, file: string, batch = 1, price = false) {
  expect(messages).not.toBeNull();
  const reply = messages!;
  if (price) expect(reply[0]).toEqual(priceMessage(file));
  const base = PUBLIC_MEDIA + file;
  const count = batch === 5 ? 1 : 2;
  const offset = price ? 1 : 0;
  expect(reply.map(m => m.type)).toEqual([
    ...(price ? ["image"] : []), ...Array(count).fill("video"), ...Array(count).fill("image"), ...(price ? [] : ["flex"]),
  ]);
  for (let i = 0; i < count; i++) {
    const index = String((batch - 1) * 2 + i + 1).padStart(2, "0");
    expect(reply[i + offset]).toEqual({
      type: "video", originalContentUrl: base + "-v" + index + ".mp4", previewImageUrl: base + "-v" + index + ".jpg",
    });
    const url = base + "-s" + index + ".jpg";
    const picture = reply[offset + count + i];
    expect(picture).toMatchObject({ type: "image", originalContentUrl: url, previewImageUrl: url });
    expect(picture.action).toBeUndefined();
    expect(picture.uri).toBeUndefined();
  }
  for (const m of reply.slice(0, -1)) expect(m.quickReply).toBeUndefined();
  const qr = reply.at(-1)!.quickReply.items.map((x: any) => x.action);
  expect(qr.slice(-4).map((x: any) => x.label)).toEqual(["上一步", "重來", "回選單", "找真人"]);
  for (const a of qr) expect(parsePostback(a.data)).not.toBeNull();
  return qr;
}

function verify(messages: any[] | null, file: string, batch = 1) {
  const qr = verifyMedia(messages, file, batch);
  expect(qr.map((x: any) => x.label)).toEqual([
    ...(batch === 5 ? [] : ["繼續看圖和影片"]), "相關方案", "上一步", "重來", "回選單", "找真人",
  ]);
  if (batch < 5) expect(parsePostback(qr[0].data)).toMatchObject({ act: "more_videos", n: batch + 1 });
  const related = qr.find((item: any) => item.label === "相關方案");
  const plan = Object.entries(PRICE_FILES).find(([, prefix]) => prefix === file)![0];
  expect(parsePostback(related.data)).toMatchObject({ act: "price_image", plan });
  return qr[0].data;
}

// ---------------------------------------------------------------- 驗簽與 HTTP
describe("HTTP", () => {
  let c: Ctx;
  beforeEach(() => { c = setup(); });

  test("驗簽通過回 200，失敗回 401", async () => {
    const body = JSON.stringify({ events: [] });
    const good = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
    expect((await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": good } }))).status).toBe(200);
    expect((await c.fetch(new Request("http://x/", { method: "POST", body, headers: { "x-line-signature": good } }))).status).toBe(200);
    expect((await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": "AAAA" } }))).status).toBe(401);
    expect((await c.fetch(new Request("http://x/webhook", { method: "POST", body }))).status).toBe(401);
    const tampered = crypto.createHmac("sha256", "wrong").update(body).digest("base64");
    expect((await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": tampered } }))).status).toBe(401);
    expect(verifySignature(new TextEncoder().encode(body), good, undefined)).toBe(false);
  });

  test("GET /healthz 與 GET /", async () => {
    for (const p of ["/healthz", "/"]) {
      const r = await c.fetch(new Request("http://x" + p));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true, service: "lure-line-webhook", version: "2.2.1", db: "memory", dbOk: true });
    }
  });

  test("GET /assets/price-list.png 與 7 張產品圖（含 -preview）", async () => {
    const r = await c.fetch(new Request("http://x/assets/price-list.png"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("public, max-age=86400");
    const buf = new Uint8Array(await r.arrayBuffer());
    expect(Buffer.compare(Buffer.from(buf), fs.readFileSync(path.join(ROOT, "assets/01-lurechat.png")))).toBe(0);
    expect(PRICE_IMAGES).toHaveLength(7);
    for (const f of PRICE_IMAGES) {
      for (const name of [f, f.replace(".png", "-preview.png")]) {
        const res = await c.fetch(new Request("http://x/assets/" + name));
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("image/png");
        const b = new Uint8Array(await res.arrayBuffer());
        expect([...b.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
        expect(b.byteLength).toBeLessThan(1024 * 1024); // previewImageUrl < 1MB
      }
    }
  });

  test("assets 拒絕路徑穿越與未知檔名", async () => {
    for (const p of ["/assets/../src/index.ts", "/assets/..%2Fpackage.json", "/assets/%2e%2e/package.json", "/assets/x.png", "/assets/", "/assets/01-lurechat.png/.."]) {
      const r = await c.fetch(new Request("http://x" + p));
      expect(r.status).not.toBe(200);
    }
    expect(assetFor("../01-lurechat.png")).toBeNull();
    expect(assetFor("package.json")).toBeNull();
  });

  test("其他路徑 404、非 JSON 400", async () => {
    expect((await c.fetch(new Request("http://x/nope"))).status).toBe(404);
    const body = "not json";
    const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
    expect((await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": sig } }))).status).toBe(400);
  });
});

// ---------------------------------------------------------------- 訊息內容
describe("畫面與文案", () => {
  test("30 個設計稿畫面都載入，且移除 _note、替換 PENDING-HOST", () => {
    expect(SCREEN_IDS).toHaveLength(30);
    for (const id of SCREEN_IDS) {
      const s = JSON.stringify(S.get(id));
      expect(s).not.toContain("PENDING-HOST");
      expect(s).not.toContain("\"_");
    }
    expect(S.get("10-price-image")[0]).toEqual(priceMessage("lurechat"));
  });

  test("校對後文案已套用（copy-review-edits.json），且與設計稿 flex 一致", () => {
    const edits = JSON.parse(fs.readFileSync(path.join(ROOT, "data/copy-review-edits.json"), "utf8"));
    const copy = fs.readFileSync(path.join(ROOT, "data/copy.json"), "utf8");
    const flexAll = SCREEN_IDS.map((id) => JSON.stringify(RAW[id])).join("\n");
    for (const e of edits) {
      expect(copy).toContain(JSON.stringify(e.after).slice(1, -1));
      expect(copy).not.toContain(JSON.stringify(e.before).slice(1, -1));
    }
    expect(copy).not.toContain("新臺幣");
    expect(flexAll).toContain(COPY.audit.intro.title);
  });

  test("動態產生的畫面與設計稿 flex 完全一致（範例輸入）", () => {
    expect(strip(S.feature("chat"))).toEqual(raw("14-tool-feature"));
    expect(strip(S.grow("designer"))).toEqual(raw("07-grow"));
    expect(strip(S.shop("salon"))).toEqual(raw("08-shop"));
    expect(strip(S.apply("lurechat"))).toEqual(raw("11-apply"));
    expect(strip(S.quoteSummary({ service: 0, goal: 0, budget: 1, timeline: 1 }, "salon"))).toEqual(raw("19-quote-summary"));
    expect(strip(S.handoff("ticket"))).toEqual(raw("20-handoff"));
    // 健檢結果卡：只差在 kicker（設計稿標「範例數字」）
    const result = strip(S.auditResult(computeAudit({ budget: 30000, messages: 120, bookings: 60, visits: 42, ticket: 1500 })));
    const expected = raw("05-audit-result");
    expected[0].contents.body.contents[0].text = "健檢結果";
    expect(result).toEqual(expected);
    // 方案卡各自綁定產品，通用導覽不應預選第一張產品。
    const p = strip(S.pricing())[0];
    const e9 = raw("09-pricing-carousel")[0];
    expect(p.quickReply.items).toEqual(e9.quickReply.items);
    expect(p.contents.contents.map((b: any) => b.body)).toEqual(e9.contents.contents.map((b: any) => b.body));
    const plans = ["lurechat", "lurebot", "luredash", "lurebiz", "meimate-mobile", "meimate-store"];
    for (const [idx, plan] of plans.entries()) {
      const bubble = p.contents.contents[idx];
      const buttons = bubble.footer.contents;
      const tool = ["chat", "bot", "dash", "biz", "booking", "store"][idx];
      expect(bubble.hero.action?.type).not.toBe("uri");
      const actions = buttons.map((b: any) => parsePostback(b.action.data)).filter(Boolean);
      expect(actions).toContainEqual(expect.objectContaining({ act: "feature", tool }));
      expect(actions).toContainEqual(expect.objectContaining({ act: "price_image", plan }));
      expect(actions).toContainEqual(expect.objectContaining({ act: "apply", plan }));
    }
    for (const b of p.contents.contents.slice(6)) expect(textOf([b])).not.toContain("act=price_image&plan=lurechat");
  });

  test("顧客看到的價格是月費，不是測試價或暫定的上限", () => {
    // The site shows final monthly fees. The bot must not tell customers that a price or a limit is only for a trial.
    const text = JSON.stringify(allMessages());
    expect(text).not.toContain("測試月費");
    expect(text).not.toContain("暫定");
    expect(text).toContain("Solo 月費 NT$1,490／月");
  });
  test("6 張工具功能卡、7 張價目圖", () => {
    for (const k of ["chat", "bot", "booking", "dash", "biz", "store"]) {
      const m = S.feature(k);
      expect(m).toHaveLength(1);
      expect(m[0].contents.body.contents.some((x: any) => x.text === COPY.tools[k].name)).toBe(true);
    }
    expect(textOf(S.feature("booking"))).toContain("每位設計師");
    // The Solo group limit is confirmed: customers must not see it called provisional.
    expect(textOf(S.feature("bot"))).toContain("3 個 LINE 群組");
    expect(textOf(S.feature("bot"))).not.toContain("暫定");
    for (const [plan, file] of Object.entries(PRICE_FILES)) {
      expect(S.priceImage(plan)[0]).toEqual(priceMessage(file));
    }
    for (const key of [null, "designer-pro", "store-pro", "team", "../bad", "__proto__"]) {
      const fallback = S.priceImage(key);
      expect(flexTitle(fallback)).toEqual(["方案與價格：左右滑動比較"]);
      expect(fallback.some(m => m.type === "image" || m.type === "video")).toBe(false);
    }
  });

  test("export-all-messages：30 個畫面加動態畫面，全部符合基本 LINE 限制", () => {
    const all = allMessages(BASE);
    const names = all.map((x) => x.name);
    for (const id of SCREEN_IDS) expect(names).toContain(id);
    expect(names.filter((n) => n.startsWith("14-tool-feature:"))).toHaveLength(6);
    expect(names.filter((n) => n.startsWith("10-price-image:"))).toHaveLength(7);
    expect(names.some((n) => n.startsWith("05-audit-result:"))).toBe(true);
    expect(names.some((n) => n.startsWith("19-quote-summary:"))).toBe(true);
    for (const { name, messages } of all) {
      expect(messages.length).toBeGreaterThan(0);
      expect(messages.length).toBeLessThanOrEqual(5);
      const s = JSON.stringify(messages);
      expect(s).not.toContain("PENDING-HOST");
      expect(s).not.toMatch(/"_[a-z]/);
      for (const m of messages) {
        if (m.type === "flex") expect(m.altText.length).toBeLessThanOrEqual(400);
        if (m.quickReply) expect(m.quickReply.items.length).toBeLessThanOrEqual(13);
        if (m.type === "flex" && m.contents.type === "carousel") expect(m.contents.contents.length).toBeLessThanOrEqual(12);
      }
      const walk = (o: any) => {
        if (Array.isArray(o)) return o.forEach(walk);
        if (!o || typeof o !== "object") return;
        if (o.type === "postback") {
          expect(o.label.length).toBeLessThanOrEqual(20);
          expect(parsePostback(o.data)).not.toBeNull();
        }
        if (o.type === "uri") expect(o.uri).toMatch(/^https:\/\//);
        for (const v of Object.values(o)) walk(v);
      };
      walk(messages);
      expect(name).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------- postback 覆蓋率
function allPostbacks(): string[] {
  const set = new Set<string>();
  const walk = (o: any) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    if (o.type === "postback") set.add(o.data);
    for (const v of Object.values(o)) walk(v);
  };
  for (const id of SCREEN_IDS) walk(RAW[id]);
  for (const { messages } of allMessages(BASE)) walk(messages);
  return [...set].sort();
}

const delivered = (id: string) => attachCoverView(raw(id));

describe("postback 覆蓋", () => {
  test("設計稿 flex/*.json 與動態畫面的每一個 postback 都有對應處理", async () => {
    const datas = allPostbacks();
    expect(datas.length).toBeGreaterThan(90);
    const silent = new Set(["v=2&act=tab"]);
    for (const data of datas) {
      expect(parsePostback(data)).not.toBeNull();
      const c = setup();
      // 先準備需要前置狀態的流程
      if (data.includes("act=more_videos")) {
        const { tool, n } = parsePostback(data)!;
        await c.pb("v=2&act=feature&tool=" + tool);
        for (let i=2; i<n!; i++) await c.pb("v=2&act=more_videos&tool=" + tool + "&n=" + i);
      }
      if (data.includes("act=audit_share")) {
        await c.pb("v=2&act=audit_start");
        for (const n of ["30000", "120", "60", "42", "1500"]) await c.say(n);
      }
      if (data.includes("act=quote_ans") || data.includes("act=ticket&tab=team&confirm=1")) {
        await c.pb("v=2&act=quote_start&tab=team");
        if (data.includes("confirm=1")) for (const d of ["service&a=0", "goal&a=0", "budget&a=1", "timeline&a=1"]) await c.pb("v=2&act=quote_ans&q=" + d);
      }
      const r = await c.pb(data);
      if (silent.has(data)) expect(r).toBeNull();
      else expect(r === null ? data : "ok").toBe("ok");
    }
  });

  test("拒絕不明或竄改的 postback", async () => {
    for (const d of ["v=3&act=menu", "v=2&act=evil", "v=2&act=menu&x=1", "v=2&act=profile&seg=hacker", "v=2&act=feature", "v=2&act=trial&plan=team",
      "v=2&act=quote_ans&q=service", "v=1&act=chat&tab=home", "v=1&act=nope&tab=tools", "v=2&act=menu&act=back", "x".repeat(400), "v=2&act=feature&tool=../x"]) {
      expect(parsePostback(d)).toBeNull();
    }
    const c = setup();
    expect(await c.pb("v=2&act=evil")).toBeNull();
    expect(await c.pb("v=2&act=quote_ans&q=service&a=9")).toBeNull();
  });
});

// ---------------------------------------------------------------- 舊版 v=1 選單
describe("舊三頁圖文選單（v=1）", () => {
  test("18 個功能按鈕都有回覆，tab 不回覆，guide 回分頁引導卡", async () => {
    let buttons = 0;
    for (const [tab, acts] of Object.entries(V1_ACTS)) {
      for (const act of acts) {
        const c = setup();
        const r = await c.pb("v=1&act=" + act + "&tab=" + tab);
        expect(r).not.toBeNull();
        if (act === "guide") expect(strip(r)).toEqual(delivered("02-guide-" + tab));
        else buttons++;
      }
      const c = setup();
      expect(await c.pb("v=1&act=tab&tab=" + tab)).toBeNull();
    }
    expect(buttons).toBe(18);
  });

  test("v1 對應到 v2 畫面", async () => {
    const c = setup();
    expect(flexTitle((await c.pb("v=1&act=audit&tab=home"))!)).toEqual([COPY.audit.intro.title]);
    expect(flexTitle((await c.pb("v=1&act=prices&tab=home"))!)).toEqual(["方案與價格：左右滑動比較"]);
    expect(flexTitle((await c.pb("v=1&act=apply&tab=home"))!)).toEqual(["方案與價格：左右滑動比較"]);
    expect(flexTitle((await c.pb("v=1&act=quote&tab=team"))!)).toEqual([COPY.quote.intro.title]);
    const tools = (await c.pb("v=1&act=biz&tab=tools"))!;
    verify(tools, "lurebiz");
    expect(tools[4].contents.body.contents.find((x: any) => x.weight === "bold" && x.size === "lg").text).toBe(COPY.tools.biz.name);
    const team = (await c.pb("v=1&act=seo&tab=team"))!;
    expect(team[1].contents.contents[0].body.contents.find((x: any) => x.size === "lg").text).toBe(COPY.team.seo.name);
    const welcome = await c.pb("v=1&act=grow&tab=home&src=welcome");
    expect(flexTitle(welcome!)).toEqual([COPY.grow.title]);
  });

  test("v1 試用／訂閱／評估 → 轉交", async () => {
    const c = setup();
    expect((await c.pb("v=1&act=trial&tab=home&plan=lurechat"))![0].text).toBe(COPY.handoff.trial.replace("{方案}", "lurechat"));
    expect((await c.pb("v=1&act=trial&tab=home&plan=lurechat"))![0].text).toBe(COPY.handoff.pending);
    expect((await c.pb("v=1&act=buy&tab=home&plan=store-pro"))![0].text).toBe(COPY.handoff.buy.replace("{方案}", "Store Pro"));
    expect((await c.pb("v=1&act=ticket&tab=team"))![0].text).toBe(COPY.handoff.ticket);
    expect(c.store.cases.map((x) => [x.intent, x.plan])).toEqual([["trial", "lurechat"], ["buy", "store-pro"], ["ticket", null]]);
    expect(c.state().handed_off).toBe(true);
  });
});

// ---------------------------------------------------------------- 新版 v=2
describe("互動版 v=2", () => {
  test("店型選擇存入 segment，影響增加預約（07）與管理門市（08）", async () => {
    const c = setup();
    const before = (await c.pb("v=2&act=grow&tab=home"))!;
    expect(textOf(before)).toContain(COPY.grow.body);
    expect(await c.pb("v=2&act=profile&seg=chain")).not.toBeNull();
    expect(c.state().segment).toBe("chain");
    expect(textOf(await c.pb("v=2&act=grow&tab=home"))).toContain(COPY.grow.variants.chain);
    expect(textOf(await c.pb("v=2&act=shop&tab=home"))).toContain(COPY.shop.variants.chain);
    await c.pb("v=2&act=profile&seg=salon");
    expect(strip(await c.pb("v=2&act=shop&tab=home"))).toEqual(delivered("08-shop"));
    await c.pb("v=2&act=profile&seg=designer");
    expect(strip(await c.pb("v=2&act=grow&tab=home"))).toEqual(delivered("07-grow"));
    await c.pb("v=2&act=profile&seg=skip");
    expect(textOf(await c.pb("v=2&act=grow&tab=home"))).toContain(COPY.grow.body);
    // 店型影響方案輪播排序
    await c.pb("v=2&act=profile&seg=salon");
    const p = (await c.pb("v=2&act=prices&tab=home"))!;
    expect(p[0].contents.contents[0].body.contents.find((x: any) => x.size === "lg").text).toBe("Store Pro");
    expect(c.state().segment).toBe("salon");
  });

  test("舊工具選單直達指定產品，手機端先選角色，完整工具與服務輪播仍可使用", async () => {
    const c = setup();
    for (const [key, file] of Object.entries({ chat: "lurechat", bot: "lurebot", dash: "luredash", biz: "lurebiz", store: "meistore" })) {
      const r = (await c.pb("v=1&act=" + key + "&tab=tools"))!;
      verify(r, file);
      expect(textOf([r[4]])).toContain(COPY.tools[key].name);
    }
    const choose = (await c.pb("v=1&act=booking&tab=tools"))!;
    expect(choose.map(m => m.type)).toEqual(["flex"]);
    expect(choose[0].contents.footer.contents.map((b: any) => b.action.label)).toEqual(["設計師版", "客戶版"]);
    const all = (await c.pb("v=2&act=tools_all&tab=tools"))!;
    const titles = all[1].contents.contents.map((b: any) => b.body.contents.find((x: any) => x.size === "lg").text);
    expect(titles).toHaveLength(6);
    expect(new Set(titles).size).toBe(6);
    for (const key of ["chat", "bot", "booking", "dash", "biz", "store"]) expect(titles).toContain(COPY.tools[key].name);
    for (const k of ["ads", "social", "coach", "web", "seo"]) {
      const r = (await c.pb("v=1&act=" + k + "&tab=team"))!;
      const titles = r[1].contents.contents.map((b: any) => b.body.contents.find((x: any) => x.size === "lg").text);
      expect(titles[0]).toBe(COPY.team[k].name);
      expect(titles).toHaveLength(5);
    }
    const cases = (await c.pb("v=2&act=cases&svc=ads"))!;
    expect(cases[1].contents.contents).toHaveLength(6);
    expect(c.loadings.length).toBeGreaterThan(0);
    expect(c.loadings.every((x) => x === USER)).toBe(true);
  });

  test("工具功能卡與價目圖", async () => {
    const c = setup();
    const reply = (await c.pb("v=2&act=feature&tool=chat"))!;
    verify(reply, "lurechat");
    const cards = strip(reply.slice(4));
    expect(cards[0].quickReply.items.splice(0, 2).map((x: any) => x.action.label)).toEqual(["繼續看圖和影片", "相關方案"]);
    expect(cards[0].contents.hero.action).toMatchObject({ type: "postback", data: "v=2&act=view_image&img=lurechat" });
    expect(cards).toEqual(delivered("14-tool-feature"));
    expect(textOf(await c.pb("v=2&act=feature&tool=store"))).toContain(COPY.tools.store.name);
    for (const [plan, file] of Object.entries(PRICE_FILES)) {
      const img = await c.pb("v=2&act=price_image&plan=" + plan);
      const qr = verifyMedia(img, file, 1, true);
      expect(parsePostback(qr[0].data)).toMatchObject({ act: "more_videos", n: 2 });
      expect(parsePostback(qr[1].data)).toMatchObject({ act: "feature" });
      if (file === "meiclient") expect(textOf(img)).not.toContain("act=apply");
      else expect(qr.map((x: any) => x.data)).toContain("v=2&act=apply&tab=home&plan=" + plan);
    }
    const def = (await c.pb("v=2&act=price_image"))!;
    expect(def.map(m => m.type)).toEqual(["flex"]);
    expect(textOf(def)).not.toContain("-price.jpg");
    expect(textOf(def)).not.toContain(".mp4");
    expect(textOf(def)).toContain("lurechat");
    expect(textOf(def)).toContain("luredash");
  });

  test("明確指定的產品方案與申請卡都使用同一產品的第一組素材，不直接建立案件", async () => {
    for (const [plan, file] of Object.entries(PRICE_FILES)) {
      if (plan === "meimate-customer") continue; // 顧客版免費，不能套用設計師方案
      const c = setup();
      const prices = await c.pb("v=2&act=prices&tab=home&plan=" + plan);
      verify(prices, file);
      const apply = await c.pb("v=2&act=apply&tab=home&plan=" + plan);
      verify(apply, file);
      expect(apply![4].contents).toEqual(S.apply(plan, "home")[0].contents);
      expect(c.store.cases).toHaveLength(0);
    }
  });

  test("套裝只展示其組合內的產品，價目圖不預選其他產品", async () => {
    for (const [plan, files] of Object.entries({
      "designer-pro": ["lurechat", "lurebot", "meidesign"], "store-pro": ["meistore", "lurebiz"],
    })) {
      const c = setup();
      for (const act of ["prices", "apply", "price_image"]) {
        const reply = (await c.pb("v=2&act=" + act + "&plan=" + plan))!;
        expect(reply.map(m => m.type)).toEqual([...files.map(() => "video"), ...Array(4 - files.length).fill("image"), "flex"]);
        const pictures = reply.filter(m => m.type === "image");
        if (plan === "designer-pro") {
          const next = reply.at(-1)!.quickReply.items.find((x: any) => x.action.label === "看另外兩張圖");
          pictures.push(...(await c.pb(next.action.data))!);
        }
        for (const [i, file] of files.entries()) {
          expect(reply[i].originalContentUrl).toBe(PUBLIC_MEDIA + file + "-v01.mp4");
          expect(reply[i].previewImageUrl).toBe(PUBLIC_MEDIA + file + "-v01.jpg");
          expect(pictures[i].type).toBe("image");
          expect(pictures[i].originalContentUrl).toBe(PUBLIC_MEDIA + file + "-s01.jpg");
        }
        expect(textOf(reply)).toContain("&plan=" + plan);
        expect(textOf(reply)).not.toContain("-price.jpg");
        expect(c.store.cases).toHaveLength(0);
      }
    }
  });

  test("代營運價目請求回到方案，竄改的價目請求不產生任何素材", async () => {
    const reply = await setup().pb("v=2&act=price_image&plan=team");
    expect(flexTitle(reply!)).toEqual(["方案與價格：左右滑動比較"]);
    expect(textOf(reply)).not.toContain(".mp4");
    expect(textOf(reply)).not.toContain("-price.jpg");
    for (const data of ["plan=../../x", "plan=lurebot&plan=lurebiz", "plan=__proto__", "plan=lurechat&url=x"]) {
      expect(await setup().pb("v=2&act=price_image&" + data)).toBeNull();
    }
  });

  test("申請試用：有方案 → 確認卡（11）；沒方案 → 方案輪播；確認 → 轉交", async () => {
    const c = setup();
    expect(flexTitle((await c.pb("v=2&act=apply&tab=home"))!)).toEqual(["方案與價格：左右滑動比較"]);
    const card = (await c.pb("v=2&act=apply&tab=tools&plan=meimate-store"))!;
    verifyMedia(card, "meistore");
    expect(card[4].contents).toEqual(S.apply("meimate-store", "tools")[0].contents);
    expect(textOf(card)).toContain("申請試用 meimate 店家端");
    const done = (await c.pb("v=2&act=trial&tab=tools&plan=meimate-store"))!;
    expect(done[0].text).toBe(COPY.handoff.trial.replace("{方案}", "meimate 店家端"));
    expect(c.store.cases[0]).toMatchObject({ intent: "trial", plan: "meimate-store" });
  });

  test("我的服務（12）不顯示訂單資料", async () => {
    const c = setup();
    expect(strip(await c.pb("v=2&act=support&tab=home"))).toEqual(delivered("12-support"));
    expect((await c.pb("v=2&act=support_progress"))![0].text).toBe(COPY.support.progress_reply);
    expect((await c.pb("v=2&act=support_refund"))![0].text).toBe(COPY.support.refund_reply);
  });
});

// ---------------------------------------------------------------- 免費健檢
describe("免費健檢", () => {
  test("parseNumber 與參考分數計算", () => {
    expect(parseNumber("30,000")).toBe(30000);
    expect(parseNumber(" ３０００元 ")).toBe(3000);
    expect(parseNumber("NT$1,500")).toBe(1500);
    expect(parseNumber("120人")).toBe(120);
    expect(parseNumber("0")).toBe(0);
    for (const bad of ["abc", "-1", "1.5", "", "１２三", "99999999999"]) expect(parseNumber(bad)).toBeNull();
    const r = computeAudit({ budget: 30000, messages: 120, bookings: 60, visits: 42, ticket: 1500 });
    expect(r).toMatchObject({ score: 60, bookingRate: "50%", visitRate: "70%", cac: "NT$714", roas: "2.1", insight: "unbooked", tool: "lurechat", unbooked: 60 });
    // CLAUDE.md 健檢範例：廣告費 10,000、私訊 100、預約 30、到店 20、客單價 1,500 → 新客成本 NT$500、ROAS 3 倍
    expect(computeAudit({ budget: 10000, messages: 100, bookings: 30, visits: 20, ticket: 1500 })).toMatchObject({ cac: "NT$500", roas: "3" });
    expect(computeAudit({ budget: 10000, messages: 0, bookings: 0, visits: 0, ticket: 1500 })).toMatchObject({ score: null, insight: "no_messages", bookingRate: "無法計算", cac: "無法計算" });
    expect(computeAudit({ budget: 10000, messages: 100, bookings: 90, visits: 30, ticket: 1500 }).insight).toBe("high_no_show");
    expect(computeAudit({ budget: 50000, messages: 100, bookings: 90, visits: 85, ticket: 500 }).insight).toBe("high_cac");
    expect(computeAudit({ budget: 10000, messages: 30, bookings: 30, visits: 30, ticket: 1500 }).insight).toBe("all_arrived");
    expect(computeAudit({ budget: 0, messages: 10, bookings: 5, visits: 5, ticket: 100 }).roas).toBe("無法計算");
  });

  test("5 題完整流程（文字與按鈕輸入）→ 結果卡 → 原始數字立即清除 → 分享只存類別", async () => {
    const c = setup();
    expect(strip(await c.pb("v=2&act=audit&tab=home"))).toEqual(delivered("03-audit-intro"));
    expect(strip(await c.pb("v=2&act=audit_start"))).toEqual(delivered("04-audit-q1"));
    expect(c.state().flow).toBe("audit");
    expect(strip(await c.say("30,000 元"))).toEqual(delivered("04-audit-q2"));
    // 非數字 → 提示並重問同一題
    const invalid = (await c.say("很多"))!;
    expect(invalid[0].text).toBe(COPY.audit.invalid);
    expect(strip(invalid.slice(1))).toEqual(delivered("04-audit-q2"));
    expect(strip(await c.say("120"))).toEqual(delivered("04-audit-q3"));
    // 預約不能超過私訊 → 重問
    expect(strip(await c.say("500"))).toEqual(delivered("04-audit-q3"));
    expect(strip(await c.pb("v=2&act=audit_ans&n=60"))).toEqual(delivered("04-audit-q4"));
    expect(strip(await c.say("42"))).toEqual(delivered("04-audit-q5"));
    expect(c.state().answers.audit).toEqual({ budget: 30000, messages: 120, bookings: 60, visits: 42 });
    const loadingsBefore = c.loadings.length;
    const result = (await c.say("1500"))!;
    expect(c.loadings.length).toBe(loadingsBefore + 1);
    expect(result[0].altText).toBe("健檢結果：回覆時提供兩個可約時段");
    const rs = JSON.stringify(result);
    expect(rs).toContain("\"60\"");
    expect(rs).toContain("NT$714");
    expect(rs).toContain("有 60 位顧客私訊後還沒預約");
    // 送出結果卡後立即清除原始數字
    const st = c.state();
    expect(st.answers.audit).toBeUndefined();
    expect(st.answers.audit_insight).toBe("unbooked");
    expect(st.flow).toBeNull();
    const stJson = JSON.stringify(st);
    for (const n of ["30000", "1500", "120", "\"42\"", ":42"]) expect(stJson).not.toContain(n);
    // 結果後輸入數字不再被當作健檢答案
    expect(await c.say("999")).not.toBeNull(); // 只問一次的 21
    // 分享選擇卡（06）→ 分享 → oa_cases 只存建議類別
    expect(strip(await c.pb("v=2&act=audit_share"))).toEqual(delivered("06-audit-share"));
    const shared = (await c.pb("v=2&act=audit_share_yes"))!;
    expect(strip(shared)).toEqual(delivered("20-handoff"));
    expect(c.store.cases).toHaveLength(1);
    const cs = c.store.cases[0];
    expect(cs).toMatchObject({ intent: "audit", category: "unbooked", summary: { category: "unbooked" }, plan: null });
    const caseJson = JSON.stringify(cs);
    for (const n of ["30000", "1500", "120", "42", "60"]) expect(caseJson.replace(cs.created_at, "")).not.toContain(n);
    // 日誌不含 userId 與健檢數字
    const logs = c.logs.join("\n");
    expect(logs).not.toContain(USER);
    for (const n of ["30000", "30,000", "1500"]) expect(logs).not.toContain(n);
  });

  test("結果卡「看建議怎麼做」→ 工具功能卡；不分享 → 回選單並清除類別", async () => {
    const c = setup();
    await c.pb("v=2&act=audit_start");
    for (const n of ["10000", "100", "90", "30", "1500"]) await c.say(n);
    expect(c.state().answers.audit_insight).toBe("high_no_show");
    expect(textOf(await c.pb("v=2&act=audit_next&tool=meimate-mobile"))).toContain(COPY.tools.booking.name);
    expect(strip(await c.pb("v=2&act=audit_share_no"))).toEqual(delivered("02-guide-home"));
    expect(c.state().answers.audit_insight).toBeUndefined();
    expect(c.store.cases).toHaveLength(0);
  });

  test("健檢中離開流程（切到其他畫面）也清除原始數字", async () => {
    const c = setup();
    await c.pb("v=2&act=audit_start");
    await c.say("20000");
    await c.say("80");
    expect(c.state().answers.audit).toEqual({ budget: 20000, messages: 80 });
    await c.pb("v=2&act=menu");
    expect(c.state().answers.audit).toBeUndefined();
    expect(JSON.stringify(c.state())).not.toContain("20000");
  });

  test("健檢中「上一步」回到上一題並清除該題之後的答案", async () => {
    const c = setup();
    await c.pb("v=2&act=audit_start");
    await c.say("20000");
    await c.say("80");
    expect(strip(await c.pb("v=2&act=back"))).toEqual(delivered("04-audit-q2"));
    expect(c.state().answers.audit).toEqual({ budget: 20000 });
    expect(c.state().step).toBe(2);
  });
});

// ---------------------------------------------------------------- 需求評估
describe("需求評估", () => {
  test("4 題完整流程 → 摘要卡顯示 4 題答案 → 確認送出寫入 oa_cases → 轉交卡", async () => {
    const c = setup();
    await c.pb("v=2&act=profile&seg=salon");
    expect(strip(await c.pb("v=2&act=quote&tab=team&svc=ads"))).toEqual(delivered("17-quote-intro"));
    expect(strip(await c.pb("v=2&act=quote_start&tab=team"))).toEqual(delivered("18-quote-q1"));
    expect(strip(await c.pb("v=2&act=quote_ans&q=service&a=0"))).toEqual(delivered("18-quote-q2"));
    expect(strip(await c.pb("v=2&act=quote_ans&q=goal&a=0"))).toEqual(delivered("18-quote-q3"));
    expect(strip(await c.pb("v=2&act=quote_ans&q=budget&a=1"))).toEqual(delivered("18-quote-q4"));
    const summary = await c.pb("v=2&act=quote_ans&q=timeline&a=1");
    expect(strip(summary)).toEqual(delivered("19-quote-summary"));
    const done = await c.pb("v=2&act=ticket&tab=team&confirm=1");
    expect(strip(done)).toEqual(delivered("20-handoff"));
    expect(c.store.cases).toHaveLength(1);
    expect(c.store.cases[0]).toMatchObject({
      intent: "ticket", category: "廣告代操",
      summary: { service: "廣告代操", goal: "增加預約", budget: "3 萬至未滿 10 萬元", timeline: "下個月", segment: "salon", from_service: "ads" },
    });
    expect(c.state().handed_off).toBe(true);
    expect((await c.pb("v=2&act=ticket&tab=team&confirm=1"))![0].text).toBe(COPY.handoff.pending);
  });

  test("目標選「自己說」→ 文字輸入 → 繼續；修改回第 1 題保留答案", async () => {
    const c = setup();
    await c.pb("v=2&act=quote_start&tab=team");
    await c.pb("v=2&act=quote_ans&q=service&a=3");
    const custom = (await c.pb("v=2&act=quote_ans&q=goal&a=4"))!;
    expect(custom[0].text).toBe(COPY.quote.questions[1].custom_prompt);
    expect(c.state().flow).toBe("quote_custom");
    expect(strip(await c.say("想讓新客更快找到預約方式"))).toEqual(delivered("18-quote-q3"));
    await c.pb("v=2&act=quote_ans&q=budget&a=3");
    const sum = (await c.pb("v=2&act=quote_ans&q=timeline&a=3"))!;
    const s = JSON.stringify(sum);
    for (const t of ["網站製作", "想讓新客更快找到預約方式", "還沒決定"]) expect(s).toContain(t);
    expect(s).not.toContain("店型");
    // 修改：回到第 1 題，保留答案，逐題改
    expect(strip(await c.pb("v=2&act=quote_edit"))).toEqual(delivered("18-quote-q1"));
    expect(c.state().answers.quote.service).toBe(3);
    expect(strip(await c.pb("v=2&act=quote_ans&q=service&a=1"))).toEqual(delivered("18-quote-q2"));
    await c.pb("v=2&act=quote_ans&q=goal&a=1");
    await c.pb("v=2&act=quote_ans&q=budget&a=0");
    const sum2 = JSON.stringify(await c.pb("v=2&act=quote_ans&q=timeline&a=0"));
    for (const t of ["社群經營", "掌握廣告成本", "未滿 3 萬元", "本月"]) expect(sum2).toContain(t);
    // 未完成就確認送出 → 回到開始卡，不建立案件
    const c2 = setup();
    expect(flexTitle((await c2.pb("v=2&act=ticket&tab=team&confirm=1"))!)).toEqual([COPY.quote.intro.title]);
    expect(c2.store.cases).toHaveLength(0);
  });

  test("需求評估中「上一步」回上一題", async () => {
    const c = setup();
    await c.pb("v=2&act=quote_start&tab=team");
    await c.pb("v=2&act=quote_ans&q=service&a=0");
    expect(strip(await c.pb("v=2&act=back"))).toEqual(delivered("18-quote-q1"));
    expect(c.state().step).toBe(1);
  });
});

// ---------------------------------------------------------------- 導覽
describe("導覽：back／restart／menu／human／stop", () => {
  test("back 回到上一個畫面；堆疊空了回選單", async () => {
    const c = setup();
    expect(strip(await c.pb("v=2&act=back"))).toEqual(delivered("02-guide-home"));
    await c.pb("v=2&act=guide&tab=tools");
    await c.pb("v=2&act=feature&tool=bot");
    expect(strip(await c.pb("v=2&act=back"))).toEqual(delivered("02-guide-tools"));
  });

  test("restart 重置流程回選單（保留店型）；menu 回分頁引導", async () => {
    const c = setup();
    await c.pb("v=2&act=profile&seg=designer");
    await c.pb("v=2&act=audit_start");
    await c.say("1000");
    await c.pb("v=2&act=human");
    expect(c.state().handed_off).toBe(true);
    expect(strip(await c.pb("v=2&act=restart"))).toEqual(delivered("02-guide-home"));
    const st = c.state();
    expect(st).toMatchObject({ segment: "designer", flow: null, handed_off: false, asked_once: false });
    expect(st.answers.audit).toBeUndefined();
    expect(strip(await c.pb("v=2&act=menu"))).toEqual(delivered("02-guide-home"));
  });

  test("human／handoff 標記 handed_off、寫入 oa_cases、回轉交卡", async () => {
    const c = setup();
    const r = (await c.pb("v=2&act=human"))!;
    expect(r[0].text).toBe(COPY.handoff.human);
    expect(r[0].quickReply.items.map((x: any) => x.action.data)).toEqual(delivered("20-handoff")[0].quickReply.items.map((x: any) => x.action.data));
    expect(c.store.cases[0]).toMatchObject({ intent: "human", plan: null, status: "open" });
    expect(c.state().handed_off).toBe(true);
    expect((await c.pb("v=2&act=handoff"))![0].text).toBe(COPY.handoff.pending);
    expect(c.store.cases).toHaveLength(1);
  });

  test("建立案件失敗時回 failed 文案", async () => {
    const c = setup({ failCases: true });
    expect((await c.pb("v=2&act=human"))![0].text).toBe(COPY.handoff.failed);
    expect(c.state()?.handed_off ?? false).toBe(false);
  });

  test("stop（停止）", async () => {
    const c = setup();
    await c.pb("v=2&act=audit_start");
    await c.say("100");
    const r = (await c.say("停止"))!;
    expect(r[0].text).toBe(COPY.keywords["停止"]);
    expect(c.state().answers.opt_out).toBe(true);
    expect(c.state().answers.audit).toBeUndefined();
    expect(c.state().flow).toBeNull();
    expect((await c.pb("v=2&act=stop"))![0].text).toBe(COPY.keywords["停止"]);
    // restart 不會取消「停止」
    await c.pb("v=2&act=restart");
    expect(c.state().answers.opt_out).toBe(true);
  });
});

// ---------------------------------------------------------------- 文字
describe("文字關鍵字與未知文字", () => {
  test("選單／健檢／價格／試用", async () => {
    const c = setup();
    const menu = (await c.say("選單"))!;
    expect(menu[0].text).toBe(COPY.keywords["選單"]);
    expect(strip(menu.slice(1))).toEqual(delivered("02-guide-home"));
    const audit = (await c.say(" 健檢 "))!;
    expect(audit[0].text).toBe(COPY.keywords["健檢"]);
    expect(strip(audit.slice(1))).toEqual(delivered("03-audit-intro"));
    for (const k of ["價格", "試用"]) {
      const r = (await c.say(k))!;
      expect(r[0].text).toBe(COPY.keywords[k]);
      expect(flexTitle(r)).toEqual(["方案與價格：左右滑動比較"]);
    }
  });

  test("真人／聯繫客服／我想聯繫客服 → 轉真人", async () => {
    for (const k of ["真人", "聯繫客服", "我想聯繫客服"]) {
      const c = setup();
      expect((await c.say(k))![0].text).toBe(COPY.handoff.human);
      expect(c.store.cases[0].intent).toBe("human");
    }
  });

  test("官網預填「您好，我想申請試用…」與「我想訂閱…」", async () => {
    const c = setup();
    expect((await c.say("您好，我想申請試用 lurechat Solo"))![0].text).toBe(COPY.handoff.trial.replace("{方案}", "官網選定的方案"));
    expect((await c.say("我想訂閱 Store Pro"))![0].text).toBe(COPY.handoff.buy.replace("{方案}", "官網選定的方案"));
    expect(c.store.cases.map((x) => [x.intent, x.plan])).toEqual([["trial", "website"], ["buy", "website"]]);
  });

  test("無法判斷的文字只問一次；轉真人後靜默", async () => {
    const c = setup();
    expect(strip(await c.say("你們在哪裡"))).toEqual(delivered("21-unknown"));
    expect(c.state().asked_once).toBe(true);
    expect(await c.say("還是不懂")).toBeNull();
    const c2 = setup();
    await c2.say("真人");
    expect(await c2.say("請問今天有空嗎")).toBeNull();
    expect(c2.state().asked_once).toBe(false);
  });

  test("非文字訊息（貼圖）不回覆", async () => {
    const c = setup();
    expect(await c.send({ type: "message", message: { type: "sticker", id: "s", packageId: "1", stickerId: "1" } })).toBeNull();
  });
});

// ---------------------------------------------------------------- follow、去重、來源
describe("follow、去重與來源", () => {
  test("SEND_FOLLOW_WELCOME=false 不回；true 才回 01-welcome", async () => {
    const off = setup();
    expect(await off.send({ type: "follow", follow: { isUnblocked: false } })).toBeNull();
    const on = setup({ sendFollowWelcome: true });
    expect(strip(await on.send({ type: "follow", follow: { isUnblocked: false } }))).toEqual(delivered("01-welcome"));
    expect(await on.send({ type: "follow", follow: { isUnblocked: true } })).toBeNull();
  });

  test("webhookEventId 去重", async () => {
    const c = setup();
    const body = JSON.stringify({ events: [
      { type: "postback", webhookEventId: "dup-1", replyToken: "r1", mode: "active", source: { type: "user", userId: USER }, postback: { data: "v=2&act=human" } },
      { type: "postback", webhookEventId: "dup-1", replyToken: "r2", mode: "active", source: { type: "user", userId: USER }, postback: { data: "v=2&act=human" } },
    ] });
    const sig = crypto.createHmac("sha256", SECRET).update(body).digest("base64");
    await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": sig } }));
    await c.fetch(new Request("http://x/webhook", { method: "POST", body, headers: { "x-line-signature": sig } }));
    expect(c.replies).toHaveLength(1);
    expect(c.store.cases).toHaveLength(1);
    expect(c.logs.filter((l) => l.includes("\"duplicate\""))).toHaveLength(3);
  });

  test("只處理一對一；standby 與群組不回", async () => {
    const c = setup();
    expect(await c.send({ type: "postback", postback: { data: "v=2&act=menu" }, source: { type: "group", groupId: "G1", userId: USER } })).toBeNull();
    expect(await c.send({ type: "postback", postback: { data: "v=2&act=menu" }, mode: "standby" })).toBeNull();
  });

  test("狀態只以 friend_code 識別，不存原始 userId；日誌只記類型、act、結果", async () => {
    const c = setup();
    await c.pb("v=2&act=audit_start");
    await c.say("12345");
    await c.say("我的電話是 0912");
    expect(c.code).toMatch(/^f_[0-9a-f]{20}$/);
    expect(JSON.stringify([...c.store.states.entries()])).not.toContain(USER);
    const logs = c.logs.join("\n");
    expect(logs).not.toContain(USER);
    expect(logs).not.toContain("12345");
    expect(logs).not.toContain("0912");
    for (const l of c.logs) {
      const o = JSON.parse(l);
      for (const k of Object.keys(o)) expect(["event", "type", "act", "result", "redelivery", "err", "intent"]).toContain(k);
    }
  });
});

// ---------------------------------------------------------------- Store
describe("Store", () => {
  test("Railway 內部網址不用 SSL，公開網址優先 SSL", () => {
    expect(sslFor("postgres://u:p@postgres.railway.internal:5432/railway")).toBe(false);
    expect(sslFor("postgres://u:p@localhost:5432/db")).toBe(false);
    expect(sslFor("postgres://u:p@shuttle.proxy.rlwy.net:12345/railway")).toBe("prefer");
    expect(sslFor("postgres://u:p@host:5432/db?sslmode=require")).toBeUndefined();
  });

  const PG = process.env.TEST_DATABASE_URL;
  test.skipIf(!PG)("Postgres store（設定 TEST_DATABASE_URL 時執行）", async () => {
    const store = postgresStore(PG!, { max: 1 });
    await store.init();
    expect(await store.ping()).toBe(true);
    const id = "test-" + crypto.randomUUID();
    expect(await store.markEvent(id)).toBe(true);
    expect(await store.markEvent(id)).toBe(false);
    const code = "f_test" + crypto.randomBytes(6).toString("hex");
    const s = await store.getState(code);
    expect(s.answers).toEqual({});
    s.segment = "salon"; s.flow = "quote"; s.step = 2; s.answers = { quote: { service: 0 } }; s.back_stack = [{ k: "guide", tab: "home" }];
    await store.saveState(s);
    expect(await store.getState(code)).toEqual(s);
    expect(await store.findOpenCase(code, "human", null)).toBeNull();
    const row = await store.createCase({ friend_code: code, intent: "human", summary: { a: 1 } });
    expect(row.status).toBe("open");
    expect((await store.findOpenCase(code, "human", null))?.id).toBe(row.id);
    await store.createCase({ friend_code: code, intent: "trial", plan: "lurechat" });
    expect((await store.findOpenCase(code, "trial", "lurechat"))?.plan).toBe("lurechat");
    await store.close?.();
  });
});

// ---------------------------------------------------------------- 產品介紹影片
describe("LINE 產品介紹", () => {
  const editions = [
    ["chat", "lurechat", "LureChat", "lurechat", "lurechat/"],
    ["bot", "lurebot", "介紹一下 lurebot", "lurebot", "lurebot/"],
    ["dash", "luredash", "我想看 ＬｕｒｅＤａｓｈ 的介紹影片！", "luredash", "luredash/"],
    ["biz", "lurebiz", "請問 lurebiz 有什麼功能？", "lurebiz", "lurebiz/"],
    ["store", "meistore", "Meimate 電腦版", "meimate-store", "beautyos/"],
    ["meimate-designer", "meidesign", "Meimate 設計師版介紹", "meimate-mobile", "meimate-b/"],
    ["meimate-customer", "meiclient", "請介紹 Meimate 客戶版", null, "meimate-c/"],
  ] as const;

  for (const [key, file, keyword, plan, site] of editions) {
    test(file + " 首次 2 支、按需再看四組，每次都保留正確的功能卡", async () => {
      const c = setup();
      const first = await c.pb("v=2&act=feature&tool=" + key);
      const next = verify(first, file);
      expect(c.replies).toHaveLength(1);
      expect(first![4].contents.footer.contents.some((b: any) => b.action.uri?.startsWith("https://www.lure.com.tw/" + site + "?"))).toBe(true);
      if (plan) expect(textOf(first)).toContain("act=apply&tab=tools&plan=" + plan);
      else {
        expect(textOf(first)).toContain("顧客免費使用");
        expect(textOf(first)).not.toContain("每位設計師");
        expect(textOf(first)).not.toContain("act=apply");
      }
      const second = await c.pb(next);
      const last = verify(second, file, 2);
      expect(second![4].contents).toEqual(first![4].contents);
      expect(c.replies).toHaveLength(2);
      const third = await c.pb(last);
      verify(third, file, 3);
      expect(third![4].contents).toEqual(first![4].contents);
      expect(c.replies).toHaveLength(3);
      const back = (await c.pb("v=2&act=back"))!;
      expect(back.map(m => m.type)).toEqual(["flex"]);
      expect(back[0].contents).toEqual(first![4].contents);
      expect(c.store.cases).toHaveLength(0);
    });
    test(file + " 文字介紹與功能按鈕共用同一個版本", async () => {
      const c = setup();
      const next = verify(await c.say(keyword), file);
      const last = verify(await c.pb(next), file, 2);
      verify(await c.pb(last), file, 3);
    });
  }

  test("手機版先選角色，總覽可額外選電腦版，健檢不會混送", async () => {
    const c = setup();
    for (const pick of [await c.say("MEIMATE"), await c.say("Meimate 手機端"), await c.pb("v=2&act=feature&tool=booking"), await c.pb("v=2&act=audit_next&tool=meimate-mobile")]) {
      expect(pick!.map(m => m.type)).toEqual(["flex"]);
      const mobile = pick![0].altText.includes("手機端");
      const buttons = pick![0].contents.footer.contents;
      expect(buttons.map((b: any) => b.action.label)).toEqual(mobile ? ["設計師版", "客戶版"] : ["設計師版", "客戶版", "電腦版（店家）"]);
      for (const [i, button] of buttons.entries()) {
        const quick = pick![0].quickReply.items[i].action;
        expect(quick.data).toBe(button.action.data);
        verify(await c.pb(quick.data), ["meidesign", "meiclient", "meistore"][i]);
      }
    }
  });

  test("只在選版本時接受簡稱，文字續看沿用同版本，第五組後停止", async () => {
    const c = setup();
    expect(textOf(await c.say("客戶版"))).not.toContain(".mp4");
    await c.say("Meimate");
    verify(await c.say("客戶版"), "meiclient");
    verify(await c.say("再看 3 支"), "meiclient", 2);
    verify(await c.say("再看三支"), "meiclient", 3);
    verify(await c.say("繼續看圖和影片"), "meiclient", 4);
    verify(await c.say("繼續看圖和影片"), "meiclient", 5);
    expect(await c.say("繼續看圖和影片")).toBeNull();
    expect(await c.say("再看3支")).toBeNull();
    expect(await c.say("再看 ３ 支")).toBeNull();
  });

  test("圖卡相關方案、價目圖與續看沿用目前版本，無產品脈絡時顯示選項", async () => {
    for (const [key, file] of editions) {
      const c = setup();
      const feature = (await c.pb("v=2&act=feature&tool=" + key))!;
      const related = feature[4].quickReply.items.find((x: any) => x.action.label === "相關方案").action;
      const quick = verifyMedia(await c.pb(related.data), file, 1, true);
      verify(await c.pb(quick[0].data), file, 2);
      verifyMedia(await c.say("看價目圖"), file, 1, true);
      verify(await c.say("了解產品細節"), file);
      expect(c.store.cases).toHaveLength(0);
    }
    const pick = (await setup().say("相關方案"))!;
    expect(flexTitle(pick)).toEqual(["方案與價格：左右滑動比較"]);
    expect(textOf(pick)).not.toContain(".mp4");
  });

  test("舊按鈕不會跨產品、跳組或重複發片", async () => {
    const c = setup();
    const stale = verify(await c.say("luredash"), "luredash");
    const next = verify(await c.say("lurechat"), "lurechat");
    expect(await c.pb(stale)).toBeNull();
    expect(await c.pb("v=2&act=more_videos&tool=chat&n=3")).toBeNull();
    const last = verify(await c.pb(next), "lurechat", 2);
    expect(await c.pb(next)).toBeNull();
    verify(await c.pb(last), "lurechat", 3);
    expect(await c.pb(last)).toBeNull();
  });

  test("健檢使用對應的產品，不認識的工具不預設成 lurechat", async () => {
    const c = setup();
    for (const product of ["lurechat", "luredash", "lurebiz"]) {
      verify(await c.pb("v=2&act=audit_next&tool=" + product), product);
    }
    for (const data of ["act=audit_next", "act=feature&tool=designer-pro", "act=audit_next&tool=store-pro",
      "act=more_videos", "act=more_videos&tool=booking&n=2", "act=more_videos&tool=meimate&n=3", "act=more_videos&tool=x&n=2",
      "act=more_videos&tool=bot", "act=more_videos&tool=bot&n=1", "act=more_videos&tool=bot&n=6", "act=more_videos&tool=bot&n=3&plan=lurechat",
      "act=more_videos&tool=bot&tool=chat", "act=more_videos&tool=chat&url=other"]) {
      expect(await c.pb("v=2&" + data)).toBeNull();
    }
  });

  test("單一產品查價會附片，混合意圖、泛稱查價或導覽時不自動附片", async () => {
    verify(await setup().say("luredash 多少錢"), "luredash");
    for (const input of ["lurechat 跟 lurebot", "lurebiz 登不進去", "我不想看 lurechat", "Meimate 設計師版或客戶版", "價格", "試用", "選單"]) {
      expect(textOf(await setup().say(input))).not.toContain(".mp4");
    }
    const c = setup();
    await c.pb("v=2&act=audit_start");
    await c.say("1234");
    expect(textOf(await c.say("luredash"))).not.toContain(".mp4");
    expect(c.state().answers.audit).toEqual({ budget: 1234 });
    await c.pb("v=2&act=quote_start");
    expect(await c.say("lurebot")).toBeNull();
    expect(c.state().flow).toBe("quote");
  });

  test("人工接手後不回純文字產品名，明確點擊可續看及切換產品", async () => {
    const c = setup();
    const event = { type: "message", message: { type: "text", text: "lurebiz" }, webhookEventId: "test-intro-redelivery" };
    const more = verify(await c.send(event), "lurebiz");
    expect(await c.send(event)).toBeNull();
    await c.say("真人");
    expect(await c.say("lurebot")).toBeNull();
    verify(await c.pb(more), "lurebiz", 2);
    verify(await c.say("再看 3 支"), "lurebiz", 3);
    expect(await c.pb(more)).toBeNull();
    verify(await c.pb("v=2&act=feature&tool=chat"), "lurechat");
    expect(c.state().handed_off).toBe(true);
    expect(await c.say("luredash")).toBeNull();
    verify(await c.say("請介紹 luredash"), "luredash");
    expect(c.store.cases).toHaveLength(1);
  });

  test("停止後文字、既有按鈕、價目圖及明確產品選擇都不可再次發片", async () => {
    const c = setup();
    const more = verify(await c.say("lurebiz"), "lurebiz");
    await c.say("停止");
    expect(await c.say("lurebot")).toBeNull();
    expect(await c.say("再看 3 支")).toBeNull();
    expect(await c.say("介紹一下 lurebot")).toBeNull();
    expect(await c.pb(more)).toBeNull();
    for (const data of ["v=2&act=feature&tool=chat", "v=1&act=dash&tab=tools",
      "v=2&act=price_image&plan=lurebot", "v=2&act=apply&plan=lurebiz", "v=2&act=prices&plan=meimate-store"]) {
      const msgs = textOf(await c.pb(data));
      expect(msgs).not.toContain(".mp4");
      expect(msgs).not.toContain("-s01.jpg");
      expect(c.state().answers.opt_out).toBe(true);
    }
  });
});
