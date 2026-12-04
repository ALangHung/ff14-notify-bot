/**
 * 產生所有通知面板的示意圖（仿 Discord 深色主題的 HTML）。
 * 面板內容直接呼叫程式實際的面板產生函式，所以改了面板之後重跑一次，示意圖就會跟著更新。
 *
 * 用法：
 *   npm run preview                                  # 全部面板 → previews/panels.html
 *   npm run preview -- --tz Asia/Tokyo               # 依指定時區顯示時間（預設 Asia/Taipei）
 *   npm run preview -- --now 2026-12-03T07:00:00Z    # 固定「現在」時間，方便比對
 *   npm run preview -- --out previews/x.html         # 指定輸出檔
 *   npm run preview -- --json messages.json          # 畫任意訊息（見下方格式）
 *
 * --json 檔案格式：一則 MessageBody，或陣列 [{ "caption": "說明", "body": MessageBody, "at": 秒數? }]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_CONFIGS, EVENT_LABEL, kindStart, stageTimes, type EventConfig, type EventId } from '../src/domain/cycles';
import { cyclePanel, levePanel, markHandled } from '../src/discord/panels';
import { MessageFlags, type MessageBody } from '../src/discord/types';
import { STATUS_TEXT } from '../src/interactions/components';
import { renderPage, type PreviewMessage, type PreviewSection } from './discord-preview/render';

const { values: args } = parseArgs({
  options: {
    tz: { type: 'string', default: 'Asia/Taipei' },
    now: { type: 'string' },
    out: { type: 'string', default: 'previews/panels.html' },
    json: { type: 'string' },
    title: { type: 'string', default: 'FF14 通知機器人：面板示意圖' },
  },
});

const now = args.now ? Math.floor(Date.parse(args.now) / 1000) : Math.floor(Date.now() / 1000);
if (!Number.isFinite(now)) throw new Error(`--now 格式錯誤：${args.now}`);
const UID = '000000000000000000';
const STAGE_CAPTION: Record<string, string> = {
  open: '開始：發給所有訂閱者',
  open_remind: '截止前一天：發給還沒回覆的人',
  claim: '領取／公布：發給已參加的人',
  claim_remind: '最後一天：發給還沒按完成的人',
};

/** 按下按鈕後的面板（和 interactions/components.ts 的改寫方式相同） */
function handled(body: MessageBody, status: string): MessageBody {
  return { ...body, components: markHandled(body.components, status) };
}

function leveSection(): PreviewSection {
  const threshold = levePanel('threshold', 82, 80, UID, now);
  return {
    title: '理符配給次數',
    messages: [
      { caption: '達到通知門檻（私訊）', body: threshold, at: now },
      { caption: '達到 90（私訊）', body: levePanel('cap90', 91, 80, UID, now), at: now },
      {
        caption: '/leve status 的回覆',
        body: { ...levePanel('manual', 60, 80, UID, now), flags: MessageFlags.EPHEMERAL | MessageFlags.IS_COMPONENTS_V2 },
        at: now,
        ephemeral: true,
      },
      { caption: '按下「已清除」後', body: handled(threshold, STATUS_TEXT.leveCleared(now + 600)), at: now + 600, edited: true },
    ],
  };
}

function cycleSection(event: EventId): PreviewSection {
  // 示意用：本屆在 1 小時前開始
  const anchor = Math.floor(now / 3600) * 3600 - 3600;
  // 萌寵之王大賽示意「已設定次數」的樣子
  const edition = event === 'verminion' ? { no: 829, ref: anchor + 1 } : null;
  const cfg: EventConfig = { ...DEFAULT_CONFIGS[event], anchor, edition };
  const label = EVENT_LABEL[event];
  const messages: PreviewMessage[] = stageTimes(cfg, 0).map((st) => ({
    caption: STAGE_CAPTION[st.stage.id] ?? st.stage.id,
    body: cyclePanel(cfg, st.stage.id, 0, UID),
    at: st.startAt + 60, // Cron 在下一分鐘發出
  }));
  const open = cyclePanel(cfg, 'open', 0, UID);
  const claim = cyclePanel(cfg, 'claim', 0, UID);
  const openAt = cfg.anchor! + 60;
  const claimAt = kindStart(cfg, 0, 'claim') + 60;
  messages.push(
    { caption: '按下「已參加」後', body: handled(open, STATUS_TEXT.joined(kindStart(cfg, 0, 'claim'))), at: openAt + 600, edited: true },
    { caption: '按下「忽略」後', body: handled(open, STATUS_TEXT.ignored(label)), at: openAt + 600, edited: true },
    { caption: '報名截止後才按', body: handled(open, STATUS_TEXT.askClosed), at: claimAt, edited: true },
    { caption: '按下完成按鈕後', body: handled(claim, STATUS_TEXT.done(claimAt + 3600)), at: claimAt + 3600, edited: true },
  );
  return { title: label, messages };
}

function fromJson(file: string): PreviewSection[] {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  const list = Array.isArray(raw) ? raw : [{ caption: file, body: raw }];
  return [
    {
      title: file,
      messages: list.map((m: { caption?: string; body: MessageBody; at?: number }, i) => ({
        caption: m.caption ?? `訊息 ${i + 1}`,
        body: m.body,
        at: m.at ?? now,
        ephemeral: ((m.body.flags ?? 0) & MessageFlags.EPHEMERAL) !== 0,
      })),
    },
  ];
}

const sections = args.json ? fromJson(args.json) : [leveSection(), cycleSection('verminion'), cycleSection('lottery')];
const html = renderPage(sections, {
  title: args.title!,
  botName: 'FF14通知機器人',
  timeZone: args.tz!,
  note: `時間以 ${args.tz} 顯示。萌寵之王大賽、房屋抽籤以「本屆在 1 小時前開始」為例；面板內容由程式實際的面板函式產生。`,
});
const out = resolve(args.out!);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html, 'utf8');
console.log(`已產生示意圖：${out}`);
