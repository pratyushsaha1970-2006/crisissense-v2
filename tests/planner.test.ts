import { afterEach, describe, expect, it, vi } from "vitest";
import { run as runPlanner, type PlannerItemInput } from "../server/src/agents/planner.js";
import type { LlmClient } from "../server/src/triage/llm.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";
import { triage } from "../server/src/triage/triageService.js";

function makePlannerItem(
  id: string,
  text: string,
  overrides: Partial<ExtractedReport> = {},
  duplicateOf: string | null = null
): PlannerItemInput {
  return {
    id,
    maskedText: text,
    priorityScore: 85,
    vulnerableGroups: [],
    duplicateOf,
    report: {
      id,
      language: "english",
      location: "Haldia dock",
      peopleCount: 3,
      injuries: [],
      resourcesNeeded: [],
      urgency: "critical",
      confidence: 0.9,
      reason: "Trapped near Haldia dock.",
      evidence: ["Haldia dock"],
      flags: [],
      ...overrides
    }
  };
}

describe("planner agent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("drops unknown unitIds and caps suggestions at max 3 per incident", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async () => ({
        text: JSON.stringify({
          plans: [
            {
              id: "m1",
              suggestions: [
                { unitId: "helicopter_squad", rationale: "Invented unit should be dropped." },
                { unitId: "water_rescue_boat", rationale: "Extract people from flood water." },
                { unitId: "ambulance_108", rationale: "Treat trauma injuries." },
                { unitId: "civil_defence_evacuation", rationale: "Relocate stranded people." },
                { unitId: "relief_food", rationale: "Provide dry rations." }
              ]
            }
          ]
        }),
        modelUsed: "gemini-2.5-flash"
      }))
    };

    const out = await runPlanner(
      [makePlannerItem("m1", "3 people trapped in flood near Haldia dock")],
      { llm: fakeLlm, useAi: true }
    );

    expect(out[0]?.suggestions).toHaveLength(3);
    expect(out[0]?.suggestions.map((s) => s.unitId)).toEqual([
      "water_rescue_boat",
      "ambulance_108",
      "civil_defence_evacuation"
    ]);
    expect(out[0]?.traceEntry.source).toBe("ai");
  });

  it("deterministic fallback maps rescue_boat to boat team and gives prank no suggestions", async () => {
    const out = await runPlanner(
      [
        makePlannerItem("m1", "Water rising near Haldia dock", {
          resourcesNeeded: ["rescue_boat"]
        }),
        makePlannerItem("m2", "Haha free pizza lol", {
          urgency: "low",
          flags: ["possible_prank"]
        })
      ],
      { llm: null, useAi: false }
    );

    expect(out[0]?.suggestions[0]?.unitId).toBe("water_rescue_boat");
    expect(out[0]?.suggestions[0]?.label).toBe("NDRF/SDRF water rescue boat team");
    expect(out[1]?.suggestions).toEqual([]);
    expect(out[0]?.traceEntry.source).toBe("rules");
  });

  it("quotes matched phrases in deterministic rationales and excludes flood camp from boat rescue", async () => {
    const out = await runPlanner(
      [
        makePlannerItem("n34", "Snake bite in Moyna flood camp, 12 year old boy, leg swelling", {
          location: "Moyna",
          urgency: "critical",
          injuries: ["Snake bite"],
          resourcesNeeded: ["ambulance"]
        })
      ],
      { llm: null, useAi: false }
    );

    expect(out[0]?.suggestions.some((s) => s.unitId === "water_rescue_boat")).toBe(false);
    expect(out[0]?.suggestions[0]?.unitId).toBe("ambulance_108");
    expect(out[0]?.suggestions[0]?.rationale).toContain("'Snake bite'");
    expect(out[0]?.suggestions[0]?.rationale).toContain("'12 year old boy'");
  });

  it("requires both water word and rescue signal for boat team, routing house-flooding alone to evacuation", async () => {
    const plannerOut = await runPlanner(
      [
        makePlannerItem("h1", "पानी घर में घुस गया है", {
          location: null,
          urgency: "high",
          resourcesNeeded: []
        }),
        makePlannerItem("b1", "মহিষাদলে তিনজন ছাদে আটকে আছি নিচে জল ভর্তি", {
          location: "মহিষাদলে",
          urgency: "critical",
          resourcesNeeded: []
        })
      ],
      { llm: null, useAi: false }
    );

    expect(plannerOut[0]?.suggestions.some((s) => s.unitId === "water_rescue_boat")).toBe(false);
    expect(plannerOut[0]?.suggestions.some((s) => s.unitId === "civil_defence_evacuation")).toBe(
      true
    );
    expect(plannerOut[1]?.suggestions.some((s) => s.unitId === "water_rescue_boat")).toBe(true);

    const offlineTriage = await triage(
      ["पानी घर में घुस गया है", "মহিষাদলে তিনজন ছাদে আটকে আছি নিচে জল ভর্তি"],
      null
    );
    expect(
      offlineTriage.results[0]?.suggestions.some((s) => s.unitId === "water_rescue_boat")
    ).toBe(false);
    expect(
      offlineTriage.results[0]?.suggestions.some((s) => s.unitId === "civil_defence_evacuation")
    ).toBe(true);
    expect(
      offlineTriage.results[1]?.suggestions.some((s) => s.unitId === "water_rescue_boat")
    ).toBe(true);
  });
});
