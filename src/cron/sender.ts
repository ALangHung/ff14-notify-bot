import type { Budget } from '../budget';
import type { CycleStatus, LeveRow } from '../db/repo';
import { EVENT_LABEL, cycleStart, eventName, findStage, isEventId, type EventConfig, type EventId } from '../domain/cycles';
import { leveCountAt } from '../domain/leve';
import { cyclePanel, levePanel } from '../discord/panels';
import { DiscordError, type ApiResult, type DiscordApi } from '../discord/rest';
import type { MessageBody } from '../discord/types';
import type { ErrorReporter } from '../discord/webhook';
import { formatTw } from '../time';

export const MAX_ATTEMPTS = 5;

interface OutboxRow {
  id: number;
  user_id: string;
  event: string;
  stage: string;
  ref: number;
  attempts: number;
  dm_channel_id: string | null;
}

export interface SendDeps {
  db: D1Database;
  discord: DiscordApi;
  reporter: ErrorReporter;
  budget: Budget;
  configs: Map<EventId, EventConfig>;
  now: number;
  batchLimit: number;
}

export interface SendSummary {
  sent: number;
  retried: number;
  failed: number;
  cancelled: number;
  expired: number;
  deferred: number;
}

type Decision = { kind: 'send'; body: MessageBody } | { kind: 'cancel' } | { kind: 'expire' };

/** 產生 `?start, ?start+1, …` 共 n 個參數位置 */
function placeholders(n: number, start = 1): string {
  return Array.from({ length: n }, (_, i) => `?${i + start}`).join(', ');
}

const ACCEPTED_STATUS: Record<string, CycleStatus> = { all: 'pending', pending: 'pending', joined: 'joined' };

