import {
  deleteLeve,
  ensureUser,
  getCycleStatus,
  getCycleSubs,
  getLeve,
  getUser,
  loadEventConfigs,
  setCycleSub,
  setEventAnchor,
  upsertLeve,
  type CycleStatus,
} from '../db/repo';
import {
  cycleNoAt,
  cycleStart,
  EVENT_LABEL,
  EVENTS,
  isEventId,
  kindDeadline,
  kindStart,
  stageTimes,
  type EventConfig,
  type EventId,
} from '../domain/cycles';
import { isValidCount, isValidThreshold, LEVE_CAP, leveCountAt, nextGrantAt } from '../domain/leve';
import { levePanel } from '../discord/panels';
import { interactionUserId, type CommandOption, type Interaction, type InteractionResponse } from '../discord/types';
import { DAY, formatTw, parseAdminTime, ts } from '../time';
import { ephemeral, type Deps } from './deps';

const STATUS_LABEL: Record<CycleStatus, string> = {
  pending: '還沒回覆',
  joined: '已參加',
  ignored: '已忽略',
  done: '已完成',
};

function opt(options: CommandOption[] | undefined, name: string): CommandOption['value'] {
  return options?.find((o) => o.name === name)?.value;
}

export async function handleCommand(i: Interaction, deps: Deps): Promise<InteractionResponse> {
  const uid = interactionUserId(i);
  if (!uid) return ephemeral('無法辨識使用者。');
  const name = i.data?.name;
  const sub = i.data?.options?.[0];
  const subName = sub?.name;
  const subOpts = sub?.options;

  switch (name) {
    case 'leve':
      return handleLeve(uid, subName, subOpts, deps);
    case 'verminion':
    case 'lottery':
      return handleCycleSub(uid, name, subName, deps);
    case 'status':
      return handleStatus(uid, deps);
    case 'admin':
      return handleAdmin(uid, subName, subOpts, deps);
    default:
      return ephemeral('未知的指令。');
  }
}

/* ---------- /leve ---------- */

async function handleLeve(uid: string, sub: string | undefined, opts: CommandOption[] | undefined, deps: Deps) {
  const { db, now } = deps;
  switch (sub) {
    case 'setup': {
      const current = Number(opt(opts, 'current'));
      const threshold = Number(opt(opts, 'threshold'));
      if (!isValidCount(current)) return ephemeral(`目前次數必須是 0～${LEVE_CAP} 的整數。`);
      if (!isValidThreshold(threshold)) return ephemeral(`通知門檻必須是 1～${LEVE_CAP} 的整數。`);
      await ensureUser(db, uid, now);
      await upsertLeve(db, uid, current, threshold, now);
      return leveReply(current, threshold, now, `已設定理符提醒：目前 ${current} 次，門檻 ${threshold}。`);
    }
    case 'set': {
      const current = Number(opt(opts, 'current'));
      if (!isValidCount(current)) return ephemeral(`目前次數必須是 0～${LEVE_CAP} 的整數。`);
      const row = await getLeve(db, uid);
      if (!row) return ephemeral('你還沒設定理符提醒，請先用 `/leve setup`。');
      await upsertLeve(db, uid, current, row.threshold, now);
      return leveReply(current, row.threshold, now, `已把目前次數修正為 ${current}。`);
    }
    case 'status': {
      const row = await getLeve(db, uid);
      if (!row) return ephemeral('你還沒設定理符提醒，請用 `/leve setup`。');
      const count = leveCountAt(row.base_count, row.base_time, now);
      return ephemeral('', levePanel('manual', count, row.threshold, uid, now));
    }
    case 'off': {
      const removed = await deleteLeve(db, uid);
      return ephemeral(removed ? '已取消理符提醒。' : '你沒有設定理符提醒。');
    }
    default:
      return ephemeral('未知的子指令。');
  }
}

