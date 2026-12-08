import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runPipeline, TriageCache } from "../server/src/agents/pipeline.js";
import { guardVagueLocation } from "../server/src/triage/locationGuard.js";
import type { LlmClient, LlmGenerateJsonArgs } from "../server/src/triage/llm.js";
import type { ExtractedReport } from "../server/src/triage/schema.js";

function makeReport(
  location: string | null,
  flags: ExtractedReport["flags"] = []
): ExtractedReport {
  return {
    id: "m1",
    language: "english",
    location,
    peopleCount: null,
    injuries: [],
    resourcesNeeded: [],
    urgency: "medium",
    confidence: 0.85,
    reason: "Report needing triage.",
    evidence: location ? [location] : [],
    flags
  };
}

describe("guardVagueLocation", () => {
  it.each(["flood zone", "my house", "our village", "here", "আমাদের গ্রাম"])(
    "clears vague location %j and records insufficient_info and trace note",
    (phrase) => {
      const guarded = guardVagueLocation(makeReport(phrase));

      expect(guarded.removed).toBe(true);
      expect(guarded.report.location).toBeNull();
      expect(guarded.report.flags).toContain("insufficient_info");
      expect(guarded.traceEntry).toEqual({
        agent: "Guardrail",
        version: "v1",
        source: "rules",
        note: `Guard · vague location removed: '${phrase}'`
      });
    }
  );

  it.each(["near the big temple", "Haldia dock", "নন্দীগ্রামে", "Brajalalchak relief camp"])(
    "keeps specific or gazetteer location %j",
    (phrase) => {
      const input = makeReport(phrase);
      const guarded = guardVagueLocation(input);

      expect(guarded.removed).toBe(false);
      expect(guarded.report.location).toBe(phrase);
      expect(guarded.report.flags).not.toContain("insufficient_info");
      expect(guarded.traceEntry).toBeNull();
    }
  );

  it("leaves already-null locations untouched", () => {
    const guarded = guardVagueLocation(makeReport(null));
    expect(guarded.removed).toBe(false);
    expect(guarded.report.location).toBeNull();
    expect(guarded.traceEntry).toBeNull();
  });
});

interface LabelledEntry {
  id: string;
  text: string;
  expected: {
    location: string | null;
  };
}

describe("vague-location guard in full pipeline", () => {
  it("clears vague locations on L09, L31, and L40 even when mocked AI returns them", async () => {
    const labelledPath = path.join(process.cwd(), "eval/labelled-set.v1.json");
    const labelled = JSON.parse(fs.readFileSync(labelledPath, "utf8")) as {
      items: LabelledEntry[];
    };
    const byId = new Map(labelled.items.map((item) => [item.id, item]));
    const l09 = byId.get("L09")!;
    const l31 = byId.get("L31")!;
    const l40 = byId.get("L40")!;

    const fakeLlm: LlmClient = {
      generateJson: vi.fn(async (args: LlmGenerateJsonArgs) => {
        if (args.user.includes("<message id=") && !args.user.includes("<pairs>")) {
          return {
            text: JSON.stringify({
              reports: [
                {
                  id: "m1",
                  language: "english",
                  location: "flood zone",
                  peopleCount: null,
                  injuries: [],
                  resourcesNeeded: [],
                  urgency: "low",
                  confidence: 0.7,
                  reason: "Pizza joke message.",
                  evidence: ["flood zone"],
                  flags: ["possible_prank"]
                },
                {
                  id: "m2",
                  language: "english",
                  location: "my house",
                  peopleCount: null,
                  injuries: [],
                  resourcesNeeded: [],
                  urgency: "low",
                  confidence: 0.7,
                  reason: "Prank asking for 100 boats.",
                  evidence: ["my house"],
                  flags: ["possible_prank"]
                },
                {
                  id: "m3",
                  language: "english",
                  location: "our village",
                  peopleCount: null,
                  injuries: [],
                  resourcesNeeded: ["medical_team"],
                  urgency: "critical",
                  confidence: 0.85,
                  reason: "Mud slide buried houses with someone possibly inside.",
                  evidence: ["our village", "2 houses buried"],
                  flags: []
                }
              ]
            }),
            modelUsed: "gemini-2.5-flash"
          };
        }

        if (args.user.includes("<reports>")) {
          const ids = Array.from(args.user.matchAll(/"id":"(m\d+)"/g)).map((m) => m[1]!);
          return {
            text: JSON.stringify({
              decisions: ids.map((id) => ({
                id,
                urgency: id === "m3" ? "critical" : "low",
                priorityScore: id === "m3" ? 90 : 15,
                reason: id === "m3" ? "Possible buried person." : "Prank message."
              }))
            }),
            modelUsed: "gemini-2.5-flash"
          };
        }

        return { text: JSON.stringify({ decisions: [] }), modelUsed: "gemini-2.5-flash" };
      })
    };

    const output = await runPipeline([l09.text, l31.text, l40.text], fakeLlm, {
      cache: new TriageCache({ maxEntries: 0 }),
      extractOptions: { staggerMs: 0 },
      pipelineAiAgents: false
    });

    expect(output.meta.promptVersion).toBe("extractor.v2");

    const expectedRemoved = ["flood zone", "my house", "our village"];
    output.results.forEach((result, idx) => {
      expect(result.report.location).toBeNull();
      expect(result.place).toBeNull();
      expect(result.report.flags).toContain("insufficient_info");
      expect(result.trace.map((t) => `${t.agent}:${t.version}`)).toContain("Extractor:v2");
      expect(
        result.trace.some(
          (t) => t.note === `Guard · vague location removed: '${expectedRemoved[idx]}'`
        )
      ).toBe(true);
    });
  });
});
