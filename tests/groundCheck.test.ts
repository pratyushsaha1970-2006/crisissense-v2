import { describe, expect, it } from "vitest";
import { groundReport } from "../server/src/triage/groundCheck.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";

function makeBaseReport(overrides: Partial<ExtractedReport> = {}): ExtractedReport {
  return {
    id: "m1",
    language: "english",
    location: null,
    peopleCount: null,
    injuries: [],
    resourcesNeeded: [],
    urgency: "high",
    confidence: 0.85,
    reason: "People need help due to rising water.",
    evidence: [],
    flags: [],
    ...overrides
  };
}

describe("groundReport", () => {
  it('sets invented location "Kolkata" to null with a reason', () => {
    const result = groundReport(
      makeBaseReport({ location: "Kolkata" }),
      "help water rising near Haldia dock"
    );

    expect(result.report.location).toBeNull();
    expect(result.reasons).toContain("location not found in message");
  });

  it('keeps real location "Haldia dock"', () => {
    const result = groundReport(
      makeBaseReport({ location: "Haldia dock" }),
      "help water rising near Haldia dock"
    );

    expect(result.report.location).toBe("Haldia dock");
    expect(result.reasons).not.toContain("location not found in message");
  });

  it('sets invented peopleCount 5 for "we are stuck" to null', () => {
    const result = groundReport(makeBaseReport({ peopleCount: 5 }), "we are stuck");

    expect(result.report.peopleCount).toBeNull();
    expect(result.reasons).toContain("people count not found in message");
  });

  it('keeps peopleCount 3 for "3 jon atke ache"', () => {
    const result = groundReport(makeBaseReport({ peopleCount: 3 }), "3 jon atke ache");

    expect(result.report.peopleCount).toBe(3);
    expect(result.reasons).not.toContain("people count not found in message");
  });

  it("drops unsupported injuries and evidence quotes", () => {
    const result = groundReport(
      makeBaseReport({
        injuries: ["leg bleeding", "broken spine"],
        evidence: ["leg bleeding", "completely invented quote"]
      }),
      "Person has leg bleeding near gate"
    );

    expect(result.report.injuries).toEqual(["leg bleeding"]);
    expect(result.report.evidence).toEqual(["leg bleeding"]);
    expect(result.reasons).toContain("removed unsupported detail");
  });

  it("supports English, Hindi, and Bengali romanized number words", () => {
    expect(
      groundReport(makeBaseReport({ peopleCount: 3 }), "tin jon trapped").report.peopleCount
    ).toBe(3);
    expect(
      groundReport(makeBaseReport({ peopleCount: 5 }), "five people stranded").report.peopleCount
    ).toBe(5);
    expect(
      groundReport(makeBaseReport({ peopleCount: 10 }), "das log atke").report.peopleCount
    ).toBe(10);
    expect(
      groundReport(makeBaseReport({ peopleCount: 15 }), "fifteen people stranded").report
        .peopleCount
    ).toBe(15);
  });

  it('keeps peopleCount for "ekjon" -> 1, "৫ জন" -> 5, "एक आदमी" -> 1, and clears "my father" with peopleCount 1 -> null', () => {
    expect(
      groundReport(makeBaseReport({ peopleCount: 1 }), "Geonkhali te ekjon pregnant mohila").report
        .peopleCount
    ).toBe(1);

    expect(
      groundReport(makeBaseReport({ peopleCount: 2 }), "dujon chad e atke").report.peopleCount
    ).toBe(2);

    expect(
      groundReport(makeBaseReport({ peopleCount: 5 }), "আমরা ৫ জন ছাদে আটকে আছি").report.peopleCount
    ).toBe(5);

    expect(
      groundReport(
        makeBaseReport({ peopleCount: 1 }),
        "तमलुक में घर गिर गया, एक आदमी के सिर से खून बह रहा है"
      ).report.peopleCount
    ).toBe(1);

    const fatherResult = groundReport(
      makeBaseReport({ peopleCount: 1 }),
      "My father is unconscious at Tamluk hospital road"
    );
    expect(fatherResult.report.peopleCount).toBeNull();
    expect(fatherResult.removals.total).toBe(1);
    expect(fatherResult.removals.peopleCount).toBe(true);
  });
});