/** 發送階段：從 outbox 取出待發通知，確認仍然有效後私訊使用者 */
export async function sendPending(deps: SendDeps): Promise<SendSummary> {
  const { db, discord, reporter, budget, configs, now } = deps;
  const summary: SendSummary = { sent: 0, retried: 0, failed: 0, cancelled: 0, expired: 0, deferred: 0 };

  // 讀取：最多 4 次查詢
  if (!budget.canQuery(8)) return summary;
  budget.useQuery();
  const { results: rows } = await db
    .prepare(
      `SELECT o.id, o.user_id, o.event, o.stage, o.ref, o.attempts, u.dm_channel_id
       FROM outbox o LEFT JOIN users u ON u.user_id = o.user_id
       WHERE o.status = 'pending' AND o.next_attempt_at <= ?1
       ORDER BY o.id LIMIT ?2`,
    )
    .bind(now, deps.batchLimit)
    .all<OutboxRow>();
  if (rows.length === 0) return summary;

  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const ph = placeholders(userIds.length);
  budget.useQuery(3);
  const [leveRes, subRes, statusRes] = await Promise.all([
    db
      .prepare(`SELECT user_id, base_count, base_time, threshold, threshold_sent, cap90_sent FROM leve_subs WHERE user_id IN (${ph})`)
      .bind(...userIds)
      .all<LeveRow>(),
    db
      .prepare(`SELECT user_id, event, enabled FROM cycle_subs WHERE user_id IN (${ph})`)
      .bind(...userIds)
      .all<{ user_id: string; event: string; enabled: number }>(),
    db
      .prepare(
        `SELECT user_id, event, cycle_no, status FROM cycle_status
         WHERE user_id IN (${ph}) AND cycle_no >= ?${userIds.length + 1}`,
      )
      .bind(...userIds, Math.min(...rows.map((r) => (r.event === 'leve' ? Number.MAX_SAFE_INTEGER : r.ref))))
      .all<{ user_id: string; event: string; cycle_no: number; status: CycleStatus }>(),
  ]);
  const leveByUser = new Map(leveRes.results.map((r) => [r.user_id, r]));
  const subEnabled = new Set(subRes.results.filter((r) => r.enabled === 1).map((r) => `${r.user_id}:${r.event}`));
  const statusOf = new Map(statusRes.results.map((r) => [`${r.user_id}:${r.event}:${r.cycle_no}`, r.status]));

  function decide(row: OutboxRow): Decision {
    if (row.event === 'leve') {
      const sub = leveByUser.get(row.user_id);
      // 已取消、或已清除／重設（base_time 不同）→ 這則已不需要
      if (!sub || Number(sub.base_time) !== Number(row.ref)) return { kind: 'cancel' };
      const count = leveCountAt(sub.base_count, sub.base_time, now);
      const stage = row.stage === 'cap90' ? 'cap90' : 'threshold';
      return { kind: 'send', body: levePanel(stage, count, sub.threshold, row.user_id, now) };
    }
    if (!isEventId(row.event)) return { kind: 'cancel' };
    const cfg = configs.get(row.event);
    const stage = cfg && findStage(cfg, row.stage);
    if (!cfg || cfg.anchor === null || !stage) return { kind: 'cancel' };
    if (now >= cycleStart(cfg, row.ref) + stage.until) return { kind: 'expire' };
    if (!subEnabled.has(`${row.user_id}:${row.event}`)) return { kind: 'cancel' };
    if (statusOf.get(`${row.user_id}:${row.event}:${row.ref}`) !== ACCEPTED_STATUS[stage.audience]) {
      return { kind: 'cancel' };
    }
    return { kind: 'send', body: cyclePanel(cfg, row.stage, row.ref, row.user_id) };
  }

  const sentIds: number[] = [];
  const cancelIds: number[] = [];
  const expireIds: number[] = [];
  const okUsers = new Set<string>();
  const writes: D1PreparedStatement[] = [];
  const dmCache = new Map<string, string>();
  for (const r of rows) if (r.dm_channel_id) dmCache.set(r.user_id, r.dm_channel_id);

  // 錯誤回報用的通知說明：週期活動標出這屆的開始時間（萌寵之王大賽有設定次數時再加上第幾次），不顯示程式內部的屆數編號
  const describe = (r: OutboxRow) => {
    if (r.event === 'leve') return `理符／${r.stage === 'cap90' ? '≥90' : '門檻'}`;
    if (!isEventId(r.event)) return `${r.event}／${r.stage}`;
    const cfg = configs.get(r.event);
    if (!cfg || cfg.anchor === null) return `${EVENT_LABEL[r.event]}／${r.stage}`;
    return `${eventName(cfg, r.ref)}／${r.stage}／${formatTw(cycleStart(cfg, r.ref))} 開始的那一屆`;
  };

  async function fail(r: OutboxRow, err: Extract<ApiResult<unknown>, { ok: false }>, reason: string) {
    const msg = `HTTP ${err.status}${err.code !== undefined ? ` / code ${err.code}` : ''}: ${err.message}`;
    writes.push(
      db
        .prepare(`UPDATE outbox SET status = 'failed', attempts = attempts + 1, last_error = ?2 WHERE id = ?1`)
        .bind(r.id, msg),
      db
        .prepare('UPDATE users SET last_dm_error = ?2, last_dm_error_at = ?3 WHERE user_id = ?1')
        .bind(r.user_id, reason, now),
    );
    summary.failed++;
    await reporter.report('私訊失敗', {
      原因: reason,
      使用者: `<@${r.user_id}> (${r.user_id})`,
      通知: describe(r),
      嘗試次數: r.attempts + 1,
      錯誤: msg,
    });
  }

  function retry(r: OutboxRow, err: Extract<ApiResult<unknown>, { ok: false }>) {
    const wait = err.retryAfter !== undefined ? Math.ceil(err.retryAfter) : 60 * (r.attempts + 1);
    writes.push(
      db
        .prepare('UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ?2, last_error = ?3 WHERE id = ?1')
        .bind(r.id, now + Math.max(wait, 30), `HTTP ${err.status}${err.code !== undefined ? ` / code ${err.code}` : ''}: ${err.message}`),
    );
    summary.retried++;
  }

  async function handleError(r: OutboxRow, err: Extract<ApiResult<unknown>, { ok: false }>, cachedChannel: boolean) {
    if (err.code === DiscordError.CANNOT_DM_USER) {
      await fail(r, err, '使用者關閉了伺服器成員私訊，或封鎖了機器人（50007）');
      return;
    }
    if (cachedChannel && err.code === DiscordError.UNKNOWN_CHANNEL) {
      // 快取的私訊頻道失效：清掉快取，下次重建
      writes.push(db.prepare('UPDATE users SET dm_channel_id = NULL WHERE user_id = ?1').bind(r.user_id));
      dmCache.delete(r.user_id);
      retry(r, { ...err, retryAfter: 30 });
      return;
    }
    if (err.status === 401) {
      await fail(r, err, 'Bot Token 無效或已失效（401），請檢查 DISCORD_TOKEN');
      return;
    }
    const transient = err.status === 0 || err.status === 429 || err.status >= 500;
    if (transient && r.attempts + 1 < MAX_ATTEMPTS) {
      retry(r, err);
      return;
    }
    await fail(r, err, transient ? `連續失敗 ${MAX_ATTEMPTS} 次` : '無法重試的錯誤');
  }

  for (const r of rows) {
    // 預留：這筆最多 2 次寫入、最後的彙總寫入 4 次；外部請求最多 3 次（建立私訊頻道、發送、Webhook）
    const needFetch = (dmCache.has(r.user_id) ? 1 : 2) + 1;
    if (!budget.canQuery(writes.length + 2 + 4) || !budget.canFetch(needFetch)) {
      summary.deferred++;
      continue;
    }

    const d = decide(r);
    if (d.kind === 'cancel') {
      cancelIds.push(r.id);
      summary.cancelled++;
      continue;
    }
    if (d.kind === 'expire') {
      expireIds.push(r.id);
      summary.expired++;
      continue;
    }

    let channelId = dmCache.get(r.user_id);
    const cached = Boolean(channelId);
    if (!channelId) {
      budget.useFetch();
      const dm = await discord.createDm(r.user_id);
      if (!dm.ok) {
        await handleError(r, dm, false);
        continue;
      }
      channelId = dm.data.id;
      dmCache.set(r.user_id, channelId);
      writes.push(db.prepare('UPDATE users SET dm_channel_id = ?2 WHERE user_id = ?1').bind(r.user_id, channelId));
    }

    budget.useFetch();
    const res = await discord.sendMessage(channelId, d.body);
    if (res.ok) {
      sentIds.push(r.id);
      okUsers.add(r.user_id);
      summary.sent++;
    } else {
      await handleError(r, res, cached);
    }
  }

  if (sentIds.length) {
    writes.push(
      db
        .prepare(
          `UPDATE outbox SET status = 'sent', sent_at = ?1, attempts = attempts + 1 WHERE id IN (${placeholders(sentIds.length, 2)})`,
        )
        .bind(now, ...sentIds),
    );
  }
  if (cancelIds.length) {
    writes.push(
      db.prepare(`UPDATE outbox SET status = 'cancelled' WHERE id IN (${placeholders(cancelIds.length)})`).bind(...cancelIds),
    );
  }
  if (expireIds.length) {
    writes.push(
      db.prepare(`UPDATE outbox SET status = 'expired' WHERE id IN (${placeholders(expireIds.length)})`).bind(...expireIds),
    );
  }
  if (okUsers.size) {
    const users = [...okUsers];
    writes.push(
      db
        .prepare(`UPDATE users SET last_dm_error = NULL, last_dm_error_at = NULL WHERE user_id IN (${placeholders(users.length)})`)
        .bind(...users),
    );
  }
  if (writes.length) {
    budget.useQuery(writes.length);
    await db.batch(writes);
  }
  return summary;
}
