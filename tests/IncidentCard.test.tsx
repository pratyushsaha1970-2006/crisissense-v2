// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../client/src/App.js";
import { IncidentCard } from "../client/src/components/IncidentCard.js";
import type { QueueItem } from "../client/src/state/queueReducer.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeItem(overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    id: "m2",
    originalText: "<img src=x onerror=alert(1)>",
    report: {
      id: "m2",
      language: "english",
      location: null,
      peopleCount: null,
      injuries: [],
      resourcesNeeded: ["rescue_boat"],
      urgency: "critical",
      confidence: 0.45,
      reason: "People trapped in rising water.",
      evidence: [],
      flags: []
    },
    source: "fallback",
    needsVerification: true,
    verificationReasons: [
      "Rule-based fallback used",
      "critical urgency without a verified location"
    ],
    vulnerableGroups: [],
    priorityScore: 85,
    responseTarget: "15 min",
    place: null,
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: [
      { agent: "Extractor", version: "v1", source: "rules" },
      { agent: "Prioritizer", version: "v1", source: "rules" },
      { agent: "Deduper", version: "v1", source: "rules" },
      { agent: "Planner", version: "v1", source: "rules" },
      { agent: "Auditor", version: "v1", source: "rules" }
    ],
    operatorStatus: "Pending",
    ...overrides
  };
}

