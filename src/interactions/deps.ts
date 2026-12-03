import type { DiscordApi } from '../discord/rest';
import type { InteractionResponse, MessageBody } from '../discord/types';
import { MessageFlags, ResponseType } from '../discord/types';
import type { ErrorReporter } from '../discord/webhook';

export interface Deps {
  db: D1Database;
  discord: DiscordApi;
  reporter: ErrorReporter;
  now: number;
  /** 可以使用 /admin 的使用者；空集合代表管理指令停用 */
  adminUserIds?: ReadonlySet<string>;
}

/** 解析 ADMIN_USER_IDS：逗號或空白分隔，只接受 Discord 使用者 ID 格式（17～20 位數字） */
export function parseAdminIds(value: string | undefined): Set<string> {
  return new Set(
    (value ?? '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d{17,20}$/.test(s)),
  );
}

/** 只有使用者自己看得到的回覆 */
export function ephemeral(content: string, extra: Omit<MessageBody, 'content'> = {}): InteractionResponse {
  return {
    type: ResponseType.CHANNEL_MESSAGE,
    data: {
      ...(content !== '' && { content }),
      allowed_mentions: { parse: [] },
      ...extra,
      // 和面板的 IS_COMPONENTS_V2 等旗標合併，而不是被覆蓋
      flags: MessageFlags.EPHEMERAL | (extra.flags ?? 0),
    },
  };
}
