import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MinIntervalLimiter } from "../src/transports/min-interval-limiter";

const INTERVAL_MS = 2000;

function trackedAcquire(
  limiter: MinIntervalLimiter,
  key: string,
  log: Array<{ key: string; atMs: number }>,
  signal?: AbortSignal,
): Promise<void> {
  return limiter.acquire(key, signal).then(() => {
    log.push({ key, atMs: Date.now() });
  });
}

describe("MinIntervalLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("spaces concurrent callers of one key instead of releasing them together", async () => {
    const limiter = new MinIntervalLimiter(INTERVAL_MS);
    const log: Array<{ key: string; atMs: number }> = [];

    const all = Promise.all(
      [1, 2, 3].map(() => trackedAcquire(limiter, "account-a", log)),
    );
    await vi.advanceTimersByTimeAsync(3 * INTERVAL_MS);
    await all;

    expect(log.map((entry) => entry.atMs)).toEqual([0, 2000, 4000]);
  });

  it("does not make one key wait for another", async () => {
    const limiter = new MinIntervalLimiter(INTERVAL_MS);
    const log: Array<{ key: string; atMs: number }> = [];

    await trackedAcquire(limiter, "account-a", log);
    await trackedAcquire(limiter, "account-b", log);

    expect(log).toEqual([
      { key: "account-a", atMs: 0 },
      { key: "account-b", atMs: 0 },
    ]);
  });

  it("rejects a queued caller as soon as it aborts and hands its turn to the next one", async () => {
    const limiter = new MinIntervalLimiter(INTERVAL_MS);
    const log: Array<{ key: string; atMs: number }> = [];
    const controller = new AbortController();
    await limiter.acquire("account-a");

    const second = trackedAcquire(limiter, "account-a", log);
    const aborted = limiter
      .acquire("account-a", controller.signal)
      .catch((err: Error) => ({ message: err.message, atMs: Date.now() }));
    const fourth = trackedAcquire(limiter, "account-a", log);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(new Error("cycle cancelled"));
    const rejection = await aborted;
    await vi.advanceTimersByTimeAsync(2 * INTERVAL_MS);
    await Promise.all([second, fourth]);

    expect(rejection).toEqual({ message: "cycle cancelled", atMs: 500 });
    expect(log.map((entry) => entry.atMs)).toEqual([2000, 4000]);
  });

  it("waits one interval at most when the wall clock moves backwards", async () => {
    vi.setSystemTime(1_000_000);
    const limiter = new MinIntervalLimiter(INTERVAL_MS);
    await limiter.acquire("account-a");
    vi.setSystemTime(0);

    const next = limiter.acquire("account-a").then(() => Date.now());
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(await next).toBe(INTERVAL_MS);
  });
});
