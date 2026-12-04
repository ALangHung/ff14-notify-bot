import {
  deleteLeve,
  ensureUser,
  getCycleStatus,
  getCycleSubs,
  getLeve,
  getSetting,
  getUser,
  loadEventConfigs,
  setCycleSub,
  setEventAnchor,
  setEventEdition,
  setSetting,
  SETTING_ADMIN_TZ,
  upsertLeve,
  type CycleStatus,
} from '../db/repo';
import {
  cycleNoAt,
  cycleStart,
  EVENT_LABEL,
  editionOf,
  EVENTS,
  isEventId,
  kindDeadline,
  kindStart,
  makeEdition,
  stageTimes,
  type EventConfig,
  type EventId,
} from '../domain/cycles';
import { isValidCount, isValidThreshold, LEVE_CAP, leveCountAt, nextGrantAt } from '../domain/leve';
import { levePanel } from '../discord/panels';
import {
  interactionUserId,
  ResponseType,
  type CommandOption,
  type Interaction,
  type InteractionResponse,
} from '../discord/types';
import {
  DAY,
  DEFAULT_ADMIN_TZ,
  DEFAULT_INPUT_TZ,
  formatInZone,
  hasExplicitOffset,
  normalizeTimeZone,
  parseAdminTime,
  searchTimeZones,
  ts,
} from '../time';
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
  const next = nextGrantAt(now);
  const tail =
    current >= threshold
      ? '目前已經超過門檻，1 分鐘內會私訊通知面板給你。'
      : `之後每天兩次發放（${ts(next, 't')}、${ts(next + DAY / 2, 't')}）達到門檻時會私訊你，下次發放 ${ts(next, 'R')}。`;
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
      ? `本屆${editionTag(cfg, n)}正在進行中（${ts(askEnd, 'f')} 截止），1～2 分鐘內會收到本屆的通知。`
      : `下一屆${editionTag(cfg, n + 1)}在 ${ts(cycleStart(cfg, n + 1), 'f')}（${ts(cycleStart(cfg, n + 1), 'R')}）開始，屆時會通知你。`;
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
  if (deps.now < askEnd) return `本屆${editionTag(cfg, n)}進行中，${ts(askEnd, 'f')} 截止。${statusText}。`;
  if (deps.now >= claimStart && deps.now < claimEnd) {
    const period = cfg.event === 'verminion' ? '領取期' : '處理期';
    return `本屆${editionTag(cfg, n)}${period}到 ${ts(claimEnd, 'f')}。${statusText}。`;
  }
  return `下一屆${editionTag(cfg, n + 1)} ${ts(cycleStart(cfg, n + 1), 'f')} 開始。`;
}

/** 有設定屆數時回傳「第 829 次」，否則空字串 */
function editionTag(cfg: EventConfig, cycleNo: number): string {
  const e = editionOf(cfg, cycleNo);
  return e === null ? '' : `第 ${e} 次`;
}

/* ---------- 自動完成 ---------- */

