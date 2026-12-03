import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIGS,
  cycleNoAt,
  cycleStart,
  dueStages,
  kindDeadline,
  kindStart,
  validateConfig,
  type EventConfig,
} from '../src/domain/cycles';
import { initialFlags, leveCountAt, nextGrantAt } from '../src/domain/leve';
import { parseAdminTime } from '../src/time';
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
  it('格式錯誤回傳 null', () => {
    expect(parseAdminTime('明天下午')).toBeNull();
    expect(parseAdminTime('2026/12/05')).toBeNull();
  });
});
