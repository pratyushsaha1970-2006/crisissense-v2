import { describe, expect, it } from "vitest";
import { loadLabelledSet } from "../scripts/eval.js";
import {
  LANGUAGE_MARKERS,
  detectLanguage,
  ruleBasedReport
} from "../server/src/triage/fallback.js";
import { groundReport } from "../server/src/triage/groundCheck.js";
import { ExtractedReportSchema } from "../server/src/triage/schema.js";

describe("ruleBasedReport", () => {
  it('classifies "3 jon chad e atke ache, breathing problem" as critical with peopleCount 3 and null location', () => {
    const report = ruleBasedReport("m1", "3 jon chad e atke ache, breathing problem");

    expect(report.urgency).toBe("critical");
    expect(report.peopleCount).toBe(3);
    expect(report.location).toBeNull();
    expect(report.confidence).toBe(0.3);
    expect(ExtractedReportSchema.safeParse(report).success).toBe(true);
  });

  it("detects Devanagari as hindi and Bengali script as bengali", () => {
    const hindiReport = ruleBasedReport("m2", "मदद चाहिए पानी बढ़ रहा है");
    const bengaliReport = ruleBasedReport("m3", "সাহায্য চাই জল বাড়ছে");

    expect(hindiReport.language).toBe("hindi");
    expect(bengaliReport.language).toBe("bengali");
    expect(ExtractedReportSchema.safeParse(hindiReport).success).toBe(true);
    expect(ExtractedReportSchema.safeParse(bengaliReport).success).toBe(true);
  });

  it("sets insufficient_info flag when no keywords match", () => {
    const report = ruleBasedReport("m4", "hello testing");

    expect(report.urgency).toBe("low");
    expect(report.flags).toContain("insufficient_info");
    expect(ExtractedReportSchema.safeParse(report).success).toBe(true);
  });

  it('classifies "Same as above, 4 people stuck on roof near Nandigram" as high, and critical when water is mentioned', () => {
    const roofOnly = ruleBasedReport("m5", "Same as above, 4 people stuck on roof near Nandigram");
    expect(roofOnly.urgency).toBe("high");
    expect(roofOnly.peopleCount).toBe(4);
    expect(ExtractedReportSchema.safeParse(roofOnly).success).toBe(true);

    const roofWithWater = ruleBasedReport(
      "m6",
      "Same as above, 4 people stuck on roof near Nandigram, water rising"
    );
    expect(roofWithWater.urgency).toBe("critical");
    expect(ExtractedReportSchema.safeParse(roofWithWater).success).toBe(true);
  });

  it("detects every language branch deterministically using labelled-set examples", () => {
    expect(LANGUAGE_MARKERS.bengali.length).toBeGreaterThan(0);
    expect(LANGUAGE_MARKERS.hindi.length).toBeGreaterThan(0);
    expect(LANGUAGE_MARKERS.englishCommon.length).toBeGreaterThan(0);

    // English
    expect(detectLanguage("URGENT!!! water in house near haldia dock pls help")).toBe("english");
    // Romanized Bengali (L01, L28)
    expect(
      detectLanguage(
        "bhai Mahishadal e jal dhuke geche, 3 jon chad e atke ache, ekjon buro manush breathing problem"
      )
    ).toBe("bengali");
    expect(detectLanguage("amra char jon Durgachak e atke achi, jol komorer upore")).toBe(
      "bengali"
    );
    // Romanized Hindi (L03, L27)
    expect(detectLanguage("khana nahi hai 2 din se, Sutahata school me 40 log hain")).toBe("hindi");
    expect(detectLanguage("teen log chhat par phase hain Panskura station ke paas")).toBe("hindi");
    // Bengali script (L05) and Devanagari script (L06)
    expect(detectLanguage("নন্দীগ্রামে বাঁধ ভেঙে গেছে, আমরা ৫ জন ছাদে আটকে আছি, জল বাড়ছে")).toBe(
      "bengali"
    );
    expect(detectLanguage("तमलुक में घर गिर गया, एक आदमी के सिर से खून बह रहा है")).toBe("hindi");
    // Code-mixed: both scripts, native + >=2 English words, romanized + >=3 common English words
    expect(detectLanguage("জল বাড়ছে पानी बढ़ रहा है")).toBe("code_mixed");
    expect(detectLanguage("জল বাড়ছে please help at Haldia")).toBe("code_mixed");
    expect(detectLanguage("amra Durgachak e atke achi, water near house please help")).toBe(
      "code_mixed"
    );
    // Other (emoji only L12)
    expect(detectLanguage("🌊🌊🏠😭🙏")).toBe("other");
  });

  it("extracts gazetteer locations with allowed post-place suffixes without guessing", () => {
    expect(ruleBasedReport("loc1", "Water entering houses near Haldia dock").location).toBe(
      "Haldia dock"
    );
    expect(ruleBasedReport("loc2", "নন্দীগ্রাম এলাকায় জল").location).toBe("নন্দীগ্রাম");
    expect(ruleBasedReport("loc3", "near the big temple").location).toBeNull();
    expect(ruleBasedReport("loc4", "Someone is trapped").location).toBeNull();
  });

  it("keeps every fallback location grounded (zero groundCheck removals on labelled set)", () => {
    const dataset = loadLabelledSet();
    for (const item of dataset.items) {
      const report = ruleBasedReport(item.id, item.text);
      const checked = groundReport(report, item.text);
      expect(checked.removals.location).toBe(false);
      expect(checked.removals.total).toBe(0);
    }
  });

  it("classifies n31 critical, n28 critical, n14 high, n25 high, n05 high under fallback urgency", () => {
    expect(
      ruleBasedReport(
        "n31",
        "Digha: 2 fishing trawlers not returned since last evening, 11 crew on board, no radio contact"
      ).urgency
    ).toBe("critical");
    expect(
      ruleBasedReport(
        "n28",
        "Child with high fever and fits at Durgachak, we cannot reach the hospital because of water"
      ).urgency
    ).toBe("critical");
    expect(
      ruleBasedReport("n14", "कोलाघाट में बिजली का खंभा गिरा, तार सड़क पर पड़े हैं, चिंगारी निकल रही है")
        .urgency
    ).toBe("high");
    expect(
      ruleBasedReport(
        "n25",
        "Tamluk: diabetic patient needs insulin, fridge off since evening, roads blocked."
      ).urgency
    ).toBe("high");
    expect(
      ruleBasedReport(
        "n05",
        "Power cut in Mahishadal since 2 hours, my father is on oxygen concentrator at home."
      ).urgency
    ).toBe("high");
  });
});
