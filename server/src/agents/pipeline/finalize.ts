// Deterministic post-Extractor guardrails: vague-location guard, verification rules,
// injection/prank scanner effects, the boat guardrail and the gazetteer lookup.
import { matchPlace } from "../../knowledge/gazetteer.js";
import type { InjectionScanResult } from "../../security/injectionScanner.js";
import type { PrankScanResult } from "../../security/prankScanner.js";
import { guardVagueLocation } from "../../triage/locationGuard.js";
import type { ExtractedReport, PlaceRef, TraceEntry } from "../../triage/schema.js";
import { decideVerification } from "../../triage/verification.js";
import { applyExtractorBoatGuardrail } from "../guardrails.js";

/** Confidence ceiling for any message that contains instruction-like text. */
const INJECTION_CONFIDENCE_CAP = 0.35;
/** Below this confidence a human must always verify. */
const MIN_CONFIDENCE_WITHOUT_REVIEW = 0.6;
/** The report schema allows at most five flags. */
const MAX_FLAGS = 5;

type ReportFlag = ExtractedReport["flags"][number];

/** Scanner results computed once per message, before any agent runs. */
export interface ScanResults {
  injection: InjectionScanResult;
  prank: PrankScanResult;
}

/** A report after every deterministic Extractor guardrail. */
export interface FinalizedReport {
  report: ExtractedReport;
  place: PlaceRef | null;
  needsVerification: boolean;
  verificationReasons: string[];
  boatRemovedExtractor: boolean;
  locationGuardTrace: TraceEntry | null;
}

interface VerifiedReport {
  report: ExtractedReport;
  needsVerification: boolean;
  verificationReasons: string[];
}

/** Adds a flag once; if five are already set, the newest replaces the last one. */
export function addFlag(flags: readonly ReportFlag[], flag: ReportFlag): ReportFlag[] {
  if (flags.includes(flag)) {
    return [...flags];
  }
  if (flags.length >= MAX_FLAGS) {
    return [...flags.slice(0, MAX_FLAGS - 1), flag];
  }
  return [...flags, flag];
}

function pushOnce(reasons: string[], reason: string): void {
  if (!reasons.includes(reason)) {
    reasons.push(reason);
  }
}

/**
 * Applies the injection and prank scanners: flags the report, caps confidence on injection
 * and forces human verification. Text that looks like an instruction is treated as data only.
 */
export function applySecurityScanners(base: VerifiedReport, scans: ScanResults): VerifiedReport {
  let flags = [...base.report.flags];
  let confidence = base.report.confidence;
  let needsVerification = base.needsVerification;
  const reasons = [...base.verificationReasons];

  if (scans.injection.detected) {
    flags = addFlag(flags, "prompt_injection");
    confidence = Math.min(confidence, INJECTION_CONFIDENCE_CAP);
    needsVerification = true;
    const signals = scans.injection.signals.join(", ");
    pushOnce(reasons, `Instruction-like text detected (${signals}), treated as data only`);
  }

  if (scans.prank.suspected) {
    flags = addFlag(flags, "possible_prank");
    needsVerification = true;
    pushOnce(reasons, `Possible prank (${scans.prank.signals.join(", ")})`);
  }

  if (confidence < MIN_CONFIDENCE_WITHOUT_REVIEW) {
    needsVerification = true;
  }

  return {
    report: { ...base.report, flags, confidence },
    needsVerification,
    verificationReasons: reasons
  };
}

/**
 * Runs every deterministic guardrail on an Extractor report (AI or rule backup).
 * Guardrail: map coordinates come only from the gazetteer, and only for a non-null location.
 */
export function finalizeExtractedReport(
  baseReport: ExtractedReport,
  maskedText: string,
  source: "ai" | "fallback",
  context: { baseReasons: readonly string[]; scans: ScanResults }
): FinalizedReport {
  const locGuarded = guardVagueLocation(baseReport);
  const verification = decideVerification(locGuarded.report, source, context.baseReasons);
  const scanned = applySecurityScanners(
    {
      report: locGuarded.report,
      needsVerification: verification.needsVerification,
      verificationReasons: verification.verificationReasons
    },
    context.scans
  );
  const extGuard = applyExtractorBoatGuardrail(scanned.report, maskedText);
  const matched = extGuard.report.location !== null ? matchPlace(extGuard.report.location) : null;
  const place: PlaceRef | null = matched ? { key: matched.key, name: matched.name } : null;

  return {
    report: extGuard.report,
    place,
    needsVerification: scanned.needsVerification,
    verificationReasons: scanned.verificationReasons,
    boatRemovedExtractor: extGuard.removed,
    locationGuardTrace: locGuarded.traceEntry
  };
}
