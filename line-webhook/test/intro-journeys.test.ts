import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createFetch } from "../src/app";
import type { Msg } from "../src/flex";
import { createHandler } from "../src/handler";
import { lineClient } from "../src/line";
import { createScreens } from "../src/screens";
import { memoryStore } from "../src/store";

const MEDIA = "https://www.lure.com.tw/assets/line-intro/";
const API = "https://api.line.me/v2/bot/";
const SECRET = "test-only-signed-webhook";
const USER = "U" + "b".repeat(32);
const editions = [
  ["chat", "lurechat", "lurechat", "介紹一下 lurechat"],
  ["bot", "lurebot", "lurebot", "我想看 lurebot 的介紹影片"],
  ["dash", "luredash", "luredash", "請介紹 LureDash"],
  ["biz", "lurebiz", "lurebiz", "LureBiz 的功能介紹"],
  ["store", "meimate-store", "meistore", "Meimate 電腦版介紹"],
  ["meimate-designer", "meimate-mobile", "meidesign", "Meimate 設計師版介紹"],
  ["meimate-customer", "meimate-customer", "meiclient", "Meimate 客戶版介紹"],
] as const;

// Exercise the HTTP signature check, event router, persistent journey state and
// actual LINE adapter. Only the outbound HTTP transport is replaced.
function journey() {
  const store = memoryStore();
  const calls: { url: string; init: RequestInit }[] = [];
  const errors: unknown[] = [];
  const capture = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({});
  }) as typeof fetch;
  const line = lineClient("synthetic-access-token", capture);
  const handleEvent = createHandler({ store, line, salt: "test-only", screens: createScreens() });
  const webhook = createFetch({
    secret: SECRET, store, handleEvent,
    log: (event, fields) => { if (event === "event_error") errors.push(fields); },
  });
  let id = 0;
  async function send(input: string, options: { replay?: boolean; wrongKey?: boolean; root?: boolean } = {}): Promise<Msg[]> {
    const n = ++id;
    const event = input.startsWith("v=")
      ? { type: "postback", postback: { data: input } }
      : { type: "message", message: { id: String(n), type: "text", text: input } };
    const token = "reply-" + n;
    const body = JSON.stringify({ events: [{
      ...event, source: { type: "user", userId: USER }, mode: "active", timestamp: Date.now(),
      webhookEventId: "synthetic-" + (options.replay ? n - 1 : n), replyToken: token,
      deliveryContext: { isRedelivery: !!options.replay },
    }] });
    const signature = createHmac("sha256", options.wrongKey ? "invalid" : SECRET).update(body).digest("base64");
    const response = await webhook(new Request("https://oa.invalid/" + (options.root ? "" : "webhook"), {
      method: "POST", body, headers: { "Content-Type": "application/json", "X-Line-Signature": signature },
    }));
    expect(response.status).toBe(options.wrongKey ? 401 : 200);
    expect(errors).toEqual([]); // The HTTP layer returns 200 even on event handler errors.
    const replies: Msg[][] = [];
    for (const { url, init } of calls.splice(0)) {
      expect(init.method).toBe("POST");
      expect(new Headers(init.headers).get("Authorization")).toBe("Bearer synthetic-access-token");
      if (url === API + "chat/loading/start") continue;
      expect(url).toBe(API + "message/reply"); // Never push the media separately.
      const payload = JSON.parse(String(init.body));
      expect(payload.replyToken).toBe(token);
      expect(payload.messages.length).toBeGreaterThan(0);
      expect(payload.messages.length).toBeLessThanOrEqual(5);
      replies.push(payload.messages);
    }
    expect(replies.length).toBeLessThanOrEqual(1);
    return replies[0] ?? [];
  }
  return { send, store };
}

// Follow actual buttons on the response, including quick replies.
function components(value: any, type: string): Msg[] {
  if (!value || typeof value !== "object") return [];
  if (value.type === type) return [value];
  return Object.values(value).flatMap(item => components(item, type));
}

function button(messages: Msg[], act: string, fields: Record<string, string> = {}) {
  const found = components(messages, "postback").find(({ data }) => {
    const query = new URLSearchParams(data);
    return query.get("act") === act && Object.entries(fields).every(([k, v]) => query.get(k) === v);
  });
  if (!found) throw new Error("Missing postback " + act + " " + JSON.stringify(fields));
  return String(found.data);
}

function verify(messages: Msg[], file: string, batch = 1, priceImage = false) {
  const price = priceImage;
  const reply = messages;
  const base = MEDIA + file;
  if (price) {
    expect(messages[0].originalContentUrl).toBe(base + "-price.jpg");
    expect(messages[0].previewImageUrl).toBe(base + "-price.jpg");
  }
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
  const actions = components(messages.at(-1)?.quickReply, "postback");
  expect(actions.some(action => action.label === "繼續看圖和影片")).toBe(batch < 5);
}

