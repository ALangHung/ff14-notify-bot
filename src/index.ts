import { runCron } from './cron/run';
import type { Env } from './env';
import { handleInteractionRequest } from './interactions/handler';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && (url.pathname === '/interactions' || url.pathname === '/')) {
      return handleInteractionRequest(request, env, ctx);
    }
    if (request.method === 'GET' && url.pathname === '/') {
      return new Response('ff14-notify-bot is running', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return new Response('not found', { status: 404 });
  },

  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await runCron(env, Math.floor(controller.scheduledTime / 1000));
  },
} satisfies ExportedHandler<Env>;