/** 目前只有時區選項（/admin anchor 的 timezone、/admin timezone 的 tz）使用自動完成 */
export async function handleAutocomplete(i: Interaction, deps: Deps): Promise<InteractionResponse> {
  const focused = i.data?.options?.[0]?.options?.find((o) => o.focused);
  const choices =
    i.data?.name === 'admin' && (focused?.name === 'timezone' || focused?.name === 'tz')
      ? searchTimeZones(String(focused.value ?? ''), deps.now)
      : [];
  return { type: ResponseType.AUTOCOMPLETE_RESULT, data: { choices } };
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
  // 管理回覆裡的時間用設定的時區顯示（只影響 /admin 的回覆）
  const tz = (await getSetting(db, SETTING_ADMIN_TZ)) ?? DEFAULT_ADMIN_TZ;
  const fmt = (t: number) => formatInZone(t, tz);

  switch (sub) {
    case 'anchor': {
      const event = opt(opts, 'event');
      const start = String(opt(opts, 'start') ?? '').trim();
      const tzInput = String(opt(opts, 'timezone') ?? '').trim();
      if (!isEventId(event)) return ephemeral('未知的活動。');
      const zone = tzInput ? normalizeTimeZone(tzInput) : DEFAULT_INPUT_TZ;
      if (!zone) {
        return ephemeral(`無法辨識的時區：\`${tzInput}\`。請從清單選擇，或輸入 IANA 時區名稱，例如 \`Asia/Tokyo\`。`);
      }
      if (tzInput && hasExplicitOffset(start)) {
        return ephemeral('`start` 已經帶時區（例如 `+09:00`），又指定了 `timezone`。請擇一，建議 `start` 只寫日期和時間，例如 `2026/12/7 0:00`。');
      }
      const anchor = parseAdminTime(start, zone);
      if (anchor === null) {
        return ephemeral(
          `無法解析時間：\`${start}\`。請照遊戲顯示的格式輸入，例如 \`2026/12/7 0:00\` 或 \`2026-12-07 00:00\`，時區用 \`timezone\` 指定；也要確認日期和時間確實存在。`,
        );
      }
      await setEventAnchor(db, event, anchor, now);
      const cfg = (await loadEventConfigs(db)).get(event)!;
      const input = hasExplicitOffset(start) ? start : `${start}（${zone}）`;
      return ephemeral(
        `已設定${EVENT_LABEL[event]}的起算時間：${fmt(anchor)}\n輸入：${input}\n\n${describeCycle(cfg, now, fmt)}`,
      );
    }
    case 'edition': {
      const no = Number(opt(opts, 'number'));
      if (!Number.isInteger(no) || no < 1) return ephemeral('次數必須是正整數。');
      const cfg = (await loadEventConfigs(db)).get('verminion')!;
      if (cfg.anchor === null) {
        return ephemeral(`請先用 \`/admin anchor\` 設定${EVENT_LABEL.verminion}的起算時間，再設定次數。`);
      }
      const n = cycleNoAt(cfg, now)!;
      const edition = makeEdition(cfg, n, no);
      await setEventEdition(db, 'verminion', edition, now);
      const updated = { ...cfg, edition };
      return ephemeral(
        `已設定：本屆（${fmt(cycleStart(cfg, n))} 開始）是第 ${no} 次${EVENT_LABEL.verminion}。\n\n${describeCycle(updated, now, fmt)}`,
      );
    }
    case 'timezone': {
      const input = String(opt(opts, 'tz') ?? '');
      const zone = normalizeTimeZone(input);
      if (!zone) return ephemeral(`無法辨識的時區：\`${input}\`。請輸入 IANA 時區名稱，例如 \`Asia/Tokyo\`、\`Asia/Taipei\`、\`UTC\`。`);
      await setSetting(db, SETTING_ADMIN_TZ, zone, now);
      return ephemeral(
        `已把管理指令回覆的時區設為 \`${zone}\`，例如現在是 ${formatInZone(now, zone)}。\n` +
          '只影響 `/admin` 回覆裡的時間顯示；`/admin anchor` 沒寫時區時仍視為台灣時間，使用者的通知一律用 Discord 時間顯示。',
      );
    }
    case 'show': {
      const configs = await loadEventConfigs(db);
      const parts = EVENTS.map((e) => {
        const cfg = configs.get(e)!;
        if (cfg.anchor === null) return `**${EVENT_LABEL[e]}**：尚未設定起算時間（\`/admin anchor\`）`;
        const editionHint = e === 'verminion' && !cfg.edition ? '，尚未設定次數（`/admin edition`）' : '';
        return `**${EVENT_LABEL[e]}**：起算 ${fmt(cfg.anchor)}，每 ${cfg.periodSec / DAY} 天一輪${editionHint}\n${describeCycle(cfg, now, fmt)}`;
      });
      return ephemeral([...parts, `管理回覆時區：\`${tz}\`（\`/admin timezone\` 修改）`].join('\n\n'));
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

function describeCycle(cfg: EventConfig, now: number, fmt: (t: number) => string): string {
  const n = cycleNoAt(cfg, now)!;
  const rows = stageTimes(cfg, n).map((st) => `・${STAGE_NAME[st.stage.id] ?? st.stage.id}：${fmt(st.startAt)}`);
  // 只有萌寵之王大賽設定次數後才顯示「第 N 次」，不顯示程式內部的屆數編號
  return [
    `本屆${editionTag(cfg, n)} ${fmt(cycleStart(cfg, n))} 開始：`,
    ...rows,
    `下一屆${editionTag(cfg, n + 1)}：${fmt(cycleStart(cfg, n + 1))}`,
  ].join('\n');
}
