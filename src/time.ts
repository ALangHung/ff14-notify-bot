export const DAY = 86400;
const TW_OFFSET = 8 * 3600;

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

/** Discord 時間戳記，會自動顯示成閱讀者的當地時間。F：完整日期時間，R：相對時間，f：短日期時間 */
export function ts(t: number, style: 'F' | 'f' | 'R' | 'd' | 't' = 'F'): string {
  return `<t:${Math.floor(t)}:${style}>`;
}

/** 台灣時間字串（給 Webhook 錯誤訊息與管理指令回覆用） */
export function formatTw(t: number): string {
  const d = new Date((t + TW_OFFSET) * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} (UTC+8)`;
}

/**
 * 解析管理者輸入的時間：
 * - `YYYY-MM-DD HH:mm`（或 `T` 分隔）：視為台灣時間
 * - 含時區的 ISO 8601，例如 `2026-12-05T08:00:00Z`、`2026-12-05T16:00+08:00`
 */
export function parseAdminTime(input: string): number | null {
  const s = input.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    const [, y, mo, d, h, mi, se] = m;
    const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se ?? 0));
    return Number.isNaN(utc) ? null : Math.floor(utc / 1000) - TW_OFFSET;
  }
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  }
  return null;
}
