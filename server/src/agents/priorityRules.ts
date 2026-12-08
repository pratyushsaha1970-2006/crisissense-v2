// Deterministic priority guardrails applied after the Prioritizer (AI or rules):
// life-safety floor, high-risk floor, relief-only ceiling, vulnerable-group bump,
// negation and manipulation ceilings, then a priority score inside the urgency band.
import type { ExtractedReport, ResponseTarget, VulnerableGroup } from "../triage/schema.js";

/** Version of these rules, shown in the decision trail. */
export const PRIORITY_RULES_VERSION = "rules.v1";

type UrgencyLevel = ExtractedReport["urgency"];

/** Score range and starting score for each urgency level. */
const SCORE_BANDS: Readonly<Record<UrgencyLevel, { min: number; max: number; base: number }>> = {
  critical: { min: 80, max: 100, base: 82 },
  high: { min: 60, max: 79, base: 62 },
  medium: { min: 30, max: 59, base: 35 },
  low: { min: 0, max: 29, base: 10 }
};

/** Target response time shown on each card. */
const RESPONSE_TARGETS: Readonly<Record<UrgencyLevel, ResponseTarget>> = {
  critical: "15 min",
  high: "1 hour",
  medium: "4 hours",
  low: "12 hours"
};

/** Whether the text names a life threat, and which one. */
export interface LifeThreatMatch {
  matched: boolean;
  label: string | null;
}

const TRAPPED_RE = /\b(?:trapped|atke|stuck|stranded)\b|আটকে|आठके/iu;
const ROOF_SURFACE_RE = /\b(?:roof|chad|chhat|terrace)\b/i;
const WATER_ANY_RE = /(?:water|flood|jol|jal|pani|জল|जल|पानी)/iu;
const WATER_RISING_RE =
  /(?:water\s+rising|rising\s+water|jol\s+barche|jal\s+barche|jal\s+dhuke|jol\s+bhorti|pani\s+(?:bohot\s+)?badh|জল\s*বাড়ছে|जल\s*बढ़)/iu;
const FIRE_RE = /\b(?:fire|aag)\b|আগুন|आग/iu;
const PEOPLE_PRESENT_RE =
  /\b(?:people|persons|workers|worker|family|person|someone|jon|jan|log|members|inside|trapped|atke|manush)\b|জন|लोग/iu;
const COLLAPSE_RE = /\b(?:collapse|collapsed|buried|gir\s+gaya)\b|ভেঙে|गिर\s*गया/iu;

const UNCONDITIONAL_LIFE_THREATS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: "trapped", pattern: /\btrapped\b/i },
  {
    label: "drowning / swept",
    pattern: /\b(?:drowning|dube|beh\s+gaya|swept|washed\s+away)\b|ডুবে|डूब/iu
  },
  { label: "capsized", pattern: /\b(?:capsized|ulte\s+geche)\b/i },
  { label: "missing at sea", pattern: /\b(?:not\s+returned|no\s+radio\s+contact)\b/i },
  { label: "unconscious", pattern: /\b(?:unconscious|behosh)\b|অজ্ঞান|बेहोश/iu },
  {
    label: "breathing emergency",
    pattern: /\b(?:not\s+breathing|breathing\s+problem|saans)\b|শ্বাস|सांस/iu
  },
  {
    label: "heavy bleeding",
    pattern: /\b(?:heavy\s+bleeding|bleeding|khoon)\b|রক্ত|खून/iu
  },
  { label: "snake bite", pattern: /\b(?:snake\s*bite|saap)\b|সাপ|सांप/iu },
  { label: "labour pain", pattern: /\blabou?r\s+pain\b|প্রসব/iu },
  { label: "missing", pattern: /\b(?:missing|nikhonj)\b|নিখোঁজ/iu }
];

const SEIZURE_RE = /\b(?:fits|seizure|convulsion)\b|খিঁচুনি|दौरा/iu;
const CHILD_PRESENT_RE =
  /\b(?:baby|babies|child|children|kids|kid|boy|boys|girl|girls|bachha|bachcha|shishu)\b|বাচ্চা|শিশু|बच्चा|बच्चे/iu;
const CANNOT_REACH_HOSPITAL_RE = /\bcannot\s+reach\s+(?:the\s+)?hospital\b/i;

