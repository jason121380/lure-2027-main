// 工具頁與健檢使用不同代碼。只用明確的對照表選擇影片，不把使用者的輸入拼成網址。
import { COL, OG, SITE, btn, bubble, flex, pb, uri, type Msg } from "./flex";
import { COPY, EDITION_PLAN, INTRO_BASE, MEDIA_FILE as MEDIA, PLAN_IDS, type Screens } from "./screens";

type Edition = keyof typeof MEDIA;
export type Intro = Edition | "booking" | "meimate";

const ACTIONS = new Map<string, Intro>([
  ["chat", "chat"], ["bot", "bot"], ["dash", "dash"], ["biz", "biz"],
  ["lurechat", "chat"], ["lurebot", "bot"], ["luredash", "dash"], ["lurebiz", "biz"],
  ["store", "store"], ["meimate-store", "store"], ["meimate", "meimate"],
  ["booking", "booking"], ["meimate-mobile", "booking"],
  ["meimate-designer", "designer"], ["meimate-customer", "customer"],
]);
export const introForAction = (tool?: string) => ACTIONS.get(tool ?? "");

/** 只接受單一產品名稱或明確的介紹與詢價請求，排除混合意圖及一般對話。 */
export function introForText(raw: string, choosingEdition = false): Intro | undefined {
  if (raw.length > 100) return;
  let name = raw.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
    .replace(/[?!.。]+$/, "")
    .replace(/^(?:請問,?|請幫我|請|我想要|我想|想要|想)?(?:(?:了解|瞭解)(?:產品更多|產品細節|更多)?|看看|看價目圖|看相關方案|看功能|看|給我|有|介紹一下|介紹|產品介紹|產品影片|相關方案)?:?/, "")
    .replace(/(?:的)?(?:產品介紹影片|產品介紹|介紹影片|產品影片|功能介紹|操作示範|介紹|影片|圖片|圖卡|功能|是什麼|有什麼功能|怎麼用|產品細節|了解更多|更多|細節|相關方案|方案|價格|價目圖|多少錢|費用|月費)(?:嗎)?$/, "");
  name = name.replace(/^(?:更多|產品細節|產品|方案|功能|看價目圖):?/, "");
  if (name === "回覆私訊") return "chat";
  if (/^lure(chat|bot|dash|biz)$/.test(name)) return introForAction(name);
  if (choosingEdition && /^(?:設計師|客戶|顧客|電腦|店家|門市)[版端]?$/.test(name)) name = "meimate" + name;
  if (name === "meimate") return "meimate";
  if (/^meimate手機[版端]?$/.test(name)) return "booking";
  if (/^meimate(?:門市|店家|電腦|桌機|門市電腦|店家電腦|店長)[版端]?(?:\(店家\))?$/.test(name)) return "store";
  if (/^meimate(?:手機)?設計師[版端]?$/.test(name)) return "designer";
  if (/^meimate(?:手機)?(?:客戶|顧客|客人)[版端]?$/.test(name)) return "customer";
}

const roles: [string, string][] = [
  ["設計師版", "v=2&act=feature&tool=meimate-designer"],
  ["客戶版", "v=2&act=feature&tool=meimate-customer"],
  ["電腦版（店家）", "v=2&act=feature&tool=meimate-store"],
];

function chooseEdition(V: Screens, mobile: boolean): Msg[] {
  const choices = mobile ? roles.slice(0, 2) : roles;
  const title = mobile ? COPY.tools.booking.name : "Meimate";
  return [flex(title + "｜選擇介紹影片", bubble({
    kicker: title, title: "你想看哪個版本？",
    lines: ["設計師版可管理預約和排休。客戶版可選服務和預約時段。",
      ...(mobile ? [] : ["電腦版供店家管理門市、結帳和核薪。"])],
    buttons: choices.map(([label, data]) => btn(pb(label, data, "Meimate " + label))),
  }), V.nav(choices))];
}

function forCustomer(V: Screens): Msg[] {
  // 顧客端搭配設計師版免費使用，不顯示設計師月費或誤導顧客申請付費方案。
  return [flex("Meimate 客戶版｜線上預約", bubble({
    image: OG("meimate-c"), accent: COL.meimate, title: "Meimate 客戶版",
    lines: ["開啟髮廊的預約連結，查看作品、選擇服務和時段。綁定 LINE 可收到預約提醒。", "搭配設計師版，顧客免費使用。"],
    buttons: [
      btn(uri("看官網", SITE("meimate-c/", "oa_api_customer")), true),
      btn(pb("看設計師版", roles[0][1], "Meimate 設計師版")),
      btn(pb("比較方案", "v=2&act=prices&tab=home", "比較方案")),
    ],
  }), V.nav())];
}

const LABELS: Record<Edition,string> = {
  chat: "lurechat", bot: "lurebot", dash: "luredash", biz: "lurebiz",
  store: "Meimate 電腦版", designer: "Meimate 設計師版", customer: "Meimate 客戶版",
};
const actionKey = (key: Edition) => key === "customer" || key === "designer" ? "meimate-" + key : key;
export type ProductView = "price_image" | "apply" | "prices" | "feature";
const indexString = (n:number) => String(n).padStart(2, "0");

