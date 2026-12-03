import type { Budget } from '../budget';
import { formatTw, nowSec } from '../time';

/** 錯誤回報：送到排查用的 Discord Webhook，不在一般頻道發訊息 */
export interface ErrorReporter {
  report(title: string, fields: Record<string, string | number | null | undefined>): Promise<void>;
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class WebhookReporter implements ErrorReporter {
  constructor(
    private readonly url: string | undefined,
    private readonly budget?: Budget,
  ) {}

  async report(title: string, fields: Record<string, string | number | null | undefined>): Promise<void> {
    const lines = Object.entries(fields).map(([k, v]) => `${k}: ${v ?? '-'}`);
    console.error(`[${title}] ${lines.join(' | ')}`);
    if (!this.url) return;
    if (this.budget && !this.budget.canFetch()) {
      console.error('Webhook 未送出：這次執行的外部請求額度已用完');
      return;
    }
    this.budget?.useFetch();
    const body = {
      username: 'ff14-notify-bot',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: truncate(title, 250),
          color: 0xdc2626,
          fields: [
            { name: '時間', value: formatTw(nowSec()), inline: false },
            ...Object.entries(fields).map(([name, value]) => ({
              name: truncate(name, 250),
              value: truncate(String(value ?? '-'), 1000) || '-',
              inline: false,
            })),
          ].slice(0, 25),
        },
      ],
    };
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) console.error(`Webhook 回應 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    } catch (e) {
      console.error(`Webhook 送出失敗: ${String(e)}`);
    }
  }
}
