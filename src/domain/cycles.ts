/**
 * 週期活動引擎：萌寵大戰、房屋抽籤共用。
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

export interface EventConfig {
  event: EventId;
  anchor: number | null;
  periodSec: number;
  stages: StageDef[];
}

export const EVENT_LABEL: Record<EventId, string> = {
  verminion: '萌寵大戰',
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
