# ff14-notify-bot

FF14 的 Discord 通知機器人，部署在 Cloudflare Workers。使用者在伺服器裡自己訂閱想收的通知，機器人在適當時間私訊面板給本人。

| 通知 | 時機 | 面板按鈕 |
|---|---|---|
| **理符配給次數** | 每次發放（台灣時間 08:00、20:00）後，推算次數第一次達到門檻時；到 90 時再發一次 | 已清除（次數歸零） |
| **萌寵之王大賽** | 大賽開始；結束當天還沒回覆的人再提醒一次；開始領獎時通知已參加的人；領獎最後一天還沒按已領取的人再提醒 | 已參加／忽略、已領取 |
| **房屋抽籤** | 申請期開始；申請結束前一天還沒回覆的人再提醒；結果公布時通知已參加的人；公布期最後一天還沒按已處理的人再提醒 | 已參加／忽略、已處理 |

時間週期暫時以國際版為準：理符每 12 小時加 3 次、上限 100；萌寵之王大賽 8 天一輪、開放 3 天；房屋抽籤 9 天一輪（申請 5 天、公布 4 天）。

## 架構

```
Discord ──POST /interactions──▶ Worker.fetch()      驗證 Ed25519 簽章 → 處理指令／按鈕 → 讀寫 D1
Cron（每分鐘）───────────────▶ Worker.scheduled()  規劃：該發的通知寫入 outbox
                                                    發送：從 outbox 分批私訊；失敗送 Webhook
```

- **HTTP Interactions**：不需要常駐連線，按鈕在部署或重啟後也能用。
- **D1**：資料表見 `migrations/0001_init.sql`。
- **outbox**：`dedupe_key` 唯一，Cron 重跑不會重複發送；停機期間錯過的通知會在恢復後補發（已過期的不補）。
- **額度控制**：Workers Free 每次執行最多 50 個外部請求、50 次 D1 查詢，`MAX_SUBREQUESTS`、`MAX_D1_QUERIES` 保留餘裕，不夠就留到下一分鐘。

```
src/
├─ index.ts                 # fetch（互動）＋ scheduled（Cron）
├─ domain/leve.ts           # 理符次數公式（純函式）
├─ domain/cycles.ts         # 週期活動引擎、預設設定（純函式）
├─ cron/planner.ts          # 規劃：INSERT OR IGNORE 進 outbox
├─ cron/sender.ts           # 發送：私訊、重試、失敗回報
├─ interactions/            # 指令定義、指令處理、按鈕處理
├─ discord/                 # 簽章驗證、REST、面板、Webhook
└─ db/repo.ts               # D1 存取
```

## 部署

需要 Node.js 22 以上和 Cloudflare 帳號。

