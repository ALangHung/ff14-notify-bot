/**
 * 註冊斜線指令。用法：
 *   npm run register            # 讀取 .dev.vars 的 DISCORD_APP_ID、DISCORD_TOKEN
 *
 * 設定 DISCORD_GUILD_ID 時只註冊到該伺服器（立即生效，適合開發測試）；
 * 沒設定時註冊為全域指令（可能要等一段時間才會出現）。
 */
import { COMMANDS } from '../src/interactions/definitions';

const appId = process.env.DISCORD_APP_ID;
const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!appId || !token) {
  console.error('缺少 DISCORD_APP_ID 或 DISCORD_TOKEN（請寫在 .dev.vars）');
  process.exit(1);
}

const path = guildId ? `/applications/${appId}/guilds/${guildId}/commands` : `/applications/${appId}/commands`;
const res = await fetch(`https://discord.com/api/v10${path}`, {
  method: 'PUT',
  headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(COMMANDS),
});

if (!res.ok) {
  console.error(`註冊失敗：HTTP ${res.status}`);
  console.error(await res.text());
  process.exit(1);
}
const data = (await res.json()) as { name: string }[];
console.log(`已註冊 ${data.length} 個指令${guildId ? `到伺服器 ${guildId}` : '（全域）'}：${data.map((c) => c.name).join(', ')}`);