/** 設定、修正後的回覆：只有文字，面板一律透過私訊發送 */
function leveReply(current: number, threshold: number, now: number, head: string): InteractionResponse {
  const tail =
    current >= threshold
      ? '目前已經超過門檻，1 分鐘內會私訊通知面板給你。'
      : `之後每次發放（台灣時間 08:00、20:00）達到門檻時會私訊你，下次發放 ${ts(nextGrantAt(now), 'R')}。`;
  return ephemeral(`${head}\n${tail}`);
}

/* ---------- /verminion、/lottery ---------- */

async function handleCycleSub(uid: string, event: EventId, sub: string | undefined, deps: Deps) {
  const { db, now } = deps;
  const label = EVENT_LABEL[event];
  if (sub === 'off') {
    await setCycleSub(db, uid, event, false, now);
    return ephemeral(`已取消${label}通知。`);
  }
  if (sub !== 'on') return ephemeral('未知的子指令。');
  await ensureUser(db, uid, now);
  await setCycleSub(db, uid, event, true, now);
  const cfg = (await loadEventConfigs(db)).get(event);
  if (!cfg || cfg.anchor === null) {
    return ephemeral(`已訂閱${label}通知。管理者還沒設定活動時間，設定後才會開始通知。`);
  }
  const n = cycleNoAt(cfg, now)!;
  const askEnd = kindDeadline(cfg, n, 'ask');
  const msg =
    now < askEnd
      ? `本屆正在進行中（${ts(askEnd, 'f')} 截止），1～2 分鐘內會收到本屆的通知。`
      : `下一屆在 ${ts(cycleStart(cfg, n + 1), 'f')}（${ts(cycleStart(cfg, n + 1), 'R')}）開始，屆時會通知你。`;
  return ephemeral(`已訂閱${label}通知。${msg}`);
}

/* ---------- /status ---------- */

async function handleStatus(uid: string, deps: Deps) {
  const { db, now } = deps;
  const [leve, subs, configs, user] = await Promise.all([
    getLeve(db, uid),
    getCycleSubs(db, uid),
    loadEventConfigs(db),
    getUser(db, uid),
  ]);
  const lines: string[] = [];

  if (leve) {
    const count = leveCountAt(leve.base_count, leve.base_time, now);
    lines.push(
      `**理符**：目前約 ${count} / ${LEVE_CAP} 次，門檻 ${leve.threshold}，下次發放 ${ts(nextGrantAt(now), 'R')}`,
    );
  } else {
    lines.push('**理符**：未設定（`/leve setup`）');
  }

  for (const event of EVENTS) {
    const label = EVENT_LABEL[event];
    const cfg = configs.get(event);
    if (!subs.get(event)) {
      lines.push(`**${label}**：未訂閱（\`/${event} on\`）`);
      continue;
    }
    if (!cfg || cfg.anchor === null) {
      lines.push(`**${label}**：已訂閱，但管理者還沒設定活動時間`);
      continue;
    }
    lines.push(`**${label}**：已訂閱。${await cycleSummary(cfg, uid, deps)}`);
  }

  if (user?.last_dm_error) {
    lines.push(
      '',
      `⚠️ 上次通知沒有送達（${user.last_dm_error_at ? ts(user.last_dm_error_at, 'f') : '時間不明'}）。` +
        '請確認這個伺服器的「隱私設定 → 允許來自伺服器成員的私人訊息」有打開，也沒有封鎖機器人。',
    );
  }
  return ephemeral(lines.join('\n'));
}

async function cycleSummary(cfg: EventConfig, uid: string, deps: Deps): Promise<string> {
  const n = cycleNoAt(cfg, deps.now)!;
  const askEnd = kindDeadline(cfg, n, 'ask');
  const claimStart = kindStart(cfg, n, 'claim');
  const claimEnd = kindDeadline(cfg, n, 'claim');
  const status = await getCycleStatus(deps.db, uid, cfg.event, n);
  const statusText = status ? `你的狀態：${STATUS_LABEL[status]}` : '你還沒收到本屆通知';
  if (deps.now < askEnd) return `本屆進行中，${ts(askEnd, 'f')} 截止。${statusText}。`;
  if (deps.now >= claimStart && deps.now < claimEnd) return `本屆領取／處理期到 ${ts(claimEnd, 'f')}。${statusText}。`;
  return `下一屆 ${ts(cycleStart(cfg, n + 1), 'f')} 開始。`;
}

