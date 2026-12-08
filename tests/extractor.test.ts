import { afterEach, describe, expect, it, vi } from "vitest";
import { CircuitBreaker } from "../server/src/triage/circuitBreaker.js";
import { extract } from "../server/src/agents/extractor.js";
import { geminiExtractorSchema } from "../server/src/triage/geminiSchema.js";
import type {
  LlmClient,
  LlmGenerateJsonArgs,
  LlmGenerateJsonResult
} from "../server/src/triage/llm.js";
import { ExtractedReportSchema } from "../server/src/triage/schema.js";

describe("geminiExtractorSchema", () => {
  it("has the exact same property names as ExtractedReportSchema", () => {
    const schemaProps = Object.keys(
      geminiExtractorSchema.properties.reports.items.properties
    ).sort();
    const requiredProps = [...geminiExtractorSchema.properties.reports.items.required].sort();
    const zodProps = Object.keys(ExtractedReportSchema.shape).sort();

    expect(schemaProps).toEqual(zodProps);
    expect(requiredProps).toEqual(zodProps);
  });
});

describe("extract batching, concurrency, circuit breaker, and safe logging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("passes geminiExtractorSchema to llm.generateJson", async () => {
    const generateJson = vi.fn(async (_args: LlmGenerateJsonArgs) => ({
      text: JSON.stringify({ reports: [] }),
      modelUsed: "gemini-2.5-flash"
    }));
    const fakeLlm: LlmClient = { generateJson };

    const summary = await extract([{ id: "m1", text: "water rising near Haldia dock" }], fakeLlm);

    expect(generateJson).toHaveBeenCalledTimes(1);
    const firstCallArgs = generateJson.mock.calls[0]?.[0];
    expect(firstCallArgs?.jsonSchema).toBe(geminiExtractorSchema);
    expect(summary.modelsUsed).toEqual(["gemini-2.5-flash"]);
  });

  it("splits 10 messages into 3 batches (4, 4, 2) and runs at most 3 concurrent calls", async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;
    const batchSizes: number[] = [];

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async (args: LlmGenerateJsonArgs) => {
        activeCalls += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCalls);

        const ids = Array.from(args.user.matchAll(/<message id="(m\d+)">/g)).map((m) => m[1]!);
        batchSizes.push(ids.length);

        await new Promise((resolve) => setTimeout(resolve, 15));
        activeCalls -= 1;

        return {
          text: JSON.stringify({
            reports: ids.map((id) => ({
              id,
              language: "english",
              location: "Haldia",
              peopleCount: 1,
              injuries: [],
              resourcesNeeded: [],
              urgency: "high",
              confidence: 0.9,
              reason: "Water rising in Haldia.",
              evidence: ["Haldia"],
              flags: []
            }))
          }),
          modelUsed: "gemini-2.5-flash"
        };
      })
    };

    const items = Array.from({ length: 10 }, (_, idx) => ({
      id: `m${idx + 1}`,
      text: `help in Haldia ${idx + 1}`
    }));

    const summary = await extract(items, fakeLlm, { staggerMs: 0 });

    expect(batchSizes.sort((a, b) => b - a)).toEqual([4, 4, 2]);
    expect(maxConcurrent).toBeLessThanOrEqual(3);
    expect(summary.reports.size).toBe(10);
  });

  it("staggers parallel batch starts by 1000 ms", async () => {
    vi.useFakeTimers();
    const startTimes: number[] = [];

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async (args: LlmGenerateJsonArgs) => {
        startTimes.push(Date.now());
        const ids = Array.from(args.user.matchAll(/<message id="(m\d+)">/g)).map((m) => m[1]!);
        return {
          text: JSON.stringify({
            reports: ids.map((id) => ({
              id,
              language: "english",
              location: "Haldia",
              peopleCount: 1,
              injuries: [],
              resourcesNeeded: [],
              urgency: "high",
              confidence: 0.9,
              reason: "Water rising in Haldia.",
              evidence: ["Haldia"],
              flags: []
            }))
          }),
          modelUsed: "gemini-2.5-flash"
        };
      })
    };

    const items = Array.from({ length: 10 }, (_, idx) => ({
      id: `m${idx + 1}`,
      text: `help in Haldia ${idx + 1}`
    }));

    const promise = extract(items, fakeLlm);
    await vi.advanceTimersByTimeAsync(2_000);
    const summary = await promise;

    expect(summary.reports.size).toBe(10);
    expect(startTimes).toHaveLength(3);
    expect(startTimes[1]! - startTimes[0]!).toBe(1_000);
    expect(startTimes[2]! - startTimes[0]!).toBe(2_000);
  });

  it("splits a failed batch of 4 into 4 single calls and falls back only on still-failing ones", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const callSizes: number[] = [];

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async (args: LlmGenerateJsonArgs) => {
        const ids = Array.from(args.user.matchAll(/<message id="(m\d+)">/g)).map((m) => m[1]!);
        callSizes.push(ids.length);

        if (ids.length === 4 || ids[0] === "m3") {
          throw Object.assign(new Error("503 Unavailable"), { status: 503 });
        }

        return {
          text: JSON.stringify({
            reports: ids.map((id) => ({
              id,
              language: "english",
              location: "Haldia",
              peopleCount: 1,
              injuries: [],
              resourcesNeeded: [],
              urgency: "high",
              confidence: 0.9,
              reason: "Help in Haldia.",
              evidence: ["Haldia"],
              flags: []
            }))
          }),
          modelUsed: "gemini-2.5-flash"
        };
      })
    };

    const items = Array.from({ length: 4 }, (_, idx) => ({
      id: `m${idx + 1}`,
      text: `help in Haldia ${idx + 1}`
    }));

    const summary = await extract(items, fakeLlm, { requestBudgetMs: 40_000 });
    expect(callSizes).toEqual([4, 1, 1, 1, 1]);
    expect(summary.reports.has("m1")).toBe(true);
    expect(summary.reports.has("m2")).toBe(true);
    expect(summary.reports.has("m3")).toBe(false);
    expect(summary.reports.has("m4")).toBe(true);
  });

  it("counts at most 1 circuit breaker failure per request, opens after 3 failed requests for 30s, does not count 429 rate limits, and closes after 1 trial batch in half-open", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let nowMs = 10_000;
    const breaker = new CircuitBreaker({
      failureThreshold: 3,
      cooldownMs: 30_000,
      now: () => nowMs
    });
    let failureMode: "503" | "429" | "none" = "429";

    const generateJson = vi.fn(async (args: LlmGenerateJsonArgs) => {
      if (failureMode === "429") {
        throw Object.assign(new Error("RESOURCE_EXHAUSTED"), {
          status: 429,
          isRateLimitFailFast: true,
          busyModelCount: 2
        });
      }
      if (failureMode === "503") {
        throw Object.assign(new Error("UNAVAILABLE"), { status: 503 });
      }
      const ids = Array.from(args.user.matchAll(/<message id="(m\d+)">/g)).map((m) => m[1]!);
      return {
        text: JSON.stringify({
          reports: ids.map((id) => ({
            id,
            language: "english",
            location: "Haldia",
            peopleCount: null,
            injuries: [],
            resourcesNeeded: [],
            urgency: "medium",
            confidence: 0.8,
            reason: "Needs help at Haldia.",
            evidence: ["Haldia"],
            flags: []
          }))
        }),
        modelUsed: "gemini-2.5-flash"
      };
    });

    const fakeLlm: LlmClient = { generateJson };
    const batchOf12 = Array.from({ length: 12 }, (_, idx) => ({
      id: `m${idx + 1}`,
      text: `help at Haldia ${idx + 1}`
    }));

    // 1. 429 rate-limit fail-fast does NOT trip circuit breaker, reports rate limited skipReason
    const rateLimited = await extract(batchOf12, fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0,
      requestBudgetMs: 5_000
    });
    expect(rateLimited.circuitOpen).toBe(false);
    expect(rateLimited.skipReason).toBe("rate limited (both models busy)");
    expect(breaker.getFailureCount()).toBe(0);

    // 2. One 3-batch request failing with 503 counts only 1 failure -> breaker stays closed
    failureMode = "503";
    const req1 = await extract(batchOf12, fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0,
      requestBudgetMs: 5_000
    });
    expect(req1.circuitOpen).toBe(false);
    expect(breaker.getFailureCount()).toBe(1);

    // 3. Second failed request -> count 2, still closed
    const req2 = await extract([{ id: "m1", text: "help" }], fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0,
      requestBudgetMs: 5_000
    });
    expect(req2.circuitOpen).toBe(false);
    expect(breaker.getFailureCount()).toBe(2);

    // 4. Third failed request -> opens circuit with 30s cooldown
    const req3 = await extract([{ id: "m1", text: "help" }], fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0,
      requestBudgetMs: 5_000
    });
    expect(req3.circuitOpen).toBe(true);
    expect(req3.skipReason).toBe("circuit open (3 failed requests, retry in 30 s)");

    // Advance 12s -> skipped without calling LLM, retry in 18 s
    nowMs += 12_000;
    const callsWhileOpen = generateJson.mock.calls.length;
    const skipped = await extract([{ id: "m1", text: "help" }], fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0
    });
    expect(skipped.circuitOpen).toBe(true);
    expect(skipped.skipReason).toBe("circuit open (3 failed requests, retry in 18 s)");
    expect(generateJson).toHaveBeenCalledTimes(callsWhileOpen);

    // Advance remaining 18s (30s total) -> half-open -> allows 1 trial batch and closes on success
    nowMs += 18_000;
    failureMode = "none";
    const recovered = await extract(batchOf12, fakeLlm, {
      circuitBreaker: breaker,
      staggerMs: 0
    });
    expect(recovered.circuitOpen).toBe(false);
    expect(recovered.reports.size).toBe(12);
    expect(breaker.getState()).toBe("closed");
    expect(breaker.getFailureCount()).toBe(0);
  });

  it("logs one safe console.warn line with model/batch/attempt/reason without leaking prompt or message text", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const longDetail = "x".repeat(400);
    const err = Object.assign(new Error(`Upstream error: ${longDetail}`), {
      name: "ApiError",
      status: 429
    });

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async () => {
        throw err;
      })
    };

    const secretMessage = "SECRET_CITIZEN_TEXT_DO_NOT_LOG";
    await extract([{ id: "m1", text: secretMessage }], fakeLlm, { requestBudgetMs: 5_000 });

    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    const firstLine = String(warnSpy.mock.calls[0]?.[0] ?? "");
    expect(firstLine).toContain("[extractor]");
    expect(firstLine).toContain("attempt=1");
    expect(firstLine).toContain("status=429");
    for (const call of warnSpy.mock.calls) {
      const line = String(call[0] ?? "");
      expect(line).not.toContain(secretMessage);
      expect(line).not.toContain("Extractor v1");
    }
  });

  it("logs only the first 3 Zod issue paths and messages on schema validation failure", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async () => ({
        text: JSON.stringify({
          reports: [
            {
              id: "",
              language: "klingon",
              location: "x",
              peopleCount: -1,
              injuries: [],
              resourcesNeeded: [],
              urgency: "urgent",
              confidence: 2,
              reason: "",
              evidence: [],
              flags: []
            }
          ]
        }),
        modelUsed: "gemini-2.5-flash"
      }))
    };

    await extract([{ id: "m1", text: "help at Haldia" }], fakeLlm);

    expect(warnSpy).toHaveBeenCalledTimes(2);
    const firstLine = String(warnSpy.mock.calls[0]?.[0] ?? "");
    expect(firstLine).toContain("ZodError");
    expect(firstLine).toContain("model=gemini-2.5-flash");
    expect(firstLine.split("; ")).toHaveLength(3);
    expect(firstLine).not.toContain("help at Haldia");
  });

  it("stops remaining batches when request budget expires", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fakeLlm: LlmClient = {
      generateJson: vi.fn(
        () =>
          new Promise<LlmGenerateJsonResult>((resolve) => {
            setTimeout(() => {
              resolve({ text: JSON.stringify({ reports: [] }), modelUsed: "gemini-2.5-flash" });
            }, 200);
          })
      )
    };

    const items = Array.from({ length: 8 }, (_, idx) => ({
      id: `m${idx + 1}`,
      text: `help at Haldia ${idx + 1}`
    }));

    const summary = await extract(items, fakeLlm, { requestBudgetMs: 25 });
    expect(summary.reports.size).toBe(0);
  });
});
