// Planner input/output contract.
import type { LlmClient } from "../../triage/llm.js";
import type {
  ExtractedReport,
  ResourceSuggestion,
  TraceEntry,
  VulnerableGroup
} from "../../triage/schema.js";

/** One incident to plan for; merged duplicates (duplicateOf set) are skipped. */
export interface PlannerItemInput {
  id: string;
  maskedText: string;
  report: ExtractedReport;
  priorityScore: number;
  vulnerableGroups: readonly VulnerableGroup[];
  duplicateOf: string | null;
}

/** Suggestions for one incident and the trace step that made them. */
export interface PlannerItemOutput {
  id: string;
  suggestions: ResourceSuggestion[];
  traceEntry: TraceEntry;
}

/** Same option shape as the other agents. */
export interface PlannerRunOptions {
  llm: LlmClient | null;
  useAi: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}