describe("LINE 簽章事件至實際回覆請求", () => {
  test("手機文字與卡片標籤能指定產品，轉接後仍可明確索取", async () => {
    const { send } = journey();
    await send("找真人");
    verify(await send("回覆私訊"), "lurechat");
    verify(await send("看功能：lurebot"), "lurebot");
    verify(await send("看價目圖：lurechat"), "lurechat", 1, true);
    verify(await send("了解產品更多：lurebiz"), "lurebiz");
    verify(await send("了解產品細節：Meimate 電腦版"), "meistore");
    verify(await send("相關方案：Meimate 設計師版"), "meidesign", 1, true);
  });

  test("客戶版的比較方案回到總表，不會直接介紹付費的設計師版", async () => {
    const { send } = journey();
    const customer = await send("Meimate 客戶版介紹");
    const compare = await send(button(customer, "prices"));
    expect(compare.map(m => m.type)).toEqual(["flex"]);
    expect(compare[0].contents.type).toBe("carousel");
  });

  for (const [tool, plan, file, text] of editions) {
    test(file + " 由工具入口依序取得 9 支影片及 9 張圖卡", async () => {
      const { send } = journey();
      const guide = await send("v=2&act=guide&tab=tools");
      const tools = await send(button(guide, "tools_all"));
      const choose = tool === "meimate-designer" || tool === "meimate-customer";
      let current = await send(button(tools, "feature", { tool: choose ? "booking" : tool }));
      if (choose) current = await send(button(current, "feature", { tool }));
      verify(current, file);
      for (const n of [2, 3, 4, 5]) {
        current = await send(button(current, "more_videos", { n: String(n) }));
        verify(current, file, n);
      }
      const back = await send(button(current, "back"));
      expect(back.length).toBeGreaterThan(0);
      expect(JSON.stringify(back)).not.toContain(".mp4");
    });

    test(file + " 產品文字及價目圖的檔名與版本一致", async () => {
      const { send } = journey();
      const intro = await send(text);
      verify(intro, file);
      const price = await send(button(intro, "price_image", { plan }));
      verify(price, file, 1, true);
      verify(await send(button(price, "more_videos", { n: "2" })), file, 2);
    });

    if (plan !== "meimate-customer") {
      test(file + " 指定方案及試用說明都附上素材，尚未送出申請", async () => {
        const { send, store } = journey();
        const pricing = await send("v=2&act=prices&tab=home&plan=" + plan);
        verify(pricing, file);
        const apply = await send(button(pricing, "apply", { plan }));
        verify(apply, file);
        expect(button(apply, "trial", { plan })).toContain("act=trial");
        expect(store.cases).toHaveLength(0);
      });
    }
  }

  test("舊版圖文選單直接介紹產品，手機端必須先選角色", async () => {
    const { send } = journey();
    for (const [act, , file] of editions.slice(0, 5)) {
      verify(await send("v=1&tab=tools&act=" + act, { root: true }), file);
    }
    const mobile = await send("v=1&tab=tools&act=booking");
    expect(mobile.map(m => m.type)).toEqual(["flex"]);
    verify(await send(button(mobile, "feature", { tool: "meimate-customer" })), "meiclient");
    verify(await send(button(mobile, "feature", { tool: "meimate-designer" })), "meidesign");
  });

  test("完成健檢後點選建議，取得正確工具，未傳送健檢答案", async () => {
    const { send } = journey();
    await send("v=2&act=audit_start");
    for (const answer of ["30000", "120", "60", "42"]) await send(answer);
    const audit = await send("1500");
    const reply = await send(button(audit, "audit_next", { tool: "lurechat" }));
    verify(reply, "lurechat");
    expect(JSON.stringify(reply)).not.toContain("30000");
  });

  test("一般導覽與比較方案不會擅自挑產品發片", async () => {
    const { send, store } = journey();
    for (const input of ["選單", "價格", "試用", "v=2&act=prices&tab=home", "v=2&act=tools_all&tab=tools"]) {
      const reply = await send(input);
      expect(reply.length).toBeGreaterThan(0);
      expect(JSON.stringify(reply)).not.toContain(".mp4");
    }
    expect(store.cases).toHaveLength(0);
  });

  test("價格輪播調整順序後，每張卡的價目圖仍與申請的產品一致", async () => {
    const { send } = journey();
    await send("v=2&act=profile&seg=salon");
    const compare = await send("價格");
    const bubbles = components(compare, "bubble");
    for (const [, plan, file] of editions) {
      if (plan === "meimate-customer") continue;
      const bubble = bubbles.find(b => components(b, "postback").some(a => {
        const params = new URLSearchParams(a.data);
        return params.get("act") === "apply" && params.get("plan") === plan;
      }));
      expect(bubble).toBeDefined();
      const price = await send(button([bubble!], "price_image", { plan }));
      verify(price, file, 1, true);
      expect(button(price, "apply", { plan })).toContain("act=apply");
    }
  });

  test("從比較方案開啟單一申請，確認後才轉接，仍可再選其他產品", async () => {
    const { send, store } = journey();
    const compare = await send("價格");
    const plan = "lurebiz";
    const apply = await send(button(compare, "apply", { plan }));
    verify(apply, plan);
    const receipt = await send(button(apply, "trial", { plan }));
    expect(store.cases).toHaveLength(1);
    expect(store.cases[0]).toMatchObject({ intent: "trial", plan });
    expect(JSON.stringify(receipt)).not.toContain(".mp4");
    verify(await send("v=2&act=feature&tool=dash"), "luredash");
    expect(store.cases).toHaveLength(1);
  });

  test("轉接真人後可主動取片，停止與重新開始後不自動發片", async () => {
    const { send, store } = journey();
    await send("真人");
    const first = await send("v=2&act=feature&tool=bot");
    verify(first, "lurebot");
    const second = await send(button(first, "more_videos"));
    verify(second, "lurebot", 2);
    expect(store.cases).toHaveLength(1);
    await send("停止");
    expect(JSON.stringify(await send("LureChat 介紹影片"))).not.toContain(".mp4");
    expect(JSON.stringify(await send(button(second, "more_videos")))).not.toContain(".mp4");
    await send("v=2&act=restart");
    expect(JSON.stringify(await send("LureChat 介紹影片"))).not.toContain(".mp4");
  });

  test("官網轉來的單一產品詢問只開一案，後續明示查詢沿用當下產品", async () => {
    const { send, store } = journey();
    const reply = await send("您好，我想了解 lurebiz 功能。（來源代碼：lurebiz/intro）");
    verify(reply, "lurebiz");
    expect(store.cases[0]).toMatchObject({ intent: "inquiry", summary: { source: "lurebiz/intro" } });
    verify(await send("相關方案"), "lurebiz", 1, true);
    verify(await send("請介紹 Meimate 客戶版"), "meiclient");
    verify(await send("看價目圖"), "meiclient", 1, true);
    expect(store.cases).toHaveLength(1);
  });

  test("同時詢問兩個產品時保留官網諮詢，不自行選片", async () => {
    const { send, store } = journey();
    const reply = await send("您好，我想了解 lurebot 和 lurebiz 的方案。（來源代碼：pricing/compare）");
    expect(store.cases).toHaveLength(1);
    expect(reply.length).toBeGreaterThan(0);
    expect(JSON.stringify(reply)).not.toContain(MEDIA);
  });

  test("無效簽章未消耗事件，重新投遞同一事件不會再發一次", async () => {
    const { send } = journey();
    const action = "v=2&act=feature&tool=dash";
    expect(await send(action, { wrongKey: true })).toEqual([]);
    verify(await send(action, { replay: true }), "luredash");
    // Start a second event, then replay that event with a fresh reply token.
    verify(await send(action), "luredash");
    expect(await send(action, { replay: true })).toEqual([]);
  });
});

