// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../client/src/App.js";
import { DEFAULT_PLACES } from "../client/src/data/places.js";
import type { TriageResult } from "../server/src/triage/schema.js";

const SAMPLE_RESULT: TriageResult = {
  id: "m1",
  originalText: "Water rising near Haldia",
  report: {
    id: "m1",
    language: "english",
    location: "Haldia",
    peopleCount: 3,
    injuries: [],
    resourcesNeeded: ["rescue_boat"],
    urgency: "critical",
    confidence: 0.9,
    reason: "Flooding reported.",
    evidence: ["Haldia"],
    flags: []
  },
  source: "ai",
  needsVerification: true,
  verificationReasons: ["Critical urgency"],
  vulnerableGroups: [],
  priorityScore: 90,
  responseTarget: "15 min",
  place: { key: "haldia", name: "Haldia" },
  placeVerified: false,
  duplicateOf: null,
  duplicates: [],
  mergeReason: null,
  suggestions: [],
  trace: [{ agent: "Extractor", version: "v1", source: "ai", model: "gemini-2.5-flash" }]
};

describe("Keyboard navigation and Escape handling", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url === "/api/health") {
          return new Response(JSON.stringify({ status: "ok", service: "crisissense" }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (url === "/api/places") {
          return new Response(JSON.stringify({ version: "gazetteer.v1", places: DEFAULT_PLACES }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (url === "/api/triage") {
          return new Response(
            JSON.stringify({
              results: [SAMPLE_RESULT],
              meta: {
                promptVersion: "extractor.v2",
                aiConfigured: true,
                aiResults: 1,
                fallbackResults: 0,
                modelsUsed: ["gemini-2.5-flash"],
                mode: "ai",
                circuitOpen: false
              }
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("Not Found", { status: 404 });
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("reaches skip link, language select, tabs, textarea, Triage submit, and card Confirm/Edit/Reject in Tab order and closes Edit on Escape", async () => {
    const user = userEvent.setup();
    render(<App />);

    // 1. Skip link -> Language select -> Triage tab -> Textarea
    await user.tab();
    expect(document.activeElement?.textContent).toBe("Skip to queue");

    await user.tab();
    expect(document.activeElement?.id).toBe("ui-lang-select");

    await user.tab();
    expect(document.activeElement?.id).toBe("tab-triage");

    await user.tab();
    expect(document.activeElement?.id).toBe("triage-messages");

    // Type a message, Tab to Triage messages button, and activate with Space/Enter
    await user.type(document.activeElement as HTMLElement, "Water rising near Haldia");
    await user.tab();
    const triageButton = screen.getByRole("button", { name: "Triage messages" });
    expect(document.activeElement).toBe(triageButton);

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Confirm report m1" })).toBeTruthy();
    });

    // Tab forward from Triage submit through card controls and verify Confirm -> Edit -> Reject order
    const confirmBtn = screen.getByRole("button", { name: "Confirm report m1" });
    const editBtn = screen.getByRole("button", { name: "Edit report m1" });
    const rejectBtn = screen.getByRole("button", { name: "Reject report m1" });

    let safetyCounter = 0;
    while (document.activeElement !== confirmBtn && safetyCounter < 20) {
      await user.tab();
      safetyCounter += 1;
    }
    expect(document.activeElement).toBe(confirmBtn);

    await user.tab();
    expect(document.activeElement).toBe(editBtn);

    await user.tab();
    expect(document.activeElement).toBe(rejectBtn);

    // Move back to Edit button, activate via Space, press Escape -> closes edit form and restores focus to Edit button
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(editBtn);

    await user.keyboard(" ");
    const urgencySelect = await screen.findByLabelText("Urgency");
    expect(urgencySelect).toBeTruthy();
    expect(document.activeElement).toBe(urgencySelect);

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByLabelText("Urgency")).toBeNull();
    });
    expect(document.activeElement).toBe(editBtn);
  });
});
