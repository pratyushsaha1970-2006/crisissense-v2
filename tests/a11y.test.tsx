// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { DEFAULT_PLACES } from "../client/src/data/places.js";
import { LANGUAGE_STORAGE_KEY } from "../client/src/i18n/i18n.js";
import type { TriageResult } from "../server/src/triage/schema.js";

vi.mock("leaflet/dist/leaflet.css", () => ({}));

vi.mock("leaflet", () => {
  const layerGroupObj = {
    addTo: vi.fn(() => layerGroupObj),
    clearLayers: vi.fn()
  };
  const mapObj = {
    remove: vi.fn()
  };
  const tileLayerObj = {
    addTo: vi.fn(() => tileLayerObj)
  };
  const L = {
    map: vi.fn(() => mapObj),
    tileLayer: vi.fn(() => tileLayerObj),
    layerGroup: vi.fn(() => layerGroupObj),
    circleMarker: vi.fn(() => {
      const marker = {
        bindTooltip: vi.fn(() => marker),
        bindPopup: vi.fn(() => marker),
        addTo: vi.fn(() => marker)
      };
      return marker;
    })
  };
  return { default: L, ...L };
});

import App from "../client/src/App.js";

const SAMPLE_RESULTS: TriageResult[] = [
  {
    id: "m1",
    originalText: "3 people trapped on roof in Haldia, water rising",
    report: {
      id: "m1",
      language: "english",
      location: "Haldia",
      peopleCount: 3,
      injuries: [],
      resourcesNeeded: ["rescue_boat", "evacuation"],
      urgency: "critical",
      confidence: 0.92,
      reason: "People trapped on roof with rising flood water.",
      evidence: ["3 people", "Haldia"],
      flags: []
    },
    source: "ai",
    needsVerification: true,
    verificationReasons: ["Critical urgency requires operator review"],
    vulnerableGroups: [],
    priorityScore: 92,
    responseTarget: "15 min",
    place: { key: "haldia", name: "Haldia" },
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [
      {
        unitId: "water_rescue_boat",
        label: "NDRF/SDRF water rescue boat team",
        rationale: "Trapped by water."
      }
    ],
    trace: [{ agent: "Extractor", version: "v1", source: "ai", model: "gemini-2.5-flash" }]
  },
  {
    id: "m2",
    originalText: "Need insulin and drinking water near Tamluk",
    report: {
      id: "m2",
      language: "english",
      location: "Tamluk",
      peopleCount: 1,
      injuries: [],
      resourcesNeeded: ["medical_team", "drinking_water"],
      urgency: "high",
      confidence: 0.88,
      reason: "Diabetic patient needs insulin.",
      evidence: ["Tamluk", "insulin"],
      flags: []
    },
    source: "ai",
    needsVerification: false,
    verificationReasons: [],
    vulnerableGroups: ["medical_dependency"],
    priorityScore: 72,
    responseTarget: "1 hour",
    place: { key: "tamluk", name: "Tamluk" },
    placeVerified: true,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: [{ agent: "Extractor", version: "v1", source: "ai", model: "gemini-2.5-flash" }]
  },
  {
    id: "m3",
    originalText: "Power outage in Contai since morning",
    report: {
      id: "m3",
      language: "english",
      location: "Contai",
      peopleCount: null,
      injuries: [],
      resourcesNeeded: ["power_restoration"],
      urgency: "medium",
      confidence: 0.85,
      reason: "Local power outage reported.",
      evidence: ["Contai"],
      flags: []
    },
    source: "ai",
    needsVerification: false,
    verificationReasons: [],
    vulnerableGroups: [],
    priorityScore: 45,
    responseTarget: "4 hours",
    place: { key: "contai", name: "Contai" },
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: [{ agent: "Extractor", version: "v1", source: "ai", model: "gemini-2.5-flash" }]
  }
];

async function runAxe(container: HTMLElement) {
  // jsdom cannot compute visual color contrast; color-contrast is verified in Lighthouse instead.
  return axe.run(container, {
    rules: {
      "color-contrast": { enabled: false }
    }
  });
}

describe("Accessibility audit (axe-core)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = "en";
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
              results: SAMPLE_RESULTS,
              meta: {
                promptVersion: "extractor.v2",
                aiConfigured: true,
                aiResults: 3,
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

  it("has zero axe violations across all tabs (Triage with 3 results, Simulate Night, Trust, Map) and all languages (en, hi, bn)", async () => {
    const { container } = render(<App />);

    // First focusable element must be Skip to queue link; exactly one h1
    const firstFocusable = container.querySelector("a, button, select, input, textarea");
    expect(firstFocusable?.textContent).toBe("Skip to queue");
    expect(container.querySelectorAll("h1")).toHaveLength(1);

    // Load 3 sample results in Triage tab
    const textarea = container.querySelector("textarea#triage-messages") as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: {
        value: SAMPLE_RESULTS.map((r) => r.originalText).join("\n")
      }
    });
    const form = textarea.closest("form")!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getAllByRole("article")).toHaveLength(3);
    });

    const languages = ["en", "hi", "bn"] as const;
    for (const lang of languages) {
      const langSelect = container.querySelector("select#ui-lang-select") as HTMLSelectElement;
      fireEvent.change(langSelect, { target: { value: lang } });
      expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe(lang);

      for (const tabId of ["triage", "simulate", "trust", "map"] as const) {
        const tab = container.querySelector(`button#tab-${tabId}`) as HTMLButtonElement;
        fireEvent.click(tab);

        if (tabId === "map") {
          await waitFor(() => {
            expect(container.querySelector("table#verified-places-table")).toBeTruthy();
          });
        }

        const results = await runAxe(container);
        expect(
          results.violations,
          `axe violations in lang=${lang}, tab=${tabId}: ${JSON.stringify(results.violations)}`
        ).toEqual([]);
      }
    }
  }, 30_000);
});
