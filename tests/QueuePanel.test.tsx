// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueuePanel } from "../client/src/components/QueuePanel.js";
import type { QueueItem, TriageMeta } from "../client/src/state/queueReducer.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";

afterEach(() => {
  cleanup();
});

function makeItem(
  id: string,
  urgency: ExtractedReport["urgency"],
  needsVerification = false
): QueueItem {
  return {
    id,
    originalText: `Message ${id}`,
    report: {
      id,
      language: "english",
      location: "Haldia",
      peopleCount: 1,
      injuries: [],
      resourcesNeeded: [],
      urgency,
      confidence: 0.9,
      reason: `Reason for ${id}`,
      evidence: ["Haldia"],
      flags: []
    },
    source: "ai",
    needsVerification,
    verificationReasons: needsVerification ? ["Low confidence"] : [],
    vulnerableGroups: [],
    priorityScore:
      urgency === "critical" ? 90 : urgency === "high" ? 70 : urgency === "medium" ? 45 : 15,
    responseTarget:
      urgency === "critical"
        ? "15 min"
        : urgency === "high"
          ? "1 hour"
          : urgency === "medium"
            ? "4 hours"
            : "12 hours",
    place: { key: "haldia", name: "Haldia" },
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: [],
    operatorStatus: "Pending"
  };
}

describe("QueuePanel", () => {
  it("renders Critical, High, Medium, Low sections in order with accurate summary counts and AI live badge", () => {
    const items: QueueItem[] = [
      makeItem("m1", "low", false),
      makeItem("m2", "medium", true),
      makeItem("m3", "critical", true),
      makeItem("m4", "high", false)
    ];

    const meta: TriageMeta = {
      promptVersion: "extractor.v2",
      aiConfigured: true,
      aiResults: 4,
      fallbackResults: 0,
      modelsUsed: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
      mode: "ai",
      circuitOpen: false
    };

    render(
      <QueuePanel
        items={items}
        meta={meta}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      "Critical (1)",
      "High (1)",
      "Medium (1)",
      "Low (1)"
    ]);

    expect(screen.getByText("Critical: 1")).toBeTruthy();
    expect(screen.getByText("High: 1")).toBeTruthy();
    expect(screen.getByText("Medium: 1")).toBeTruthy();
    expect(screen.getByText("Low: 1")).toBeTruthy();
    expect(screen.getByText("Needs verification: 2")).toBeTruthy();
    expect(
      screen.getByText("AI live · gemini-2.5-flash, gemini-2.5-flash-lite · prompt extractor.v2")
    ).toBeTruthy();
  });

  it("shows the Partial status badge when mode is partial", () => {
    const items: QueueItem[] = [makeItem("m1", "high", true), makeItem("m2", "low", false)];
    const meta: TriageMeta = {
      promptVersion: "extractor.v2",
      aiConfigured: true,
      aiResults: 1,
      fallbackResults: 1,
      modelsUsed: ["gemini-2.5-flash"],
      mode: "partial",
      circuitOpen: false
    };

    render(
      <QueuePanel
        items={items}
        meta={meta}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(screen.getByText("Partial: 1 of 2 by AI, rest are rule-based estimates")).toBeTruthy();
  });

  it("shows the Backup mode badge when aiConfigured is true and mode is backup", () => {
    const items: QueueItem[] = [makeItem("m1", "high", true)];
    const meta: TriageMeta = {
      promptVersion: "extractor.v2",
      aiConfigured: true,
      aiResults: 0,
      fallbackResults: 1,
      modelsUsed: [],
      mode: "backup",
      circuitOpen: true
    };

    render(
      <QueuePanel
        items={items}
        meta={meta}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(
      screen.getByText(
        "Backup mode: AI busy or unavailable, showing rule-based estimates. Every card needs human verification."
      )
    ).toBeTruthy();
  });

  it('shows "AI not configured, rule-based estimates only" when aiConfigured is false', () => {
    const items: QueueItem[] = [makeItem("m1", "high", true)];
    const meta: TriageMeta = {
      promptVersion: "extractor.v2",
      aiConfigured: false,
      aiResults: 0,
      fallbackResults: 1,
      modelsUsed: [],
      mode: "backup",
      circuitOpen: false
    };

    render(
      <QueuePanel
        items={items}
        meta={meta}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(screen.getByText("AI not configured, rule-based estimates only")).toBeTruthy();
  });

  it("shows batch deduper totals in header and skipReason when AI is skipped", () => {
    const items: QueueItem[] = [makeItem("m1", "high", true)];
    const meta: TriageMeta = {
      promptVersion: "extractor.v2",
      aiConfigured: true,
      aiResults: 0,
      fallbackResults: 1,
      modelsUsed: [],
      mode: "backup",
      circuitOpen: true,
      skipReason: "circuit open (3 failed requests, retry in 18 s)",
      deduperStats: { pairsChecked: 4, merged: 3 }
    };

    render(
      <QueuePanel
        items={items}
        meta={meta}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(screen.getByText("4 pairs checked, 3 merged")).toBeTruthy();
    expect(screen.getByText(/circuit open \(3 failed requests, retry in 18 s\)/)).toBeTruthy();
  });
});
