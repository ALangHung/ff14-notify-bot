export interface Env {
  DB: D1Database;
  DISCORD_APP_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_TOKEN: string;
  ERROR_WEBHOOK_URL?: string;
  /** 可以使用 /admin 的 Discord 使用者 ID，以逗號分隔；未設定時管理指令停用 */
  ADMIN_USER_IDS?: string;
  MAX_SUBREQUESTS?: string;
  MAX_D1_QUERIES?: string;
  SEND_BATCH_LIMIT?: string;
}
