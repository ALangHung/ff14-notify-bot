/**
 * 週期活動引擎：萌寵之王大賽、房屋抽籤共用。
 * 每一屆從 anchor + cycleNo × period 開始，依 stages 設定在不同時間點通知不同對象。
 */
export const EVENTS = ['verminion', 'lottery'] as const;
export type EventId = (typeof EVENTS)[number];

/** all：所有訂閱者｜pending：這屆還沒回覆的人｜joined：已參加、還沒完成的人 */
export type Audience = 'all' | 'pending' | 'joined';
/** ask：問要不要參加（已參加／忽略）｜claim：提醒去領取或處理（已領取／已處理） */
export type StageKind = 'ask' | 'claim';

export interface StageDef {
  id: string;
  /** 距離這屆開始幾秒後開始發 */
  at: number;
  /** 距離這屆開始幾秒後失效（還沒發出的通知會標記為過期） */
  until: number;
  audience: Audience;
  kind: StageKind;
  /** 提醒類階段：只發給「在這個階段開始前就收過 after 階段通知」的人，避免和第一則同時發 */
  after?: string;
}

/** 遊戲裡的屆數：ref 這個時間點所在的那一屆是第 no 次 */
export interface Edition {
  no: number;
  ref: number;
}

export interface EventConfig {
  event: EventId;
  anchor: number | null;
  periodSec: number;
  stages: StageDef[];
  /** 只有萌寵之王大賽會設定；沒設定時通知不顯示「第幾次」 */
  edition?: Edition | null;
}

export const EVENT_LABEL: Record<EventId, string> = {
  verminion: '萌寵之王大賽',
  lottery: '房屋抽籤',
};

export function isEventId(x: unknown): x is EventId {
  return typeof x === 'string' && (EVENTS as readonly string[]).includes(x);
}

const D = 86400;

/** 預設設定，必須和 migrations/0001_init.sql 的種子資料一致（有測試檢查） */
export const DEFAULT_CONFIGS: Record<EventId, Omit<EventConfig, 'anchor'>> = {
  verminion: {
    event: 'verminion',
    periodSec: 8 * D,
    stages: [
      { id: 'open', at: 0, until: 3 * D, audience: 'all', kind: 'ask' },
      { id: 'open_remind', at: 2 * D, until: 3 * D, audience: 'pending', kind: 'ask', after: 'open' },
      { id: 'claim', at: 3 * D, until: 8 * D, audience: 'joined', kind: 'claim' },
      { id: 'claim_remind', at: 7 * D, until: 8 * D, audience: 'joined', kind: 'claim', after: 'claim' },
    ],
  },
  lottery: {
    event: 'lottery',
    periodSec: 9 * D,
    stages: [
      { id: 'open', at: 0, until: 5 * D, audience: 'all', kind: 'ask' },
      { id: 'open_remind', at: 4 * D, until: 5 * D, audience: 'pending', kind: 'ask', after: 'open' },
      { id: 'claim', at: 5 * D, until: 9 * D, audience: 'joined', kind: 'claim' },
      { id: 'claim_remind', at: 8 * D, until: 9 * D, audience: 'joined', kind: 'claim', after: 'claim' },
    ],
  },
};

export function validateConfig(cfg: EventConfig): string[] {
  const errors: string[] = [];
  if (!(cfg.periodSec > 0)) errors.push('periodSec 必須大於 0');
  const ids = new Set<string>();
  for (const s of cfg.stages) {
    if (ids.has(s.id)) errors.push(`階段 ${s.id} 重複`);
    ids.add(s.id);
    if (!(s.at >= 0 && s.at < s.until && s.until <= cfg.periodSec)) {
      errors.push(`階段 ${s.id} 的時間必須符合 0 ≤ at < until ≤ period`);
    }
  }
  for (const s of cfg.stages) {
    if (s.after && !ids.has(s.after)) errors.push(`階段 ${s.id} 的 after 指向不存在的階段 ${s.after}`);
  }
  if (!cfg.stages.some((s) => s.kind === 'ask' && s.audience === 'all')) {
    errors.push('至少需要一個 audience 為 all 的 ask 階段');
  }
  return errors;
}