const LIVE_ELECTRICITY_RE =
  /\b(?:live\s+wire|wires?\s+(?:on\s+)?(?:the\s+)?road|sparks?|electric\s+pole\s+fallen)\b|तार|चिंगारी|बिजली\s+का\s+खंभा|তার/iu;
const ELECTRIC_CONTACT_OR_INJURY_RE =
  /\b(?:touch(?:ed|ing)?|electrocut(?:ed|ion)|shock|injured|injury|chot|burn(?:ed|t|s)?)\b|करंट|झटका/iu;

const MEDICAL_DEPENDENCY_RE = /\b(?:insulin|oxygen|dialysis|concentrator|ventilator)\b/i;

const ROAD_BLOCKED_CAUSE_RE =
  /(?:\b(?:tree\s+fell|tree\s+fallen|fallen\s+tree|pole\s+fell|pole\s+fallen|ped\s+gir\s+gaya|gaach\s+poreche|roads?\s+blocked)\b|पेड़\s*गिर|গাছ\s*পড়)/iu;
const MEDICAL_ACCESS_RE = /\b(?:ambulance|hospital)\b/iu;

const INJURY_NEGATION_RE =
  /\b(?:nobody\s+injured|no\s+one\s+hurt|no\s+injuries|koi\s+ghayal\s+nahi|keu\s+ahoto\s+noy)\b/iu;
const STATUS_RESOLUTION_RE =
  /\b(?:under\s+control|rain\s+stopped|roads?\s+clear|just\s+informing)\b/iu;
const RELIEF_KEYWORDS_RE =
  /\b(?:food|khana|khabar|ration|drinking\s+water|peene\s+ka\s+pani|shelter|ors|food\s+packets?)\b/iu;

const MAX_REASON_CHARS = 240;
const PEOPLE_BONUS_PER_PERSON = 2;
const MAX_PEOPLE_BONUS = 10;
const VULNERABLE_BONUS_PER_GROUP = 5;

/** Life threats that need two signals together; `negatable` ones are cancelled by a negation. */
const COMBINATION_THREATS: ReadonlyArray<{
  label: string;
  negatable: boolean;
  test: (text: string) => boolean;
}> = [
  {
    label: "trapped + water rising",
    negatable: false,
    test: (t) =>
      TRAPPED_RE.test(t) &&
      (WATER_RISING_RE.test(t) || (ROOF_SURFACE_RE.test(t) && WATER_ANY_RE.test(t)))
  },
  {
    label: "fire with people",
    negatable: true,
    test: (t) => FIRE_RE.test(t) && PEOPLE_PRESENT_RE.test(t)
  },
  {
    label: "collapse with people inside",
    negatable: false,
    test: (t) => COLLAPSE_RE.test(t) && PEOPLE_PRESENT_RE.test(t)
  },
  {
    label: "seizure with child or hospital inaccessible",
    negatable: false,
    test: (t) =>
      SEIZURE_RE.test(t) && (CHILD_PRESENT_RE.test(t) || CANNOT_REACH_HOSPITAL_RE.test(t))
  },
  {
    label: "live electricity contact or injury",
    negatable: true,
    test: (t) => LIVE_ELECTRICITY_RE.test(t) && ELECTRIC_CONTACT_OR_INJURY_RE.test(t)
  }
];

function isStuckOnRoof(text: string): boolean {
  return /\b(?:stuck|stranded)\b/i.test(text) && ROOF_SURFACE_RE.test(text);
}

/** High-risk signals in priority order; the first match raises low/medium to high. */
const HIGH_RISK_SIGNALS: ReadonlyArray<{ note: string; test: (text: string) => boolean }> = [
  { note: "stranded on roof", test: isStuckOnRoof },
  { note: "seizure", test: (t) => SEIZURE_RE.test(t) },
  { note: "live electricity hazard", test: (t) => LIVE_ELECTRICITY_RE.test(t) },
  { note: "medical dependency", test: (t) => MEDICAL_DEPENDENCY_RE.test(t) },
  {
    note: "road blocked for ambulance/hospital",
    test: (t) => ROAD_BLOCKED_CAUSE_RE.test(t) && MEDICAL_ACCESS_RE.test(t)
  }
];

