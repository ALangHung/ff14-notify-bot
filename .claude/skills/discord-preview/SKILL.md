---
name: discord-preview
description: 產生 FF14 通知機器人的 Discord 訊息示意圖（仿 Discord 深色主題的 HTML）。使用者要看面板長什麼樣子、改完面板想確認外觀、或要「示意圖」「預覽」時使用；也能把任意 Discord 訊息 JSON 畫出來。
---

# Discord 訊息示意圖

示意圖由 `scripts/preview-panels.ts` 產生。它直接呼叫程式實際的面板函式（`src/discord/panels.ts` 的 `levePanel`、`cyclePanel`、`markHandled`，以及 `src/interactions/components.ts` 的 `STATUS_TEXT`），再用 `scripts/discord-preview/render.ts` 畫成 HTML。**不要手刻示意圖**，改用這個腳本，內容才會和機器人實際發出的一致。

## 步驟

1. 產生示意圖。使用者的 Discord 顯示日本時間，沒有特別指定時區時用 `Asia/Tokyo`：
   ```bash
   npm run preview -- --tz Asia/Tokyo
   ```
   輸出在 `previews/panels.html`（已列在 `.gitignore`）。
2. 給使用者看：用 `SendUserFile` 送出 `previews/panels.html`，`display` 設成 `render`。要自己檢查外觀時，可以用內建瀏覽器開 `file:///` 路徑再截圖。
3. 回覆時只說重點：改了什麼、哪些面板受影響。不要把面板內容逐字貼回對話。

## 選項

| 選項 | 說明 |
|---|---|
| `--tz <IANA 時區>` | 時間戳記的顯示時區，預設 `Asia/Taipei` |
| `--now <ISO 時間>` | 固定「現在」時間，相對時間（幾小時後）以它計算；比對前後差異時用 |
| `--out <路徑>` | 輸出檔，預設 `previews/panels.html` |
| `--json <檔案>` | 畫任意訊息：一則 MessageBody，或 `[{ "caption", "body", "at"? }]` 陣列 |
| `--title <文字>` | 頁面標題 |

## 新增面板時

- 新的面板種類或按鈕狀態，要在 `scripts/preview-panels.ts` 的對應段落（`leveSection`、`cycleSection`）加上一則示意，否則示意圖不會出現。
- 新的按鈕狀態文字一律加到 `STATUS_TEXT`，示意圖和機器人共用同一份文字。
- `render.ts` 支援的 Markdown：`#`～`###` 標題、`-#` 小字、`**粗體**`、`*斜體*`、`__底線__`、`` `程式碼` ``、`<t:秒數:樣式>` 時間戳記。用到其他格式時要先擴充 `renderMarkdown`。

## 時間格式的可信度

`f`（十二月 04, 2026 上午 12:00）、`R`（8 小時後）、`t`（下午 03:48）已和實際 Discord 畫面比對過；`F`、`D`、`d`、`T` 是推測的格式。`test/preview.test.ts` 有比對用的測試。
