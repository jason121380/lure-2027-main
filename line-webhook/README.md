# lure-line-webhook v2（互動版）

@622mpcjb（LURE 吸引力科技，channel 2013252371）的 LINE Messaging API Webhook。部署目標是 Railway 專案 `lure web` 的 `line-webhook` 服務。

- 設計稿：`/workspace/lure-2027/line-oa/interactive-v2/`，包含 30 個畫面、`copy.json` 與流程圖。
- 舊版 v1：`/workspace/lure-2027/line-webhook/index.ts`，是 Railway Function，狀態只存在記憶體。

## 執行

```sh
bun install
bun test                                        # 單元測試
bun run start                                   # 啟動服務：PORT，預設 8080，0.0.0.0
bun run scripts/export-all-messages.ts > messages.json   # 匯出所有訊息，供 validate API 驗證
```

需要 Bun 1.4.4。資料庫使用 `postgres` 套件，`bun.lock` 已鎖定版本。

## 環境變數

| 變數 | 說明 |
| --- | --- |
| `LINE_CHANNEL_SECRET` | 驗 `x-line-signature` |
| `LINE_CHANNEL_ACCESS_TOKEN` | 呼叫 reply 與 loading animation |
| `FRIEND_KEY_SALT` | 產生 friend_code（`"f_" + HMAC-SHA256(salt, userId)` 的前 20 個 hex 字元）。**上線後不可更換**，換了既有狀態會對不上 |
| `DATABASE_URL` | Postgres。未設定時用記憶體，重啟後狀態清空 |
| `PUBLIC_BASE_URL` | 舊版網址前綴，預設 `https://lure-master.up.railway.app`。新詢問通知的「打開後台」不用它，改用 LINE webhook 實際打來的網址，並直接連到該顧客的對話 |
| `SEND_FOLLOW_WELCOME` | 預設 `false`，歡迎訊息由 OA 後台發送。設為 `true` 時，加入好友會回 01-welcome |
| `PG_POOL_MAX` | 連線池大小，預設 5 |
| `ANTHROPIC_API_KEY` | 官網 Lulu 對話用的 Claude API key。未設定時 `/lulu` 回真人客服連結 |
| `BACKSTAGE_PASSWORD` | 後台 `/backstage` 的登入密碼。未設定時後台關閉 |
| `LULU_KNOWLEDGE_URL` | Lulu 的網站知識，預設 `https://www.lure.com.tw/lulu.txt`（官網 `scripts/lulu-knowledge.cjs` 產生） |

Postgres 的 SSL 設定：

- `*.railway.internal` 和本機：不使用 SSL。
- 網址帶 `sslmode`：依網址設定。
- 其他公開網址：先嘗試 SSL（`prefer`）。

## 路由

