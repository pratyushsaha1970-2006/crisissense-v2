import { afterEach, describe, expect, it, vi } from "vitest";
import { run as runAuditor } from "../server/src/agents/auditor.js";
import type { LlmClient } from "../server/src/triage/llm.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";

function makeCase(overrides: Partial<ExtractedReport> = {}, maskedText = "Water rising in Haldia") {
  return {
    id: "m1",
    maskedText,
    report: {
      id: "m1",
      language: "english" as const,
      location: "Haldia",
      peopleCount: null,
      injuries: [],
      resourcesNeeded: [],
      urgency: "high" as const,
      confidence: 0.85,
      reason: "Water is rising in Haldia.",
      evidence: ["Haldia"],
      flags: [],
      ...overrides
    }
  };
}

describe("auditor agent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sets needsVerification and verification reason when fake AI returns "review" with unsupported_fact', async () => {
    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async () => ({
        text: JSON.stringify({
          audits: [
            {
              id: "m1",
              verdict: "review",
              issues: [{ type: "unsupported_fact", detail: "Location not stated in message" }]
            }
          ]
        }),
        modelUsed: "gemini-2.5-flash"
      }))
    };

    const outputs = await runAuditor([makeCase()], { llm: fakeLlm, useAi: true });
    expect(outputs[0]?.needsVerification).toBe(true);
    expect(outputs[0]?.verificationReasons).toContain(
      "Auditor: unsupported_fact: Location not stated in message"
    );
    expect(outputs[0]?.traceEntry.source).toBe("ai");
  });

  it("deterministic check catches fire_service with no fire word", async () => {
    const outputs = await runAuditor(
      [makeCase({ resourcesNeeded: ["fire_service"] }, "Water rising near Haldia dock")],
      { llm: null, useAi: false }
    );

    expect(outputs[0]?.needsVerification).toBe(true);
    expect(outputs[0]?.verificationReasons).toContain(
      "Auditor: resource_mismatch: fire_service suggested with no fire mentioned in message"
    );
  });

  it("allows fire_service when message mentions wall collapse", async () => {
    const outputs = await runAuditor(
      [
        makeCase(
          { resourcesNeeded: ["fire_service", "ambulance"] },
          "Heavy bleeding after wall collapse near Sutahata market"
        )
      ],
      { llm: null, useAi: false }
    );

    expect(outputs[0]?.verificationReasons.some((r) => r.includes("resource_mismatch"))).toBe(
      false
    );
  });

  it("flags resource_mismatch when fire_service is suggested for drinking water shortage", async () => {
    const outputs = await runAuditor(
      [makeCase({ resourcesNeeded: ["fire_service"] }, "Need drinking water packets near Digha")],
      { llm: null, useAi: false }
    );

    expect(outputs[0]?.needsVerification).toBe(true);
    expect(outputs[0]?.verificationReasons).toContain(
      "Auditor: resource_mismatch: fire_service suggested with no fire mentioned in message"
    );
  });

  it("allows fire_service when message mentions a fallen tree blocking hospital road", async () => {
    const outputs = await runAuditor(
      [
        makeCase(
          { resourcesNeeded: ["fire_service", "ambulance"] },
          "Tree fallen on Tamluk hospital road, ambulance blocked"
        )
      ],
      { llm: null, useAi: false }
    );

    expect(outputs[0]?.verificationReasons.some((r) => r.includes("resource_mismatch"))).toBe(
      false
    );
  });

  it("falls back to deterministic checks with note when AI fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async () => {
        throw new Error("503 Unavailable");
      })
    };

    const outputs = await runAuditor([makeCase()], { llm: fakeLlm, useAi: true });
    expect(outputs[0]?.traceEntry.source).toBe("rules");
    expect(outputs[0]?.traceEntry.note).toBe("Auditor AI unavailable, deterministic checks only");
  });
});
