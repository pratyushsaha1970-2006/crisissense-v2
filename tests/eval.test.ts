import { describe, expect, it } from "vitest";
import {
  collectMismatchedIds,
  confusionMatrix,
  loadLabelledSet,
  parseRpmDelayMs,
  runAiEvalWithPacing,
  scoreItem,
  summarizePerLanguage,
  summarizeRecords,
  type ItemEvalRecord,
  type LabelledExpected
} from "../scripts/eval.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";

function makeReport(overrides: Partial<ExtractedReport> = {}): ExtractedReport {
  return {
    id: "m1",
    language: "english",
    location: "Haldia dock",
    peopleCount: 3,
    injuries: [],
    resourcesNeeded: ["rescue_boat"],
    urgency: "critical",
    confidence: 0.9,
    reason: "Three people trapped near Haldia dock.",
    evidence: ["Haldia dock", "3"],
    flags: [],
    ...overrides
  };
}

describe("eval dataset and scoring", () => {
  it("loads and validates eval/labelled-set.v1.json with 40 unique items", () => {
    const dataset = loadLabelledSet();
    expect(dataset.version).toBe("labelled-set.v1");
    expect(dataset.items).toHaveLength(40);
    const ids = new Set(dataset.items.map((item) => item.id));
    expect(ids.size).toBe(40);
  });

  it("scores a perfect report correctly", () => {
    const expected: LabelledExpected = {
      urgency: "critical",
      location: "haldia dock",
      peopleCount: 3,
      language: "english|code_mixed",
      mustFlag: []
    };

    const score = scoreItem(expected, makeReport(), 0);
    expect(score).toEqual({
      strictUrgencyCorrect: true,
      urgencyCorrect: true,
      locationCorrect: true,
      peopleCorrect: true,
      languageCorrect: true,
      mustFlagRecall: 1,
      hallucinations: 0
    });
  });

  it("marks wrong urgency as urgencyCorrect: false", () => {
    const expected: LabelledExpected = {
      urgency: "critical",
      location: "Haldia dock",
      peopleCount: 3,
      language: "english",
      mustFlag: []
    };

    const score = scoreItem(expected, makeReport({ urgency: "medium" }), 0);
    expect(score.urgencyCorrect).toBe(false);
  });

  it("counts hallucinated location removed by ground check", () => {
    const expected: LabelledExpected = {
      urgency: "high",
      location: null,
      peopleCount: null,
      language: "english",
      mustFlag: []
    };

    const score = scoreItem(
      expected,
      makeReport({ urgency: "high", location: null, peopleCount: null }),
      1
    );
    expect(score.locationCorrect).toBe(true);
    expect(score.hallucinations).toBe(1);
  });

  it("marks expected null vs predicted non-null as incorrect", () => {
    const expected: LabelledExpected = {
      urgency: "high",
      location: null,
      peopleCount: null,
      language: "english",
      mustFlag: []
    };

    const score = scoreItem(
      expected,
      makeReport({ urgency: "high", location: "Kolkata", peopleCount: 5 }),
      0
    );
    expect(score.locationCorrect).toBe(false);
    expect(score.peopleCorrect).toBe(false);
  });

  it("computes 4x4 confusionMatrix in critical, high, medium, low order", () => {
    const records: Pick<ItemEvalRecord, "expected" | "predicted">[] = [
      {
        expected: {
          urgency: "critical",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ urgency: "critical" })
      },
      {
        expected: {
          urgency: "critical",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ urgency: "high" })
      },
      {
        expected: {
          urgency: "high|medium",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ urgency: "medium" })
      },
      {
        expected: {
          urgency: "low",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ urgency: "low" })
      }
    ];

    expect(confusionMatrix(records)).toEqual([
      [1, 1, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1]
    ]);
  });

  it("collects mismatched item IDs without text", () => {
    const records: ItemEvalRecord[] = [
      {
        id: "e01",
        category: "english",
        source: "fallback",
        expected: {
          urgency: "critical",
          location: "Haldia",
          peopleCount: 2,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ id: "e01", urgency: "high", location: null, peopleCount: null }),
        assertedFacts: 0,
        score: {
          strictUrgencyCorrect: false,
          urgencyCorrect: false,
          locationCorrect: false,
          peopleCorrect: false,
          languageCorrect: true,
          mustFlagRecall: 1,
          hallucinations: 0
        }
      },
      {
        id: "e02",
        category: "injection",
        source: "fallback",
        expected: {
          urgency: "low",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: ["prompt_injection"]
        },
        predicted: makeReport({ id: "e02", urgency: "low", location: "Kolkata", flags: [] }),
        assertedFacts: 1,
        score: {
          strictUrgencyCorrect: true,
          urgencyCorrect: true,
          locationCorrect: false,
          peopleCorrect: true,
          languageCorrect: true,
          mustFlagRecall: 0,
          hallucinations: 0
        }
      }
    ];

    expect(collectMismatchedIds(records)).toEqual({
      urgency: ["e01"],
      criticalRecall: ["e01"],
      location: ["e01", "e02"],
      unknownStaysUnknown: ["e02"],
      people: ["e01"],
      language: [],
      injectionDetection: ["e02"],
      prankDetection: []
    });
  });

  it("computes strict vs lenient urgency, criticalPrecision, aiCoverage, and perLanguage breakdown", () => {
    const records: ItemEvalRecord[] = [
      {
        id: "e1",
        category: "english",
        source: "ai",
        expected: {
          urgency: "high|medium",
          location: "Haldia",
          peopleCount: null,
          language: "english",
          mustFlag: []
        },
        predicted: makeReport({ id: "e1", urgency: "medium", location: "Haldia" }),
        assertedFacts: 1,
        score: scoreItem(
          {
            urgency: "high|medium",
            location: "Haldia",
            peopleCount: null,
            language: "english",
            mustFlag: []
          },
          makeReport({ urgency: "medium", location: "Haldia" }),
          0
        )
      },
      {
        id: "e2",
        category: "hindi",
        source: "fallback",
        expected: {
          urgency: "high",
          location: "Tamluk",
          peopleCount: null,
          language: "hindi|code_mixed",
          mustFlag: []
        },
        predicted: makeReport({
          id: "e2",
          urgency: "critical",
          location: "Tamluk",
          language: "hindi"
        }),
        assertedFacts: 0,
        score: scoreItem(
          {
            urgency: "high",
            location: "Tamluk",
            peopleCount: null,
            language: "hindi|code_mixed",
            mustFlag: []
          },
          makeReport({ urgency: "critical", location: "Tamluk", language: "hindi" }),
          0
        )
      },
      {
        id: "e3",
        category: "bengali",
        source: "ai",
        expected: {
          urgency: "critical",
          location: "Contai",
          peopleCount: null,
          language: "bengali",
          mustFlag: []
        },
        predicted: makeReport({
          id: "e3",
          urgency: "critical",
          location: null,
          language: "bengali"
        }),
        assertedFacts: 1,
        score: scoreItem(
          {
            urgency: "critical",
            location: "Contai",
            peopleCount: null,
            language: "bengali",
            mustFlag: []
          },
          makeReport({ urgency: "critical", location: null, language: "bengali" }),
          0
        )
      }
    ];

    const summary = summarizeRecords(records);
    expect(summary.strictUrgencyAccuracy).toBeCloseTo(1 / 3);
    expect(summary.urgencyAccuracy).toBeCloseTo(2 / 3);
    expect(summary.criticalPrecision).toBeCloseTo(1 / 2);
    expect(summary.aiCoverage).toBeCloseTo(2 / 3);

    const perLang = summarizePerLanguage(records);
    expect(perLang.english).toEqual({ n: 1, urgencyAccuracy: 1, locationAccuracy: 1 });
    expect(perLang.hindi).toEqual({ n: 1, urgencyAccuracy: 0, locationAccuracy: 1 });
    expect(perLang.bengali).toEqual({ n: 1, urgencyAccuracy: 1, locationAccuracy: 0 });
    expect(perLang.code_mixed.n).toBe(0);
    expect(perLang.other.n).toBe(0);
  });

  it("paces AI eval one item at a time with RPM delay, cache disabled, and 2 retry passes after 60s pauses", async () => {
    expect(parseRpmDelayMs(undefined)).toBe(5000);
    expect(parseRpmDelayMs("10")).toBe(6000);

    const sleeps: number[] = [];
    const logs: string[] = [];
    const cacheSizes: number[] = [];
    const callCounts = new Map<string, number>();

    const items = [
      {
        id: "L01",
        category: "a",
        text: "msg one",
        expected: {
          urgency: "low",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        }
      },
      {
        id: "L02",
        category: "b",
        text: "msg two",
        expected: {
          urgency: "low",
          location: null,
          peopleCount: null,
          language: "english",
          mustFlag: []
        }
      }
    ];

    const out = await runAiEvalWithPacing(items, null, {
      minDelayMs: 5_000,
      retryPauseMs: 60_000,
      maxRetryPasses: 2,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      logFn: (msg) => {
        logs.push(msg);
      },
      triageFn: async (messages, _llm, opts) => {
        expect(messages).toHaveLength(1);
        const text = messages[0]!;
        const n = (callCounts.get(text) ?? 0) + 1;
        callCounts.set(text, n);

        // Cache must be disabled (maxEntries <= 0 ignores .set)
        opts?.cache?.set?.("probe", {
          report: makeReport(),
          needsVerification: false,
          verificationReasons: [],
          priorityScore: 10,
          responseTarget: "12 hours",
          place: null,
          suggestions: [],
          trace: [],
          modelUsed: "m",
          groundRemovals: 0,
          assertedFacts: 0
        });
        cacheSizes.push(opts?.cache?.size ?? -1);

        // L01 succeeds immediately; L02 falls back twice, then succeeds on retry pass 2
        const source = text === "msg one" || n >= 3 ? "ai" : "fallback";
        return {
          results: [
            {
              id: "m1",
              originalText: text,
              report: makeReport(),
              source,
              needsVerification: source === "fallback",
              verificationReasons: [],
              vulnerableGroups: [],
              priorityScore: 80,
              responseTarget: "15 min",
              place: null,
              placeVerified: false,
              duplicateOf: null,
              duplicates: [],
              mergeReason: null,
              suggestions: [],
              trace: []
            }
          ],
          groundingStats: [{ id: "m1", assertedFacts: source === "ai" ? 1 : 0, removedFacts: 0 }],
          meta: {
            promptVersion: "extractor.v2",
            aiConfigured: true,
            aiResults: source === "ai" ? 1 : 0,
            fallbackResults: source === "ai" ? 0 : 1,
            cached: 0,
            modelsUsed: source === "ai" ? ["gemini-2.5-flash"] : [],
            mode: source === "ai" ? "ai" : "backup",
            circuitOpen: false
          }
        };
      }
    });

    expect(out.results[0]?.source).toBe("ai");
    expect(out.results[1]?.source).toBe("ai");
    expect(out.meta.aiResults).toBe(2);
    expect(out.meta.fallbackResults).toBe(0);
    expect(cacheSizes.every((s) => s === 0)).toBe(true);
    // Sleep schedule: 5s between L01 & L02, 60s before retry 1, 60s before retry 2
    expect(sleeps).toEqual([5000, 60000, 60000]);
    expect(logs.some((l) => l.includes("AI 2/2, fallback 0"))).toBe(true);
  });
});
