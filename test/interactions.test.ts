import { describe, expect, it } from 'vitest';
import { InteractionType, MessageFlags, ResponseType, type Interaction } from '../src/discord/types';
import { parseAdminIds } from '../src/interactions/deps';
import { dispatch, handleInteractionRequest } from '../src/interactions/handler';
import { createDb, DAY, FakeDiscord, FakeReporter, makeEnv } from './helpers';

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function keyPair() {
  const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = toHex(await crypto.subtle.exportKey('raw', kp.publicKey) as ArrayBuffer);
  const sign = async (timestamp: string, body: string) =>
    toHex(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(timestamp + body)));
  return { pub, sign };
}

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

describe('Interactions Endpoint', () => {
  it('簽章正確時回應 PING，錯誤時回 401', async () => {
    const { pub, sign } = await keyPair();
    const { db } = createDb();
    const env = makeEnv(db, { DISCORD_PUBLIC_KEY: pub });
    const body = JSON.stringify({ id: '1', type: 1, token: 't' });
    const timestamp = '1764748800';

    const ok = await handleInteractionRequest(
      new Request('https://x/interactions', {
        method: 'POST',
        body,
        headers: { 'X-Signature-Ed25519': await sign(timestamp, body), 'X-Signature-Timestamp': timestamp },
      }),
      env,
      ctx,
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ type: 1 });

    const bad = await handleInteractionRequest(
      new Request('https://x/interactions', {
        method: 'POST',
        body,
        headers: { 'X-Signature-Ed25519': await sign(timestamp, `${body} `), 'X-Signature-Timestamp': timestamp },
      }),
      env,
      ctx,
    );
    expect(bad.status).toBe(401);
  });
});

function command(
  name: string,
  sub?: { name: string; options?: { name: string; type: number; value: string | number }[] },
  extra: Partial<Interaction> = {},
): Interaction {
  return {
    id: 'i',
    type: InteractionType.APPLICATION_COMMAND,
    token: 't',
    guild_id: 'g',
    member: { user: { id: 'u1' }, permissions: '0' },
    data: { name, options: sub ? [{ name: sub.name, type: 1, options: sub.options ?? [] }] : [] },
    ...extra,
  };
}

