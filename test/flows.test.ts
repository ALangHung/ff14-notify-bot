import { describe, expect, it } from 'vitest';
import { Budget } from '../src/budget';
import { runCron } from '../src/cron/run';
import { setCycleSub, setEventAnchor, setEventEdition, ensureUser, upsertLeve } from '../src/db/repo';
import { cycleButtonId, leveClearId } from '../src/discord/panels';
import { InteractionType, MessageFlags, ResponseType, type Interaction, type InteractionResponse } from '../src/discord/types';
import { dispatch } from '../src/interactions/handler';
import { bigBudget, createDb, DAY, FakeDiscord, FakeReporter, makeEnv, panelButtons, panelTexts } from './helpers';

/** 按下按鈕後面板上的狀態文字（新版取 Container 裡的狀態段落，舊版取 embed 欄位） */
function statusText(res: InteractionResponse): string {
  const t = panelTexts(res.data).find((x) => x.startsWith('**狀態**\n'));
  return t ? t.slice('**狀態**\n'.length) : (res.data?.embeds?.[0]?.fields?.at(-1)?.value ?? '');
}

const H12 = 43200;

function setup() {
  const { shim, db } = createDb();
  const discord = new FakeDiscord();
  const reporter = new FakeReporter();
  const env = makeEnv(db);
  const cron = (now: number, budget: Budget = bigBudget()) => runCron(env, now, { discord, reporter, budget });
  // 模擬點擊：找出實際發出、含這個按鈕的面板，當作被點擊的訊息
  const click = (uid: string, customId: string, now: number) => {
    const sent = [...discord.sent].reverse().find((s) => panelButtons(s.body).some((b) => b.custom_id === customId));
    const message = sent
      ? { id: 'm', components: sent.body.components, flags: sent.body.flags }
      : { id: 'm', embeds: [{ title: 'x' }], components: [] };
    return dispatch(
      {
        id: 'i',
        type: InteractionType.MESSAGE_COMPONENT,
        token: 't',
        user: { id: uid },
        data: { custom_id: customId, component_type: 2 },
        message,
      } as Interaction,
      { db, discord, reporter, now },
    );
  };
  return { shim, db, discord, reporter, cron, click };
}