- `GET /healthz`、`GET /`：回 `{"ok":true,"service":"lure-line-webhook","version":"2.2.1","db":"postgres"|"memory","dbOk":true}`。Postgres 模式會執行 `SELECT 1`。
- `GET /assets/price-list.png`：回 `01-lurechat.png`。
- `GET /assets/<7 張價目圖>`：也接受 `*-preview.png`，回同一張圖，每張都小於 1 MB。只允許白名單內的檔名。
- `/backstage`：後台（`src/backstage.ts`）。可以加到主畫面當 App（`/backstage/manifest.webmanifest`，不用登入；圖示用官網的 lure.ai 圖檔）。安裝後鎖定縮放，做法和官網一樣。用 `BACKSTAGE_PASSWORD` 登入。外觀照 luredash 的 design2。登入首頁為官網流量（`/backstage/traffic`），其他選單包含營運總覽（`/backstage/overview`）、成交追蹤（`/backstage/sales`）、潛在客戶（`/backstage/queue`）、收件夾（分頁：LINE `/backstage/oa`、官網 AI `/backstage/lulu`，含常見問題、沒有正常回答的問題、完整對話）、官網流量（`/backstage/traffic`）、後台設定（`/backstage/settings`）。頁面路徑 `/` 顯示成「首頁」。
  - 官網流量圖顯示近 30 個台北日曆日，可切換每日訪客與每日瀏覽。滑鼠移入、手機點選或鍵盤左右鍵可查看指定日的兩項數據。同一瀏覽器同日重複瀏覽只算一位訪客，近 7 天與近 30 天各自在整段期間去重。
  - 待跟進的對話合併 LINE 個人來訊和官網提問。開著後台時每 10 秒檢查一次新訊息，已指定的對話可自動更新。回覆或「已看過」只會清除當時看見的訊息，顧客再留言就會重新排入。LINE 指定服務案件另行結案。
  - 在任一個人對話展開「商機追蹤」，設定負責人、下次追蹤時間、報價或未成交原因。選「已收款」須填實收新台幣整數，收款時間採台北時區，空白時首次登記用當下時間。每段對話維護一筆商機。請填不含個資的收款編號，避免跨管道重複登記同一筆款項。資料為人工登記，未介接金流、退款或發票系統。
  - 營運總覽可對照近 7、30、90 天與前期相同時段，依來源、UTM、入口頁或裝置查看詢問和登記收款。一次造訪以第一頁的來源計算，閒置 30 分鐘、從外部或新活動重新進站會開新造訪。點擊按鈕只代表操作。收到個人來訊或官網問題後才計入詢問，每個期間同一對話只算一次，包含舊客回訊。已收款對話使用收款前 90 天內最早可連結的詢問歸因，無法連結的款項獨立顯示。無法還原上線前的事件或區分以往以一般文字儲存的選單按鈕。
  - 官網使用隨機識別碼記錄操作，頁面與互動最多各讀取最新 20 萬筆，達到上限會在總覽註明。LINE 草稿中的諮詢編號可移除，7 天內只在收到已通過 LINE 驗簽的個人訊息時連結一次。沒有編號不影響收件。瀏覽器啟用 DNT 或 GPC 時不串接新造訪。
  - 新詢問通知：列出官方帳號加入的群組，勾選要推播的群組（可以多選）。官方帳號加入群組（join）或群組裡有人傳訊息時會記下群組，離開（leave）時移除。只加入群組不會收到通知，要在後台勾選。
  - Lulu 模型：選 Claude Haiku 5.5（預設）、Sonnet 5.5 或 Opus 5.5，存在 `oa_settings` 的 `lulu_model`。下一個問題就生效。
- 新詢問通知（`src/notify.ts`）：案件建立時，推播到後台勾選的群組：編號、類型、顧客的 LINE 名稱、官網來源代碼、時間。推播會用掉官方帳號的每月訊息額度。
  官網草稿帶「來源代碼」但不是試用或訂閱的訊息（例如代理商方案），會建立「官網詢問」案件。
- `POST /lulu`：官網 Lulu 對話（`src/lulu.ts`）。
  - 只接受 `https://www.lure.com.tw` 和 `https://lure.com.tw` 的請求（CORS）。
  - 請求：`{"messages":[{"role":"user","content":"..."}]}`，最多 12 則，每則問題最多 500 字。
  - 用 `claude-haiku-5-5` 只根據 `lulu.txt` 回答。知識檔每小時重讀，讀不到時沿用上一份。
  - 每個 IP 每 10 分鐘 20 次，全站每天 3000 次（記憶體計數）。
  - 出錯、拒答或超過次數時，回答改成真人客服連結。日誌只記結果和 token 用量，不記問題、回答或 IP。
- `POST /lulu/replies` 只提供持有原分頁密鑰的訪客查閱顧問回覆，沒有查詢顧客問題或內部備註的功能。密鑰只放在原分頁的 sessionStorage，伺服器用雜湊識別對話。訪客關閉分頁後無法保證收到，舊版對話僅供查看。真人每次回覆後 30 分鐘內不再交給 AI 自動回答。
- `POST /webhook`、`POST /`：
  - 驗簽失敗回 401。
  - 只處理一對一聊天。
  - 依 `webhookEventId` 去重。

## 程式結構

| 檔案 | 內容 |
| --- | --- |
| `src/index.ts` | 入口：讀取環境變數、選擇儲存方式、啟動 `Bun.serve` |
| `src/app.ts` | HTTP 路由、驗簽、價目圖 |
| `src/handler.ts` | 事件與流程：postback v1／v2、文字、follow、健檢、需求評估、上一步 |
| `src/postback.ts` | postback 白名單解析，相容 `v=1`（舊三頁選單）與 `v=2`（Flex） |
| `src/screens.ts` | 畫面：靜態畫面沿用 `data/flex/*.json`，動態畫面依 `data/copy.json` 產生 |
| `src/flex.ts` | Flex 組件，移植自設計稿的 `build-flex.mjs` |
| `src/audit.ts` | 健檢計算，規則同官網 `audit/audit.js` |
| `src/store.ts` | Postgres 與記憶體儲存，啟動時自動 `CREATE TABLE IF NOT EXISTS` |
| `data/flex/` | 設計稿 30 個畫面，原樣複製 |
| `data/copy.json` | 設計稿 `copy.json` 套用 `copy-review-edits.json` 的校對結果，並把「新臺幣」改為「新台幣」，與 `build-flex.mjs` 相同 |
| `assets/` | 素材包 03 的 7 張價目圖，已改用 ASCII 檔名 |

