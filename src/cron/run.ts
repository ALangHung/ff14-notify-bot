import { Budget, toInt } from '../budget';
import { loadEventConfigs } from '../db/repo';
import { DiscordRest, type DiscordApi } from '../discord/rest';
import { WebhookReporter, type ErrorReporter } from '../discord/webhook';
import type { Env } from '../env';
import { DAY } from '../time';
import { plan } from './planner';
import { sendPending, type SendSummary } from './sender';

export interface CronOverrides {
  discord?: DiscordApi;
  reporter?: ErrorReporter;
  budget?: Budget;
}

/** Cron Trigger 的進入點：規劃 → （每天一次）清理 → 發送 */
export async function runCron(env: Env, now: number, overrides: CronOverrides = {}): Promise<SendSummary | null> {
  const budget = overrides.budget ?? Budget.fromEnv(env);
  const reporter = overrides.reporter ?? new WebhookReporter(env.ERROR_WEBHOOK_URL, budget);
  const discord = overrides.discord ?? new DiscordRest(env.DISCORD_TOKEN);
  try {
    budget.useQuery();
    const configs = await loadEventConfigs(env.DB);
    await plan(env.DB, configs, now, budget);

    // UTC 00:00 那一分鐘清理舊資料
    if (now % DAY < 60) {
      budget.useQuery(2);
      await env.DB.batch([
        env.DB
          .prepare(`DELETE FROM outbox WHERE status IN ('sent', 'cancelled', 'expired') AND created_at < ?1`)
          .bind(now - 30 * DAY),
        env.DB.prepare('DELETE FROM cycle_status WHERE updated_at < ?1').bind(now - 60 * DAY),
      ]);
    }

    return await sendPending({
      db: env.DB,
      discord,
      reporter,
      budget,
      configs,
      now,
      batchLimit: toInt(env.SEND_BATCH_LIMIT, 20),
    });
  } catch (e) {
    await reporter.report('Cron 執行失敗', { 錯誤: e instanceof Error ? (e.stack ?? e.message) : String(e) });
    return null;
  }
}