describe('理符提醒', () => {
  it('超過門檻發一次、到 90 再發一次，按清除後歸零', async () => {
    const { db, discord, shim, cron, click } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 70, 80, t0); // 70 → 73 → 76 → 79 → 82（第 4 次發放）

    for (let g = 1; g <= 3; g++) await cron(t0 + g * H12);
    expect(discord.sent).toHaveLength(0);

    await cron(t0 + 4 * H12); // 82
    await cron(t0 + 4 * H12 + 60); // 下一分鐘不重複
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數已達通知門檻']);
    // 按鈕在面板（Container）裡面
    const first = discord.sent[0]!.body;
    expect(first.flags).toBe(MessageFlags.IS_COMPONENTS_V2);
    expect(first.embeds).toBeUndefined();
    expect(first.components).toHaveLength(1);
    expect(first.components?.[0]?.type).toBe(17);
    expect(panelButtons(first).map((b) => [b.label, b.custom_id])).toEqual([['已清除', leveClearId('u1')]]);

    for (let g = 5; g <= 7; g++) await cron(t0 + g * H12); // 85、88、91
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數已達通知門檻', '理符配給次數快滿了（≥ 90）']);

    const res = await click('u1', leveClearId('u1'), t0 + 7 * H12 + 120);
    expect(res.type).toBe(ResponseType.UPDATE_MESSAGE);
    expect(res.data?.flags).toBe(MessageFlags.IS_COMPONENTS_V2);
    expect(statusText(res)).toContain('已清除');
    expect(panelButtons(res.data).every((b) => b.disabled)).toBe(true);
    // 再按一次：狀態被取代而不是重複
    const again = dispatch(
      {
        id: 'i',
        type: InteractionType.MESSAGE_COMPONENT,
        token: 't',
        user: { id: 'u1' },
        data: { custom_id: leveClearId('u1'), component_type: 2 },
        message: { id: 'm', components: res.data?.components, flags: res.data?.flags },
      } as Interaction,
      { db, discord, reporter: new FakeReporter(), now: t0 + 7 * H12 + 180 },
    );
    expect(panelTexts((await again).data).filter((t) => t.startsWith('**狀態**'))).toHaveLength(1);
    expect(shim.rows('SELECT base_count, threshold_sent, cap90_sent FROM leve_subs')).toEqual([
      { base_count: 0, threshold_sent: 0, cap90_sent: 0 },
    ]);
  });

  it('設定時已超過門檻：下一次 Cron 私訊門檻面板，只發一次', async () => {
    const { db, discord, cron } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 85, 80, t0);
    await cron(t0 + 60);
    await cron(t0 + 120);
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數已達通知門檻']);
    await cron(t0 + 2 * H12); // 91
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數已達通知門檻', '理符配給次數快滿了（≥ 90）']);
  });

  it('設定時已超過 90：只私訊 90 那則', async () => {
    const { db, discord, cron } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 95, 80, t0);
    await cron(t0 + 60);
    await cron(t0 + 2 * H12);
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數快滿了（≥ 90）']);
  });

  it('停機期間一次跨過門檻和 90 時只發 90 那則', async () => {
    const { db, discord, cron } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 70, 80, t0);
    await cron(t0 + 10 * H12); // 70 + 30 = 100
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數快滿了（≥ 90）']);
  });

  it('門檻 ≥ 90 時只發門檻通知', async () => {
    const { db, discord, cron } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 89, 95, t0);
    await cron(t0 + H12); // 92
    expect(discord.sent).toHaveLength(0);
    await cron(t0 + 2 * H12); // 95
    expect(discord.titlesFor('u1')).toEqual(['理符配給次數已達通知門檻']);
  });

  it('排入 outbox 後才清除的通知會取消，不會發出', async () => {
    const { db, discord, shim, cron } = setup();
    const t0 = 2000 * H12 + 60;
    await ensureUser(db, 'u1', t0);
    await upsertLeve(db, 'u1', 79, 80, t0);
    // 外部請求額度 0：只規劃、不發送
    await cron(t0 + H12, new Budget(0, 1000));
    expect(shim.rows<{ status: string }>('SELECT status FROM outbox')).toEqual([{ status: 'pending' }]);
    await upsertLeve(db, 'u1', 0, 80, t0 + H12 + 30); // 使用者清除
    await cron(t0 + H12 + 60);
    expect(discord.sent).toHaveLength(0);
    expect(shim.rows<{ status: string }>('SELECT status FROM outbox')).toEqual([{ status: 'cancelled' }]);
  });
});

