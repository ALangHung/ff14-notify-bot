import type { Env } from './env';

/**
 * 每次 Worker 執行可用的外部請求與 D1 查詢額度。
 * Workers Free 方案每次執行最多 50 個外部請求、50 次 D1 查詢，超過會直接失敗，
 * 所以發送前先檢查額度，不夠就留到下一分鐘。
 */
export class Budget {
  fetches = 0;
  queries = 0;

  constructor(
    readonly maxFetches: number,
    readonly maxQueries: number,
  ) {}

  static fromEnv(env: Pick<Env, 'MAX_SUBREQUESTS' | 'MAX_D1_QUERIES'>): Budget {
    return new Budget(toInt(env.MAX_SUBREQUESTS, 45), toInt(env.MAX_D1_QUERIES, 45));
  }

  canFetch(n = 1): boolean {
    return this.fetches + n <= this.maxFetches;
  }

  canQuery(n = 1): boolean {
    return this.queries + n <= this.maxQueries;
  }

  useFetch(n = 1): void {
    this.fetches += n;
  }

  useQuery(n = 1): void {
    this.queries += n;
  }
}

export function toInt(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
