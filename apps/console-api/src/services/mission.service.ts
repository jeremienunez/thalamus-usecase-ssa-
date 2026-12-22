// apps/console-api/src/services/mission.service.ts
import type { GenericSuggestionRow } from "@interview/sweep";
import { parseSsaFindingPayload } from "../agent/ssa/sweep";
import type { FastifyBaseLogger } from "fastify";
import type { MissionState, MissionTask } from "../types";
import { toMissionStateView } from "../transformers/mission.transformer";
import type { SweepTaskPlanner, SweepListRow } from "./sweep-task-planner.service";
import type { MissionTaskWorker } from "./mission-worker.service";

const MAX_SATS_PER_SUGGESTION = 5;
const TICK_INTERVAL_MS = 1500;

export interface SweepListProvider {
  list(opts: {
    reviewed: boolean;
    limit: number;
  }): Promise<{ rows: GenericSuggestionRow[] }>;
}

/**
 * Thin orchestrator: owns the `MissionState` + timer, delegates planning
 * to `SweepTaskPlanner` and per-task execution to `MissionTaskWorker`.
 * Keeps only cursor advance, counter bookkeeping, and public state view.
 *
 * Each run owns its own `MissionState`: a tick only ever writes to the state
 * it was scheduled for, so a task that outlives `stop()` cannot touch the
 * counters of the next run.
 */
export class MissionService {
  private state: MissionState = {
    running: false,
    startedAt: null,
    tasks: [],
    completedCount: 0,
    filledCount: 0,
    unobtainableCount: 0,
    errorCount: 0,
    cursor: 0,
    timer: null,
  };
  /** Bumped by every start and stop; planning that ends stale is dropped. */
  private generation = 0;
  private planning = false;
  /** Shared by all runs, so two runs never execute tasks side by side. */
  private taskInFlight = false;

  constructor(
    private readonly planner: SweepTaskPlanner,
    private readonly worker: MissionTaskWorker,
    private readonly sweepRepo: SweepListProvider,
    private readonly logger: FastifyBaseLogger,
  ) {}

  publicState() {
    return toMissionStateView(this.state);
  }

  async start(opts: {
    maxSatsPerSuggestion?: number;
  }): Promise<{
    ok: true;
    alreadyRunning?: boolean;
    state: ReturnType<MissionService["publicState"]>;
  }> {
    if (this.state.running || this.planning)
      return { ok: true, alreadyRunning: true, state: this.publicState() };
    const generation = ++this.generation;
    this.planning = true;
    let tasks: MissionTask[];
    try {
      // Controller-side MissionStartBodySchema already clamps to [1, 20]. We
      // still allow `undefined` for programmatic callers without a schema.
      tasks = await this.planTasks(
        opts.maxSatsPerSuggestion ?? MAX_SATS_PER_SUGGESTION,
      );
    } finally {
      if (generation === this.generation) this.planning = false;
    }
    if (generation !== this.generation)
      return { ok: true, state: this.publicState() };

    const state: MissionState = {
      running: true,
      startedAt: new Date().toISOString(),
      tasks,
      completedCount: 0,
      filledCount: 0,
      unobtainableCount: 0,
      errorCount: 0,
      cursor: 0,
      timer: null,
    };
    state.timer = setInterval(() => {
      void this.tick(state);
    }, TICK_INTERVAL_MS);
    this.state = state;
    void this.tick(state);
    return { ok: true, state: this.publicState() };
  }

  stop(): { ok: true; state: ReturnType<MissionService["publicState"]> } {
    this.generation++;
    this.planning = false;
    this.finish(this.state);
    return { ok: true, state: this.publicState() };
  }

  private async planTasks(cap: number): Promise<MissionTask[]> {
    const listing = await this.sweepRepo.list({ reviewed: false, limit: 300 });
    return this.planner.buildTasks(
      listing.rows
        .map(toSweepListRow)
        .filter((row): row is SweepListRow => row !== null),
      cap,
    );
  }

  private finish(state: MissionState): void {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    state.running = false;
  }

  private async tick(state: MissionState): Promise<void> {
    if (this.taskInFlight || !state.running) return;
    if (state.cursor >= state.tasks.length) {
      this.finish(state);
      return;
    }
    this.taskInFlight = true;
    const task: MissionTask = state.tasks[state.cursor]!;
    state.cursor++;
    try {
      await this.worker.runTask(task);
      state.completedCount++;
      if (task.status === "filled") state.filledCount++;
      else if (task.status === "unobtainable") state.unobtainableCount++;
      else if (task.status === "error") state.errorCount++;
    } catch (err) {
      state.errorCount++;
      this.logger.error(
        { err, suggestionId: task.suggestionId, satelliteId: task.satelliteId },
        "mission tick: runTask failed",
      );
    } finally {
      this.taskInFlight = false;
      if (state.cursor >= state.tasks.length) this.finish(state);
    }
  }
}

function toSweepListRow(row: GenericSuggestionRow): SweepListRow | null {
  try {
    const finding = parseSsaFindingPayload(row.domainFields);
    return {
      id: row.id,
      operatorCountryName: finding.operatorCountryName,
      resolutionPayload: row.resolutionPayload,
    };
  } catch {
    return null;
  }
}