describe('萌寵之王大賽', () => {
  const A = Date.UTC(2026, 11, 1, 8, 0) / 1000;

  async function init() {
    const s = setup();
    await setEventAnchor(s.db, 'verminion', A, A - DAY);
    for (const u of ['u1', 'u2', 'u3']) {
      await ensureUser(s.db, u, A - DAY);
      await setCycleSub(s.db, u, 'verminion', true, A - DAY);
    }
    return s;
  }

  it('完整流程：開始 → 未回覆提醒 → 領獎 → 最後一天提醒', async () => {
    const { discord, cron, click, shim } = await init();

    await cron(A + 30);
    await cron(A + 90);
    expect(discord.titlesFor('u1')).toEqual(['萌寵之王大賽開始了']);

    // u2 已參加、u3 忽略、u1 不回覆
    await click('u2', cycleButtonId('verminion', 0, 'join', 'u2'), A + 3600);
    await click('u3', cycleButtonId('verminion', 0, 'skip', 'u3'), A + 3600);

    await cron(A + 2 * DAY + 30); // 結束當天：只提醒沒回覆的人
    expect(discord.titlesFor('u1')).toEqual(['萌寵之王大賽開始了', '萌寵之王大賽今天結束']);
    expect(discord.titlesFor('u2')).toEqual(['萌寵之王大賽開始了']);
    expect(discord.titlesFor('u3')).toEqual(['萌寵之王大賽開始了']);

    await cron(A + 3 * DAY + 30); // 開始領獎：只發給已參加的人
    expect(discord.titlesFor('u2')).toEqual(['萌寵之王大賽開始了', '萌寵之王大賽可以領獎了']);
    expect(discord.titlesFor('u1')).toHaveLength(2);

    await cron(A + 7 * DAY + 30); // 最後一天
    expect(discord.titlesFor('u2')).toEqual(['萌寵之王大賽開始了', '萌寵之王大賽可以領獎了', '萌寵之王大賽領獎最後一天']);

    const done = await click('u2', cycleButtonId('verminion', 0, 'done', 'u2'), A + 7 * DAY + 100);
    expect(statusText(done)).toContain('已登記完成');
    expect(shim.rows('SELECT user_id, status FROM cycle_status ORDER BY user_id')).toEqual([
      { user_id: 'u1', status: 'pending' },
      { user_id: 'u2', status: 'done' },
      { user_id: 'u3', status: 'ignored' },
    ]);
  });

  it('設定次數後，通知標題顯示第幾次，下一屆自動加 1', async () => {
    const { db, discord, cron } = await init();
    await setEventEdition(db, 'verminion', { no: 829, ref: A + 1 }, A);
    await cron(A + 30);
    await cron(A + 8 * DAY + 30);
    expect(discord.titlesFor('u1')).toEqual(['第829次萌寵之王大賽開始了', '第830次萌寵之王大賽開始了']);
  });

  it('提早按已領取就不會收到最後一天提醒', async () => {
    const { discord, cron, click } = await init();
    await cron(A + 30);
    await click('u2', cycleButtonId('verminion', 0, 'join', 'u2'), A + 60);
    await cron(A + 3 * DAY + 30);
    await click('u2', cycleButtonId('verminion', 0, 'done', 'u2'), A + 3 * DAY + 100);
    await cron(A + 7 * DAY + 30);
    expect(discord.titlesFor('u2')).toEqual(['萌寵之王大賽開始了', '萌寵之王大賽可以領獎了']);
  });

  it('活動中途才訂閱：馬上收到開始通知，但不會同時收到提醒', async () => {
    const { db, discord, cron } = await init();
    await ensureUser(db, 'late', A);
    await setCycleSub(db, 'late', 'verminion', true, A + 2 * DAY + 3600);
    await cron(A + 2 * DAY + 3660);
    expect(discord.titlesFor('late')).toEqual(['萌寵之王大賽開始了']);
  });

  it('報名期過後按已參加會被拒絕', async () => {
    const { cron, click, shim } = await init();
    await cron(A + 30);
    const res = await click('u1', cycleButtonId('verminion', 0, 'join', 'u1'), A + 3 * DAY + 1);
    expect(statusText(res)).toBe('本屆報名期間已結束。');
    expect(shim.rows("SELECT status FROM cycle_status WHERE user_id = 'u1'")).toEqual([{ status: 'pending' }]);
  });

  it('不能按別人的按鈕', async () => {
    const { cron, click } = await init();
    await cron(A + 30);
    const res = await click('u2', cycleButtonId('verminion', 0, 'join', 'u1'), A + 60);
    expect(res.data?.content).toBe('這不是你的通知。');
  });
});

describe('房屋抽籤', () => {
  it('申請期結束前一天提醒未回覆的人，公布期通知已參加的人', async () => {
    const { db, discord, cron, click } = setup();
    const A = Date.UTC(2026, 11, 2, 15, 0) / 1000;
    await setEventAnchor(db, 'lottery', A, A - DAY);
    for (const u of ['u1', 'u2']) {
      await ensureUser(db, u, A - DAY);
      await setCycleSub(db, u, 'lottery', true, A - DAY);
    }
    await cron(A + 30);
    await click('u2', cycleButtonId('lottery', 0, 'join', 'u2'), A + 60);
    await cron(A + 4 * DAY + 30);
    await cron(A + 5 * DAY + 30);
    await cron(A + 8 * DAY + 30);
    expect(discord.titlesFor('u1')).toEqual(['房屋抽籤申請期開始', '房屋抽籤申請即將截止']);
    expect(discord.titlesFor('u2')).toEqual(['房屋抽籤申請期開始', '房屋抽籤結果公布', '房屋抽籤公布期最後一天']);
  });
});

