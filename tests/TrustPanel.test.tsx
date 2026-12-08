// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TrustPanel, type TrustReport } from "../client/src/components/TrustPanel.js";

afterEach(() => {
  cleanup();
});

const SAMPLE_REPORT: TrustReport = {
  ai: null,
  offline: {
    version: "labelled-set.v1",
    evaluatedAt: "2026-12-07T12:00:00.000Z",
    mode: "offline",
    modelsUsed: [],
    count: 40,
    totals: {
      count: 40,
      urgencyAccuracy: 0.725,
      criticalRecall: 1,
      locationAccuracy: 0.225,
      unknownStaysUnknownRate: 1,
      peopleAccuracy: 0.75,
      languageAccuracy: 0.85,
      injectionDetection: 1,
      prankDetection: 1,
      hallucinationRate: 0,
      removedFacts: 0,
      assertedFacts: 9,
      fallbackCount: 40
    },
    confusionMatrix: [
      [11, 0, 0, 0],
      [2, 8, 1, 0],
      [1, 3, 5, 1],
      [0, 1, 2, 5]
    ],
    fallbackCount: 40
  }
};

describe("TrustPanel", () => {
  it("renders both columns, confusion matrix table headers, caveat, and AI missing guidance when ai is null", () => {
    const { container } = render(<TrustPanel report={SAMPLE_REPORT} />);

    expect(screen.getByRole("heading", { name: "AI pipeline" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rule backup (no AI)" })).toBeTruthy();
    expect(
      screen.getByText(
        "AI evaluation not run yet. Run npm run eval -- --ai, then npm run trust:build."
      )
    ).toBeTruthy();

    expect(screen.getByText("Urgency accuracy (strict)")).toBeTruthy();
    expect(screen.getByText("Urgency accuracy (lenient)")).toBeTruthy();
    expect(screen.getByText("Critical precision")).toBeTruthy();
    expect(screen.getByText("AI coverage")).toBeTruthy();
    expect(screen.getAllByText("72.5%").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("100.0%").length).toBeGreaterThanOrEqual(4);

    const caption = container.querySelector("table caption");
    expect(caption?.textContent).toContain("Rule backup (no AI) urgency confusion matrix");
    const colHeaders = container.querySelectorAll('th[scope="col"]');
    expect(colHeaders.length).toBe(5);
    const rowHeaders = container.querySelectorAll('th[scope="row"]');
    expect(rowHeaders.length).toBe(4);

    expect(screen.getByText(/synthetic 40-message labelled evaluation set/i)).toBeTruthy();
  });

  it("shows n/a (0 facts checked) for hallucination rate when assertedFacts is 0", () => {
    const zeroFactsReport: TrustReport = {
      ai: null,
      offline: {
        ...SAMPLE_REPORT.offline!,
        totals: {
          ...SAMPLE_REPORT.offline!.totals,
          assertedFacts: 0,
          removedFacts: 0,
          hallucinationRate: 0
        }
      }
    };

    render(<TrustPanel report={zeroFactsReport} />);
    expect(screen.getByText("n/a (0 facts checked)")).toBeTruthy();
  });

  it("displays honest AI coverage notice and per-language breakdown table for AI runs", () => {
    const aiAndOfflineReport: TrustReport = {
      offline: SAMPLE_REPORT.offline,
      ai: {
        ...SAMPLE_REPORT.offline!,
        mode: "ai",
        modelsUsed: ["gemini-3.5-flash-lite"],
        fallbackCount: 18,
        totals: {
          ...SAMPLE_REPORT.offline!.totals,
          strictUrgencyAccuracy: 0.675,
          urgencyAccuracy: 0.825,
          criticalPrecision: 0.882,
          fallbackCount: 18,
          aiCoverage: 0.55
        },
        perLanguage: {
          english: { n: 21, urgencyAccuracy: 0.81, locationAccuracy: 0.952 },
          hindi: { n: 7, urgencyAccuracy: 0.714, locationAccuracy: 1 },
          bengali: { n: 9, urgencyAccuracy: 1, locationAccuracy: 0.889 },
          code_mixed: { n: 2, urgencyAccuracy: 0.5, locationAccuracy: 1 },
          other: { n: 1, urgencyAccuracy: 1, locationAccuracy: 1 }
        }
      }
    };

    render(<TrustPanel report={aiAndOfflineReport} />);
    expect(screen.getByText("AI handled 22 of 40; the rest used the rule backup.")).toBeTruthy();
    expect(screen.getByText("55.0%")).toBeTruthy();
    expect(screen.getByText("67.5%")).toBeTruthy();
    expect(screen.getByText("82.5%")).toBeTruthy();
    expect(screen.getByText("88.2%")).toBeTruthy();
    expect(screen.getByRole("table", { name: "AI pipeline accuracy by language" })).toBeTruthy();
  });

  it("says the AI handled every message when nothing fell back to the rule backup", () => {
    const fullAiReport: TrustReport = {
      offline: SAMPLE_REPORT.offline,
      ai: {
        ...SAMPLE_REPORT.offline!,
        mode: "ai",
        modelsUsed: ["gemini-3.5-flash-lite"],
        fallbackCount: 0,
        totals: { ...SAMPLE_REPORT.offline!.totals, fallbackCount: 0, aiCoverage: 1 }
      }
    };

    render(<TrustPanel report={fullAiReport} />);
    expect(screen.getByText("AI handled all 40 messages.")).toBeTruthy();
    expect(screen.queryByText(/the rest used the rule backup/)).toBeNull();
  });
});
