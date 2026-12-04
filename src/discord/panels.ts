import { eventName, findStage, kindDeadline, type EventConfig, type EventId } from '../domain/cycles';
import { LEVE_CAP, nextGrantAt } from '../domain/leve';
import { ts } from '../time';
import {
  ButtonStyle,
  MessageFlags,
  type ActionRow,
  type Button,
  type Embed,
  type MessageBody,
  type TextDisplay,
  type TopComponent,
} from './types';

export const COLORS = {
  leve: 0x3b82f6,
  verminion: 0xf59e0b,
  lottery: 0x10b981,
  remind: 0xef4444,
  done: 0x6b7280,
} as const;

/* ---------- custom_id ---------- */

export type ComponentAction =
  | { kind: 'leve_clear'; uid: string }
  | { kind: 'cycle'; event: EventId; cycleNo: number; action: 'join' | 'skip' | 'done'; uid: string };

const EVENT_SHORT: Record<EventId, string> = { verminion: 'ver', lottery: 'lot' };
const SHORT_EVENT: Record<string, EventId> = { ver: 'verminion', lot: 'lottery' };

export function leveClearId(uid: string): string {
  return `lv:clr:${uid}`;
}

export function cycleButtonId(event: EventId, cycleNo: number, action: 'join' | 'skip' | 'done', uid: string): string {
  return `cy:${EVENT_SHORT[event]}:${cycleNo}:${action}:${uid}`;
}

export function parseCustomId(id: string): ComponentAction | null {
  const p = id.split(':');
  if (p[0] === 'lv' && p[1] === 'clr' && p[2]) return { kind: 'leve_clear', uid: p[2] };
  if (p[0] === 'cy' && p.length === 5) {
    const event = SHORT_EVENT[p[1] ?? ''];
    const cycleNo = Number(p[2]);
    const action = p[3];
    const uid = p[4];
    if (event && Number.isInteger(cycleNo) && (action === 'join' || action === 'skip' || action === 'done') && uid) {
      return { kind: 'cycle', event, cycleNo, action, uid };
    }
  }
  return null;
}

/* ---------- 理符面板 ---------- */

export type LeveStage = 'threshold' | 'cap90' | 'manual';

export function levePanel(stage: LeveStage, count: number, threshold: number, uid: string, now: number): MessageBody {
  const title =
    stage === 'cap90' ? '理符配給次數快滿了（≥ 90）' : stage === 'threshold' ? '理符配給次數已達通知門檻' : '理符配給次數';
  const body = [
    `目前推算次數：**${count}** / ${LEVE_CAP}`,
    `通知門檻：${threshold}`,
    `下次發放：${ts(nextGrantAt(now), 'f')}（${ts(nextGrantAt(now), 'R')}）`,
    '',
    '用完之後請按「已清除」，次數會歸零重新計算。',
  ].join('\n');
  return panel(stage === 'cap90' ? COLORS.remind : COLORS.leve, title, body, [
    btn('已清除', leveClearId(uid), ButtonStyle.PRIMARY),
  ]);
}

/**
 * 面板（Components V2）：用 Container 把標題、內文和按鈕包在同一個帶色條的框裡。
 * 傳統 embed 的按鈕只能放在框外，所以改用這個格式。
 */
export function panel(color: number, title: string, body: string, buttons: Button[]): MessageBody {
  return {
    flags: MessageFlags.IS_COMPONENTS_V2,
    allowed_mentions: { parse: [] },
    components: [
      {
        type: 17,
        accent_color: color,
        components: [{ type: 10, content: `### ${title}\n${body}` }, row(buttons)],
      },
    ],
  };
}

/* ---------- 週期活動面板 ---------- */

interface StageText {
  /** name：活動名稱，萌寵之王大賽有設定屆數時會是「第829次萌寵之王大賽」 */
  title: (name: string) => string;
  body: (t: { askEnd: number; claimEnd: number }) => string;
}

const CLAIM_LABEL: Record<EventId, string> = { verminion: '已領取', lottery: '已處理' };

