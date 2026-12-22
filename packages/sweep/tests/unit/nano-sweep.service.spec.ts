import { describe, expect, it, vi } from "vitest";
import { typedSpy } from "@interview/test-kit";
import type { AuditCandidate, DomainAuditProvider } from "../../src/ports";
import {
  NanoSweepService,
  type SweepCompleteCallback,
  type SweepSuggestionWritePort,
} from "../../src/services/nano-sweep.service";

const candidate: AuditCandidate = {
  domainFields: { title: "Missing mass", severity: "warning" },
  resolutionPayload: '{"actions":[]}',
};

function makeService(runAudit: DomainAuditProvider["runAudit"]) {
  const insertGeneric = typedSpy<SweepSuggestionWritePort["insertGeneric"]>();
  insertGeneric.mockResolvedValue("1");
  const service = new NanoSweepService({
    audit: { runAudit },
    sweepRepo: { insertGeneric },
    domain: "example",
  });
  return { service, insertGeneric };
}

describe("NanoSweepService", () => {
  it("stores every candidate under the configured domain and counts them", async () => {
    const { service, insertGeneric } = makeService(async () => [
      candidate,
      candidate,
    ]);

    const result = await service.sweep(5, "nullScan");

    expect(result.suggestionsStored).toBe(2);
    expect(insertGeneric).toHaveBeenCalledTimes(2);
    expect(insertGeneric).toHaveBeenCalledWith({
      domain: "example",
      domainFields: candidate.domainFields,
      resolutionPayload: candidate.resolutionPayload,
    });
  });

  it("reports usage as null, not zero, when the provider does not measure it", async () => {
    const { service } = makeService(async () => [candidate]);

    const result = await service.sweep();

    expect(result).toMatchObject({
      totalCalls: null,
      successCalls: null,
      estimatedCost: null,
      suggestionsStored: 1,
    });
  });

  it("passes the usage reported by the provider to the result and the callbacks", async () => {
    const { service } = makeService(async (ctx) => {
      ctx.reportUsage?.({ totalCalls: 4, successCalls: 3, estimatedCost: 0.02 });
      return [];
    });
    const onComplete = vi.fn<SweepCompleteCallback>().mockResolvedValue();
    service.onComplete(onComplete);

    const result = await service.sweep();

    expect(result).toMatchObject({
      totalCalls: 4,
      successCalls: 3,
      estimatedCost: 0.02,
    });
    expect(onComplete).toHaveBeenCalledWith(result);
  });

  it("does not carry the usage of one sweep over to the next", async () => {
    const runAudit = typedSpy<DomainAuditProvider["runAudit"]>();
    runAudit
      .mockImplementationOnce(async (ctx) => {
        ctx.reportUsage?.({ totalCalls: 4, successCalls: 4, estimatedCost: 1 });
        return [];
      })
      .mockResolvedValueOnce([]);
    const { service } = makeService(runAudit);

    await service.sweep();
    const second = await service.sweep();

    expect(second.totalCalls).toBeNull();
    expect(second.estimatedCost).toBeNull();
  });
});
