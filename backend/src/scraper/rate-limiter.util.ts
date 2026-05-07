export function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];
  private lane: Promise<void> = Promise.resolve();
  private nextAllowedAt = 0;

  constructor(
    private readonly maxCalls: number,
    private readonly windowMs: number,
    private readonly minIntervalMs = 0,
  ) {}

  async acquire(): Promise<void> {
    const prev = this.lane;
    let release: (() => void) | undefined;
    this.lane = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      await this.acquireInternal();
    } finally {
      release?.();
    }
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    return task();
  }

  private async acquireInternal(): Promise<void> {
    while (true) {
      const now = Date.now();
      this.prune(now);

      const waitForRateWindow =
        this.timestamps.length >= this.maxCalls
          ? Math.max(0, this.timestamps[0] + this.windowMs - now)
          : 0;
      const waitForMinInterval = Math.max(0, this.nextAllowedAt - now);
      const waitMs = Math.max(waitForRateWindow, waitForMinInterval);

      if (waitMs <= 0) {
        const stampedAt = Date.now();
        this.timestamps.push(stampedAt);
        this.nextAllowedAt = stampedAt + this.minIntervalMs;
        return;
      }

      await sleep(waitMs);
    }
  }

  private prune(now: number): void {
    while (
      this.timestamps.length > 0 &&
      now - this.timestamps[0] >= this.windowMs
    ) {
      this.timestamps.shift();
    }
  }
}

export async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return [];
  const limit = clampInt(concurrency, 1, 1, Math.max(1, items.length));
  const out = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        out[index] = await worker(items[index], index);
      }
    }),
  );

  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
