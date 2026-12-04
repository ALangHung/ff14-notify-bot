import { DiscordRest } from '../discord/rest';
import { InteractionType, ResponseType, type Interaction, type InteractionResponse } from '../discord/types';
import { verifyDiscordRequest } from '../discord/verify';
import { WebhookReporter } from '../discord/webhook';
import type { Env } from '../env';
import { nowSec } from '../time';
import { handleAutocomplete, handleCommand } from './commands';
import { handleComponent } from './components';
import { ephemeral, parseAdminIds, type Deps } from './deps';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export async function dispatch(i: Interaction, deps: Deps): Promise<InteractionResponse> {
  switch (i.type) {
    case InteractionType.PING:
      return { type: ResponseType.PONG };
    case InteractionType.APPLICATION_COMMAND:
      return handleCommand(i, deps);
    case InteractionType.MESSAGE_COMPONENT:
      return handleComponent(i, deps);
    case InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE:
      return handleAutocomplete(i, deps);
    default:
      return ephemeral('不支援的互動類型。');
  }
}

/** Discord Interactions Endpoint：驗證簽章後分派到指令或按鈕處理 */
export async function handleInteractionRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await request.text();
  const valid = await verifyDiscordRequest(
    env.DISCORD_PUBLIC_KEY,
    request.headers.get('X-Signature-Ed25519'),
    request.headers.get('X-Signature-Timestamp'),
    body,
  );
  if (!valid) return new Response('invalid request signature', { status: 401 });

  let interaction: Interaction;
  try {
    interaction = JSON.parse(body) as Interaction;
  } catch {
    return new Response('bad request', { status: 400 });
  }

  const reporter = new WebhookReporter(env.ERROR_WEBHOOK_URL);
  const deps: Deps = {
    db: env.DB,
    discord: new DiscordRest(env.DISCORD_TOKEN),
    reporter,
    now: nowSec(),
    adminUserIds: parseAdminIds(env.ADMIN_USER_IDS),
  };
  try {
    return json(await dispatch(interaction, deps));
  } catch (e) {
    ctx.waitUntil(
      reporter.report('互動處理失敗', {
        類型: interaction.type,
        指令或按鈕: interaction.data?.name ?? interaction.data?.custom_id,
        使用者: interaction.member?.user.id ?? interaction.user?.id,
        錯誤: e instanceof Error ? (e.stack ?? e.message) : String(e),
      }),
    );
    return json(ephemeral('處理時發生錯誤，已通知管理者，請稍後再試。'));
  }
}