test("舊卡封面不補圖、不轉頁，也不改變續看進度", async () => {
  const { send, store } = journey();
  const feature = await send("lurechat");
  const legacy = "v=2&act=view_image&img=lurechat";
  expect(await send(legacy)).toEqual([]);
  verify(await send(button(feature, "more_videos")), "lurechat", 2);
  verify(await send("繼續看圖和影片"), "lurechat", 3);
  for (const data of ["view_image&img=https://invalid.example", "view_image&img=../etc", "view_image&img=home&url=x", "bundle_images&plan=store-pro"]) {
    expect(await send("v=2&act=" + data)).toEqual([]);
  }
  expect(store.cases).toHaveLength(0);
  await send("停止");
  expect(await send(legacy)).toEqual([]);
});

test("所有 23 張封面只顯示，保留 63 張原生介紹圖和 7 張價目圖", async () => {
  const { allMessages } = await import("../scripts/export-all-messages");
  const catalog = allMessages();
  const covers = new Set<string>();
  const native = new Set<string>();
  const prices = new Set<string>();
  for (const item of catalog) {
    for (const bubble of components(item.messages, "bubble")) {
      if (bubble.hero?.type === "image") expect(bubble.action).toBeUndefined();
    }
    for (const image of components(item.messages, "image")) {
      expect(image.action).toBeUndefined();
      if (image.url) covers.add(image.url);
      else if (/s\d\d\.jpg$/.test(image.originalContentUrl)) native.add(image.originalContentUrl);
      else if (/-price\.jpg$/.test(image.originalContentUrl)) prices.add(image.originalContentUrl);
    }
  }
  expect(covers.size).toBe(23);
  expect(native.size).toBe(63);
  expect(prices.size).toBe(7);
  const { send } = journey();
  for (const url of covers) {
    const key = url.split("/").pop()!.replace(/\.png$/, "");
    expect(await send("v=2&act=view_image&img=" + key)).toEqual([]);
  }
});

test("比較方案的上方圖片完全靜態，底下按鈕仍能查價目圖和產品細節", async () => {
  const { send } = journey();
  const compare = await send("比較方案");
  const cards = components(compare, "bubble");
  expect(cards.length).toBeGreaterThanOrEqual(6);
  for (const b of cards) {
    expect(b.action).toBeUndefined();
    expect(b.hero?.action).toBeUndefined();
  }
  expect(await send("v=2&act=view_image&img=lurechat")).toEqual([]);
  verify(await send(button(compare, "price_image", { plan: "lurechat" })), "lurechat", 1, true);
  verify(await send(button(compare, "feature", { tool: "chat" })), "lurechat", 1);
});
