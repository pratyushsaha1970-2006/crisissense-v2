import { ThinkingLevel } from "@google/genai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearModelThinkingCache,
  createGeminiClient,
  parseModelChain
} from "../server/src/triage/llm.js";

describe("parseModelChain", () => {
  it('parses comma-separated GEMINI_MODELS like " a, ,b " into ["a", "b"]', () => {
    expect(parseModelChain({ GEMINI_MODELS: " a, ,b " })).toEqual(["a", "b"]);
  });

  it("falls back to [GEMINI_MODEL, GEMINI_FALLBACK_MODEL] when GEMINI_MODELS is empty", () => {
    expect(
      parseModelChain({
        GEMINI_MODELS: "  ,  ",
        GEMINI_MODEL: "gemini-2.5-flash",
        GEMINI_FALLBACK_MODEL: "gemini-2.5-flash-lite"
      })
    ).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);

    expect(parseModelChain({ GEMINI_MODEL: "gemini-2.5-flash" })).toEqual(["gemini-2.5-flash"]);
    expect(parseModelChain({})).toEqual([]);
  });
});

describe("createGeminiClient", () => {
  beforeEach(() => {
    clearModelThinkingCache();
  });

  afterEach(() => {
    clearModelThinkingCache();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries once without responseJsonSchema when Gemini rejects schema with 400 and "schema"', async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: Array<{ model: string; hasJsonSchema: boolean; mimeType?: string }> = [];

    const client = createGeminiClient("fake-key", ["gemini-primary"], {
      generateContent: async ({ model, config }) => {
        calls.push({
          model,
          hasJsonSchema: "responseJsonSchema" in config,
          mimeType: config.responseMimeType
        });

        if (calls.length === 1) {
          throw Object.assign(
            new Error(
              "Request contains an invalid argument: schema produces a constraint that has too many states"
            ),
            { status: 400 }
          );
        }

        return { text: '{"reports":[]}' };
      }
    });

    const result = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });

    expect(result).toEqual({ text: '{"reports":[]}', modelUsed: "gemini-primary" });
    expect(calls).toEqual([
      { model: "gemini-primary", hasJsonSchema: true, mimeType: "application/json" },
      { model: "gemini-primary", hasJsonSchema: false, mimeType: "application/json" }
    ]);
    expect(warnSpy).toHaveBeenCalledWith("[llm] schema rejected, retrying in JSON-only mode");
  });

  it("429 skips with no retry and puts model in 60s cooldown, skipping it on next call and reusing after 60s", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let nowMs = 1_000;
    const modelsCalled: string[] = [];
    let failModel1 = true;

    const client = createGeminiClient("fake-key", ["model-1", "model-2"], {
      now: () => nowMs,
      generateContent: async ({ model }) => {
        modelsCalled.push(model);
        if (model === "model-1" && failModel1) {
          throw Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 });
        }
        return { text: '{"reports":[]}' };
      }
    });

    // Call 1: model-1 returns 429 -> moves immediately to model-2 (no retry on model-1)
    const r1 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r1.modelUsed).toBe("model-2");
    expect(modelsCalled).toEqual(["model-1", "model-2"]);

    // Call 2 within 60s: model-1 is skipped completely
    failModel1 = false;
    nowMs += 30_000;
    const r2 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r2.modelUsed).toBe("model-2");
    expect(modelsCalled).toEqual(["model-1", "model-2", "model-2"]);

    // Call 3 after 60s cooldown expires: model-1 is tried again and succeeds
    nowMs += 30_000;
    const r3 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r3.modelUsed).toBe("model-1");
    expect(modelsCalled).toEqual(["model-1", "model-2", "model-2", "model-1"]);
  });

  it("503 moves on immediately with one call on model 1 and 20s cooldown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let nowMs = 1_000;
    const modelsCalled: string[] = [];
    let failModel1 = true;

    const client = createGeminiClient("fake-key", ["model-1", "model-2"], {
      now: () => nowMs,
      generateContent: async ({ model }) => {
        modelsCalled.push(model);
        if (model === "model-1" && failModel1) {
          throw Object.assign(new Error("UNAVAILABLE"), { status: 503 });
        }
        return { text: '{"reports":[]}' };
      }
    });

    const r1 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r1.modelUsed).toBe("model-2");
    expect(modelsCalled).toEqual(["model-1", "model-2"]);

    // Still in 20s cooldown at +10s -> skipped
    failModel1 = false;
    nowMs += 10_000;
    const r2 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r2.modelUsed).toBe("model-2");

    // Cooldown expired at +20s -> model-1 used again
    nowMs += 10_000;
    const r3 = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    expect(r3.modelUsed).toBe("model-1");
  });

  it("shrinks per-attempt timeout so all 3 models get called inside the budget", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();

    const modelsCalled: string[] = [];

    const client = createGeminiClient("fake-key", ["model-1", "model-2", "model-3"], {
      generateContent: ({ model, config }) =>
        new Promise((resolve, reject) => {
          modelsCalled.push(model);
          if (model === "model-1" || model === "model-2") {
            config.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")), {
              once: true
            });
            return;
          }
          resolve({ text: '{"reports":[]}' });
        })
    });

    const promise = client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 3_000
    });

    // model-1 gets 3000 / 3 = 1000ms -> times out at 1000ms
    await vi.advanceTimersByTimeAsync(1_000);
    // model-2 gets 2000 / 2 = 1000ms -> times out at 2000ms
    await vi.advanceTimersByTimeAsync(1_000);

    const result = await promise;
    expect(result).toEqual({ text: '{"reports":[]}', modelUsed: "model-3" });
    expect(modelsCalled).toEqual(["model-1", "model-2", "model-3"]);
  });

  it("moves immediately to model 2 on 404 with no retry on model 1", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const modelsCalled: string[] = [];

    const client = createGeminiClient("fake-key", ["model-1", "model-2"], {
      generateContent: async ({ model }) => {
        modelsCalled.push(model);
        if (model === "model-1") {
          throw Object.assign(new Error("Model not found"), { status: 404 });
        }
        return { text: '{"reports":[]}' };
      }
    });

    const result = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });

    expect(result).toEqual({ text: '{"reports":[]}', modelUsed: "model-2" });
    expect(modelsCalled).toEqual(["model-1", "model-2"]);
  });

  it("503 on model 1 retries once after 1500ms + jitter when > 25s budget remain and succeeds on retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const delays: number[] = [];
    let calls = 0;

    const client = createGeminiClient("fake-key", ["model-1", "model-2"], {
      retry503DelayMs: 1_500,
      jitterMs: () => 40,
      sleep: async (ms) => {
        delays.push(ms);
      },
      generateContent: async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error("UNAVAILABLE"), { status: 503 });
        }
        return { text: '{"reports":[]}' };
      }
    });

    const result = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 30_000
    });

    expect(result).toEqual({ text: '{"reports":[]}', modelUsed: "model-1" });
    expect(calls).toBe(2);
    expect(delays).toEqual([1_540]);
  });

  it("caps per-attempt timeout at 20000 ms even with a 55000 ms budget", async () => {
    vi.useFakeTimers();
    let seenSignal: AbortSignal | undefined;

    const client = createGeminiClient("fake-key", ["model-1"], {
      generateContent: ({ config }) =>
        new Promise((_resolve, reject) => {
          seenSignal = config.abortSignal;
          config.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true
          });
        })
    });

    const promise = client
      .generateJson({
        system: "sys",
        user: "usr",
        jsonSchema: { type: "object" },
        timeoutMs: 55_000
      })
      .catch((err: unknown) => err);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(seenSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(seenSignal?.aborted).toBe(true);
    const err = await promise;
    expect(err).toBeInstanceOf(Error);
  });

  it("falls back from MINIMAL -> LOW -> no thinkingConfig and remembers working setting per model", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sentThinkingLevels: Array<ThinkingLevel | undefined> = [];
    let callCount = 0;

    const client = createGeminiClient("fake-key", ["model-no-think"], {
      generateContent: async ({ config }) => {
        callCount += 1;
        sentThinkingLevels.push(config.thinkingConfig?.thinkingLevel);
        if (callCount <= 2) {
          throw Object.assign(new Error("Thinking level MINIMAL/LOW is not supported"), {
            status: 400
          });
        }
        return { text: '{"reports":[]}' };
      }
    });

    await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });

    // Attempt 1: MINIMAL -> Attempt 2: LOW -> Attempt 3: undefined -> Next call remembers undefined
    expect(sentThinkingLevels).toEqual([
      ThinkingLevel.MINIMAL,
      ThinkingLevel.LOW,
      undefined,
      undefined
    ]);
  });

  it("remembers LOW when MINIMAL is rejected and LOW succeeds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sentThinkingLevels: Array<ThinkingLevel | undefined> = [];

    const client = createGeminiClient("fake-key", ["model-low-only"], {
      generateContent: async ({ config }) => {
        const level = config.thinkingConfig?.thinkingLevel;
        sentThinkingLevels.push(level);
        if (level === ThinkingLevel.MINIMAL) {
          throw Object.assign(new Error("Thinking level MINIMAL is not supported"), {
            status: 400
          });
        }
        return { text: '{"reports":[]}' };
      }
    });

    await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });
    await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 5000
    });

    expect(sentThinkingLevels).toEqual([
      ThinkingLevel.MINIMAL,
      ThinkingLevel.LOW,
      ThinkingLevel.LOW
    ]);
  });

  it("waits for earliest cooldown when waitMs < remainingBudget - 8s, otherwise fails fast", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let nowMs = 1_000;
    const sleepCalls: number[] = [];
    let failAll = true;

    const client = createGeminiClient("fake-key", ["model-1", "model-2"], {
      now: () => nowMs,
      sleep: async (ms) => {
        sleepCalls.push(ms);
        nowMs += ms;
      },
      generateContent: async () => {
        if (failAll) {
          throw Object.assign(new Error("UNAVAILABLE"), { status: 503 });
        }
        return { text: '{"reports":[]}' };
      }
    });

    // Trip 20s cooldowns on both models
    await expect(
      client.generateJson({
        system: "sys",
        user: "usr",
        jsonSchema: { type: "object" },
        timeoutMs: 5000
      })
    ).rejects.toThrow();

    // Budget = 25s (< 20s + 8s = 28s) -> fails fast without sleeping
    failAll = false;
    await expect(
      client.generateJson({
        system: "sys",
        user: "usr",
        jsonSchema: { type: "object" },
        timeoutMs: 25_000
      })
    ).rejects.toThrow("All Gemini models are in cooldown");
    expect(sleepCalls).toEqual([]);

    // Budget = 35s (> 20s + 8s) -> waits 20s and succeeds
    const res = await client.generateJson({
      system: "sys",
      user: "usr",
      jsonSchema: { type: "object" },
      timeoutMs: 35_000
    });
    expect(res.modelUsed).toBe("model-1");
    expect(sleepCalls).toEqual([20_000]);
  });
});
