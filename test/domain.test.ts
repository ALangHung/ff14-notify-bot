import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIGS,
  cycleNoAt,
  cycleStart,
  dueStages,
  editionOf,
  eventName,
  makeEdition,
  kindDeadline,
  kindStart,
  validateConfig,
  type EventConfig,
} from '../src/domain/cycles';
import { initialFlags, leveCountAt, nextGrantAt } from '../src/domain/leve';
import { formatInZone, formatTw, normalizeTimeZone, parseAdminTime, searchTimeZones } from '../src/time';
import { createDb, DAY } from './helpers';

const H12 = 43200;

describe('理符次數', () => {
  const t0 = 1000 * H12 + 60; // 某次發放後 1 分鐘

  it('每 12 小時加 3 次', () => {
    expect(leveCountAt(10, t0, t0)).toBe(10);
    expect(leveCountAt(10, t0, t0 + H12 - 61)).toBe(10); // 下一次發放前
    expect(leveCountAt(10, t0, t0 + H12 - 60)).toBe(13); // 剛好發放
    expect(leveCountAt(10, t0, t0 + 3 * H12)).toBe(19);
  });

  it('上限 100', () => {
    expect(leveCountAt(98, t0, t0 + H12)).toBe(100);
    expect(leveCountAt(98, t0, t0 + 10 * H12)).toBe(100);
  });

  it('下一次發放時間是 UTC 00:00 或 12:00', () => {
    const next = nextGrantAt(Date.UTC(2026, 11, 3, 5, 0) / 1000);
    expect(new Date(next * 1000).toISOString()).toBe('2026-12-03T12:00:00.000Z');
  });

  it('設定時一律從「還沒通知」開始；門檻 ≥ 90 不另外發 90 通知', () => {
    expect(initialFlags(50, 80)).toEqual({ thresholdSent: 0, cap90Sent: 0 });
    expect(initialFlags(85, 80)).toEqual({ thresholdSent: 0, cap90Sent: 0 });
    expect(initialFlags(92, 80)).toEqual({ thresholdSent: 0, cap90Sent: 0 });
    expect(initialFlags(10, 95)).toEqual({ thresholdSent: 0, cap90Sent: 1 });
  });
});

describe('週期計算', () => {
  const A = Date.UTC(2026, 11, 1, 8, 0) / 1000;
  const ver: EventConfig = { ...DEFAULT_CONFIGS.verminion, anchor: A };

  it('預設設定合法', () => {
    expect(validateConfig(ver)).toEqual([]);
    expect(validateConfig({ ...DEFAULT_CONFIGS.lottery, anchor: A })).toEqual([]);
  });

  it('屆數可以往前、往後推算', () => {
    expect(cycleNoAt(ver, A)).toBe(0);
    expect(cycleNoAt(ver, A + 8 * DAY - 1)).toBe(0);
    expect(cycleNoAt(ver, A + 8 * DAY)).toBe(1);
    expect(cycleNoAt(ver, A - 1)).toBe(-1);
    expect(cycleStart(ver, -1)).toBe(A - 8 * DAY);
  });

  it('各時間點生效的階段', () => {
    const ids = (t: number) => dueStages(ver, t).map((d) => d.stage.id);
    expect(ids(A)).toEqual(['open']);
    expect(ids(A + 2 * DAY)).toEqual(['open', 'open_remind']);
    expect(ids(A + 3 * DAY)).toEqual(['claim']);
    expect(ids(A + 7 * DAY + 5)).toEqual(['claim', 'claim_remind']);
    expect(ids(A + 8 * DAY)).toEqual(['open']); // 下一屆
  });

  it('報名截止與領取期限', () => {
    expect(kindDeadline(ver, 0, 'ask')).toBe(A + 3 * DAY);
    expect(kindStart(ver, 0, 'claim')).toBe(A + 3 * DAY);
    expect(kindDeadline(ver, 0, 'claim')).toBe(A + 8 * DAY);
  });

  it('anchor 未設定時不發任何通知', () => {
    expect(dueStages({ ...ver, anchor: null }, A)).toEqual([]);
  });

  it('migration 的種子資料和程式預設一致', () => {
    const { shim } = createDb();
    const rows = shim.rows<{ event: string; period_sec: number; stages_json: string }>(
      'SELECT event, period_sec, stages_json FROM event_config ORDER BY event',
    );
    for (const r of rows) {
      const def = DEFAULT_CONFIGS[r.event as 'verminion' | 'lottery'];
      expect(r.period_sec).toBe(def.periodSec);
      expect(JSON.parse(r.stages_json)).toEqual(def.stages);
    }
    expect(rows.map((r) => r.event)).toEqual(['lottery', 'verminion']);
  });
});

