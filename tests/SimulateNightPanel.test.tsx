// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SimulateNightPanel } from "../client/src/components/SimulateNightPanel.js";
import type { TriageMeta } from "../client/src/state/queueReducer.js";
import type { TriageResult } from "../server/src/triage/schema.js";

function makeWaveResponse(count: number, mode: TriageMeta["mode"] = "ai") {
  const results: TriageResult[] = Array.from({ length: count }, (_, idx) => ({
    id: `m${idx + 1}`,
    originalText: `Message ${idx + 1}`,
    report: {
      id: `m${idx + 1}`,
      language: "english",
      location: "Haldia",
      peopleCount: null,
      injuries: [],
      resourcesNeeded: [],
      urgency: "high",
      confidence: 0.85,
      reason: "Test reason",
      evidence: ["Haldia"],
      flags: []
    },
    source: mode === "backup" ? "fallback" : "ai",
    needsVerification: false,
    verificationReasons: [],
    vulnerableGroups: [],
    priorityScore: 65,
    responseTarget: "1 hour",
    place: { key: "haldia", name: "Haldia" },
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: []
  }));

  const meta: TriageMeta = {
    promptVersion: "extractor.v2",
    aiConfigured: true,
    aiResults: mode === "backup" ? 0 : count,
    fallbackResults: mode === "backup" ? count : 0,
    modelsUsed: mode === "backup" ? [] : ["gemini-2.5-flash"],
    mode,
    circuitOpen: false
  };

  return { results, meta };
}

describe("SimulateNightPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("plays, advances clock at chosen speed, posts due wave once, logs and appends", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => makeWaveResponse(6, "ai")
    }));
    vi.stubGlobal("fetch", fetchMock);

    const onAppendWave = vi.fn();
    render(<SimulateNightPanel onAppendWave={onAppendWave} />);

    expect(screen.getByText(/Simulated time 21:00/)).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "5x" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    // Wave 1 starts at 21:02 (2 simMinutes). At 5x speed, 250 ms = 1.25 simMin, 500 ms = 2.5 simMin.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onAppendWave).toHaveBeenCalledTimes(1);
    expect(onAppendWave.mock.calls[0]?.[0]).toBe(1);
    const logList = screen.getByRole("list");
    expect(within(logList).getByText(/Wave 1 complete \(AI pipeline\)\./)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText(/Simulated time 21:00/)).toBeTruthy();
  });

  it("retries a failed wave once after 10 seconds and then continues", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary network error"))
      .mockResolvedValue({
        ok: true,
        json: async () => makeWaveResponse(6, "backup")
      });
    vi.stubGlobal("fetch", fetchMock);

    const onAppendWave = vi.fn();
    render(<SimulateNightPanel onAppendWave={onAppendWave} />);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    // At 1x speed, 2000 ms reaches 21:02 -> triggers wave 1, which fails first attempt
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logList = screen.getByRole("list");
    expect(within(logList).getByText(/Wave 1 failed — retrying once in 10 s…/)).toBeTruthy();

    // Advance 10 s for the retry
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onAppendWave).toHaveBeenCalledTimes(1);
    expect(within(logList).getByText(/Wave 1 complete \(Rule backup\)\./)).toBeTruthy();
  });

  it("sends up to 20 newest open primary cards as knownIncidents, excluding rejected and already merged", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => makeWaveResponse(6, "ai")
    }));
    vi.stubGlobal("fetch", fetchMock);

    const baseItem = makeWaveResponse(1, "ai").results[0]!;
    const existingItems = [
      { ...baseItem, id: "w1-rejected", operatorStatus: "Rejected" as const },
      {
        ...baseItem,
        id: "w1-merged",
        duplicateOf: "w1-open-1",
        operatorStatus: "Pending" as const
      },
      ...Array.from({ length: 22 }, (_, i) => ({
        ...baseItem,
        id: `w1-open-${i + 1}`,
        originalText: `Open incident ${i + 1}`,
        operatorStatus: (i === 0 ? "Confirmed by operator" : "Pending") as
          "Confirmed by operator" | "Pending"
      }))
    ];

    render(<SimulateNightPanel onAppendWave={vi.fn()} existingItems={existingItems} />);

    fireEvent.click(screen.getByRole("radio", { name: "5x" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const bodyText = (fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body ?? "{}";
    const parsedBody = JSON.parse(bodyText) as {
      knownIncidents?: Array<{ id: string; text: string }>;
    };
    expect(parsedBody.knownIncidents).toHaveLength(20);
    expect(parsedBody.knownIncidents?.[0]?.id).toBe("w1-open-3");
    expect(parsedBody.knownIncidents?.[19]?.id).toBe("w1-open-22");
  });
});
