// 工具頁與健檢使用不同代碼。只用明確的對照表選擇影片，不把使用者的輸入拼成網址。
import { COL, OG, SITE, btn, bubble, flex, pb, uri, type Msg } from "./flex";
import { COPY, type Screens } from "./screens";

const MEDIA = {
  chat: "lurechat", bot: "lurebot", dash: "luredash", biz: "lurebiz",
  store: "meistore", designer: "meidesign", customer: "meiclient",
} as const;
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

/** 只接受單一產品名稱或明確的介紹請求，排除混合意圖、詢價、客訴及一般對話。 */
export function introForText(raw: string, choosingEdition = false): Intro | undefined {
  if (raw.length > 100) return;
  let name = raw.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
    .replace(/[?!.。]+$/, "")
    .replace(/^(?:請問,?|請幫我|請|我想要|我想|想要|想)?(?:看看|看|了解|瞭解|給我|有|介紹一下|介紹|產品介紹|產品影片)?:?/, "")
    .replace(/(?:的)?(?:產品介紹影片|產品介紹|介紹影片|產品影片|功能介紹|操作示範|介紹|影片|功能|是什麼|有什麼功能|怎麼用)(?:嗎)?$/, "");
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
      btn(pb("比較方案", "v=2&act=prices&tab=home&plan=meimate-mobile", "比較方案")),
    ],
  }), V.nav())];
}

const VERSIONS = [
  ["v01", "v02", "v03"],
  ["v04", "v05", "v06"],
  ["v07", "v08", "v09"],
] as const;

/** 每組依序 15、30、20 秒。快速回覆保留在最後一則功能卡，返回上一頁只重畫卡片。 */
export function introduction(V: Screens, key: Intro, batch = 1): Msg[] {
  if (key === "booking" || key === "meimate") return chooseEdition(V, key === "booking");
  const card = key === "customer" ? forCustomer(V)
    : key === "designer" ? V.feature("booking", "Meimate 設計師版")
    : V.feature(key);
  const versions = VERSIONS[batch - 1];
  if (!versions) return card;
  if (batch < VERSIONS.length) {
    const tool = key === "customer" || key === "designer" ? "meimate-" + key : key;
    card[0].quickReply = V.nav([["再看 3 支", "v=2&act=more_videos&tool=" + tool + "&n=" + (batch + 1)]]);
  }
  const videos = versions.map((version) => {
    const base = "https://www.lure.com.tw/assets/line-intro/" + MEDIA[key] + "-" + version;
    return { type: "video", originalContentUrl: base + ".mp4", previewImageUrl: base + ".jpg" };
  });
  return [...videos, ...card];
}
