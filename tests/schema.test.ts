import { describe, expect, it } from "vitest";
import { ExtractedReportSchema, TriageRequestSchema } from "../server/src/triage/schema.js";

function makeValidReport() {
  return {
    id: "m1",
    language: "english" as const,
    location: "Haldia dock",
    peopleCount: 3,
    injuries: ["breathing problem"],
    resourcesNeeded: ["rescue_boat", "ambulance"] as const,
    urgency: "critical" as const,
    confidence: 0.9,
    reason: "Three people are trapped near Haldia dock with breathing difficulties.",
    evidence: ["Haldia dock", "3", "breathing problem"],
    flags: [] as const
  };
}

describe("ExtractedReportSchema", () => {
  it("accepts a valid report", () => {
    const result = ExtractedReportSchema.safeParse(makeValidReport());
    expect(result.success).toBe(true);
  });

  it("rejects extra fields", () => {
    const result = ExtractedReportSchema.safeParse({
      ...makeValidReport(),
      extraField: "not allowed"
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid urgency value "urgent"', () => {
    const result = ExtractedReportSchema.safeParse({
      ...makeValidReport(),
      urgency: "urgent"
    });
    expect(result.success).toBe(false);
  });

  it("rejects confidence > 1 (1.5)", () => {
    const result = ExtractedReportSchema.safeParse({
      ...makeValidReport(),
      confidence: 1.5
    });
    expect(result.success).toBe(false);
  });
});

describe("TriageRequestSchema knownIncidents", () => {
  it("accepts up to 20 valid knownIncidents and rejects 21 or invalid ids", () => {
    const validTwenty = Array.from({ length: 20 }, (_, i) => ({
      id: `w1-m${i + 1}`,
      text: `Incident ${i + 1}`
    }));

    expect(
      TriageRequestSchema.safeParse({
        messages: ["Help needed"],
        knownIncidents: validTwenty
      }).success
    ).toBe(true);

    expect(
      TriageRequestSchema.safeParse({
        messages: ["Help needed"],
        knownIncidents: [...validTwenty, { id: "w1-m21", text: "Extra" }]
      }).success
    ).toBe(false);

    expect(
      TriageRequestSchema.safeParse({
        messages: ["Help needed"],
        knownIncidents: [{ id: "bad id!", text: "Help" }]
      }).success
    ).toBe(false);

    expect(
      TriageRequestSchema.safeParse({
        messages: ["Help needed"],
        knownIncidents: [{ id: "x".repeat(41), text: "Help" }]
      }).success
    ).toBe(false);
  });
});
