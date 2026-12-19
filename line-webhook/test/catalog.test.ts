import { expect, test } from "bun:test";
import { checkCatalog } from "../src/catalog-check";
import { memoryStore } from "../src/store";

test("目錄驗證不向任何顧客發送，不帶憑證取素材，成功後只驗一次", async () => {
  const store = memoryStore();
  const urls = new Set<string>();
  let validated = 0;
  const logs: any[] = [];
  const verify = () => checkCatalog(store, "sample-key", (name, data) => logs.push({ name, ...data }), async (url, init) => {
    const headers = new Headers(init.headers);
    expect(init.redirect).toBe("error");
    if (url.startsWith("https://api.line.me/")) {
      expect(url).toBe("https://api.line.me/v2/bot/message/validate/reply");
      expect(headers.get("Authorization")).toBe("Bearer sample-key");
      expect(Object.keys(JSON.parse(String(init.body)))).toEqual(["messages"]);
      validated++;
      return Response.json({});
    }
    expect(headers.has("Authorization")).toBeFalse();
    expect(url.startsWith("https://www.lure.com.tw/assets/")).toBeTrue();
    expect(urls.has(url)).toBeFalse();
    urls.add(url);
    const png = url.endsWith(".png");
    const mp4 = url.endsWith(".mp4");
    const bytes = new Uint8Array(32);
    bytes.set(mp4 ? [0,0,0,24,102,116,121,112] : png ? [137,80,78,71] : [255,216,255]);
    return new Response(bytes, { status: 206, headers: {
      "Content-Type": mp4 ? "video/mp4" : png ? "image/png" : "image/jpeg", "Content-Range":"bytes 0-31/262144",
    } });
  }, async () => {});
  await verify();
  await verify();
  expect(validated).toBe(126);
  expect(urls.size).toBe(219);
  expect(logs.filter(entry => entry.ok)).toHaveLength(2);
  expect(logs).toHaveLength(3);
  expect(JSON.stringify(logs)).not.toContain("sample-key");
});

test("錯誤頁及 LINE 格式拒絕不會被標記成成功或記錄憑證", async () => {
  const store = memoryStore();
  const logs: any[] = [];
  await checkCatalog(store, "private-token", (name, data) => logs.push({name, ...data}),
    async url => url.startsWith("https://api.line.me/")
      ? Response.json({message:"private-token"}, {status:401})
      : new Response("<html>not found</html>", {status:200}), async () => {});
  expect(logs.filter(entry => entry.ok === false)).toHaveLength(2);
  expect(JSON.stringify(logs)).not.toContain("private-token");
  expect(await store.getSetting("line_checked_catalog_v1")).toBeNull();
});