/** t 所在的屆數；anchor 未設定時回傳 null */
export function cycleNoAt(cfg: EventConfig, t: number): number | null {
  if (cfg.anchor === null) return null;
  return Math.floor((t - cfg.anchor) / cfg.periodSec);
}

/**
 * 第 cycleNo 屆是遊戲裡的第幾次；沒設定屆數時回傳 null。
 * ref 記的是設定當下那一屆的中間點，anchor 微調（少於半個週期）時對應關係不變。
 */
export function editionOf(cfg: EventConfig, cycleNo: number): number | null {
  // 只有萌寵之王大賽有遊戲裡的次數；房屋抽籤即使資料庫有值也不顯示
  if (!hasEdition(cfg.event) || !cfg.edition) return null;
  const refCycle = cycleNoAt(cfg, cfg.edition.ref);
  if (refCycle === null) return null;
  return cfg.edition.no + (cycleNo - refCycle);
}

/** 有「第幾次」的活動（可以用 /admin edition 設定） */
export function hasEdition(event: EventId): boolean {
  return event === 'verminion';
}

/** 設定屆數用：讓 cycleNo 這一屆成為第 no 次 */
export function makeEdition(cfg: EventConfig, cycleNo: number, no: number): Edition {
  return { no, ref: cycleStart(cfg, cycleNo) + Math.floor(cfg.periodSec / 2) };
}

/** 活動名稱，有屆數時加上「第 N 次」，例如「第829次萌寵之王大賽」 */
export function eventName(cfg: EventConfig, cycleNo: number): string {
  const n = editionOf(cfg, cycleNo);
  return n === null ? EVENT_LABEL[cfg.event] : `第${n}次${EVENT_LABEL[cfg.event]}`;
}

export function cycleStart(cfg: EventConfig, cycleNo: number): number {
  if (cfg.anchor === null) throw new Error(`${cfg.event} 尚未設定 anchor`);
  return cfg.anchor + cycleNo * cfg.periodSec;
}

export interface StageTime {
  stage: StageDef;
  startAt: number;
  endAt: number;
}

export function stageTimes(cfg: EventConfig, cycleNo: number): StageTime[] {
  const start = cycleStart(cfg, cycleNo);
  return cfg.stages.map((stage) => ({ stage, startAt: start + stage.at, endAt: start + stage.until }));
}

export function findStage(cfg: EventConfig, id: string): StageDef | undefined {
  return cfg.stages.find((s) => s.id === id);
}

export interface DueStage extends StageTime {
  cycleNo: number;
}

/** t 時間點正在生效的階段（at ≤ t < until） */
export function dueStages(cfg: EventConfig, t: number): DueStage[] {
  const n = cycleNoAt(cfg, t);
  if (n === null) return [];
  return stageTimes(cfg, n)
    .filter((st) => st.startAt <= t && t < st.endAt)
    .map((st) => ({ ...st, cycleNo: n }));
}

/** 某一類階段（ask／claim）在這屆的截止時間：取該類階段 until 的最大值 */
export function kindDeadline(cfg: EventConfig, cycleNo: number, kind: StageKind): number {
  const start = cycleStart(cfg, cycleNo);
  const untils = cfg.stages.filter((s) => s.kind === kind).map((s) => s.until);
  return start + (untils.length ? Math.max(...untils) : cfg.periodSec);
}

/** 某一類階段在這屆最早開始的時間 */
export function kindStart(cfg: EventConfig, cycleNo: number, kind: StageKind): number {
  const start = cycleStart(cfg, cycleNo);
  const ats = cfg.stages.filter((s) => s.kind === kind).map((s) => s.at);
  return start + (ats.length ? Math.min(...ats) : 0);
}

export function parseStages(json: string): StageDef[] {
  const raw = JSON.parse(json) as unknown;
  if (!Array.isArray(raw)) throw new Error('stages_json 必須是陣列');
  return raw.map((r) => {
    const s = r as Record<string, unknown>;
    const stage: StageDef = {
      id: String(s.id),
      at: Number(s.at),
      until: Number(s.until),
      audience: s.audience as Audience,
      kind: s.kind as StageKind,
    };
    if (typeof s.after === 'string') stage.after = s.after;
    return stage;
  });
}