function mediaPair(key: Edition, n: number) {
  const prefix = INTRO_BASE + MEDIA[key] + "-";
  const video = prefix + "v" + indexString(n);
  const picture = prefix + "s" + indexString(n) + ".jpg";
  return {
    video: { type: "video", originalContentUrl: video + ".mp4", previewImageUrl: video + ".jpg" },
    image: nativeImage(picture),
  };
}

export function nativeImage(url: string): Msg {
  return { type: "image", originalContentUrl: url, previewImageUrl: url };
}

// Keep these keys stable for previously delivered Flex covers. A postback can
// only request an existing public cover. It never follows a user-supplied URL.
export const COVER_KEYS = new Set([
  "home","ai","marketing","audit","systems","lurechat","lurebot","luredash","lurebiz",
  "meimate-b","beautyos","meimate-c","services-ads","services-social","services-designer",
  "services-web","services-seo","cases-garden","cases-sweeskin","cases-egroom",
  "cases-museher","cases-scalp","cases-eyelash",
]);

export function attachCoverView(messages: Msg[]) {
  for (const m of messages) {
    if (m.type !== "flex") continue;
    const bubbles = m.contents.type === "carousel" ? m.contents.contents : [m.contents];
    for (const b of bubbles) {
      if (b.hero?.type !== "image") continue;
      const key = b.hero.url.split("/").pop().replace(/\.png$/, "");
      if (COVER_KEYS.has(key) && b.hero.url === OG(key)) {
        b.hero.action = pb("在聊天室看圖", "v=2&act=view_image&img=" + key);
      }
    }
  }
  return messages;
}

export function coverImage(key: string): Msg[] {
  return COVER_KEYS.has(key) ? [nativeImage(OG(key))] : [];
}

export function bundlePictures() {
  return [mediaPair("bot", 1).image, mediaPair("designer", 1).image];
}

export function bundleIntro(V: Screens, plan: string, apply: boolean, fresh: boolean): Msg[] {
  const keys: Edition[] = plan === "designer-pro" ? ["chat","bot","designer"] : ["store","biz"];
  const data = COPY.pricing.cards[PLAN_IDS.indexOf(plan)];
  const card = apply ? V.apply(plan) : [flex(data.name + "｜組合內容", bubble({
    title: data.name, kicker: data.price_line.split("\n")[0], lines: [data.desc],
    buttons: [...keys.map(k => btn(pb("看 " + LABELS[k], "v=2&act=feature&tool=" + actionKey(k), LABELS[k]))),
      btn(pb("申請試用", "v=2&act=apply&tab=home&plan=" + plan, "申請試用 " + data.name), true)],
  }), V.nav([["比較方案", "v=2&act=prices&tab=home"]]))];
  if (!fresh) return card;
  const pairs = keys.map(k => mediaPair(k, 1));
  // Reserve one slot for the plan card. The three-product bundle has two
  // additional native photos available in a separate, requested reply.
  if (keys.length === 3) card[0].quickReply.items.unshift({
    type: "action", action: pb("看另外兩張圖", "v=2&act=bundle_images&plan=designer-pro", "看另外兩張圖"),
  });
  return [...pairs.map(p => p.video), ...pairs.slice(0, 4 - keys.length).map(p => p.image), ...card];
}

/** Send two native video/image pairs plus the current card. The final batch has one pair.
 * For price requests a native price image takes the place of the feature card. */
export function introduction(V: Screens, key: Intro, batch = 1, view: ProductView = "feature", tab = "home"): Msg[] {
  if (key === "booking" || key === "meimate") return chooseEdition(V, key === "booking");
  const plan = EDITION_PLAN[key];
  const card = view === "apply" && key !== "customer" ? V.apply(plan, tab)
    : key === "customer" ? forCustomer(V)
    : key === "designer" ? V.feature("booking", "Meimate 設計師版")
    : V.feature(key);
  if (![1,2,3,4,5].includes(batch)) return view === "price_image" ? V.priceImage(plan) : card;
  const extra: [string, string][] = [];
  if (batch < 5) extra.push(["繼續看圖和影片", "v=2&act=more_videos&tool=" + actionKey(key) + "&n=" + (batch + 1)]);
  const pairs = (batch === 5 ? [1] : [1,2]).map(n => mediaPair(key, (batch - 1) * 2 + n));
  const pack = [...pairs.map(p => p.video), ...pairs.map(p => p.image)];
  if (view === "price_image") {
    const [price, info] = V.priceImage(plan);
    extra.push(["了解產品細節", "v=2&act=feature&tool=" + actionKey(key)]);
    const last = pack.at(-1)!;
    last.quickReply = info.quickReply;
    last.quickReply.items.unshift(...extra.map(([label,data]) => ({ type: "action", action: pb(label,data,label) })));
    return [price, ...pack];
  }
  extra.push(["相關方案", "v=2&act=price_image&plan=" + plan]);
  card[0].quickReply = V.nav(extra);
  return [...pack, ...card];
}