/* ---------- /admin ---------- */

async function handleAdmin(
  uid: string,
  sub: string | undefined,
  opts: CommandOption[] | undefined,
  deps: Deps,
) {
  // 只看使用者 ID，不看伺服器權限：設定是整個機器人共用的，不能讓其他伺服器的管理者修改
  const admins = deps.adminUserIds ?? new Set<string>();
  if (admins.size === 0) return ephemeral('管理指令尚未啟用（沒有設定 ADMIN_USER_IDS）。');
  if (!admins.has(uid)) return ephemeral('只有指定的管理者可以使用這個指令。');
  const { db, now } = deps;

  switch (sub) {
    case 'anchor': {
      const event = opt(opts, 'event');
      const start = String(opt(opts, 'start') ?? '');
      if (!isEventId(event)) return ephemeral('未知的活動。');
      const anchor = parseAdminTime(start);
      if (anchor === null) {
        return ephemeral('時間格式不正確。請輸入台灣時間 `YYYY-MM-DD HH:mm`，或含時區的 ISO 8601（例如 `2026-12-05T08:00:00Z`）。');
      }
      await setEventAnchor(db, event, anchor, now);
      const cfg = (await loadEventConfigs(db)).get(event)!;
      return ephemeral(`已設定${EVENT_LABEL[event]}的起算時間：${formatTw(anchor)}\n\n${describeCycle(cfg, now)}`);
    }
    case 'show': {
      const configs = await loadEventConfigs(db);
      const parts = EVENTS.map((e) => {
        const cfg = configs.get(e)!;
        if (cfg.anchor === null) return `**${EVENT_LABEL[e]}**：尚未設定起算時間（\`/admin anchor\`）`;
        return `**${EVENT_LABEL[e]}**：起算 ${formatTw(cfg.anchor)}，每 ${cfg.periodSec / DAY} 天一輪\n${describeCycle(cfg, now)}`;
      });
      return ephemeral(parts.join('\n\n'));
    }
    case 'test-dm': {
      const dm = await deps.discord.createDm(uid);
      if (!dm.ok) return ephemeral(`無法建立私訊頻道：HTTP ${dm.status}（${dm.code ?? '-'}）${dm.message}`);
      const sent = await deps.discord.sendMessage(dm.data.id, {
        content: '這是測試私訊。收到這則訊息，代表機器人可以私訊你。',
        allowed_mentions: { parse: [] },
      });
      if (!sent.ok) return ephemeral(`私訊失敗：HTTP ${sent.status}（${sent.code ?? '-'}）${sent.message}`);
      await ensureUser(db, uid, now);
      return ephemeral('已送出測試私訊，請檢查你的私人訊息。');
    }
    default:
      return ephemeral('未知的子指令。');
  }
}

const STAGE_NAME: Record<string, string> = {
  open: '開始通知',
  open_remind: '未回覆提醒',
  claim: '領取／處理通知',
  claim_remind: '最後一天提醒',
};

function describeCycle(cfg: EventConfig, now: number): string {
  const n = cycleNoAt(cfg, now)!;
  const rows = stageTimes(cfg, n).map(
    (st) => `・${STAGE_NAME[st.stage.id] ?? st.stage.id}：${formatTw(st.startAt)}`,
  );
  return [`本屆（第 ${n} 屆）${formatTw(cycleStart(cfg, n))} 開始：`, ...rows, `下一屆：${formatTw(cycleStart(cfg, n + 1))}`].join('\n');
}