1. **建立 Discord 應用程式**：到 [Discord Developer Portal](https://discord.com/developers/applications) 建立應用程式，記下 **Application ID**、**Public Key**，在 Bot 頁面產生 **Token**。
2. **安裝套件**：
   ```powershell
   npm install
   ```
3. **建立 D1 資料庫**，把輸出的 `database_id` 貼到 `wrangler.toml`：
   ```powershell
   npx wrangler d1 create ff14-notify
   ```
4. **建立資料表**：
   ```powershell
   npm run db:migrate:remote
   ```
5. **設定機密值**（每個指令會提示你輸入值）：
   ```powershell
   npx wrangler secret put DISCORD_APP_ID
   ```
   ```powershell
   npx wrangler secret put DISCORD_PUBLIC_KEY
   ```
   ```powershell
   npx wrangler secret put DISCORD_TOKEN
   ```
   ```powershell
   npx wrangler secret put ERROR_WEBHOOK_URL
   ```
   ```powershell
   npx wrangler secret put ADMIN_USER_IDS
   ```
   `ERROR_WEBHOOK_URL` 是排查用的 Discord Webhook（在只有管理者看得到的頻道建立），私訊失敗和程式錯誤會送到這裡。

   `ADMIN_USER_IDS` 是可以使用 `/admin` 的 Discord 使用者 ID，多人時用逗號分隔。取得方式：Discord 設定 → 進階 → 開啟「開發者模式」，再對自己的名字按右鍵 →「複製使用者 ID」。沒設定時 `/admin` 全部停用。
6. **部署**：
   ```powershell
   npm run deploy
   ```
7. 把 `https://ff14-notify-bot.<你的子網域>.workers.dev/interactions` 填到 Developer Portal → General Information → **Interactions Endpoint URL**，儲存時 Discord 會送 PING 驗證。
8. **註冊斜線指令**：建立 `.dev.vars`（已在 `.gitignore`，不會被提交）：
   ```
   DISCORD_APP_ID=...
   DISCORD_TOKEN=...
   # 選填：只註冊到這個伺服器，馬上生效
   DISCORD_GUILD_ID=...
   ```
   然後執行：
   ```powershell
   npm run register
   ```
9. **邀請機器人**：用以下連結（把 `<APP_ID>` 換成 Application ID）：
   ```
   https://discord.com/oauth2/authorize?client_id=<APP_ID>&scope=bot+applications.commands&permissions=0
   ```
   `bot` 是必要的：Discord 只允許機器人私訊和它在同一個伺服器的使用者。不需要任何頻道權限，因為機器人不在頻道發訊息（通知走私訊、指令回覆走互動回應、錯誤走 Webhook）。
   如果 `.dev.vars` 有填 `DISCORD_GUILD_ID`，要先邀請機器人再註冊指令，否則會出現 403 Missing Access。
10. **設定活動起算時間**（只有 `ADMIN_USER_IDS` 裡的使用者可以用）：
    ```
    /admin anchor event:萌寵之王大賽 start:2026/12/7 0:00 timezone:Asia/Tokyo
    /admin anchor event:房屋抽籤 start:2026/12/5 0:00 timezone:Asia/Tokyo
    /admin edition number:828
    /admin timezone tz:Asia/Tokyo
    ```
    - `start` 是任一屆的開始時間，照遊戲裡顯示的時間填。日期可以用 `/` 或 `-` 分隔，月、日、時不用補零（`2026/12/7 0:00` 和 `2026-12-07 00:00` 都可以），不存在的日期時間會被拒絕。遊戲顯示的「地球時間」是電腦的當地時間，所以 `timezone` 要選電腦所在的時區；沒填時視為台灣時間（`Asia/Taipei`）。`timezone` 有自動完成，可以輸入 `tokyo`、`東京` 搜尋。
    - `/admin edition` 設定**本屆**（目前這一輪，包含比賽結束後的領獎期間）是第幾次萌寵之王大賽，之後每屆自動加 1，通知標題會顯示「第829次萌寵之王大賽開始了」。要先設定起算時間才能設定次數。
    - `/admin timezone` 只改變 `/admin` 回覆裡的時間顯示，預設台灣時間。使用者收到的通知和回覆一律用 Discord 時間戳記，會自動顯示成每個人的當地時間。
    - 用 `/admin show` 確認本屆各階段的時間，用 `/admin test-dm` 確認機器人可以私訊你。

## 指令

| 指令 | 說明 |
|---|---|
| `/leve setup current threshold` | 設定目前次數與通知門檻 |
| `/leve set current` | 修正目前次數（門檻不變） |
| `/leve status` | 查看推算次數，面板上可以清除 |
| `/leve off` | 取消理符提醒 |
| `/verminion on`、`/verminion off` | 訂閱或取消萌寵之王大賽通知 |
| `/lottery on`、`/lottery off` | 訂閱或取消房屋抽籤通知 |
| `/status` | 查看自己的所有訂閱；上次私訊失敗時會提示原因 |
| `/admin anchor`、`/admin edition`、`/admin timezone`、`/admin show`、`/admin test-dm` | 管理指令，只有 `ADMIN_USER_IDS` 裡的使用者可以執行，伺服器和私訊都能用。伺服器裡的指令選單預設只有「管理伺服器」權限的人看得到；私訊裡所有人都看得到，但不在名單內的人執行會被拒絕 |

所有指令都註冊成全域指令時，伺服器頻道和機器人的私訊裡都能用（`.dev.vars` 的 `DISCORD_GUILD_ID` 留空）。

所有指令的回覆只有使用者自己看得到。

## 更新已部署的機器人

程式更新後依序執行：套用新的 migration、部署、重新註冊指令（指令的名稱、說明或參數有改時才需要註冊，但多跑一次沒有影響）。

```powershell
npm run db:migrate:remote
```
```powershell
npm run deploy
```
```powershell
npm run register
```

## 調整週期

週期設定存在 D1 的 `event_config` 資料表（`period_sec`、`stages_json`，單位為秒），起算時間用 `/admin anchor` 修改。要改週期長度或各階段時間時，用 SQL 更新後即可生效，不需要重新部署。例如把萌寵之王大賽改成 7 天一輪：

```powershell
npx wrangler d1 execute ff14-notify --remote --command "UPDATE event_config SET period_sec = 604800 WHERE event = 'verminion'"
```

各階段必須符合 `0 ≤ at < until ≤ period_sec`。程式裡的預設值在 `src/domain/cycles.ts` 的 `DEFAULT_CONFIGS`，必須和 migration 的種子資料一致（有測試檢查）。

## 私訊失敗的處理

| 錯誤 | 處理 |
|---|---|
| 50007（使用者關閉伺服器成員私訊或封鎖機器人） | 不重試，送 Webhook，`/status` 會提示使用者 |
| 401（Bot Token 無效） | 不重試，送 Webhook |
| 429、5xx、網路錯誤 | 下一分鐘後重試（429 依 `retry_after`），連續失敗 5 次才放棄並送 Webhook |

機器人不會在一般頻道發任何訊息。

## 開發

```powershell
npm test
```
```powershell
npm run typecheck
```

測試用 Node 內建的 `node:sqlite` 模擬 D1，涵蓋理符次數、週期計算、完整通知流程、按鈕、私訊失敗、額度限制與簽章驗證。

### 面板示意圖

```powershell
npm run preview -- --tz Asia/Tokyo
```

產生 `previews/panels.html`：用程式實際的面板函式，畫出所有面板和按下按鈕後的樣子（仿 Discord 深色主題）。改了面板之後重跑一次就會更新。其他選項（`--now`、`--out`、`--json` 畫任意訊息）見 `scripts/preview-panels.ts` 開頭的說明。在 Claude Code 裡也可以直接說「產生面板示意圖」，會使用 `.claude/skills/discord-preview` 這個 Skill。

本機執行（`.dev.vars` 需要有 `DISCORD_PUBLIC_KEY` 等值）：

```powershell
npm run db:migrate:local
```
```powershell
npm run dev
```

`--test-scheduled` 會開放 `http://localhost:8787/__scheduled` 手動觸發 Cron。Discord 必須能從外網連到 Worker，所以要測真正的指令，建議另外部署一個測試用的 Worker，搭配測試用的 Discord 應用程式。

## 尚待確認

- 繁中版的週期與重置時間是否和國際版相同。
- 萌寵之王大賽的週期（8 天一輪、開放 3 天）和領獎期限（暫定到下一屆開始）。
- 房屋抽籤未中籤的退款期限（目前不處理）。