const TEXTS: Record<EventId, Record<string, StageText>> = {
  verminion: {
    open: {
      title: (name) => `${name}開始了`,
      body: ({ askEnd }) =>
        `本屆大賽已開始，${ts(askEnd, 'f')}（${ts(askEnd, 'R')}）結束。\n要參加請按「已參加」，不參加請按「忽略」。`,
    },
    open_remind: {
      title: (name) => `${name}今天結束`,
      body: ({ askEnd }) => `大賽將在 ${ts(askEnd, 'R')} 結束，你還沒回覆要不要參加。`,
    },
    claim: {
      title: (name) => `${name}可以領獎了`,
      body: ({ claimEnd }) =>
        `大賽已結束，請到金碟遊樂場找大賽記錄員領取獎勵。\n領取期限：${ts(claimEnd, 'f')}（${ts(claimEnd, 'R')}）\n領完請按「已領取」。`,
    },
    claim_remind: {
      title: (name) => `${name}領獎最後一天`,
      body: ({ claimEnd }) => `領獎期限在 ${ts(claimEnd, 'R')} 到期，你還沒按「已領取」。`,
    },
  },
  lottery: {
    open: {
      title: (name) => `${name}申請期開始`,
      body: ({ askEnd }) =>
        `申請期到 ${ts(askEnd, 'f')}（${ts(askEnd, 'R')}）截止。\n有參加抽籤請按「已參加」，不參加請按「忽略」。`,
    },
    open_remind: {
      title: (name) => `${name}申請即將截止`,
      body: ({ askEnd }) => `申請期將在 ${ts(askEnd, 'R')} 截止，你還沒回覆要不要參加。`,
    },
    claim: {
      title: (name) => `${name}結果公布`,
      body: ({ claimEnd }) =>
        `結果公布期到 ${ts(claimEnd, 'f')}（${ts(claimEnd, 'R')}）。\n請到門牌看板確認結果，中籤的話要在期限內辦完手續。處理完請按「已處理」。`,
    },
    claim_remind: {
      title: (name) => `${name}公布期最後一天`,
      body: ({ claimEnd }) => `公布期在 ${ts(claimEnd, 'R')} 結束，你還沒按「已處理」。`,
    },
  },
};

export function cyclePanel(cfg: EventConfig, stageId: string, cycleNo: number, uid: string): MessageBody {
  const stage = findStage(cfg, stageId);
  if (!stage) throw new Error(`未知的階段 ${cfg.event}/${stageId}`);
  const times = { askEnd: kindDeadline(cfg, cycleNo, 'ask'), claimEnd: kindDeadline(cfg, cycleNo, 'claim') };
  const text = TEXTS[cfg.event][stageId] ?? {
    title: (name: string) => `${name}通知`,
    body: () => (stage.kind === 'ask' ? '要參加嗎？' : '記得去領取或處理。'),
  };
  const isRemind = Boolean(stage.after);
  const buttons =
    stage.kind === 'ask'
      ? [
          btn('已參加', cycleButtonId(cfg.event, cycleNo, 'join', uid), ButtonStyle.SUCCESS),
          btn('忽略', cycleButtonId(cfg.event, cycleNo, 'skip', uid), ButtonStyle.SECONDARY),
        ]
      : [btn(CLAIM_LABEL[cfg.event], cycleButtonId(cfg.event, cycleNo, 'done', uid), ButtonStyle.SUCCESS)];
  return panel(isRemind ? COLORS.remind : COLORS[cfg.event], text.title(eventName(cfg, cycleNo)), text.body(times), buttons);
}

/* ---------- 共用 ---------- */

export function btn(label: string, customId: string, style: number): Button {
  return { type: 2, style, label, custom_id: customId };
}

export function row(components: Button[]): ActionRow {
  return { type: 1, components };
}

function cleanButton(c: Button): Button {
  return { type: 2, style: c.style, label: c.label, custom_id: c.custom_id, disabled: true };
}

function disabledRow(r: ActionRow): ActionRow {
  return { type: 1, components: r.components.map(cleanButton) };
}

const STATUS_PREFIX = '**狀態**\n';

/**
 * 按下按鈕後改寫新版面板（Components V2）：外框改成灰色、按鈕停用，
 * 在按鈕上方加上狀態文字（已有狀態時取代）。重建時只保留需要的欄位，不沿用 Discord 回傳的 id。
 */
export function markHandled(components: TopComponent[] | undefined, status: string): TopComponent[] {
  return (components ?? []).map((c): TopComponent => {
    if (c.type === 1) return disabledRow(c);
    if (c.type === 10) return { type: 10, content: c.content };
    const texts = c.components
      .filter((x): x is TextDisplay => x.type === 10 && !x.content.startsWith(STATUS_PREFIX))
      .map((x): TextDisplay => ({ type: 10, content: x.content }));
    const rows = c.components.filter((x): x is ActionRow => x.type === 1).map(disabledRow);
    return {
      type: 17,
      accent_color: COLORS.done,
      components: [...texts, { type: 10, content: `${STATUS_PREFIX}${status}` }, ...rows],
    };
  });
}

/** 舊版面板（embed 加頂層按鈕）的按鈕全部停用 */
export function disableAll(rows: TopComponent[] | undefined): ActionRow[] {
  return (rows ?? []).filter((r): r is ActionRow => r.type === 1).map(disabledRow);
}

/** 按下按鈕後改寫舊版面板（embed）：保留原內容，加上狀態欄位、改成灰色 */
export function withStatus(embeds: Embed[] | undefined, status: string): Embed[] {
  const first = embeds?.[0];
  const base: Embed = first
    ? {
        ...(first.title !== undefined && { title: first.title }),
        ...(first.description !== undefined && { description: first.description }),
        ...(first.footer !== undefined && { footer: { text: first.footer.text } }),
        fields: (first.fields ?? []).filter((f) => f.name !== '狀態'),
      }
    : {};
  return [{ ...base, color: COLORS.done, fields: [...(base.fields ?? []), { name: '狀態', value: status }] }];
}
