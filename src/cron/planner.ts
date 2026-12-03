import type { Budget } from '../budget';
import { dueStages, type EventConfig, type EventId } from '../domain/cycles';
import { LEVE_NEAR_CAP, leveCountSql } from '../domain/leve';

/**
 * 規劃階段：找出「現在該發」的通知，INSERT OR IGNORE 進 outbox。
 * 全部用 SQL 一次處理所有使用者，查詢次數固定、不隨人數增加。
 * outbox.dedupe_key 唯一，所以每分鐘重跑也不會重複。
 */

const OUTBOX_COLS = '(dedupe_key, user_id, event, stage, ref, next_attempt_at, created_at)';

/** 理符：先處理「≥ 90」，再處理「≥ 門檻」；兩個同時成立時只發 90 那則 */
export function planLeveStatements(db: D1Database, now: number): D1PreparedStatement[] {
  const cnt = leveCountSql('?1');
  const cap90Cond = `cap90_sent = 0 AND threshold < ${LEVE_NEAR_CAP} AND ${cnt} >= ${LEVE_NEAR_CAP}`;
  const thrCond = `threshold_sent = 0 AND ${cnt} >= threshold`;
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO outbox ${OUTBOX_COLS}
         SELECT 'leve:cap90:' || user_id || ':' || base_time, user_id, 'leve', 'cap90', base_time, ?1, ?1
         FROM leve_subs WHERE ${cap90Cond}`,
      )
      .bind(now),
    db
      .prepare(
        `UPDATE leve_subs SET cap90_sent = 1,
           threshold_sent = CASE WHEN ${cnt} >= threshold THEN 1 ELSE threshold_sent END,
           updated_at = ?1
         WHERE ${cap90Cond}`,
      )
      .bind(now),
    db
      .prepare(
        `INSERT OR IGNORE INTO outbox ${OUTBOX_COLS}
         SELECT 'leve:thr:' || user_id || ':' || base_time, user_id, 'leve', 'threshold', base_time, ?1, ?1
         FROM leve_subs WHERE ${thrCond}`,
      )
      .bind(now),
    db.prepare(`UPDATE leve_subs SET threshold_sent = 1, updated_at = ?1 WHERE ${thrCond}`).bind(now),
  ];
}

export function dedupePrefix(event: EventId, cycleNo: number, stageId: string): string {
  return `cyc:${event}:${cycleNo}:${stageId}:`;
}

/** 週期活動：每個生效中的階段 1～2 條 SQL */
export function planCycleStatements(db: D1Database, cfg: EventConfig, now: number): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  for (const due of dueStages(cfg, now)) {
    const { cycleNo, stage } = due;
    const prefix = dedupePrefix(cfg.event, cycleNo, stage.id);

    if (stage.audience === 'all') {
      // 先替每位訂閱者建立這一屆的狀態（pending），再排入通知
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO cycle_status (user_id, event, cycle_no, status, created_at, updated_at)
             SELECT user_id, ?1, ?2, 'pending', ?3, ?3 FROM cycle_subs WHERE event = ?1 AND enabled = 1`,
          )
          .bind(cfg.event, cycleNo, now),
        db
          .prepare(
            `INSERT OR IGNORE INTO outbox ${OUTBOX_COLS}
             SELECT ?4 || s.user_id, s.user_id, ?1, ?5, ?2, ?3, ?3
             FROM cycle_subs s
             JOIN cycle_status cs ON cs.user_id = s.user_id AND cs.event = s.event AND cs.cycle_no = ?2
             WHERE s.event = ?1 AND s.enabled = 1 AND cs.status = 'pending'`,
          )
          .bind(cfg.event, cycleNo, now, prefix, stage.id),
      );
      continue;
    }

    const status = stage.audience === 'pending' ? 'pending' : 'joined';
    const base = `INSERT OR IGNORE INTO outbox ${OUTBOX_COLS}
      SELECT ?4 || cs.user_id, cs.user_id, ?1, ?5, ?2, ?3, ?3
      FROM cycle_status cs
      JOIN cycle_subs s ON s.user_id = cs.user_id AND s.event = cs.event AND s.enabled = 1
      WHERE cs.event = ?1 AND cs.cycle_no = ?2 AND cs.status = ?6`;

    if (stage.after) {
      // 只提醒「在這個提醒開始前就收過前一則通知」的人，避免兩則同時發出
      stmts.push(
        db
          .prepare(
            `${base} AND EXISTS (
               SELECT 1 FROM outbox o WHERE o.dedupe_key = ?7 || cs.user_id AND o.created_at < ?8
             )`,
          )
          .bind(cfg.event, cycleNo, now, prefix, stage.id, status, dedupePrefix(cfg.event, cycleNo, stage.after), due.startAt),
      );
    } else {
      stmts.push(db.prepare(base).bind(cfg.event, cycleNo, now, prefix, stage.id, status));
    }
  }
  return stmts;
}

export async function plan(db: D1Database, configs: Map<EventId, EventConfig>, now: number, budget: Budget): Promise<void> {
  const stmts = [...planLeveStatements(db, now)];
  for (const cfg of configs.values()) stmts.push(...planCycleStatements(db, cfg, now));
  budget.useQuery(stmts.length);
  await db.batch(stmts);
}