describe('私訊失敗與額度', () => {
  const A = Date.UTC(2026, 11, 1, 8, 0) / 1000;

  async function init() {
    const s = setup();
    await setEventAnchor(s.db, 'verminion', A, A - DAY);
    await ensureUser(s.db, 'u1', A - DAY);
    await setCycleSub(s.db, 'u1', 'verminion', true, A - DAY);
    return s;
  }

  it('50007 不重試，送 Webhook 並記錄在使用者資料', async () => {
    const { discord, reporter, shim, cron } = await init();
    discord.failDm.set('u1', { ok: false, status: 403, code: 50007, message: 'Cannot send messages to this user' });
    await cron(A + 30);
    await cron(A + 90);
    expect(shim.rows('SELECT status, attempts FROM outbox')).toEqual([{ status: 'failed', attempts: 1 }]);
    expect(reporter.reports).toHaveLength(1);
    expect(reporter.reports[0]!.title).toBe('私訊失敗');
    expect(String(reporter.reports[0]!.fields['原因'])).toContain('50007');
    expect(shim.rows<{ last_dm_error: string }>('SELECT last_dm_error FROM users')[0]!.last_dm_error).toContain('50007');
  });

  it('429 依 retry_after 重試，成功後清除錯誤紀錄', async () => {
    const { discord, reporter, shim, cron } = await init();
    discord.failSendOnce.set('u1', { ok: false, status: 429, message: 'rate limited', retryAfter: 40 });
    await cron(A + 30);
    expect(shim.rows<{ status: string; next_attempt_at: number }>('SELECT status, next_attempt_at FROM outbox')).toEqual([
      { status: 'pending', next_attempt_at: A + 70 },
    ]);
    await cron(A + 60); // 還沒到重試時間
    expect(discord.sent).toHaveLength(0);
    await cron(A + 90);
    expect(discord.sent).toHaveLength(1);
    expect(shim.rows('SELECT status FROM outbox')).toEqual([{ status: 'sent' }]);
    expect(reporter.reports).toHaveLength(0);
  });

  it('連續失敗 5 次才放棄並回報', async () => {
    const { discord, reporter, shim, cron } = await init();
    let t = A + 30;
    for (let k = 0; k < 5; k++) {
      discord.failSendOnce.set('u1', { ok: false, status: 503, message: 'unavailable' });
      await cron(t);
      t += 3600;
    }
    expect(shim.rows('SELECT status, attempts FROM outbox')).toEqual([{ status: 'failed', attempts: 5 }]);
    expect(reporter.reports).toHaveLength(1);
  });

  it('私訊頻道 ID 會快取，第二次不再建立', async () => {
    const { discord, cron, db } = await init();
    await ensureUser(db, 'u1', A);
    await cron(A + 30);
    await cron(A + 2 * DAY + 30);
    expect(discord.dmCreated).toEqual(['u1']);
    expect(discord.sent).toHaveLength(2);
  });

  it('額度不足時留到下一分鐘', async () => {
    const { db, discord, shim, cron } = await init();
    for (let k = 0; k < 10; k++) {
      await ensureUser(db, `x${k}`, A - DAY);
      await setCycleSub(db, `x${k}`, 'verminion', true, A - DAY);
    }
    await cron(A + 30, new Budget(8, 1000)); // 每人第一次要 2 個請求 + 預留 1 個
    const sentFirst = discord.sent.length;
    expect(sentFirst).toBeGreaterThan(0);
    expect(sentFirst).toBeLessThan(11);
    for (let k = 1; k <= 5; k++) await cron(A + 30 + k * 60, new Budget(8, 1000));
    expect(discord.sent).toHaveLength(11);
    expect(shim.rows("SELECT COUNT(*) AS n FROM outbox WHERE status = 'sent'")).toEqual([{ n: 11 }]);
  });
});
