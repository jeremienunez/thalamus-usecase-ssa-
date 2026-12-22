/**
 * Nano Sweep Service — domain-agnostic façade.
 *
 * Preserves the public `sweep(limit, mode)` signature callers depend on
 * (CycleRunnerService, sweep.worker), delegates candidate generation to an
 * injected DomainAuditProvider, persists via an injected suggestion writer,
 * and fires completion callbacks. Zero domain knowledge.
 */

import { randomUUID } from "node:crypto";
import { createLogger } from "@interview/shared/observability";
import type {
  AuditUsage,
  DomainAuditProvider,
  GenericInsertSuggestion,
} from "../ports";

const logger = createLogger("nano-sweep");

/**
 * Reported by NanoSweepService.sweep for completion callbacks + the admin
 * reporter. `suggestionsStored` and `wallTimeMs` are measured here; the usage
 * fields come from the audit provider and are `null` when it does not report
 * them, so a dashboard never reads "unknown" as zero.
 */
export interface SweepResult extends AuditUsage {
  suggestionsStored: number;
  wallTimeMs: number;
}

export type SweepCompleteCallback = (result: SweepResult) => Promise<void>;

const UNKNOWN_USAGE: AuditUsage = {
  totalCalls: null,
  successCalls: null,
  estimatedCost: null,
};

// ─── NanoSweepService façade ─────────────────────────────────────────

export interface NanoSweepDeps {
  audit: DomainAuditProvider;
  sweepRepo: SweepSuggestionWritePort;
  /** Domain discriminator forwarded to the suggestion writer. */
  domain: string;
}

export interface SweepSuggestionWritePort {
  insertGeneric(input: GenericInsertSuggestion): Promise<string>;
}

export class NanoSweepService {
  private onCompleteCallbacks: SweepCompleteCallback[] = [];

  constructor(private readonly deps: NanoSweepDeps) {}

  onComplete(cb: SweepCompleteCallback): void {
    this.onCompleteCallbacks.push(cb);
  }

  /**
   * Façade preserved for CycleRunnerService + AdminSweepController +
   * sweep.worker. Runs one audit wave via DomainAuditProvider and
   * persists each candidate through the suggestion writer port.
   *
   * @param limit forwarded as AuditCycleContext.limit (0 = let the provider
   *              decide; preserves the pre-refactor optional-param behavior)
   * @param mode passed through to the provider ("dataQuality" | "nullScan" |
   *             "briefing"; other domains can mint their own strings).
   */
  async sweep(
    limit = 0,
    mode = "dataQuality",
    target?: {
      entityType?: string;
      entityIds?: string[];
      columnHints?: string[];
      reasonCodes?: string[];
      parentCycleId?: string;
    },
  ): Promise<SweepResult> {
    const cycleId = randomUUID();
    const start = Date.now();
    let usage = UNKNOWN_USAGE;
    const candidates = await this.deps.audit.runAudit({
      cycleId,
      mode,
      limit,
      target,
      reportUsage: (reported) => {
        usage = reported;
      },
    });

    let stored = 0;
    for (const c of candidates) {
      await this.deps.sweepRepo.insertGeneric({
        domain: this.deps.domain,
        domainFields: c.domainFields,
        resolutionPayload: c.resolutionPayload,
      });
      stored++;
    }

    const result: SweepResult = {
      ...usage,
      suggestionsStored: stored,
      wallTimeMs: Date.now() - start,
    };

    for (const cb of this.onCompleteCallbacks) {
      try {
        await cb(result);
      } catch (err) {
        logger.error({ err }, "sweep onComplete callback failed");
      }
    }

    logger.info(
      { cycleId, mode, stored, ms: result.wallTimeMs, ...usage },
      "nano sweep complete",
    );

    return result;
  }
}
