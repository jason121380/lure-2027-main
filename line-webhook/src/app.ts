// HTTP 路由：/healthz、/assets/*、/hit、/lulu、/backstage、/webhook。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { EventResult, Log } from "./handler";
import { PRICE_IMAGES } from "./screens";
import type { Store } from "./store";

export const VERSION = "2.2.2";
const ASSET_DIR = path.join(import.meta.dir, "..", "assets");

export function verifySignature(rawBody: Uint8Array, signature: string | null | undefined, secret: string | undefined): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(signature, "base64");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** /assets/<name> → 檔名（只允許 7 張價目圖與其 -preview 別名，以及 price-list.png）。 */
export function assetFor(name: string): string | null {
  if (name === "price-list.png" || name === "price-list-preview.png") return "01-lurechat.png";
  if (PRICE_IMAGES.includes(name)) return name;
  const m = /^(.+)-preview\.png$/.exec(name);
  if (m && PRICE_IMAGES.includes(m[1] + ".png")) return m[1] + ".png";
  return null;
}

const assetCache = new Map<string, Uint8Array>();
function readAsset(file: string): Uint8Array {
  let b = assetCache.get(file);
  if (!b) { b = new Uint8Array(fs.readFileSync(path.join(ASSET_DIR, file))); assetCache.set(file, b); }
  return b;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

export function createFetch(opts: {
  secret?: string; store: Store; handleEvent: (ev: any) => Promise<EventResult>; log?: Log; maxBody?: number;
  replies?: (req: Request) => Promise<Response>;
  lulu?: (req: Request) => Promise<Response>;
  backstage?: (req: Request) => Promise<Response>;
  hits?: (req: Request) => Promise<Response>;
  /** 簽章正確的 webhook 是 LINE 打來的：它用的網址就是這個服務對外的網址。 */
  onOrigin?: (origin: string) => void;
}) {
  const log: Log = opts.log ?? (() => {});
  const maxBody = opts.maxBody ?? 1024 * 1024;
  return async function fetchHandler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    if ((req.method === "GET" || req.method === "HEAD") && (p === "/healthz" || p === "/")) {
      const dbOk = await opts.store.ping();
      return json(200, { ok: true, service: "lure-line-webhook", version: VERSION, db: opts.store.kind, dbOk });
    }
    if ((req.method === "GET" || req.method === "HEAD") && p.startsWith("/assets/")) {
      const name = p.slice("/assets/".length);
      const file = /^[A-Za-z0-9._-]+$/.test(name) ? assetFor(name) : null;
      if (!file) return json(404, { ok: false });
      const body = readAsset(file);
      return new Response(req.method === "HEAD" ? null : body, {
        status: 200,
        headers: { "content-type": "image/png", "cache-control": "public, max-age=86400", "content-length": String(body.byteLength) },
      });
    }
    if ((p === "/backstage" || p.startsWith("/backstage/")) && opts.backstage) return opts.backstage(req);
    if (p === "/hit" && opts.hits && req.method === "POST") return opts.hits(req);
    if (p === "/lulu/replies" && opts.replies && (req.method === "POST" || req.method === "OPTIONS")) return opts.replies(req);
    if (p === "/lulu" && opts.lulu && (req.method === "POST" || req.method === "OPTIONS")) return opts.lulu(req);
    if (req.method !== "POST" || (p !== "/webhook" && p !== "/")) return json(404, { ok: false });
    const raw = new Uint8Array(await req.arrayBuffer());
    if (raw.byteLength > maxBody) return json(413, { ok: false });
    if (!verifySignature(raw, req.headers.get("x-line-signature"), opts.secret)) {
      log("bad_signature");
      return json(401, { ok: false });
    }
    const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim();
    if (/^[a-z0-9.-]+(:\d+)?$/i.test(host)) opts.onOrigin?.("https://" + host);
    let body: any;
    try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return json(400, { ok: false }); }
    // reply token 有效時間短、事件少：處理完再回 200。
    for (const ev of Array.isArray(body?.events) ? body.events : []) {
      try {
        const r = await opts.handleEvent(ev);
        log("event", { type: ev?.type, act: r.act, result: r.result, redelivery: !!ev?.deliveryContext?.isRedelivery });
      } catch (e: any) {
        log("event_error", { type: ev?.type, err: String(e?.message ?? e).slice(0, 120) });
      }
    }
    return json(200, { ok: true });
  };
}