describe("IncidentCard", () => {
  it('renders "Unknown" when location is null and renders XSS payload as literal text without an <img> element', () => {
    render(
      <IncidentCard
        item={makeItem()}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    const unknowns = screen.getAllByText("Unknown");
    expect(unknowns.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it("shows Needs human verification badge and verification reasons", () => {
    render(
      <IncidentCard
        item={makeItem()}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(screen.getByText("Needs human verification")).toBeTruthy();
    expect(screen.getByText("Rule-based fallback used")).toBeTruthy();
    expect(screen.getByText("critical urgency without a verified location")).toBeTruthy();
  });

  it("rejects people = -1 and 2.5 in the inline Edit form", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    render(
      <IncidentCard
        item={makeItem()}
        onConfirm={vi.fn()}
        onEdit={onEdit}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: "Edit report m2" }));
    const peopleInput = screen.getByLabelText("People (empty = Unknown)");

    await user.clear(peopleInput);
    await user.type(peopleInput, "-1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();

    await user.clear(peopleInput);
    await user.type(peopleInput, "2.5");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();

    await user.clear(peopleInput);
    await user.type(peopleInput, "3");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenCalledWith("m2", {
      urgency: "critical",
      location: null,
      peopleCount: 3
    });
  });

  it("exposes accessible names on operator buttons", () => {
    render(
      <IncidentCard
        item={makeItem()}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Confirm report m2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit report m2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject report m2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry report m2 with AI" })).toBeTruthy();
  });

  it("renders non-empty evidence quotes inside <li> and never renders an empty <li>", () => {
    const item = makeItem({
      originalText: "Help near Haldia dock, call [PHONE]",
      report: {
        ...makeItem().report,
        evidence: ["Haldia dock", "", "   "]
      }
    });

    const { container } = render(
      <IncidentCard
        item={item}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    const evidenceItems = Array.from(details!.querySelectorAll("li"));
    expect(evidenceItems).toHaveLength(1);
    expect(evidenceItems[0]?.textContent).toBe("Haldia dock");
  });

  it("Retry with AI posts single message and updates card on AI success or announces busy when fallback", async () => {
    const user = userEvent.setup();

    const fallbackItem = {
      id: "m1",
      originalText: "3 jon atke ache near Haldia dock",
      report: {
        id: "m1",
        language: "other",
        location: null,
        peopleCount: 3,
        injuries: [],
        resourcesNeeded: [],
        urgency: "critical",
        confidence: 0.3,
        reason: "AI unavailable, rule-based estimate: matched atke",
        evidence: [],
        flags: []
      },
      source: "fallback",
      needsVerification: true,
      verificationReasons: ["Rule-based fallback used"],
      vulnerableGroups: ["elderly"],
      priorityScore: 87,
      responseTarget: "15 min",
      place: null,
      placeVerified: false,
      duplicateOf: null,
      duplicates: [],
      mergeReason: null,
      suggestions: [],
      trace: [
        { agent: "Extractor", version: "v1", source: "rules" },
        { agent: "Prioritizer", version: "v1", source: "rules" },
        { agent: "Deduper", version: "v1", source: "rules" },
        { agent: "Planner", version: "v1", source: "rules" },
        { agent: "Auditor", version: "v1", source: "rules" }
      ]
    };

    const aiItem = {
      id: "m1",
      originalText: "3 jon atke ache near Haldia dock",
      report: {
        id: "m1",
        language: "code_mixed",
        location: "Haldia dock",
        peopleCount: 3,
        injuries: [],
        resourcesNeeded: ["rescue_boat"],
        urgency: "critical",
        confidence: 0.93,
        reason: "Three people trapped near Haldia dock.",
        evidence: ["3 jon", "Haldia dock"],
        flags: []
      },
      source: "ai",
      needsVerification: false,
      verificationReasons: [],
      vulnerableGroups: ["elderly"],
      priorityScore: 93,
      responseTarget: "15 min",
      place: { key: "haldia", name: "Haldia" },
      placeVerified: false,
      duplicateOf: null,
      duplicates: [],
      mergeReason: null,
      suggestions: [],
      trace: [
        { agent: "Extractor", version: "v1", source: "ai", model: "gemini-2.5-flash" },
        { agent: "Prioritizer", version: "v1", source: "ai", model: "gemini-2.5-flash" },
        { agent: "Deduper", version: "v1", source: "rules" },
        { agent: "Planner", version: "v1", source: "ai", model: "gemini-2.5-flash" },
        { agent: "Auditor", version: "v1", source: "ai", model: "gemini-2.5-flash", note: "pass" }
      ]
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/health") {
        return new Response(JSON.stringify({ status: "ok", service: "crisissense" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      if (url === "/api/triage") {
        const callIndex = fetchMock.mock.calls.filter(
          (c) => (typeof c[0] === "string" ? c[0] : c[0].toString()) === "/api/triage"
        ).length;

        if (callIndex === 1) {
          return new Response(
            JSON.stringify({
              results: [fallbackItem],
              meta: {
                promptVersion: "extractor.v2",
                aiConfigured: true,
                aiResults: 0,
                fallbackResults: 1,
                cached: 0,
                modelsUsed: [],
                mode: "backup",
                circuitOpen: false
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (callIndex === 2) {
          // Retry #1 still returns fallback -> announces busy
          return new Response(
            JSON.stringify({
              results: [fallbackItem],
              meta: {
                promptVersion: "extractor.v2",
                aiConfigured: true,
                aiResults: 0,
                fallbackResults: 1,
                cached: 0,
                modelsUsed: [],
                mode: "backup",
                circuitOpen: false
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // Retry #2 returns AI result -> replaces card
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          messages: ["3 jon atke ache near Haldia dock"]
        });
        return new Response(
          JSON.stringify({
            results: [aiItem],
            meta: {
              promptVersion: "extractor.v2",
              aiConfigured: true,
              aiResults: 1,
              fallbackResults: 0,
              cached: 0,
              modelsUsed: ["gemini-2.5-flash"],
              mode: "ai",
              circuitOpen: false
            }
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<App />);

    const textarea = screen.getByLabelText("Incoming messages (one per line)");
    await user.type(textarea, "3 jon atke ache near Haldia dock");
    await user.click(screen.getByRole("button", { name: "Triage messages" }));

    const retryBtn = await screen.findByRole("button", { name: "Retry report m1 with AI" });
    expect(screen.getByText("Elderly")).toBeTruthy();
    await user.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText("AI still busy, try again in a minute")).toBeTruthy();
    });

    await user.click(screen.getByRole("button", { name: "Retry report m1 with AI" }));

    await waitFor(() => {
      expect(screen.getByText("AI · extractor.v2")).toBeTruthy();
    });
    expect(screen.getAllByText("Haldia dock").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("button", { name: "Retry report m1 with AI" })).toBeNull();
  });

  it("displays relatedTo notice when AI merge was vetoed", () => {
    const item = makeItem({
      relatedTo: ["w2-m1"],
      relatedReason: "different people count"
    });

    render(
      <IncidentCard
        item={item}
        onConfirm={vi.fn()}
        onEdit={vi.fn()}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    expect(
      screen.getByText("Possibly related to w2-m1, not merged: different people count")
    ).toBeTruthy();
  });

  it("lets operator pick a verified Map place or clear to Not on the list (no pin) when editing", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const item = makeItem({
      place: { key: "haldia", name: "Haldia" },
      placeVerified: false,
      report: { ...makeItem().report, location: "Haldia dock", peopleCount: 2 }
    });

    render(
      <IncidentCard
        item={item}
        onConfirm={vi.fn()}
        onEdit={onEdit}
        onReject={vi.fn()}
        onUndoReject={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: "Edit report m2" }));
    const placeSelect = screen.getByLabelText("Map place") as HTMLSelectElement;
    expect(placeSelect.value).toBe("haldia");

    await user.selectOptions(placeSelect, "tamluk");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenLastCalledWith("m2", {
      urgency: "critical",
      location: "Haldia dock",
      peopleCount: 2,
      place: { key: "tamluk", name: "Tamluk" }
    });

    await user.click(screen.getByRole("button", { name: "Edit report m2" }));
    const placeSelect2 = screen.getByLabelText("Map place") as HTMLSelectElement;
    await user.selectOptions(placeSelect2, "");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onEdit).toHaveBeenLastCalledWith("m2", {
      urgency: "critical",
      location: "Haldia dock",
      peopleCount: 2,
      place: null
    });
  });
});
