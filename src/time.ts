export const DAY = 86400;
const TW_OFFSET = 8 * 3600;

/** `/admin anchor` 沒指定時區時，輸入的時間視為這個時區 */
export const DEFAULT_INPUT_TZ = 'Asia/Taipei';
/** 管理指令回覆的預設時區（可用 `/admin timezone` 修改） */
export const DEFAULT_ADMIN_TZ = 'Asia/Taipei';

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

/** Discord 時間戳記，會自動顯示成閱讀者的當地時間。F：完整日期時間，R：相對時間，f：短日期時間 */
export function ts(t: number, style: 'F' | 'f' | 'R' | 'd' | 't' = 'F'): string {
  return `<t:${Math.floor(t)}:${style}>`;
}

/** 台灣時間字串（給 Webhook 錯誤訊息用） */
export function formatTw(t: number): string {
  const d = new Date((t + TW_OFFSET) * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} (UTC+8)`;
}

/** 輸入的時間字串是否已經帶時區（`Z` 或 `+09:00` 這類偏移） */
export function hasExplicitOffset(input: string): boolean {
  return /(Z|[+-]\d{2}:?\d{2})$/.test(input.trim());
}

/**
 * 解析管理者輸入的時間：
 * - `2026/12/7 0:00`、`2026-12-07 00:00`：日期用 `/` 或 `-` 分隔，月、日、時可以不補零，秒數可省略；
 *   視為 tz 時區的時間（預設台灣時間）
 * - 含時區的 ISO 8601，例如 `2026-12-05T08:00:00Z`、`2026-12-05T16:00+08:00`
 * 不存在的日期時間（例如 13 月、25 點）回傳 null，不會自動進位
 */
export function parseAdminTime(input: string, tz: string = DEFAULT_INPUT_TZ): number | null {
  const s = input.trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    const [y, mo, d, h, mi, se] = m.slice(1).map((x) => Number(x ?? 0)) as [number, number, number, number, number, number];
    const utc = Date.UTC(y, mo - 1, d, h, mi, se);
    const check = new Date(utc);
    if (
      Number.isNaN(utc) ||
      check.getUTCFullYear() !== y ||
      check.getUTCMonth() !== mo - 1 ||
      check.getUTCDate() !== d ||
      h > 23 ||
      mi > 59 ||
      se > 59
    ) {
      return null;
    }
    // 先把輸入當成 UTC，再減掉該時區在那個時間點的偏移；遇到日光節約切換時用修正後的時間點再算一次
    const wall = Math.floor(utc / 1000);
    const first = wall - tzOffsetMin(wall, tz) * 60;
    return wall - tzOffsetMin(first, tz) * 60;
  }
  if (hasExplicitOffset(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  }
  return null;
}

/* ---------- 時區（管理指令用；使用者看到的時間一律用 Discord 時間戳記） ---------- */

/** 檢查並正規化 IANA 時區名稱（例如 `asia/tokyo` → `Asia/Tokyo`）；不合法時回傳 null */
export function normalizeTimeZone(tz: string): string | null {
  const s = tz.trim();
  if (!s) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: s }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** tz 時區在 t 這個時間點比 UTC 快幾分鐘（台灣 480、日本 540） */
export function tzOffsetMin(t: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(Math.floor(t) * 1000));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((local / 1000 - Math.floor(t)) / 60);
}

/** 指定時區的時間字串，格式和 formatTw 相同，例如 `2026-12-07 00:00 (UTC+9)` */
export function formatInZone(t: number, tz: string): string {
  const offsetMin = tzOffsetMin(t, tz);
  const d = new Date((Math.floor(t) + offsetMin * 60) * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} (${utcOffsetLabel(offsetMin)})`;
}

export function utcOffsetLabel(offsetMin: number): string {
  if (offsetMin === 0) return 'UTC';
  const sign = offsetMin > 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
}

/* ---------- 時區自動完成 ---------- */

/** 所有 IANA 時區（執行環境提供的清單不含 UTC，另外補上） */
function allTimeZones(): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
}

/** 還沒輸入任何文字時列出的常用時區 */
const POPULAR_ZONES = [
  'Asia/Taipei',
  'Asia/Tokyo',
  'UTC',
  'Asia/Hong_Kong',
  'Asia/Shanghai',
  'Asia/Seoul',
  'Asia/Singapore',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Paris',
  'Australia/Sydney',
];

/** 中文關鍵字 → 時區，讓輸入「東京」「台灣」也找得到 */
const ZH_ALIASES: [string[], string][] = [
  [['台北', '臺北', '台灣', '臺灣'], 'Asia/Taipei'],
  [['東京', '日本'], 'Asia/Tokyo'],
  [['香港'], 'Asia/Hong_Kong'],
  [['上海', '北京', '中國'], 'Asia/Shanghai'],
  [['首爾', '韓國'], 'Asia/Seoul'],
  [['新加坡'], 'Asia/Singapore'],
  [['洛杉磯', '美西'], 'America/Los_Angeles'],
  [['紐約', '美東'], 'America/New_York'],
  [['倫敦', '英國'], 'Europe/London'],
  [['巴黎', '法國'], 'Europe/Paris'],
  [['雪梨', '澳洲'], 'Australia/Sydney'],
];

export interface TimeZoneChoice {
  name: string;
  value: string;
}

/**
 * 依輸入文字搜尋時區，回傳 Discord 自動完成的選項（Discord 上限 25 筆）。
 * 排序：中文關鍵字 → 名稱開頭相符 → 任一段開頭相符（例如 `tok` 找到 Asia/Tokyo）→ 名稱包含。
 * 只替回傳的選項計算 UTC 偏移，避免每次輸入都算全部時區。
 */
export function searchTimeZones(query: string, now: number, limit = 25): TimeZoneChoice[] {
  const raw = query.trim();
  const q = raw.toLowerCase().replace(/\s+/g, '_');
  let picked: string[];
  if (!q) {
    picked = POPULAR_ZONES;
  } else {
    const alias = ZH_ALIASES.filter(([keys]) => keys.some((k) => k.includes(raw) || raw.includes(k))).map(([, z]) => z);
    const rank = (z: string): number => {
      const lower = z.toLowerCase();
      if (lower.startsWith(q)) return 1;
      if (lower.split('/').some((seg) => seg.startsWith(q))) return 2;
      if (lower.includes(q)) return 3;
      return 0;
    };
    const matched = allTimeZones()
      .map((z) => ({ z, r: rank(z) }))
      .filter((x) => x.r > 0)
      .sort((a, b) => a.r - b.r || a.z.localeCompare(b.z))
      .map((x) => x.z);
    picked = [...new Set([...alias, ...matched])];
  }
  return picked.slice(0, limit).map((z) => ({ name: `${z} (${utcOffsetLabel(tzOffsetMin(now, z))})`, value: z }));
}
