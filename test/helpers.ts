/**
 * 測試輔助：用 Node 內建的 node:sqlite 模擬 D1（同樣是 SQLite），
 * 以及假的 Discord API 與錯誤回報。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Budget } from '../src/budget';
import type { ApiResult, DiscordApi } from '../src/discord/rest';
import type { Button, Container, MessageBody, TextDisplay, TopComponent } from '../src/discord/types';
import type { ErrorReporter } from '../src/discord/webhook';
import type { Env } from '../src/env';

type Param = string | number | null;

class ShimStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly params: Param[] = [],
  ) {}

  bind(...params: Param[]): ShimStatement {
    return new ShimStatement(this.db, this.sql, params);
  }

  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[], success: true, meta: {} };
  }

  async first<T>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (col ? row[col] : row) as T;
  }

  async run() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  execSync() {
    if (/^\s*SELECT/i.test(this.sql)) return { results: this.db.prepare(this.sql).all(...this.params), success: true, meta: {} };
    const r = this.db.prepare(this.sql).run(...this.params);
    return { success: true, results: [], meta: { changes: Number(r.changes) } };
  }
}

export class ShimD1 {
  readonly raw = new DatabaseSync(':memory:');

  prepare(sql: string): ShimStatement {
    return new ShimStatement(this.raw, sql);
  }

  async batch(stmts: ShimStatement[]) {
    this.raw.exec('BEGIN');
    try {
      const out = stmts.map((s) => s.execSync());
      this.raw.exec('COMMIT');
      return out;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }

  async exec(sql: string) {
    this.raw.exec(sql);
    return { count: 0, duration: 0 };
  }

  /** 測試用：直接查詢 */
  rows<T>(sql: string, ...params: Param[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
}

export function createDb(): { shim: ShimD1; db: D1Database } {
  const shim = new ShimD1();
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    shim.raw.exec(readFileSync(new URL(f, dir), 'utf8'));
  }
  return { shim, db: shim as unknown as D1Database };
}

export function makeEnv(db: D1Database, extra: Partial<Env> = {}): Env {
  return {
    DB: db,
    DISCORD_APP_ID: 'app',
    DISCORD_PUBLIC_KEY: '00',
    DISCORD_TOKEN: 'token',
    ...extra,
  };
}

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export class FakeDiscord implements DiscordApi {
  sent: { channelId: string; userId: string; body: MessageBody }[] = [];
  dmCreated: string[] = [];
  /** userId → 下一次（或每一次）要回的錯誤 */
  failDm = new Map<string, Failure>();
  failSendOnce = new Map<string, Failure>();
  private channelOwner = new Map<string, string>();

  async createDm(userId: string): Promise<ApiResult<{ id: string }>> {
    const f = this.failDm.get(userId);
    if (f) return f;
    this.dmCreated.push(userId);
    const id = `dm-${userId}`;
    this.channelOwner.set(id, userId);
    return { ok: true, data: { id } };
  }

  async sendMessage(channelId: string, body: MessageBody): Promise<ApiResult<{ id: string }>> {
    const userId = this.channelOwner.get(channelId) ?? channelId.replace(/^dm-/, '');
    const f = this.failSendOnce.get(userId);
    if (f) {
      this.failSendOnce.delete(userId);
      return f;
    }
    this.sent.push({ channelId, userId, body });
    return { ok: true, data: { id: `msg-${this.sent.length}` } };
  }

  titlesFor(userId: string): string[] {
    return this.sent.filter((s) => s.userId === userId).map((s) => panelTitle(s.body));
  }
}

/** 面板標題：新版取 Container 第一段文字的 `### 標題`，舊版取 embed 標題 */
export function panelTitle(body: { embeds?: { title?: string }[]; components?: TopComponent[] } | undefined): string {
  const c = body?.components?.find((x): x is Container => x.type === 17);
  const text = c?.components.find((x): x is TextDisplay => x.type === 10)?.content;
  if (text) return text.split('\n')[0]!.replace(/^###\s*/, '');
  return body?.embeds?.[0]?.title ?? '';
}

/** 面板裡的所有按鈕（Container 內或頂層） */
export function panelButtons(body: { components?: TopComponent[] } | undefined): Button[] {
  return (body?.components ?? []).flatMap((c) =>
    c.type === 1 ? c.components : c.type === 17 ? c.components.flatMap((x) => (x.type === 1 ? x.components : [])) : [],
  );
}

/** 面板裡的所有文字（Container 內的 Text Display） */
export function panelTexts(body: { components?: TopComponent[] } | undefined): string[] {
  return (body?.components ?? []).flatMap((c) =>
    c.type === 10 ? [c.content] : c.type === 17 ? c.components.flatMap((x) => (x.type === 10 ? [x.content] : [])) : [],
  );
}

export class FakeReporter implements ErrorReporter {
  reports: { title: string; fields: Record<string, unknown> }[] = [];
  async report(title: string, fields: Record<string, string | number | null | undefined>) {
    this.reports.push({ title, fields });
  }
}

export function bigBudget(): Budget {
  return new Budget(1000, 1000);
}

export const DAY = 86400;
