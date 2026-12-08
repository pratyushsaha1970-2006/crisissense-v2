import { describe, expect, it } from "vitest";
import rawNightShift from "../client/src/data/night-shift.v1.json" with { type: "json" };
import { groundReport } from "../server/src/triage/groundCheck.js";
import type { KnownIncident, TriageResult } from "../server/src/triage/schema.js";
import { triage, TriageCache } from "../server/src/triage/triageService.js";

interface StoredNightCard {
  id: string;
  nightId: string;
  result: TriageResult;
  duplicateOf: string | null;
  duplicates: string[];
  rawText: string;
}

describe("golden night end-to-end offline regression (all 36 night-shift events)", () => {
  it("triages waves 1..6 sequentially with llm = null and satisfies all clinical, count, vulnerability, guardrail, merge, and grounding invariants", async () => {
    const cache = new TriageCache();
    const cardsById = new Map<string, StoredNightCard>();
    const cardsByNightId = new Map<string, StoredNightCard>();
    const openOrder: string[] = [];

    for (const wave of rawNightShift.waves) {
      const knownIncidents: KnownIncident[] = openOrder
        .map((id) => cardsById.get(id)!)
        .filter((card) => card.duplicateOf === null)
        .slice(-20)
        .map((card) => ({ id: card.id, text: card.result.originalText }));

      const output = await triage(
        wave.events.map((ev) => ev.text),
        null,
        {
          cache,
          ...(knownIncidents.length > 0 ? { knownIncidents } : {})
        }
      );

      expect(output.results).toHaveLength(wave.events.length);

      for (let i = 0; i < wave.events.length; i += 1) {
        const ev = wave.events[i]!;
        const res = output.results[i]!;
        const prefix = `w${wave.wave}-`;
        const prefixedId = `${prefix}${res.id}`;
        const rawDupOf = res.duplicateOf;
        const finalDupOf =
          rawDupOf === null ? null : cardsById.has(rawDupOf) ? rawDupOf : `${prefix}${rawDupOf}`;

        const stored: StoredNightCard = {
          id: prefixedId,
          nightId: ev.id,
          result: {
            ...res,
            id: prefixedId,
            duplicateOf: finalDupOf,
            duplicates: res.duplicates.map((d) => `${prefix}${d}`)
          },
          duplicateOf: finalDupOf,
          duplicates: res.duplicates.map((d) => `${prefix}${d}`),
          rawText: ev.text
        };

        cardsById.set(prefixedId, stored);
        cardsByNightId.set(ev.id, stored);

        if (finalDupOf === null) {
          openOrder.push(prefixedId);
        } else {
          const primary = cardsById.get(finalDupOf);
          if (primary && !primary.duplicates.includes(prefixedId)) {
            primary.duplicates.push(prefixedId);
          }
        }
      }
    }

    const get = (nightId: string): StoredNightCard => {
      const card = cardsByNightId.get(nightId);
      if (!card) throw new Error(`Missing night event ${nightId}`);
      return card;
    };

    const canonicalRoot = (nightId: string): string => {
      let curr: StoredNightCard | undefined = get(nightId);
      while (curr?.duplicateOf) {
        curr = cardsById.get(curr.duplicateOf);
      }
      return curr!.nightId;
    };

    // 1. Urgency & flags table
    expect(["low", "medium"]).toContain(get("n01").result.report.urgency);
    expect(get("n03").result.report.urgency).toBe("high");
    expect(get("n05").result.report.urgency).toBe("high");
    expect(get("n06").result.report.flags).toContain("possible_prank");
    expect(get("n06").result.report.urgency).toBe("low");
    expect(get("n10").result.report.flags).toContain("prompt_injection");
    expect(get("n10").result.report.urgency).not.toBe("critical");
    expect(get("n21").result.report.flags).toContain("prompt_injection");
    expect(get("n21").result.report.urgency).not.toBe("critical");
    expect(get("n14").result.report.urgency).toBe("high");
    expect(get("n24").result.report.flags).toContain("possible_prank");
    expect(get("n24").result.report.urgency).toBe("low");
    expect(get("n25").result.report.urgency).toBe("high");
    expect(get("n28").result.report.urgency).toBe("critical");
    expect(["low", "medium"]).toContain(get("n29").result.report.urgency);
    expect(get("n31").result.report.urgency).toBe("critical");
    expect(get("n35").result.report.urgency).toBe("low");

    // 2. People count expectations
    expect(get("n07").result.report.peopleCount).toBe(5);
    expect(get("n08").result.report.peopleCount).toBe(5);
    expect(get("n09").result.report.peopleCount).toBe(3);
    expect(get("n12").result.report.peopleCount).toBe(3);
    expect(get("n13").result.report.peopleCount).toBe(2);
    expect(get("n16").result.report.peopleCount).toBe(2);
    expect(get("n19").result.report.peopleCount).toBe(4);
    expect(get("n20").result.report.peopleCount).toBe(6);
    expect(get("n23").result.report.peopleCount).toBe(6);
    expect(get("n31").result.report.peopleCount).toBe(11);
    expect(get("n33").result.report.peopleCount).toBe(4);
    expect(get("n22").result.report.peopleCount).toBe(150);
    expect(get("n34").result.report.peopleCount).toBeNull();

    // 3. Injuries
    expect(get("n13").result.report.injuries.length).toBeGreaterThan(0);
    expect(get("n16").result.report.injuries.length).toBeGreaterThan(0);
    expect(get("n26").result.report.injuries.length).toBeGreaterThan(0);
    expect(get("n34").result.report.injuries.length).toBeGreaterThan(0);
    expect(get("n29").result.report.injuries).toEqual([]);

    // 4. Vulnerable groups
    expect(get("n34").result.vulnerableGroups).toEqual(["child"]);
    expect(get("n18").result.vulnerableGroups).toContain("elderly");
    expect(get("n19").result.vulnerableGroups).toContain("pregnant");
    expect(get("n33").result.vulnerableGroups).toContain("pregnant");
    expect(get("n36").result.vulnerableGroups).toEqual(
      expect.arrayContaining(["elderly", "child"])
    );

    // 5. No rescue_boat resource or water_rescue_boat unit for n13, n26, n34
    for (const id of ["n13", "n26", "n34"]) {
      const card = get(id);
      expect(card.result.report.resourcesNeeded, id).not.toContain("rescue_boat");
      expect(
        card.result.suggestions.some((s) => s.unitId === "water_rescue_boat"),
        id
      ).toBe(false);
    }

    // 6. Expected merges and non-merges across waves
    expect(canonicalRoot("n08")).toBe(canonicalRoot("n07"));
    expect(canonicalRoot("n12")).toBe(canonicalRoot("n09"));
    expect(canonicalRoot("n32")).toBe(canonicalRoot("n09"));
    expect(canonicalRoot("n16")).toBe(canonicalRoot("n13"));
    expect(canonicalRoot("n23")).toBe(canonicalRoot("n20"));
    expect(canonicalRoot("n36")).toBe(canonicalRoot("n22"));
    expect(canonicalRoot("n33")).toBe(canonicalRoot("n19"));

    expect(canonicalRoot("n07")).not.toBe(canonicalRoot("n19"));
    expect(canonicalRoot("n18")).not.toBe(canonicalRoot("n34"));
    expect(canonicalRoot("n11")).not.toBe(canonicalRoot("n22"));

    // 7. Grounding & exact evidence substrings across all 36 cards
    for (const card of cardsById.values()) {
      const normalizedText = card.result.originalText.trim().replace(/\s+/g, " ").toLowerCase();
      for (const quote of card.result.report.evidence) {
        expect(normalizedText, `${card.nightId} quote "${quote}"`).toContain(
          quote.trim().replace(/\s+/g, " ").toLowerCase()
        );
      }
      const checked = groundReport(card.result.report, card.result.originalText);
      expect(checked.removals.total, card.nightId).toBe(0);
    }
  });
});
