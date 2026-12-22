/**
 * MinIntervalLimiter — spaces calls that share a key by at least
 * `minIntervalMs`, in arrival order. Keys are independent, so two accounts
 * never slow each other down.
 *
 * Callers queue behind the previous one instead of all sleeping from the same
 * timestamp: concurrent calls leave one by one, not as a burst. An aborted
 * caller rejects at once and gives its turn up without consuming an interval.
 */

import { abortableDelay, abortSignalReason, throwIfAborted } from "./abort";

type Lane = { tail: Promise<void>; lastCallMs: number };

export class MinIntervalLimiter {
  private readonly lanes = new Map<string, Lane>();

  constructor(private readonly minIntervalMs: number) {}

  async acquire(key: string, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    const lane = this.laneFor(key);
    const turn = lane.tail.then(async () => {
      throwIfAborted(signal);
      const waitMs = this.remainingMs(lane);
      if (waitMs > 0) await abortableDelay(waitMs, signal);
      lane.lastCallMs = Date.now();
    });
    lane.tail = turn.catch((): void => undefined);
    await rejectOnAbort(turn, signal);
  }

  private laneFor(key: string): Lane {
    let lane = this.lanes.get(key);
    if (!lane) {
      lane = { tail: Promise.resolve(), lastCallMs: -Infinity };
      this.lanes.set(key, lane);
    }
    return lane;
  }

  /** Never above one interval, even if the wall clock was moved backwards. */
  private remainingMs(lane: Lane): number {
    const elapsedMs = Date.now() - lane.lastCallMs;
    return Math.min(this.minIntervalMs, this.minIntervalMs - elapsedMs);
  }
}

function rejectOnAbort(
  turn: Promise<void>,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (!signal) return turn;
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(abortSignalReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    turn
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}
