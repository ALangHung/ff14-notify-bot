import type { MessageBody } from './types';

const API = 'https://discord.com/api/v10';

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code?: number; message: string; retryAfter?: number };

/** 抽象成介面，測試時可以換成假的實作 */
export interface DiscordApi {
  createDm(userId: string): Promise<ApiResult<{ id: string }>>;
  sendMessage(channelId: string, body: MessageBody): Promise<ApiResult<{ id: string }>>;
}

/** 每次呼叫都是一個外部請求；額度由呼叫端（發送流程）計算 */
export class DiscordRest implements DiscordApi {
  constructor(private readonly token: string) {}

  createDm(userId: string): Promise<ApiResult<{ id: string }>> {
    return this.request('POST', '/users/@me/channels', { recipient_id: userId });
  }

  sendMessage(channelId: string, body: MessageBody): Promise<ApiResult<{ id: string }>> {
    return this.request('POST', `/channels/${channelId}/messages`, body);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    let res: Response;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bot ${this.token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'DiscordBot (https://github.com/ff14-notify-bot, 0.1.0)',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      return { ok: false, status: 0, message: `network error: ${String(e)}` };
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // 非 JSON 回應（例如 Cloudflare 的 HTML 錯誤頁）
    }
    if (res.ok) return { ok: true, data: json as T };
    const err = (json ?? {}) as { code?: number; message?: string; retry_after?: number };
    const headerRetry = Number(res.headers.get('Retry-After'));
    const result: ApiResult<T> = {
      ok: false,
      status: res.status,
      message: err.message ?? text.slice(0, 300),
    };
    if (err.code !== undefined) result.code = err.code;
    const retryAfter = err.retry_after ?? (Number.isFinite(headerRetry) ? headerRetry : undefined);
    if (retryAfter !== undefined) result.retryAfter = retryAfter;
    return result;
  }
}

/** Discord 錯誤碼 */
export const DiscordError = {
  UNKNOWN_CHANNEL: 10003,
  CANNOT_DM_USER: 50007,
} as const;
