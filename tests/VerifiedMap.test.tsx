// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QueueItem } from "../client/src/state/queueReducer.js";
import { DEFAULT_PLACES } from "../client/src/data/places.js";

interface MockMarkerRecord {
  latlng: [number, number];
  options: Record<string, unknown>;
  tooltipText: string | null;
  popupEl: HTMLElement | string | null;
}

const mockLeafletState = {
  mapCalls: [] as Array<{ container: HTMLElement; options: Record<string, unknown> }>,
  tileCalls: [] as Array<{ url: string; options: Record<string, unknown> }>,
  markers: [] as MockMarkerRecord[],
  clearedCount: 0,
  removedCount: 0
};

vi.mock("leaflet/dist/leaflet.css", () => ({}));

vi.mock("leaflet", () => {
  const layerGroupObj = {
    addTo: vi.fn(() => layerGroupObj),
    clearLayers: vi.fn(() => {
      mockLeafletState.clearedCount += 1;
      mockLeafletState.markers = [];
    })
  };

  const mapObj = {
    remove: vi.fn(() => {
      mockLeafletState.removedCount += 1;
    })
  };

  const tileLayerObj = {
    addTo: vi.fn(() => tileLayerObj)
  };

  const L = {
    map: vi.fn((container: HTMLElement, options: Record<string, unknown>) => {
      mockLeafletState.mapCalls.push({ container, options });
      return mapObj;
    }),
    tileLayer: vi.fn((url: string, options: Record<string, unknown>) => {
      mockLeafletState.tileCalls.push({ url, options });
      return tileLayerObj;
    }),
    layerGroup: vi.fn(() => layerGroupObj),
    circleMarker: vi.fn((latlng: [number, number], options: Record<string, unknown>) => {
      const record: MockMarkerRecord = {
        latlng,
        options,
        tooltipText: null,
        popupEl: null
      };
      const marker = {
        bindTooltip: vi.fn((text: string) => {
          record.tooltipText = text;
          return marker;
        }),
        bindPopup: vi.fn((el: HTMLElement | string) => {
          record.popupEl = el;
          return marker;
        }),
        addTo: vi.fn(() => {
          mockLeafletState.markers.push(record);
          return marker;
        })
      };
      return marker;
    })
  };

  return { default: L, ...L };
});

import { VerifiedMap } from "../client/src/components/VerifiedMap.js";

function makeCard(id: string, overrides: Partial<QueueItem> = {}): QueueItem {
  return {
    id,
    originalText: "Water rising near Haldia",
    report: {
      id,
      language: "english",
      location: "Haldia",
      peopleCount: 2,
      injuries: [],
      resourcesNeeded: ["rescue_boat"],
      urgency: "critical",
      confidence: 0.9,
      reason: "Water rising.",
      evidence: ["Haldia"],
      flags: []
    },
    source: "ai",
    needsVerification: false,
    verificationReasons: [],
    vulnerableGroups: [],
    priorityScore: 90,
    responseTarget: "15 min",
    place: { key: "haldia", name: "Haldia" },
    placeVerified: false,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    suggestions: [],
    trace: [],
    operatorStatus: "Pending",
    ...overrides
  };
}

describe("VerifiedMap component", () => {
  beforeEach(() => {
    mockLeafletState.mapCalls = [];
    mockLeafletState.tileCalls = [];
    mockLeafletState.markers = [];
    mockLeafletState.clearedCount = 0;
    mockLeafletState.removedCount = 0;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows no markers when nothing is verified and updates live across confirm, multi-report place grouping, null-place cards, and reject", async () => {
    const onShowInQueue = vi.fn();

    // 1. Unverified card -> 0 markers
    const unverified = makeCard("m1", { placeVerified: false });
    const { rerender } = render(
      <VerifiedMap items={[unverified]} places={DEFAULT_PLACES} onShowInQueue={onShowInQueue} />
    );

    await waitFor(() => {
      expect(mockLeafletState.mapCalls).toHaveLength(1);
    });

    expect(mockLeafletState.tileCalls[0]?.url).toBe(
      "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
    );
    expect(mockLeafletState.tileCalls[0]?.options.attribution).toBe("© OpenStreetMap contributors");
    expect(mockLeafletState.tileCalls[0]?.options.maxZoom).toBe(15);
    expect(mockLeafletState.mapCalls[0]?.options.zoom).toBe(9);
    expect(mockLeafletState.markers).toHaveLength(0);
    expect(
      screen.getByText(
        "1 reports are not on the map: waiting for operator verification or place unknown."
      )
    ).toBeTruthy();

    // 2. Confirm m1 -> adds 1 marker for Haldia
    const confirmed1 = makeCard("m1", {
      placeVerified: true,
      operatorStatus: "Confirmed by operator"
    });
    rerender(
      <VerifiedMap items={[confirmed1]} places={DEFAULT_PLACES} onShowInQueue={onShowInQueue} />
    );

    await waitFor(() => {
      expect(mockLeafletState.markers).toHaveLength(1);
    });
    expect(mockLeafletState.markers[0]?.tooltipText).toBe("Haldia: 1 critical (1 verified report)");

    // 3. Two verified reports at Haldia + one null-place card -> STILL 1 marker with count 2
    const confirmed2 = makeCard("m2", {
      placeVerified: true,
      operatorStatus: "Confirmed by operator",
      priorityScore: 70,
      report: { ...makeCard("m2").report, urgency: "high" }
    });
    const unknownPlaceCard = makeCard("m3", {
      place: null,
      placeVerified: true,
      report: { ...makeCard("m3").report, location: "Somewhere unknown" }
    });
    rerender(
      <VerifiedMap
        items={[confirmed1, confirmed2, unknownPlaceCard]}
        places={DEFAULT_PLACES}
        onShowInQueue={onShowInQueue}
      />
    );

    await waitFor(() => {
      expect(mockLeafletState.markers).toHaveLength(1);
      expect(mockLeafletState.markers[0]?.tooltipText).toBe(
        "Haldia: 1 critical, 1 high (2 verified reports)"
      );
    });
    expect(mockLeafletState.markers[0]?.popupEl instanceof HTMLElement).toBe(true);
    expect((mockLeafletState.markers[0]?.popupEl as HTMLElement).textContent).toBe(
      "Haldia: 1 critical, 1 high (2 verified reports)"
    );
    expect(
      screen.getByText(
        "1 reports are not on the map: waiting for operator verification or place unknown."
      )
    ).toBeTruthy();

    // Table matches markers and Show in queue triggers callback for highest-urgency item
    const table = screen.getByRole("table", { name: "Verified places" });
    expect(table.textContent).toContain("Haldia");
    fireEvent.click(
      screen.getByRole("button", { name: "Show verified reports for Haldia in queue" })
    );
    expect(onShowInQueue).toHaveBeenCalledWith("m1");

    // 4. Rejecting both removes the marker
    rerender(
      <VerifiedMap
        items={[
          { ...confirmed1, operatorStatus: "Rejected" },
          { ...confirmed2, operatorStatus: "Rejected" }
        ]}
        places={DEFAULT_PLACES}
        onShowInQueue={onShowInQueue}
      />
    );

    await waitFor(() => {
      expect(mockLeafletState.markers).toHaveLength(0);
    });
  });
});
