import { Pool, type PoolClient, type PoolConfig } from 'pg';

type PoolConfigWithConnectionHook = PoolConfig & {
  onConnect: (client: PoolClient) => Promise<void>;
};

export function createDatabasePool(config: PoolConfig): Pool {
  const configWithSearchPath: PoolConfigWithConnectionHook = {
    ...config,
    onConnect: async (client) => {
      await client.query('SET search_path TO public');
    },
  };

  const pool = new Pool(configWithSearchPath);
  let saturationStartedAt: number | null = null;
  let lastSaturationLogAt = 0;
  let peakWaitingCount = 0;
  let peakTotalCount = 0;
  let peakIdleCount = 0;
  const saturationMonitor = setInterval(() => {
    const now = Date.now();
    const waitingCount = pool.waitingCount;
    if (waitingCount === 0) {
      if (saturationStartedAt === null) return;
      process.stderr.write(`${JSON.stringify({ event: 'database_pool_saturation_ended', durationMs: now - saturationStartedAt, peakTotalCount, peakIdleCount, peakWaitingCount, max: pool.options.max })}\n`);
      saturationStartedAt = null;
      peakWaitingCount = 0;
      peakTotalCount = 0;
      peakIdleCount = 0;
      lastSaturationLogAt = 0;
      return;
    }

    saturationStartedAt ??= now;
    peakWaitingCount = Math.max(peakWaitingCount, waitingCount);
    peakTotalCount = Math.max(peakTotalCount, pool.totalCount);
    peakIdleCount = Math.max(peakIdleCount, pool.idleCount);
    if (lastSaturationLogAt && now - lastSaturationLogAt < 5_000) return;
    process.stderr.write(`${JSON.stringify({ event: 'database_pool_saturated', durationMs: now - saturationStartedAt, totalCount: pool.totalCount, idleCount: pool.idleCount, waitingCount, peakWaitingCount, max: pool.options.max })}\n`);
    lastSaturationLogAt = now;
  }, 1_000);
  saturationMonitor.unref();
  return pool;
}
