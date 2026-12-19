// lure-line-webhook v2 — @622mpcjb（LURE 吸引力科技）互動版。
// 日誌只記事件類型、act、結果；不記 userId、訊息全文、健檢數字、token、secret。
import crypto from "node:crypto";
import { createFetch, VERSION } from "./app";
import { checkCatalog } from "./catalog-check";
import { createHandler } from "./handler";
import { createGsc } from "./gsc";
import { createReplies } from "./chat";
import { createHits } from "./hits";
import { lineClient } from "./line";
import { createBackstage } from "./backstage";
import { claudeAsk, createLulu, knowledgeLoader, luluModel } from "./lulu";
import { createNotifier } from "./notify";
import { createScreens, DEFAULT_BASE } from "./screens";
import { memoryStore, postgresStore, type Store } from "./store";

export const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));

export async function main() {
  const env = process.env;
  const secret = env.LINE_CHANNEL_SECRET;
  const token = env.LINE_CHANNEL_ACCESS_TOKEN;
  const salt = env.FRIEND_KEY_SALT || crypto.randomBytes(16).toString("hex");
  const base = (env.PUBLIC_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
  const sendFollowWelcome = env.SEND_FOLLOW_WELCOME === "true";
  if (!secret || !token) log("warn_missing_env", { secret: !!secret, token: !!token });
  if (!env.FRIEND_KEY_SALT) log("warn_random_salt");

  let store: Store = memoryStore();
  if (env.DATABASE_URL) {
    store = postgresStore(env.DATABASE_URL);
    await store.init();
  } else {
    log("warn_memory_store");
  }

  const line = lineClient(token || "");
  // 通知卡片的「打開後台」用 LINE 實際打來的網址，不怕 PUBLIC_BASE_URL 還是舊網域。
  let origin = base;
  const notifier = createNotifier({ store, line, log, base: () => origin });
  // 對話紀錄的顧客名稱：每位顧客只向 LINE 查一次（記在記憶體）。
  const names = new Map<string, string | null>();
  const handleEvent = createHandler({
    store, line, salt, screens: createScreens(base), sendFollowWelcome, log,
    onCase: notifier.onCase, onGroup: notifier.onGroup,
    record: async ({ userId, groupId, ...m }) => {
      if (groupId) {
        // 群組：名稱是群組名稱，文字前面加上發言人。
        if (!names.has(groupId)) names.set(groupId, (await line.groupName?.(groupId)?.catch(() => null)) ?? null);
        const key = groupId + ":" + userId;
        if (userId && !names.has(key)) names.set(key, (await line.groupMemberName?.(groupId, userId)?.catch(() => null)) ?? null);
        const who = names.get(key);
        await store.addOaMessage({ ...m, name: names.get(groupId) ?? null, text: who ? who + "：" + m.text : m.text });
        return;
      }
      if (!names.has(m.friend_code)) {
        names.set(m.friend_code, (await line.displayName?.(userId)?.catch(() => null)) ?? null);
        if (/^U[0-9a-f]{32}$/.test(userId)) await store.saveContact(m.friend_code, userId).catch(() => {});
      }
      await store.addOaMessage({ ...m, name: names.get(m.friend_code) ?? null });
    },
  });
  if (!env.BACKSTAGE_PASSWORD) log("warn_missing_env", { backstage: false });
  const gsc = createGsc({ credentials: env.GSC_CREDENTIALS, site: env.GSC_SITE, log });
  const backstage = createBackstage({ password: env.BACKSTAGE_PASSWORD, store, notifier, gsc, line });
  if (!env.ANTHROPIC_API_KEY) log("warn_missing_env", { anthropic: false });
  const luluModelNow = async () => luluModel(await store.getSetting("lulu_model"));
  const lulu = createLulu({
    chat: store.chat, activity: store.activity,
    ask: env.ANTHROPIC_API_KEY ? claudeAsk(env.ANTHROPIC_API_KEY, log, luluModelNow) : undefined,
    record: async (t) => store.addLuluTurn({ ...t, model: t.result === "ok" || t.result === "refusal" ? await luluModelNow() : null }),
    knowledge: knowledgeLoader(env.LULU_KNOWLEDGE_URL || "https://www.lure.com.tw/lulu.txt"),
    log,
  });
  const hits = createHits({ add: (h) => store.addHit(h), activity: (a) => store.activity.add(a), log });
  const fetchHandler = createFetch({ secret, store, handleEvent, log, lulu, replies: createReplies(store), backstage, hits, onOrigin: (o) => { if (o !== origin) { origin = o; log("origin", { origin: o }); } } });
  const port = Number(env.PORT ?? 8080);
  Bun.serve({ port, hostname: "0.0.0.0", fetch: fetchHandler });
  log("listening", { port, version: VERSION, db: store.kind, sendFollowWelcome });
  if (env.RAILWAY_DEPLOYMENT_ID && token && store.kind === "postgres") {
    void checkCatalog(store, token, log).catch(() => log("line_catalog_failed"));
  }
}

if (import.meta.main) {
  main().catch((e) => {
    log("fatal", { err: String(e?.message ?? e).slice(0, 200) });
    process.exit(1);
  });
}