## 隱私

- 狀態表、案件表與日誌都不存原始 `userId`，只用 friend_code。
- 案件表存顧客的 LINE 顯示名稱（`display_name`），讓業務在後台和通知裡認得是誰。只有登入後台的人和通知群組看得到。
- Lulu 對話紀錄（`oa_lulu`）：存每一問一答、頁面、結果、模型，和瀏覽器產生的隨機對話 id。不存 IP、姓名或 cookie。**永久保留，對話框不顯示提示**（2026-12-18 使用者決定）。官網隱私權政策載明諮詢資料的用途。
- 重複送出：顧客對還沒處理的同一件事再送一次（例如「找真人」），距離上次（建立或上次重複）不到 30 分鐘就擋下：不建新詢問、不通知，只在原詢問記 `pinged_at`、`pings`，後台顯示「重複送出 N 次」。超過 30 分鐘當成新的一次詢問，照常建立並通知群組。
- LINE 對話紀錄（`oa_messages`）：存顧客傳給官方帳號的訊息和自動回覆的文字（Flex 只存 altText），以 friend_code 識別，加上 LINE 顯示名稱。不存 userId。**永久保留**。後台頁面：`/backstage/oa`。真人在 LINE OA Manager 回的訊息不會經過 webhook，所以不在紀錄裡（LINE 的限制，Messaging API 也沒有讀取 OA Manager 聊天紀錄的方法）。要留下完整對話，業務改從後台收件夾的回覆框回覆：用推播（push）送出，**每則算進官方帳號本月的訊息則數；推播到群組時，則數＝群組人數**（新詢問通知推到員工群組也一樣），回覆框下方顯示本月已用／上限（LINE quota API）。送出的訊息記成「［真人］…」。推播要用 userId，所以 `oa_contacts` 存 friend_code 對應的 userId（只有這張表存 userId）；回覆框上線前的顧客，要再傳一次訊息才能從後台回覆。顧客按的按鈕，記成顧客在 LINE 上看到的字（`src/buttons.ts`：從 `data/flex/*.json` 和 bot 送出的訊息學 data 對應的字；圖文選單用 act 對照表）。有 displayText 的按鈕照原文記，其他的前面加［按鈕］。官方帳號加入的群組，文字訊息也存在 `oa_messages`（friend_code 欄放群組 id，名稱是群組名稱，文字前加發言人），列在同一頁的「官方帳號加入的群組」。
- 官網流量（`oa_hits`）：官網 `assets/components.js` 每次換頁用 sendBeacon 送到 `POST /hit`：頁面、來源網站（只存主機名稱）、UTM、裝置（由 User-Agent 判斷，不存 User-Agent），和存在訪客 localStorage 的隨機 id。不存 IP，不收機器人，只收 www.lure.com.tw／lure.com.tw 送來的。**永久保留**。後台頁面：`/backstage/traffic`。404 頁和 `directory/` 沒有載入 components.js，不計。
- 互動事件存於 `oa_activity`，瀏覽紀錄的造訪識別碼為 `oa_hits.session`。顧問回覆、團隊看過的位置和商機分別存於 `oa_lulu_replies`、`oa_intake_ack`、`oa_sales_deals`。應用程式啟動時建立所需資料表與索引。付款與確認收件的事件不接受前台自行上報。
- 流量頁依來源主機估計最近 30 天的自然搜尋入口。只統計有外部來源、未帶 UTM 來源、媒介和活動標記的瀏覽。未帶標記的廣告可能被算進來。這裡顯示的是網頁瀏覽次數與訪客數，不能推算 LINE 詢問或成交件數。
- Google 搜尋關鍵字（`src/gsc.ts`）使用服務帳號唯讀權限 `webmasters.readonly`。在 Railway 後台服務設定 `GSC_CREDENTIALS` 為服務帳號 JSON，並在 Search Console 授權該帳號存取資源。`GSC_SITE` 預設為 `sc-domain:lure.com.tw`。所有報表只統計授權範圍內的 `www.lure.com.tw` 和 `lure.com.tw`，排除客戶頁和其他子網域。成功結果快取 1 小時，失敗時快取 5 分鐘。資料不寫入資料庫。
- 搜尋報表顯示近 28 天的前 50 個關鍵字和前 50 個頁面，另向 Google 查詢最多 2,000 組搜尋字詞和對應頁面。依字面排除品牌詞後，列出平均排名第 4 至 20 名中曝光最多的 20 組，方便檢查搜尋意圖和頁面內容。Google 依點擊次數回傳部分資料，可能省略少見字詞。明細查詢暫時失敗時仍保留原本的兩份報表。
- 健檢的 5 個數字只在作答時暫存在 `oa_state.answers.audit`。送出結果卡後立即清除；中途離開健檢流程也會清除。
- 好友選「分享建議類別給顧問」時，`oa_cases` 只存建議類別，例如 `unbooked`。
- 日誌是 stdout 的 JSON，只記事件類型、act 和結果，不記 userId、訊息全文、健檢數字、token 或 secret。

