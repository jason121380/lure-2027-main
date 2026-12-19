// Only synthetic catalog entries are checked. No event data, reply token, or recipient.
import { createHash } from "node:crypto";
import { allMessages } from "../scripts/export-all-messages";
import type { Store } from "./store";

const VALIDATE = "https://api.line.me/v2/bot/message/validate/reply";
const ASSET = /^https:\/\/www\.lure\.com\.tw\/assets\/(?:og|line-intro)\/[\w-]+\.(?:jpg|png|mp4)$/;
const MARKER = "line_checked_catalog_v1";
type Log = (event: string, fields: Record<string, unknown>) => void;
type Requester = (url: string, init: RequestInit) => Promise<Response>;

async function checkFile(url: string, request: Requester): Promise<string | null> {
  const r = await request(url, {
    headers: { Range: "bytes=0-31", "Accept-Encoding": "identity" },
    redirect: "error", signal: AbortSignal.timeout(7500),
  });
  const reader = r.body?.getReader();
  try {
    if (![200, 206].includes(r.status) || !reader) return "http-" + r.status;
    const ext = url.split(".").pop();
    const mime = ext === "jpg" ? "image/jpeg" : ext === "png" ? "image/png" : "video/mp4";
    if (r.headers.get("content-type")?.split(";")[0] !== mime) return "mime";
    const bytes = Number(r.status === 206 ? r.headers.get("content-range")?.split("/")[1] : r.headers.get("content-length"));
    const limit = ext === "mp4" ? 200000000 : /-(?:v\d\d|price)\.jpg$/.test(url) ? 1000000 : 10000000;
    if (!(bytes > 32 && bytes <= limit)) return "size";
    const head = new Uint8Array(12);
    let n = 0;
    while (n < head.length) {
      const chunk = await reader.read();
      if (chunk.done) return "truncated";
      head.set(chunk.value.subarray(0, head.length - n), n);
      n += chunk.value.length;
    }
    const valid = ext === "mp4" ? String.fromCharCode(...head.slice(4,8)) === "ftyp"
      : ext === "png" ? head[0] === 137 && String.fromCharCode(...head.slice(1,4)) === "PNG"
      : head[0] === 255 && head[1] === 216 && head[2] === 255;
    return valid ? null : "content";
  } finally { await reader?.cancel().catch(() => {}); }
}

export async function checkCatalog(store: Pick<Store, "getSetting" | "setSetting">, token: string, log: Log,
  request: Requester = fetch, pause: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms)) {
  const catalog = allMessages();
  const urls = new Set<string>();
  const json = JSON.stringify(catalog, (_, v) => {
    if (typeof v === "string" && ASSET.test(v)) urls.add(v);
    return v;
  });
  const digest = createHash("sha256").update(json).digest("hex");
  if (await store.getSetting(MARKER) === digest) return;
  log("line_catalog_start", { messages: catalog.length, assets: urls.size });
  async function run<T>(group: string, items: T[], id: (item: T) => string, check: (item: T) => Promise<string | null>) {
    const failed: string[] = [];
    for (const item of items) {
      const result = await check(item).catch(() => "network");
      if (result) {
        failed.push(id(item) + " " + result);
        if (/^http-(401|403|429)$/.test(result)) break;
      }
      await pause(group === "assets" ? 175 : 120);
    }
    log("line_catalog_" + group, { total: items.length, ok: !failed.length, errors: failed.length, samples: failed.slice(0, 8) });
    return !failed.length;
  }
  const results = await Promise.all([
    run("assets", [...urls], u => u.split("/").pop()!, u => checkFile(u, request)),
    run("validation", catalog, entry => entry.name, async ({ messages }) => {
      const r = await request(VALIDATE, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(7500),
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
      });
      if (r.ok) { await r.body?.cancel(); return null; }
      const body = await r.json().catch(() => null) as { details?: { property?: string }[] } | null;
      const field = body?.details?.[0]?.property;
      return "http-" + r.status + (field && /^[\w.[\]-]{1,150}$/.test(field) ? " " + field : "");
    }),
  ]);
  if (results.every(Boolean)) await store.setSetting(MARKER, digest);
}