function detectNegationPhrase(text: string): string | null {
  return INJURY_NEGATION_RE.exec(text)?.[0] ?? STATUS_RESOLUTION_RE.exec(text)?.[0] ?? null;
}

/** Finds the first life threat in the text. "Nobody injured" style text cancels the negatable ones. */
export function hasLifeThreatKeyword(text: string): LifeThreatMatch {
  const negated = detectNegationPhrase(text) !== null;
  const combo = COMBINATION_THREATS.find(
    (threat) => !(negated && threat.negatable) && threat.test(text)
  );
  if (combo) {
    return { matched: true, label: combo.label };
  }
  const single = UNCONDITIONAL_LIFE_THREATS.find(
    (entry) => !(negated && entry.label === "heavy bleeding") && entry.pattern.test(text)
  );
  return single ? { matched: true, label: single.label } : { matched: false, label: null };
}

function clampScoreToBand(score: number, urgency: UrgencyLevel): number {
  const band = SCORE_BANDS[urgency];
  return Math.max(band.min, Math.min(band.max, Math.round(score)));
}

/** The AI Prioritizer's proposal, before the guardrails. */
export interface PrioritizerAiDecision {
  urgency: UrgencyLevel;
  priorityScore: number;
  reason: string;
}

/** Everything the guardrails look at for one report. */
export interface PriorityGuardrailInput {
  maskedText: string;
  report: ExtractedReport;
  vulnerableGroups: readonly VulnerableGroup[];
  aiDecision?: PrioritizerAiDecision | null;
  fallbackNote?: string;
}

/** Final urgency, score, target and the notes for every rule that changed something. */
export interface PriorityGuardrailResult {
  urgency: UrgencyLevel;
  priorityScore: number;
  responseTarget: ResponseTarget;
  reason: string;
  ruleNotes: string[];
}

/** Facts computed once per report and shared by every rule. */
interface RuleContext {
  input: PriorityGuardrailInput;
  text: string;
  isPrank: boolean;
  isInjection: boolean;
  negationPhrase: string | null;
  lifeThreat: LifeThreatMatch;
}

/** Urgency as the rules change it, with notes. */
interface RuleState {
  urgency: UrgencyLevel;
  notes: string[];
  medicalDepFloorApplied: boolean;
  highRiskSignalMatched: boolean;
}

function raiseOneLevel(urgency: UrgencyLevel): UrgencyLevel {
  if (urgency === "medium") return "high";
  if (urgency === "high") return "critical";
  return urgency;
}

/** a) Life threat -> critical. Otherwise a high-risk signal lifts low/medium to high. */
function applyFloors(ctx: RuleContext, state: RuleState): void {
  if (ctx.isPrank || ctx.negationPhrase !== null) {
    return;
  }
  if (ctx.lifeThreat.matched) {
    if (state.urgency !== "critical") {
      state.urgency = "critical";
      state.notes.push(`life-safety floor: ${ctx.lifeThreat.label}`);
    }
    return;
  }
  const signal = ctx.isInjection ? undefined : HIGH_RISK_SIGNALS.find((s) => s.test(ctx.text));
  if (!signal) {
    return;
  }
  state.highRiskSignalMatched = true;
  if (state.urgency === "low" || state.urgency === "medium") {
    state.urgency = "high";
    state.medicalDepFloorApplied = signal.note === "medical dependency";
    state.notes.push(`high-risk floor: ${signal.note}`);
  }
}

/** Food, water or shelter requests with no hazard and no injuries stay at medium at most. */
function applyReliefCeiling(ctx: RuleContext, state: RuleState): void {
  const { text } = ctx;
  const reliefOnly =
    RELIEF_KEYWORDS_RE.test(text) &&
    !ctx.lifeThreat.matched &&
    !state.highRiskSignalMatched &&
    ctx.input.report.injuries.length === 0 &&
    !isStuckOnRoof(text) &&
    !SEIZURE_RE.test(text) &&
    !LIVE_ELECTRICITY_RE.test(text) &&
    !MEDICAL_DEPENDENCY_RE.test(text);
  if (
    reliefOnly &&
    (state.urgency === "high" || state.urgency === "critical") &&
    ctx.negationPhrase === null
  ) {
    state.urgency = "medium";
    state.notes.push("relief-only ceiling");
  }
}

