/**
 * 把 Discord 訊息（MessageBody）畫成仿 Discord 深色主題的 HTML，用來產生示意圖。
 * 支援：Components V2（Container、Text Display、Action Row／Button）、傳統 embed、純文字 content。
 *
 * 時間戳記 <t:秒數:樣式> 依繁體中文介面的格式顯示：
 *   f → 十二月 04, 2026 上午 12:00   （已和實際 Discord 畫面比對過）
 *   R → 8 小時後                      （已和實際 Discord 畫面比對過）
 *   t → 下午 03:48                    （訊息標頭的時間格式，已比對過）
 *   其他樣式（F、D、d、T）是推測的格式，只供參考。
 */
import type { Button, Embed, MessageBody, TopComponent } from '../../src/discord/types';

/* ---------- 時間戳記 ---------- */

const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
const WEEKDAYS: Record<string, string> = {
  Sun: '星期日',
  Mon: '星期一',
  Tue: '星期二',
  Wed: '星期三',
  Thu: '星期四',
  Fri: '星期五',
  Sat: '星期六',
};
const pad = (n: number) => String(n).padStart(2, '0');

interface Parts {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
  wd: string;
}

function partsIn(unix: number, timeZone: string): Parts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const get = (type: string) => fmt.formatToParts(new Date(unix * 1000)).find((p) => p.type === type)?.value ?? '';
  return {
    y: Number(get('year')),
    m: Number(get('month')),
    d: Number(get('day')),
    h: Number(get('hour')),
    min: Number(get('minute')),
    s: Number(get('second')),
    wd: get('weekday'),
  };
}