describe('斜線指令', () => {
  const now = Date.UTC(2026, 11, 3, 5, 0) / 1000;

  function deps() {
    const { shim, db } = createDb();
    return { shim, deps: { db, discord: new FakeDiscord(), reporter: new FakeReporter(), now } };
  }

  it('/leve setup 寫入資料；回覆只有文字，已超過門檻時提示會私訊', async () => {
    const { shim, deps: d } = deps();
    const r1 = await dispatch(
      command('leve', { name: 'setup', options: [{ name: 'current', type: 4, value: 50 }, { name: 'threshold', type: 4, value: 80 }] }),
      d,
    );
    expect(r1.type).toBe(ResponseType.CHANNEL_MESSAGE);
    expect(r1.data?.flags).toBe(64);
    expect(r1.data?.components).toBeUndefined();
    expect(shim.rows('SELECT base_count, threshold, threshold_sent FROM leve_subs')).toEqual([
      { base_count: 50, threshold: 80, threshold_sent: 0 },
    ]);

    const r2 = await dispatch(
      command('leve', { name: 'setup', options: [{ name: 'current', type: 4, value: 85 }, { name: 'threshold', type: 4, value: 80 }] }),
      d,
    );
    expect(r2.data?.components).toBeUndefined();
    expect(r2.data?.embeds).toBeUndefined();
    expect(r2.data?.content).toContain('1 分鐘內會私訊通知面板');
  });

  it('/leve status 的面板同時帶 EPHEMERAL 和 IS_COMPONENTS_V2', async () => {
    const { deps: d } = deps();
    await dispatch(
      command('leve', { name: 'setup', options: [{ name: 'current', type: 4, value: 50 }, { name: 'threshold', type: 4, value: 80 }] }),
      d,
    );
    const r = await dispatch(command('leve', { name: 'status' }), d);
    expect(r.data?.flags).toBe(MessageFlags.EPHEMERAL | MessageFlags.IS_COMPONENTS_V2);
    expect(r.data?.content).toBeUndefined();
    expect(r.data?.components?.[0]?.type).toBe(17);
  });

  it('舊版面板（embed 加頂層按鈕）按下後仍照舊改寫', async () => {
    const { deps: d } = deps();
    await dispatch(
      command('leve', { name: 'setup', options: [{ name: 'current', type: 4, value: 50 }, { name: 'threshold', type: 4, value: 80 }] }),
      d,
    );
    const r = await dispatch(
      {
        id: 'i',
        type: InteractionType.MESSAGE_COMPONENT,
        token: 't',
        user: { id: 'u1' },
        data: { custom_id: 'lv:clr:u1', component_type: 2 },
        message: {
          id: 'm',
          embeds: [{ title: '理符配給次數已達通知門檻', description: '…' }],
          components: [{ type: 1, components: [{ type: 2, style: 1, label: '清除', custom_id: 'lv:clr:u1' }] }],
        },
      },
      d,
    );
    expect(r.data?.flags).toBeUndefined();
    expect(r.data?.embeds?.[0]?.fields?.at(-1)?.value).toContain('已清除');
    expect(r.data?.components).toEqual([
      { type: 1, components: [{ type: 2, style: 1, label: '清除', custom_id: 'lv:clr:u1', disabled: true }] },
    ]);
  });

  it('/leve set 沒設定過時提示先 setup', async () => {
    const { deps: d } = deps();
    const r = await dispatch(command('leve', { name: 'set', options: [{ name: 'current', type: 4, value: 10 }] }), d);
    expect(r.data?.content).toContain('/leve setup');
  });

  it('/verminion on 在尚未設定時間時提示', async () => {
    const { shim, deps: d } = deps();
    const r = await dispatch(command('verminion', { name: 'on' }), d);
    expect(r.data?.content).toContain('管理者還沒設定活動時間');
    expect(shim.rows('SELECT event, enabled FROM cycle_subs')).toEqual([{ event: 'verminion', enabled: 1 }]);
  });

  describe('/admin 只有 ADMIN_USER_IDS 裡的使用者可以用', () => {
    const opts = [
      { name: 'event', type: 3, value: 'verminion' },
      { name: 'start', type: 3, value: '2026-12-01 16:00' },
    ];
    const asUser = (id: string, permissions = '32') => ({ member: { user: { id }, permissions } });

    it('沒設定 ADMIN_USER_IDS 時停用', async () => {
      const { deps: d } = deps();
      const r = await dispatch(command('admin', { name: 'show' }, asUser('u1')), d);
      expect(r.data?.content).toContain('尚未啟用');
    });

    it('有「管理伺服器」權限但不在名單內：拒絕', async () => {
      const { shim, deps: d } = deps();
      const r = await dispatch(command('admin', { name: 'anchor', options: opts }, asUser('u2')), {
        ...d,
        adminUserIds: new Set(['u1']),
      });
      expect(r.data?.content).toBe('只有指定的管理者可以使用這個指令。');
      expect(shim.rows("SELECT anchor FROM event_config WHERE event = 'verminion'")).toEqual([{ anchor: null }]);
    });

    it('在名單內：不需要伺服器權限也可以用', async () => {
      const { deps: d } = deps();
      const r = await dispatch(command('admin', { name: 'anchor', options: opts }, asUser('u1', '0')), {
        ...d,
        adminUserIds: new Set(['u1']),
      });
      expect(r.data?.content).toContain('已設定萌寵之王大賽的起算時間：2026-12-01 16:00 (UTC+8)');
      expect(r.data?.content).toContain('下一屆：2026-12-09 16:00 (UTC+8)');
    });

    it('房屋抽籤的管理回覆不顯示屆數，也不提示設定次數', async () => {
      const { deps: base } = deps();
      const d = { ...base, adminUserIds: new Set(['u1']) };
      const r = await dispatch(
        command('admin', { name: 'anchor', options: [{ name: 'event', type: 3, value: 'lottery' }, { name: 'start', type: 3, value: '2026-12-05 00:00' }] }, asUser('u1')),
        d,
      );
      expect(r.data?.content).toContain('本屆 2026-11-26 00:00 (UTC+8) 開始：'); // 現在是 12/3，本屆是 11/26 開始的那一屆
      expect(r.data?.content).not.toMatch(/第 -?\d+ 屆/);
      const show = await dispatch(command('admin', { name: 'show' }, asUser('u1')), d);
      const lottery = show.data?.content?.split('\n\n').find((p) => p.startsWith('**房屋抽籤**')) ?? '';
      expect(lottery).toContain('起算 2026-12-05 00:00 (UTC+8)');
      expect(lottery).not.toContain('第');
      expect(lottery).not.toContain('/admin edition');
    });

    const admin = (sub: string, options: { name: string; type: number; value: string | number }[] = []) =>
      command('admin', { name: sub, options }, asUser('u1'));
    const anchorJst = [
      { name: 'event', type: 3, value: 'verminion' },
      { name: 'start', type: 3, value: '2026-12-07T00:00+09:00' },
    ];

    it('/admin edition：要先設定起算時間；設定後本屆和下一屆都顯示次數', async () => {
      const { shim, deps: base } = deps();
      const d = { ...base, adminUserIds: new Set(['u1']) };
      const edition = [{ name: 'number', type: 4, value: 828 }];

      const r0 = await dispatch(admin('edition', edition), d);
      expect(r0.data?.content).toContain('請先用 `/admin anchor`');

      await dispatch(admin('anchor', anchorJst), d);
      const r1 = await dispatch(admin('edition', edition), d);
      // 現在（12/3）在 11/29 開始的那一屆的領獎期間
      expect(r1.data?.content).toContain('本屆（2026-11-28 23:00 (UTC+8) 開始）是第 828 次萌寵之王大賽');
      expect(r1.data?.content).toContain('下一屆（第 829 次）：2026-12-06 23:00 (UTC+8)');
      expect(shim.rows("SELECT edition_no FROM event_config WHERE event = 'verminion'")).toEqual([{ edition_no: 828 }]);

      // 使用者的 /status 也會顯示次數
      await dispatch(command('verminion', { name: 'on' }), d);
      const st = await dispatch(command('status'), d);
      expect(st.data?.content).toContain('本屆（第 828 次）領取／處理期到 <t:');
    });

    it('/admin timezone：只改變管理回覆的時間顯示', async () => {
      const { shim, deps: base } = deps();
      const d = { ...base, adminUserIds: new Set(['u1']) };

      const bad = await dispatch(admin('timezone', [{ name: 'tz', type: 3, value: 'Mars/Base' }]), d);
      expect(bad.data?.content).toContain('無法辨識的時區');
      expect(shim.rows('SELECT key FROM settings')).toEqual([]);

      const ok = await dispatch(admin('timezone', [{ name: 'tz', type: 3, value: 'asia/tokyo' }]), d);
      expect(ok.data?.content).toContain('`Asia/Tokyo`');

      await dispatch(admin('anchor', anchorJst), d);
      await dispatch(admin('edition', [{ name: 'number', type: 4, value: 828 }]), d);
      const show = await dispatch(admin('show'), d);
      expect(show.data?.content).toContain('**萌寵之王大賽**：起算 2026-12-07 00:00 (UTC+9)，每 8 天一輪');
      expect(show.data?.content).not.toContain('尚未設定次數');
      expect(show.data?.content).toContain('本屆（第 828 次）2026-11-29 00:00 (UTC+9) 開始');
      expect(show.data?.content).toContain('下一屆（第 829 次）：2026-12-07 00:00 (UTC+9)');
      expect(show.data?.content).toContain('管理回覆時區：`Asia/Tokyo`');

      // 使用者的回覆仍然只用 Discord 時間戳記
      await dispatch(command('verminion', { name: 'on' }), d);
      const st = await dispatch(command('status'), d);
      expect(st.data?.content).not.toContain('UTC');
    });

    it('/admin anchor 的 timezone 參數：指定時區解讀 start，不能和 start 自帶的時區同時使用', async () => {
      const { shim, deps: base } = deps();
      const d = { ...base, adminUserIds: new Set(['u1']) };
      const anchorOf = () => shim.rows<{ anchor: number }>("SELECT anchor FROM event_config WHERE event = 'verminion'")[0]?.anchor;
      const ev = { name: 'event', type: 3, value: 'verminion' };

      const r = await dispatch(
        admin('anchor', [ev, { name: 'start', type: 3, value: '2026-12-07 00:00' }, { name: 'timezone', type: 3, value: 'Asia/Tokyo' }]),
        d,
      );
      expect(anchorOf()).toBe(Date.UTC(2026, 11, 6, 15, 0) / 1000);
      expect(r.data?.content).toContain('輸入：2026-12-07 00:00（Asia/Tokyo）');

      const both = await dispatch(
        admin('anchor', [ev, { name: 'start', type: 3, value: '2026-12-08T00:00+09:00' }, { name: 'timezone', type: 3, value: 'UTC' }]),
        d,
      );
      expect(both.data?.content).toContain('請擇一');
      const bad = await dispatch(
        admin('anchor', [ev, { name: 'start', type: 3, value: '2026-12-08 00:00' }, { name: 'timezone', type: 3, value: 'Mars/Base' }]),
        d,
      );
      expect(bad.data?.content).toContain('無法辨識的時區');
      expect(anchorOf()).toBe(Date.UTC(2026, 11, 6, 15, 0) / 1000); // 沒被改掉
    });

    it('時區選項的自動完成', async () => {
      const { deps: d } = deps();
      const r = await dispatch(
        {
          id: 'i',
          type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
          token: 't',
          user: { id: 'u1' },
          data: {
            name: 'admin',
            options: [
              {
                name: 'anchor',
                type: 1,
                options: [
                  { name: 'event', type: 3, value: 'verminion' },
                  { name: 'timezone', type: 3, value: 'tok', focused: true },
                ],
              },
            ],
          },
        },
        d,
      );
      expect(r.type).toBe(ResponseType.AUTOCOMPLETE_RESULT);
      expect(r.data?.choices?.[0]).toEqual({ name: 'Asia/Tokyo (UTC+9)', value: 'Asia/Tokyo' });
    });

    it('解析 ADMIN_USER_IDS', () => {
      expect([...parseAdminIds(' 123456789012345678, 234567890123456789 ,abc,12 ')]).toEqual([
        '123456789012345678',
        '234567890123456789',
      ]);
      expect(parseAdminIds(undefined).size).toBe(0);
    });
  });

  it('/status 顯示訂閱狀態與私訊失敗提示', async () => {
    const { shim, deps: d } = deps();
    await dispatch(command('lottery', { name: 'on' }), d);
    shim.raw.exec(`UPDATE users SET last_dm_error = '50007', last_dm_error_at = ${now - DAY}`);
    const r = await dispatch(command('status'), d);
    expect(r.data?.content).toContain('**理符**：未設定');
    expect(r.data?.content).toContain('**房屋抽籤**：已訂閱');
    expect(r.data?.content).toContain('上次通知沒有送達');
  });

  it('/admin test-dm 回報私訊結果', async () => {
    const { deps: d } = deps();
    d.discord.failDm.set('u1', { ok: false, status: 403, code: 50007, message: 'Cannot send messages to this user' });
    const r = await dispatch(command('admin', { name: 'test-dm' }), { ...d, adminUserIds: new Set(['u1']) });
    expect(r.data?.content).toContain('50007');
  });
});
