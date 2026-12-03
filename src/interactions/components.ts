import { getCycleStatus, getLeve, loadEventConfigs, transitionCycleStatus, upsertLeve, type CycleStatus } from '../db/repo';
import { EVENT_LABEL, kindDeadline, kindStart } from '../domain/cycles';
import { disableAll, markHandled, parseCustomId, withStatus } from '../discord/panels';
import { MessageFlags, ResponseType, interactionUserId, type Interaction, type InteractionResponse } from '../discord/types';
import { ts } from '../time';
import { ephemeral, type Deps } from './deps';

const STATUS_LABEL: Record<CycleStatus, string> = {
  pending: '還沒回覆',
  joined: '已參加',
  ignored: '已忽略',
  done: '已完成',
};

/** 按下按鈕後面板上顯示的狀態文字（示意圖腳本也會用到，所以集中在這裡） */
export const STATUS_TEXT = {
  notYours: '這不是你的通知。',
  leveCancelled: '你已經取消理符提醒。',
  leveCleared: (now: number) => `已清除（${ts(now, 'f')}），目前次數 0。`,
  invalidated: '活動設定已變更，這則通知已失效。',
  askClosed: '本屆報名期間已結束。',
  ignored: (label: string) => `已忽略本屆${label}。`,
  joined: (claimStart: number) => `已登記參加。${ts(claimStart, 'f')}（${ts(claimStart, 'R')}）會再通知你。`,
  alreadyAnswered: (status: CycleStatus) => `你已經回覆過了：${STATUS_LABEL[status]}。`,
  noRecord: '找不到這一屆的紀錄。',
  expired: '已超過期限。',
  done: (now: number) => `已登記完成（${ts(now, 'f')}），本屆不會再提醒。`,
  alreadyDone: '已經登記過了。',
  notJoined: '你這一屆沒有登記參加。',
} as const;

/** 改寫被點擊的面板：加上狀態、停用按鈕。新版（Components V2）和舊版（embed）面板都支援 */
function updatePanel(i: Interaction, status: string): InteractionResponse {
  const msg = i.message;
  const isV2 =
    ((msg?.flags ?? 0) & MessageFlags.IS_COMPONENTS_V2) !== 0 || (msg?.components ?? []).some((c) => c.type === 17);
  if (isV2) {
    return {
      type: ResponseType.UPDATE_MESSAGE,
      data: {
        flags: MessageFlags.IS_COMPONENTS_V2,
        components: markHandled(msg?.components, status),
        allowed_mentions: { parse: [] },
      },
    };
  }
  return {
    type: ResponseType.UPDATE_MESSAGE,
    data: {
      embeds: withStatus(msg?.embeds, status),
      components: disableAll(msg?.components),
      allowed_mentions: { parse: [] },
    },
  };
}

export async function handleComponent(i: Interaction, deps: Deps): Promise<InteractionResponse> {
  const action = parseCustomId(i.data?.custom_id ?? '');
  if (!action) return ephemeral('無法辨識的按鈕。');
  const uid = interactionUserId(i);
  if (uid !== action.uid) return ephemeral(STATUS_TEXT.notYours);
  const { db, now } = deps;

  if (action.kind === 'leve_clear') {
    const row = await getLeve(db, uid);
    if (!row) return updatePanel(i, STATUS_TEXT.leveCancelled);
    await upsertLeve(db, uid, 0, row.threshold, now);
    return updatePanel(i, STATUS_TEXT.leveCleared(now));
  }

  const { event, cycleNo } = action;
  const label = EVENT_LABEL[event];
  const cfg = (await loadEventConfigs(db)).get(event);
  if (!cfg || cfg.anchor === null) return updatePanel(i, STATUS_TEXT.invalidated);

  if (action.action === 'join' || action.action === 'skip') {
    if (now >= kindDeadline(cfg, cycleNo, 'ask')) return updatePanel(i, STATUS_TEXT.askClosed);
    const to: CycleStatus = action.action === 'join' ? 'joined' : 'ignored';
    if (await transitionCycleStatus(db, uid, event, cycleNo, ['pending'], to, now)) {
      if (to === 'ignored') return updatePanel(i, STATUS_TEXT.ignored(label));
      return updatePanel(i, STATUS_TEXT.joined(kindStart(cfg, cycleNo, 'claim')));
    }
    const current = await getCycleStatus(db, uid, event, cycleNo);
    return updatePanel(i, current ? STATUS_TEXT.alreadyAnswered(current) : STATUS_TEXT.noRecord);
  }

  // done：已領取／已處理
  if (now >= kindDeadline(cfg, cycleNo, 'claim')) return updatePanel(i, STATUS_TEXT.expired);
  if (await transitionCycleStatus(db, uid, event, cycleNo, ['joined'], 'done', now)) {
    return updatePanel(i, STATUS_TEXT.done(now));
  }
  const current = await getCycleStatus(db, uid, event, cycleNo);
  return updatePanel(i, current === 'done' ? STATUS_TEXT.alreadyDone : STATUS_TEXT.notJoined);
}
