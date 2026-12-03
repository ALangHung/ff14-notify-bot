/** 理符配給：每 12 小時（UTC 00:00、12:00，即 unix 時間 43200 的倍數）發放 3 次，上限 100 */
export const LEVE_CAP = 100;
export const LEVE_GRANT = 3;
export const LEVE_INTERVAL = 43200;
export const LEVE_NEAR_CAP = 90;

/** t 時間點以前（含）總共發放過幾次（以 unix 0 起算的序號） */
export function grantIndex(t: number): number {
  return Math.floor(t / LEVE_INTERVAL);
}

/** 從 baseTime 時的 baseCount 推算 t 時間點的次數 */
export function leveCountAt(baseCount: number, baseTime: number, t: number): number {
  const grants = Math.max(0, grantIndex(t) - grantIndex(baseTime));
  return Math.min(baseCount + LEVE_GRANT * grants, LEVE_CAP);
}

/** 下一次發放時間 */
export function nextGrantAt(t: number): number {
  return (grantIndex(t) + 1) * LEVE_INTERVAL;
}

/**
 * 設定（或清除、修正）次數時的通知標記。
 * 一律從「還沒通知」開始：設定時就已超過門檻的話，下一次 Cron（1 分鐘內）會私訊面板；
 * 同時超過門檻和 90 時，規劃階段只會發 90 那則。
 * 門檻在 90 以上時不另外發「90 通知」，只發門檻通知。
 */
export function initialFlags(_current: number, threshold: number): { thresholdSent: 0 | 1; cap90Sent: 0 | 1 } {
  return {
    thresholdSent: 0,
    cap90Sent: threshold >= LEVE_NEAR_CAP ? 1 : 0,
  };
}

export function isValidCount(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= LEVE_CAP;
}

export function isValidThreshold(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= LEVE_CAP;
}

/**
 * SQL 版的次數公式，和 leveCountAt 相同。`:now` 位置會換成參數編號。
 * 用 CAST 確保整數除法（綁定的 JS number 可能被當成 REAL）。
 */
export function leveCountSql(nowParam: string): string {
  return `MIN(base_count + ${LEVE_GRANT} * MAX(0, (CAST(${nowParam} AS INTEGER) / ${LEVE_INTERVAL}) - (base_time / ${LEVE_INTERVAL})), ${LEVE_CAP})`;
}