describe('管理指令的時間格式', () => {
  it('沒寫時區時視為台灣時間', () => {
    expect(parseAdminTime('2026-12-05 16:00')).toBe(Date.UTC(2026, 11, 5, 8, 0) / 1000);
    expect(parseAdminTime('2026-12-05T16:00')).toBe(Date.UTC(2026, 11, 5, 8, 0) / 1000);
  });
  it('含時區的 ISO 8601', () => {
    expect(parseAdminTime('2026-12-05T08:00:00Z')).toBe(Date.UTC(2026, 11, 5, 8, 0) / 1000);
    expect(parseAdminTime('2026-12-05T16:00+08:00')).toBe(Date.UTC(2026, 11, 5, 8, 0) / 1000);
  });
  it('接受遊戲顯示的格式：斜線分隔、月日時不補零', () => {
    const expected = Date.UTC(2026, 11, 4, 15, 59) / 1000; // 2026/12/4 23:59 台灣時間
    expect(parseAdminTime('2026/12/4 23:59')).toBe(expected);
    expect(parseAdminTime('2026/12/04 23:59')).toBe(expected);
    expect(parseAdminTime('2026-12-4 23:59')).toBe(expected);
    expect(parseAdminTime('2026/12/7 0:00', 'Asia/Tokyo')).toBe(Date.UTC(2026, 11, 6, 15, 0) / 1000);
  });
  it('格式錯誤回傳 null', () => {
    expect(parseAdminTime('明天下午')).toBeNull();
    expect(parseAdminTime('2026/12/05')).toBeNull();
    expect(parseAdminTime('2026年12月7日 0點')).toBeNull();
  });
  it('不存在的日期時間回傳 null，不會自動進位', () => {
    expect(parseAdminTime('2026-13-01 00:00')).toBeNull();
    expect(parseAdminTime('2026-02-30 00:00')).toBeNull();
    expect(parseAdminTime('2026-12-05 24:00')).toBeNull();
    expect(parseAdminTime('2026-12-05 23:60')).toBeNull();
    expect(parseAdminTime('2028-02-29 00:00')).not.toBeNull(); // 閏年
  });
});

describe('萌寵之王大賽的次數', () => {
  const A = Date.UTC(2026, 11, 6, 15, 0) / 1000; // 2026-12-07 00:00 JST
  const base: EventConfig = { ...DEFAULT_CONFIGS.verminion, anchor: A };

  it('設定某一屆的次數後，前後各屆依序加減', () => {
    const cfg = { ...base, edition: makeEdition(base, -1, 828) };
    expect(editionOf(cfg, -1)).toBe(828);
    expect(editionOf(cfg, 0)).toBe(829);
    expect(editionOf(cfg, 5)).toBe(834);
    expect(eventName(cfg, 0)).toBe('第829次萌寵之王大賽');
  });

  it('沒設定次數時只顯示活動名稱', () => {
    expect(editionOf(base, 0)).toBeNull();
    expect(eventName(base, 0)).toBe('萌寵之王大賽');
  });

  it('房屋抽籤沒有次數：即使資料庫有值也不顯示', () => {
    const lot: EventConfig = { ...DEFAULT_CONFIGS.lottery, anchor: A, edition: { no: 100, ref: A + 1 } };
    expect(editionOf(lot, 0)).toBeNull();
    expect(eventName(lot, 0)).toBe('房屋抽籤');
  });

  it('anchor 微調或換成另一屆的開始時間，同一屆的次數不變', () => {
    const edition = makeEdition(base, 0, 829);
    const shifted = { ...base, anchor: A + 3600, edition }; // 晚 1 小時
    expect(editionOf(shifted, 0)).toBe(829);
    const later = { ...base, anchor: A + 2 * 8 * DAY, edition }; // 改用兩屆之後當起算
    expect(editionOf(later, 0)).toBe(831);
    expect(editionOf(later, -2)).toBe(829);
  });
});

describe('管理回覆的時區', () => {
  const t = Date.UTC(2026, 11, 6, 15, 0) / 1000;

  it('依時區顯示並標示 UTC 偏移', () => {
    expect(formatInZone(t, 'Asia/Tokyo')).toBe('2026-12-07 00:00 (UTC+9)');
    expect(formatInZone(t, 'Asia/Taipei')).toBe(formatTw(t));
    expect(formatInZone(t, 'UTC')).toBe('2026-12-06 15:00 (UTC)');
    expect(formatInZone(t, 'Asia/Kolkata')).toBe('2026-12-06 20:30 (UTC+5:30)');
    expect(formatInZone(t, 'America/New_York')).toBe('2026-12-06 10:00 (UTC-5)');
  });

  it('輸入時間可以指定時區，含日光節約時間', () => {
    expect(parseAdminTime('2026-12-07 00:00', 'Asia/Tokyo')).toBe(t);
    expect(parseAdminTime('2026-12-07 00:00')).toBe(t + 3600); // 預設台灣時間
    expect(parseAdminTime('2026-07-01 12:00', 'America/New_York')).toBe(Date.UTC(2026, 6, 1, 16, 0) / 1000); // EDT
    expect(parseAdminTime('2026-12-01 12:00', 'America/New_York')).toBe(Date.UTC(2026, 11, 1, 17, 0) / 1000); // EST
  });

  it('時區自動完成：沒輸入時列常用時區，可用英文片段或中文搜尋', () => {
    const empty = searchTimeZones('', t);
    expect(empty[0]).toEqual({ name: 'Asia/Taipei (UTC+8)', value: 'Asia/Taipei' });
    expect(empty.map((c) => c.value)).toContain('Asia/Tokyo');
    expect(searchTimeZones('tok', t)[0]).toEqual({ name: 'Asia/Tokyo (UTC+9)', value: 'Asia/Tokyo' });
    expect(searchTimeZones('東京', t)[0]?.value).toBe('Asia/Tokyo');
    expect(searchTimeZones('new york', t)[0]?.value).toBe('America/New_York');
    expect(searchTimeZones('utc', t)[0]?.value).toBe('UTC');
    expect(searchTimeZones('a', t)).toHaveLength(25); // Discord 上限
    expect(searchTimeZones('zzzz', t)).toEqual([]);
  });

  it('時區名稱正規化，不合法時回傳 null', () => {
    expect(normalizeTimeZone(' asia/tokyo ')).toBe('Asia/Tokyo');
    expect(normalizeTimeZone('Mars/Base')).toBeNull();
    expect(normalizeTimeZone('')).toBeNull();
  });
});
