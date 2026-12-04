import { DEFAULT_CONFIGS, EVENTS, isEventId, parseStages, type Edition, type EventConfig, type EventId } from '../domain/cycles';
import { initialFlags } from '../domain/leve';

export interface UserRow {
  user_id: string;
  dm_channel_id: string | null;
  last_dm_error: string | null;
  last_dm_error_at: number | null;
}

export interface LeveRow {
  user_id: string;
  base_count: number;
  base_time: number;
  threshold: number;
  threshold_sent: number;
  cap90_sent: number;
}

export type CycleStatus = 'pending' | 'joined' | 'ignored' | 'done';

export interface CycleStatusRow {
  user_id: string;
  event: string;
  cycle_no: number;
  status: CycleStatus;
}

interface EventConfigRow {
  event: string;
  anchor: number | null;
  period_sec: number;
  stages_json: string;
  edition_no: number | null;
  edition_ref: number | null;
}

export async function loadEventConfigs(db: D1Database): Promise<Map<EventId, EventConfig>> {
  const { results } = await db
    .prepare('SELECT event, anchor, period_sec, stages_json, edition_no, edition_ref FROM event_config')
    .all<EventConfigRow>();
  const map = new Map<EventId, EventConfig>();
  for (const r of results) {
    if (!isEventId(r.event)) continue;
    map.set(r.event, {
      event: r.event,
      anchor: r.anchor === null ? null : Number(r.anchor),
      periodSec: Number(r.period_sec),
      stages: parseStages(r.stages_json),
      edition:
        r.edition_no === null || r.edition_ref === null
          ? null
          : { no: Number(r.edition_no), ref: Number(r.edition_ref) },
    });
  }
  for (const e of EVENTS) {
    if (!map.has(e)) map.set(e, { ...DEFAULT_CONFIGS[e], anchor: null });
  }
  return map;
}

export async function setEventAnchor(db: D1Database, event: EventId, anchor: number, now: number): Promise<void> {
  const def = DEFAULT_CONFIGS[event];
  await db
    .prepare(
      `INSERT INTO event_config (event, anchor, period_sec, stages_json, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (event) DO UPDATE SET anchor = excluded.anchor, updated_at = excluded.updated_at`,
    )
    .bind(event, anchor, def.periodSec, JSON.stringify(def.stages), now)
    .run();
}

/** 設定遊戲裡的屆數；event_config 必須已經有這個活動（設定 anchor 時會建立） */
export async function setEventEdition(db: D1Database, event: EventId, edition: Edition, now: number): Promise<void> {
  await db
    .prepare('UPDATE event_config SET edition_no = ?2, edition_ref = ?3, updated_at = ?4 WHERE event = ?1')
    .bind(event, edition.no, edition.ref, now)
    .run();
}

export const SETTING_ADMIN_TZ = 'admin_tz';

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?1').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, value, now)
    .run();
}

export async function ensureUser(db: D1Database, userId: string, now: number): Promise<void> {
  await db.prepare('INSERT OR IGNORE INTO users (user_id, created_at) VALUES (?1, ?2)').bind(userId, now).run();
}

export async function getUser(db: D1Database, userId: string): Promise<UserRow | null> {
  return db
    .prepare('SELECT user_id, dm_channel_id, last_dm_error, last_dm_error_at FROM users WHERE user_id = ?1')
    .bind(userId)
    .first<UserRow>();
}

export async function setDmChannel(db: D1Database, userId: string, channelId: string): Promise<void> {
  await db.prepare('UPDATE users SET dm_channel_id = ?2 WHERE user_id = ?1').bind(userId, channelId).run();
}

export async function getLeve(db: D1Database, userId: string): Promise<LeveRow | null> {
  return db
    .prepare('SELECT user_id, base_count, base_time, threshold, threshold_sent, cap90_sent FROM leve_subs WHERE user_id = ?1')
    .bind(userId)
    .first<LeveRow>();
}

/** 設定（或重設）理符次數與門檻 */
export async function upsertLeve(db: D1Database, userId: string, current: number, threshold: number, now: number): Promise<void> {
  const f = initialFlags(current, threshold);
  await db
    .prepare(
      `INSERT INTO leve_subs (user_id, base_count, base_time, threshold, threshold_sent, cap90_sent, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?3)
       ON CONFLICT (user_id) DO UPDATE SET base_count = excluded.base_count, base_time = excluded.base_time,
         threshold = excluded.threshold, threshold_sent = excluded.threshold_sent, cap90_sent = excluded.cap90_sent,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, current, now, threshold, f.thresholdSent, f.cap90Sent)
    .run();
}

export async function deleteLeve(db: D1Database, userId: string): Promise<boolean> {
  const r = await db.prepare('DELETE FROM leve_subs WHERE user_id = ?1').bind(userId).run();
  return (r.meta.changes ?? 0) > 0;
}

export async function setCycleSub(db: D1Database, userId: string, event: EventId, enabled: boolean, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO cycle_subs (user_id, event, enabled, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (user_id, event) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
    )
    .bind(userId, event, enabled ? 1 : 0, now)
    .run();
}

export async function getCycleSubs(db: D1Database, userId: string): Promise<Map<string, boolean>> {
  const { results } = await db
    .prepare('SELECT event, enabled FROM cycle_subs WHERE user_id = ?1')
    .bind(userId)
    .all<{ event: string; enabled: number }>();
  return new Map(results.map((r) => [r.event, r.enabled === 1]));
}

export async function getCycleStatus(db: D1Database, userId: string, event: EventId, cycleNo: number): Promise<CycleStatus | null> {
  const row = await db
    .prepare('SELECT status FROM cycle_status WHERE user_id = ?1 AND event = ?2 AND cycle_no = ?3')
    .bind(userId, event, cycleNo)
    .first<{ status: CycleStatus }>();
  return row?.status ?? null;
}

/** 只有目前狀態在 from 之中才會更新；回傳是否有更新 */
export async function transitionCycleStatus(
  db: D1Database,
  userId: string,
  event: EventId,
  cycleNo: number,
  from: CycleStatus[],
  to: CycleStatus,
  now: number,
): Promise<boolean> {
  const placeholders = from.map((_, i) => `?${i + 6}`).join(', ');
  const r = await db
    .prepare(
      `UPDATE cycle_status SET status = ?4, updated_at = ?5
       WHERE user_id = ?1 AND event = ?2 AND cycle_no = ?3 AND status IN (${placeholders})`,
    )
    .bind(userId, event, cycleNo, to, now, ...from)
    .run();
  return (r.meta.changes ?? 0) > 0;
}