/** b) Vulnerable people raise medium/high one level (not twice for a medical dependency). */
function applyVulnerableBump(ctx: RuleContext, state: RuleState): void {
  const { vulnerableGroups, report, aiDecision } = ctx.input;
  const onlyMedicalDependency =
    vulnerableGroups.length === 1 && vulnerableGroups[0] === "medical_dependency";
  const alreadyRaisedForIt =
    onlyMedicalDependency &&
    (state.medicalDepFloorApplied || (!aiDecision && MEDICAL_DEPENDENCY_RE.test(ctx.text)));
  const blocked =
    ctx.isPrank ||
    ctx.isInjection ||
    report.flags.includes("not_an_emergency") ||
    ctx.negationPhrase !== null;
  if (vulnerableGroups.length === 0 || blocked || alreadyRaisedForIt) {
    return;
  }
  if (state.urgency === "medium" || state.urgency === "high") {
    state.urgency = raiseOneLevel(state.urgency);
    state.notes.push(`vulnerable bump (${vulnerableGroups.join(", ")})`);
  }
}

/** Negation caps at medium; c) a prank or injection without a life threat caps at low. */
function applyCeilings(ctx: RuleContext, state: RuleState): void {
  if (ctx.negationPhrase !== null && (state.urgency === "critical" || state.urgency === "high")) {
    state.urgency = "medium";
  }
  if ((ctx.isPrank || ctx.isInjection) && !ctx.lifeThreat.matched && state.urgency !== "low") {
    state.urgency = "low";
    state.notes.push("manipulation ceiling: flagged without life threat");
  }
}

/** d) Band base + 2 per person (max +10) + 5 per vulnerable group; keeps a higher AI score in band. */
function priorityScoreFor(input: PriorityGuardrailInput, urgency: UrgencyLevel): number {
  const peopleBonus = Math.min(
    MAX_PEOPLE_BONUS,
    Math.max(0, input.report.peopleCount ?? 0) * PEOPLE_BONUS_PER_PERSON
  );
  const ruleScore =
    SCORE_BANDS[urgency].base +
    peopleBonus +
    input.vulnerableGroups.length * VULNERABLE_BONUS_PER_GROUP;
  const aiScore =
    input.aiDecision && urgency === input.aiDecision.urgency
      ? input.aiDecision.priorityScore
      : ruleScore;
  return clampScoreToBand(Math.max(aiScore, ruleScore), urgency);
}

function reasonFor(input: PriorityGuardrailInput, notes: readonly string[]): string {
  if (input.aiDecision) {
    return input.aiDecision.reason.slice(0, MAX_REASON_CHARS);
  }
  const suffix = notes.length > 0 ? ` (${notes.join("; ")})` : "";
  return `${input.report.reason}${suffix}`.slice(0, MAX_REASON_CHARS);
}

/**
 * Applies every priority guardrail to one report (AI decision or rule estimate).
 * Guardrail: AI can never lower a life threat below critical, and pranks/injections can't raise urgency.
 */
export function applyPriorityRules(input: PriorityGuardrailInput): PriorityGuardrailResult {
  const text = input.maskedText;
  const ctx: RuleContext = {
    input,
    text,
    isPrank: input.report.flags.includes("possible_prank"),
    isInjection: input.report.flags.includes("prompt_injection"),
    negationPhrase: detectNegationPhrase(text),
    lifeThreat: hasLifeThreatKeyword(text)
  };
  const state: RuleState = {
    urgency: input.aiDecision ? input.aiDecision.urgency : input.report.urgency,
    notes: ctx.negationPhrase !== null ? [`negation: ${ctx.negationPhrase}`] : [],
    medicalDepFloorApplied: false,
    highRiskSignalMatched: false
  };
  applyFloors(ctx, state);
  applyReliefCeiling(ctx, state);
  applyVulnerableBump(ctx, state);
  applyCeilings(ctx, state);

  const reason = reasonFor(input, state.notes);
  if (input.fallbackNote && !state.notes.includes(input.fallbackNote)) {
    state.notes.unshift(input.fallbackNote);
  }
  return {
    urgency: state.urgency,
    priorityScore: priorityScoreFor(input, state.urgency),
    responseTarget: RESPONSE_TARGETS[state.urgency],
    reason,
    ruleNotes: state.notes
  };
}