function clock(p: Parts, withSeconds = false): string {
  const ampm = p.h < 12 ? '上午' : '下午';
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${ampm} ${pad(h12)}:${pad(p.min)}${withSeconds ? `:${pad(p.s)}` : ''}`;
}

/** 相對時間，門檻和 Discord（moment.js）相同 */
export function relativeTime(unix: number, now: number): string {
  const diff = unix - now;
  const sec = Math.abs(diff);
  const min = Math.round(sec / 60);
  const hr = Math.round(sec / 3600);
  const day = Math.round(sec / 86400);
  let text: string;
  if (sec < 45) text = '幾秒';
  else if (sec < 90) text = '1 分鐘';
  else if (min < 45) text = `${min} 分鐘`;
  else if (min < 90) text = '1 小時';
  else if (hr < 22) text = `${hr} 小時`;
  else if (hr < 36) text = '1 天';
  else if (day < 26) text = `${day} 天`;
  else if (day < 45) text = '1 個月';
  else if (day < 320) text = `${Math.round(day / 30.4)} 個月`;
  else if (day < 548) text = '1 年';
  else text = `${Math.round(day / 365)} 年`;
  return diff >= 0 ? `${text}後` : `${text}前`;
}

export function formatTimestamp(unix: number, style: string, timeZone: string, now: number): string {
  const p = partsIn(unix, timeZone);
  const date = `${MONTHS[p.m - 1]} ${pad(p.d)}, ${p.y}`;
  switch (style) {
    case 't':
      return clock(p);
    case 'T':
      return clock(p, true);
    case 'd':
      return `${p.y}/${pad(p.m)}/${pad(p.d)}`;
    case 'D':
      return date;
    case 'F':
      return `${WEEKDAYS[p.wd] ?? p.wd}, ${date} ${clock(p)}`;
    case 'R':
      return relativeTime(unix, now);
    case 'f':
    default:
      return `${date} ${clock(p)}`;
  }
}

/* ---------- Markdown（Discord 會用到的部分） ---------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderMarkdown(src: string, timeZone: string, now: number): string {
  return src
    .split('\n')
    .map((line) => {
      const heading = /^(#{1,3})\s+(.*)$/.exec(line);
      const subtext = /^-#\s+(.*)$/.exec(line);
      const body = heading ? heading[2]! : subtext ? subtext[1]! : line;
      let html = esc(body)
        .replace(/&lt;t:(\d+)(?::([tTdDfFR]))?&gt;/g, (_, t: string, s?: string) => {
          const ts = Number(t);
          const title = formatTimestamp(ts, 'F', timeZone, now);
          return `<span class="ts" title="${esc(title)}">${esc(formatTimestamp(ts, s ?? 'f', timeZone, now))}</span>`;
        })
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/__(.+?)__/g, '<u>$1</u>')
        .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
      if (heading) return `<div class="h${heading[1]!.length}">${html}</div>`;
      if (subtext) return `<div class="sub">${html}</div>`;
      return `<div class="ln">${html || '&nbsp;'}</div>`;
    })
    .join('');
}

/* ---------- 元件 ---------- */

const BUTTON_STYLE: Record<number, string> = { 1: 'primary', 2: 'secondary', 3: 'success', 4: 'danger', 5: 'secondary' };
const hex = (n: number | null | undefined) => (n === null || n === undefined ? 'transparent' : `#${n.toString(16).padStart(6, '0')}`);

function renderButtons(buttons: Button[]): string {
  return `<div class="row">${buttons
    .map((b) => `<span class="btn ${BUTTON_STYLE[b.style] ?? 'secondary'}${b.disabled ? ' disabled' : ''}">${esc(b.label)}</span>`)
    .join('')}</div>`;
}

function renderComponent(c: TopComponent, tz: string, now: number): string {
  if (c.type === 1) return renderButtons(c.components);
  if (c.type === 10) return `<div class="text">${renderMarkdown(c.content, tz, now)}</div>`;
  return `<div class="container" style="--accent:${hex(c.accent_color)}">${c.components
    .map((x) => renderComponent(x, tz, now))
    .join('')}</div>`;
}

function renderEmbed(e: Embed, tz: string, now: number): string {
  return `<div class="embed" style="--accent:${hex(e.color)}">
    ${e.title ? `<div class="etitle">${renderMarkdown(e.title, tz, now)}</div>` : ''}
    ${e.description ? `<div class="text">${renderMarkdown(e.description, tz, now)}</div>` : ''}
    ${(e.fields ?? []).map((f) => `<div class="field"><div class="fname">${esc(f.name)}</div><div class="text">${renderMarkdown(f.value, tz, now)}</div></div>`).join('')}
    ${e.footer ? `<div class="footer">${esc(e.footer.text)}</div>` : ''}
  </div>`;
}

export interface PreviewMessage {
  /** 示意圖上方的說明 */
  caption: string;
  body: MessageBody;
  /** 這則訊息被看到的時間（決定「幾小時後」和訊息標頭的時間） */
  at: number;
  /** 只有自己看得到的訊息（指令回覆） */
  ephemeral?: boolean;
  /** 被編輯過（按下按鈕後改寫） */
  edited?: boolean;
}

export interface PreviewSection {
  title: string;
  messages: PreviewMessage[];
}

export interface RenderOptions {
  title: string;
  botName: string;
  timeZone: string;
  note?: string;
}

export function renderMessage(m: PreviewMessage, opts: RenderOptions): string {
  const { timeZone: tz } = opts;
  const b = m.body;
  const inner = [
    b.content ? `<div class="text">${renderMarkdown(b.content, tz, m.at)}</div>` : '',
    ...(b.embeds ?? []).map((e) => renderEmbed(e, tz, m.at)),
    ...(b.components ?? []).map((c) => renderComponent(c, tz, m.at)),
  ].join('');
  return `<figure class="msg">
    <figcaption>${esc(m.caption)}</figcaption>
    <div class="discord">
      <div class="avatar">FF</div>
      <div class="main">
        <div class="head"><span class="name">${esc(opts.botName)}</span><span class="tag">應用</span><span class="time">${esc(formatTimestamp(m.at, 't', tz, m.at))}</span></div>
        ${inner}
        ${m.edited ? '<div class="edited">(已編輯)</div>' : ''}
        ${m.ephemeral ? '<div class="eph">只有你才能看到・<u>關閉訊息</u></div>' : ''}
      </div>
    </div>
  </figure>`;
}

export function renderPage(sections: PreviewSection[], opts: RenderOptions): string {
  return `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(opts.title)}</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#1e1f22;color:#dbdee1;font:15px/1.375 "gg sans","Noto Sans TC","Microsoft JhengHei",sans-serif;padding:24px 16px}
.page{max-width:1180px;margin:0 auto}
h1{font-size:20px;font-weight:600;color:#f2f3f5;margin:0 0 4px}
.note{color:#949ba4;font-size:13px;margin:0 0 20px}
h2{font-size:15px;font-weight:600;color:#b5bac1;margin:28px 0 10px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:14px}
.msg{margin:0}
figcaption{font-size:12px;color:#949ba4;margin:0 0 6px}
.discord{display:flex;gap:14px;background:#313338;border-radius:8px;padding:14px 16px 14px 14px}
.avatar{flex:none;width:40px;height:40px;border-radius:50%;background:#5865f2;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:14px}
.main{min-width:0;flex:1}
.head{display:flex;align-items:center;gap:6px;margin-bottom:4px}
.name{color:#f2f3f5;font-weight:600}
.tag{background:#5865f2;color:#fff;font-size:10px;font-weight:600;border-radius:3px;padding:1px 5px}
.time{color:#949ba4;font-size:12px}
.text{color:#dbdee1;word-wrap:break-word}
.ln{min-height:1.375em}
.h1{font-size:24px;font-weight:700;color:#f2f3f5;margin:4px 0}
.h2{font-size:20px;font-weight:700;color:#f2f3f5;margin:4px 0}
.h3{font-size:16px;font-weight:700;color:#f2f3f5;margin:4px 0}
.sub{font-size:13px;color:#949ba4}
strong{color:#f2f3f5}
code{background:#2b2d31;border-radius:3px;padding:0 3px;font-size:13px}
.ts{background:#3f4147;border-radius:3px;padding:0 2px}
.container,.embed{background:#2b2d31;border:1px solid #3f4147;border-left:4px solid var(--accent);border-radius:4px;padding:12px 16px;margin-top:4px;max-width:520px}
.container .text+.text{margin-top:8px}
.etitle{font-weight:600;color:#f2f3f5;margin-bottom:6px}
.field{margin-top:8px}.fname{font-weight:600;color:#f2f3f5;font-size:14px}
.footer{color:#b5bac1;font-size:12px;margin-top:8px}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.btn{display:inline-flex;align-items:center;height:32px;padding:0 16px;border-radius:8px;font-size:14px;font-weight:500;color:#fff}
.primary{background:#5865f2}.secondary{background:#4e5058}.success{background:#248046}.danger{background:#da373c}
.disabled{opacity:.5}
.edited{color:#949ba4;font-size:11px;margin-top:4px}
.eph{color:#949ba4;font-size:12px;margin-top:6px}
</style></head><body><div class="page">
<h1>${esc(opts.title)}</h1>
${opts.note ? `<p class="note">${esc(opts.note)}</p>` : ''}
${sections.map((s) => `<h2>${esc(s.title)}</h2><div class="grid">${s.messages.map((m) => renderMessage(m, opts)).join('')}</div>`).join('')}
</div></body></html>`;
}