## 與設計稿不同或需注意

- **方案輪播（09）** 每張單品卡各有「看價目圖」與「了解產品細節」。滑動時不會傳回卡片位置，因此不使用共用的價目按鈕。
- **方案輪播排序**：依店型排序（設計稿 09 備註）。帶 `plan` 時，該方案排第一張。
- **健檢結果卡**：
  - kicker 從「健檢結果 · 範例數字」改成「健檢結果」。
  - 「私訊後還沒預約」的建議會帶入實際人數，與設計稿範例相同。
  - 參考分數無法計算時，顯示「無法計算」。
- **工具功能卡（14）**：其他 5 個工具依 lurechat 範例產生，價格與「適用」取自 `copy.json` 的方案卡。
- **轉交卡（20）**：沿用 20-handoff 的結構，文字依 `copy.json` 的 `handoff.trial`、`buy`、`ticket`、`human`、`pending`、`failed` 切換。官網預填的試用或訂閱訊息，方案名稱沿用 v1 的「官網選定的方案」。
- **歡迎訊息（01）**：第 1 則的快速回覆不會顯示，因為 LINE 只顯示最後一則訊息的快速回覆。這是設計稿原本的結構，沒有修改。
- **「停止」**：記在 `answers.opt_out`，重來後仍保留。

## LINE 產品圖片與短片

選擇單一產品後，系統會在同一次回覆中提供至多兩支影片、兩張可在 LINE 內點開的原生介紹圖，最後附功能卡或試用確認卡。「相關方案」及「看價目圖」會把價目圖放在最前面，取代功能卡。顧客可按「繼續看圖和影片」看到後續內容。第五組含一支影片和一張圖。選單與輪播卡的封面只供瀏覽。點擊不會跳轉或另發圖片，舊卡的封面事件也不再回覆。點「看價目圖」或「了解產品細節」後，收到的獨立圖片可直接在 LINE 內放大。每版合計九張圖及九支影片。沒有額外推播。

- 工具選單、看功能、產品細節、健檢建議及明確的產品名稱都能開啟介紹。沒有指定產品時先選產品。手機端先選設計師或客戶。輸入 Meimate 可另選電腦版。客戶版免費，沒有試用按鈕。
- 組合方案各取所含產品的第一支影片和第一張圖。Designer Pro 先送第一張圖，按「看另外兩張圖」可取得其餘兩張。按「比較方案」回到總表。「上一步」不重播。申請試用須另按確認，才轉給客服。
- 已轉真人的對話仍可按產品按鈕或明確索取介紹。一般對話不自動插入影片。「停止」會停用影片，直到顧客按「回選單」。客服手動打字不觸發 webhook。
- LINE 素材由 https://www.lure.com.tw/assets/line-intro/ 提供。前綴為 luredash、lurechat、lurebiz、lurebot、meistore、meidesign、meiclient。每版使用 -v01 至 -v09 的 MP4 及同名 JPG 預覽、-s01 到 -s09 的 JPG 介紹圖及 -price.jpg 價目圖。價目圖原圖和預覽用同一個靜態檔。
- 執行 `bun test` 驗證對話，執行 `bun run scripts/export-all-messages.ts` 匯出範例。Railway 在訊息範本變更後，非同步檢查 LINE 回覆格式與素材。只送出範例到驗證端點，無收件人。檢查成功後依內容指紋略過重複檢查。
