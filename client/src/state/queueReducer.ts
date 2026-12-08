import type {
  ExtractedReport,
  ResponseTarget,
  TriageResult
} from "../../../server/src/triage/schema.js";

const RESPONSE_TARGETS: Readonly<Record<ExtractedReport["urgency"], ResponseTarget>> = {
  critical: "15 min",
  high: "1 hour",
  medium: "4 hours",
  low: "12 hours"
};

const DEFAULT_SCORE_BY_URGENCY: Readonly<Record<ExtractedReport["urgency"], number>> = {
  critical: 85,
  high: 65,
  medium: 40,
  low: 10
};

export type OperatorStatus =
  "Pending" | "Confirmed by operator" | "Edited by operator" | "Rejected";

export interface TriageMeta {
  promptVersion: string;
  aiConfigured: boolean;
  aiResults: number;
  fallbackResults: number;
  cached?: number;
  modelsUsed: string[];
  mode: "ai" | "partial" | "backup";
  circuitOpen: boolean;
  skipReason?: string;
  deduperStats?: {
    pairsChecked: number;
    merged: number;
  };
}

export interface QueueItem extends TriageResult {
  operatorStatus: OperatorStatus;
  previousStatus?: OperatorStatus;
}

export interface QueueState {
  items: QueueItem[];
  meta: TriageMeta | null;
  announcement: string;
}

export interface EditPlaceRef {
  key: string;
  name: string;
}

export interface EditPatch {
  urgency: ExtractedReport["urgency"];
  location: string | null;
  peopleCount: number | null;
  place?: EditPlaceRef | null;
}

export type QueueAction =
  | { type: "loaded"; results: readonly TriageResult[]; meta: TriageMeta }
  | { type: "appended"; wave: number; results: readonly TriageResult[]; meta: TriageMeta }
  | { type: "confirm"; id: string }
  | { type: "edit"; id: string; patch: EditPatch }
  | { type: "reject"; id: string }
  | { type: "undoReject"; id: string }
  | { type: "split"; id: string }
  | { type: "replaceItem"; id: string; result: TriageResult }
  | { type: "announce"; message: string };

export const initialQueueState: QueueState = {
  items: [],
  meta: null,
  announcement: ""
};

function formatStatusBadgeText(meta: TriageMeta): string {
  if (!meta.aiConfigured) {
    return "AI not configured, rule-based estimates only";
  }

  if (meta.mode === "ai") {
    return `AI live · ${meta.modelsUsed.join(", ")} · prompt ${meta.promptVersion}`;
  }

  if (meta.mode === "partial") {
    const total = meta.aiResults + meta.fallbackResults;
    return `Partial: ${meta.aiResults} of ${total} by AI, rest are rule-based estimates`;
  }

  if (meta.skipReason) {
    return `Backup mode: ${meta.skipReason}. Showing rule-based estimates. Every card needs human verification.`;
  }

  return "Backup mode: AI busy or unavailable, showing rule-based estimates. Every card needs human verification.";
}

function cloneResult(result: TriageResult): QueueItem {
  return {
    id: result.id,
    originalText: result.originalText,
    report: {
      ...result.report,
      injuries: [...result.report.injuries],
      resourcesNeeded: [...result.report.resourcesNeeded],
      evidence: [...result.report.evidence],
      flags: [...result.report.flags]
    },
    source: result.source,
    needsVerification: result.needsVerification,
    verificationReasons: [...result.verificationReasons],
    vulnerableGroups: [...(result.vulnerableGroups ?? [])],
    priorityScore: result.priorityScore ?? DEFAULT_SCORE_BY_URGENCY[result.report.urgency],
    responseTarget: result.responseTarget ?? RESPONSE_TARGETS[result.report.urgency],
    place: result.place ? { ...result.place } : null,
    placeVerified: result.placeVerified ?? false,
    duplicateOf: result.duplicateOf ?? null,
    duplicates: [...(result.duplicates ?? [])],
    mergeReason: result.mergeReason ?? null,
    relatedTo: [...(result.relatedTo ?? [])],
    relatedReason: result.relatedReason ?? null,
    suggestions: (result.suggestions ?? []).map((s) => ({ ...s })),
    trace: (result.trace ?? []).map((entry) => ({ ...entry })),
    operatorStatus: "Pending"
  };
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case "loaded": {
      const items = action.results.map(cloneResult);
      const criticalCount = items.filter((item) => item.report.urgency === "critical").length;
      const verificationCount = items.filter((item) => item.needsVerification).length;
      const statusText = formatStatusBadgeText(action.meta);
      return {
        items,
        meta: {
          ...action.meta,
          modelsUsed: [...action.meta.modelsUsed]
        },
        announcement: `Triage complete: ${criticalCount} critical, ${verificationCount} need verification. ${statusText}`
      };
    }

    case "appended": {
      const prefix = `w${action.wave}-`;
      const prefixId = (rawId: string): string =>
        rawId.startsWith(prefix) ? rawId : `${prefix}${rawId}`;

      const existingIds = new Set(state.items.map((item) => item.id));
      const attachedToExisting = new Map<string, { ids: string[]; mergeReason: string | null }>();
      const relatedToExisting = new Map<string, { ids: string[]; relatedReason: string | null }>();

      const appendedItems = action.results.map((result) => {
        const cloned = cloneResult(result);
        const prefixedId = prefixId(cloned.id);
        const rawDupOf = cloned.duplicateOf;
        const isCrossWave = rawDupOf !== null && existingIds.has(rawDupOf);
        const finalDupOf = rawDupOf === null ? null : isCrossWave ? rawDupOf : prefixId(rawDupOf);

        if (isCrossWave && rawDupOf !== null) {
          const entry = attachedToExisting.get(rawDupOf) ?? {
            ids: [],
            mergeReason: cloned.mergeReason
          };
          entry.ids.push(prefixedId);
          if (!entry.mergeReason && cloned.mergeReason) {
            entry.mergeReason = cloned.mergeReason;
          }
          attachedToExisting.set(rawDupOf, entry);
        }

        const mappedRelatedTo = (cloned.relatedTo ?? []).map((relId) => {
          if (existingIds.has(relId)) {
            const relEntry = relatedToExisting.get(relId) ?? {
              ids: [],
              relatedReason: cloned.relatedReason ?? null
            };
            relEntry.ids.push(prefixedId);
            if (!relEntry.relatedReason && cloned.relatedReason) {
              relEntry.relatedReason = cloned.relatedReason;
            }
            relatedToExisting.set(relId, relEntry);
            return relId;
          }
          return prefixId(relId);
        });

        return {
          ...cloned,
          id: prefixedId,
          report: {
            ...cloned.report,
            id: prefixId(cloned.report.id)
          },
          duplicateOf: finalDupOf,
          duplicates: cloned.duplicates.map(prefixId),
          relatedTo: mappedRelatedTo
        };
      });

      const updatedExistingItems = state.items.map((item) => {
        const attached = attachedToExisting.get(item.id);
        const related = relatedToExisting.get(item.id);
        if (!attached && !related) {
          return item;
        }
        const mergedDuplicates = attached
          ? [...item.duplicates, ...attached.ids.filter((id) => !item.duplicates.includes(id))]
          : item.duplicates;
        const existingRelated = item.relatedTo ?? [];
        const mergedRelated = related
          ? [...existingRelated, ...related.ids.filter((id) => !existingRelated.includes(id))]
          : existingRelated;
        const updatedFlags =
          related &&
          !item.report.flags.includes("possible_duplicate") &&
          item.report.flags.length < 5
            ? [...item.report.flags, "possible_duplicate" as const]
            : item.report.flags;

        return {
          ...item,
          report:
            updatedFlags !== item.report.flags
              ? { ...item.report, flags: updatedFlags }
              : item.report,
          duplicates: mergedDuplicates,
          mergeReason: attached ? (item.mergeReason ?? attached.mergeReason) : item.mergeReason,
          relatedTo: mergedRelated,
          relatedReason: related
            ? (item.relatedReason ?? related.relatedReason)
            : item.relatedReason
        };
      });

      const criticalCount = appendedItems.filter(
        (item) => item.report.urgency === "critical"
      ).length;
      const verificationCount = appendedItems.filter((item) => item.needsVerification).length;

      return {
        items: [...updatedExistingItems, ...appendedItems],
        meta: {
          ...action.meta,
          modelsUsed: [...action.meta.modelsUsed]
        },
        announcement: `Wave ${action.wave} triaged: ${appendedItems.length} messages, ${criticalCount} critical, ${verificationCount} need verification.`
      };
    }

    case "confirm": {
      let found = false;
      const items = state.items.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        found = true;
        return {
          ...item,
          placeVerified: item.place !== null,
          operatorStatus: "Confirmed by operator" as const,
          previousStatus: undefined
        };
      });
      if (!found) {
        return state;
      }
      return {
        ...state,
        items,
        announcement: `Report ${action.id} confirmed by operator`
      };
    }

    case "edit": {
      let found = false;
      const items = state.items.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        found = true;
        const nextPlace = action.patch.place
          ? { key: action.patch.place.key, name: action.patch.place.name }
          : null;
        return {
          ...item,
          report: {
            ...item.report,
            urgency: action.patch.urgency,
            location: action.patch.location,
            peopleCount: action.patch.peopleCount
          },
          priorityScore:
            item.report.urgency === action.patch.urgency
              ? item.priorityScore
              : DEFAULT_SCORE_BY_URGENCY[action.patch.urgency],
          responseTarget: RESPONSE_TARGETS[action.patch.urgency],
          place: nextPlace,
          placeVerified: nextPlace !== null,
          operatorStatus: "Edited by operator" as const,
          previousStatus: undefined,
          needsVerification: false,
          verificationReasons: []
        };
      });
      if (!found) {
        return state;
      }
      return {
        ...state,
        items,
        announcement: `Report ${action.id} edited by operator`
      };
    }

    case "reject": {
      let found = false;
      const items = state.items.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        found = true;
        return {
          ...item,
          previousStatus:
            item.operatorStatus === "Rejected" ? item.previousStatus : item.operatorStatus,
          operatorStatus: "Rejected" as const
        };
      });
      if (!found) {
        return state;
      }
      return {
        ...state,
        items,
        announcement: `Report ${action.id} rejected`
      };
    }

    case "undoReject": {
      let found = false;
      const items = state.items.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        found = true;
        return {
          ...item,
          operatorStatus: item.previousStatus ?? "Pending",
          previousStatus: undefined
        };
      });
      if (!found) {
        return state;
      }
      return {
        ...state,
        items,
        announcement: `Report ${action.id} restored`
      };
    }

    case "split": {
      const target = state.items.find((item) => item.id === action.id);
      if (!target || target.duplicates.length === 0) {
        return state;
      }

      const items = state.items.map((item) => {
        if (item.id === action.id) {
          return {
            ...item,
            duplicates: [],
            mergeReason: null
          };
        }
        if (item.duplicateOf === action.id) {
          return {
            ...item,
            duplicateOf: null,
            mergeReason: null
          };
        }
        return item;
      });

      return {
        ...state,
        items,
        announcement: `Split merged reports from ${action.id}`
      };
    }

    case "replaceItem": {
      let found = false;
      const items = state.items.map((item) => {
        if (item.id !== action.id) {
          return item;
        }
        found = true;
        const cloned = cloneResult(action.result);
        return {
          ...cloned,
          id: action.id,
          report: {
            ...cloned.report,
            id: action.id
          }
        };
      });
      if (!found) {
        return state;
      }
      return {
        ...state,
        items,
        announcement: `Report ${action.id} updated by AI`
      };
    }

    case "announce": {
      return {
        ...state,
        announcement: action.message
      };
    }
  }
}

export interface DashboardStats {
  open: Record<ExtractedReport["urgency"], number>;
  needsVerification: number;
  confirmed: number;
  rejected: number;
  mergedDuplicates: number;
  latestBatch: {
    aiResults: number;
    fallbackResults: number;
    total: number;
    aiPercent: number;
    backupPercent: number;
    mode: TriageMeta["mode"] | null;
  };
}

/** Computes live operator dashboard metrics from the current queue state. */
export function selectDashboardStats(state: QueueState): DashboardStats {
  const open: Record<ExtractedReport["urgency"], number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0
  };
  let needsVerification = 0;
  let confirmed = 0;
  let rejected = 0;
  let mergedDuplicates = 0;

  for (const item of state.items) {
    if (item.operatorStatus === "Rejected") {
      rejected += 1;
      continue;
    }
    if (item.duplicateOf !== null) {
      mergedDuplicates += 1;
      continue;
    }
    open[item.report.urgency] += 1;
    if (item.needsVerification) {
      needsVerification += 1;
    }
    if (item.operatorStatus === "Confirmed by operator") {
      confirmed += 1;
    }
  }

  const aiResults = state.meta?.aiResults ?? 0;
  const fallbackResults = state.meta?.fallbackResults ?? 0;
  const total = aiResults + fallbackResults;
  const aiPercent = total > 0 ? Math.round((aiResults / total) * 100) : 0;
  const backupPercent = total > 0 ? 100 - aiPercent : 0;

  return {
    open,
    needsVerification,
    confirmed,
    rejected,
    mergedDuplicates,
    latestBatch: {
      aiResults,
      fallbackResults,
      total,
      aiPercent,
      backupPercent,
      mode: state.meta?.mode ?? null
    }
  };
}

export interface PlaceCoordinateOption {
  key: string;
  name: string;
  lat: number;
  lng: number;
}

export interface VerifiedPlacePin {
  key: string;
  name: string;
  lat: number;
  lng: number;
  counts: Record<ExtractedReport["urgency"], number>;
  total: number;
  highestUrgency: ExtractedReport["urgency"];
  firstItemId: string;
}

export interface VerifiedMapSummary {
  pins: VerifiedPlacePin[];
  unmappedCount: number;
}

const URGENCY_RANK: Readonly<Record<ExtractedReport["urgency"], number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3
};

/**
 * Aggregates map pins strictly from active, primary, operator-verified cards with a known
 * gazetteer coordinate. Rejects, merged duplicates, and unverified/unknown cards never pin.
 */
export function selectVerifiedMapSummary(
  items: readonly QueueItem[],
  placesCatalog: readonly PlaceCoordinateOption[]
): VerifiedMapSummary {
  const catalogByKey = new Map<string, PlaceCoordinateOption>();
  for (const place of placesCatalog) {
    catalogByKey.set(place.key, place);
  }

  const grouped = new Map<
    string,
    {
      pin: VerifiedPlacePin;
      bestScore: number;
    }
  >();
  let unmappedCount = 0;

  for (const item of items) {
    if (item.operatorStatus === "Rejected" || item.duplicateOf !== null) {
      continue;
    }

    const coord = item.placeVerified && item.place ? catalogByKey.get(item.place.key) : undefined;
    if (!item.placeVerified || !item.place || !coord) {
      unmappedCount += 1;
      continue;
    }

    const urgency = item.report.urgency;
    const rank = URGENCY_RANK[urgency];
    const existing = grouped.get(coord.key);

    if (!existing) {
      grouped.set(coord.key, {
        pin: {
          key: coord.key,
          name: coord.name,
          lat: coord.lat,
          lng: coord.lng,
          counts: {
            critical: urgency === "critical" ? 1 : 0,
            high: urgency === "high" ? 1 : 0,
            medium: urgency === "medium" ? 1 : 0,
            low: urgency === "low" ? 1 : 0
          },
          total: 1,
          highestUrgency: urgency,
          firstItemId: item.id
        },
        bestScore: item.priorityScore
      });
    } else {
      existing.pin.counts[urgency] += 1;
      existing.pin.total += 1;
      const currentBestRank = URGENCY_RANK[existing.pin.highestUrgency];
      if (rank < currentBestRank) {
        existing.pin.highestUrgency = urgency;
        existing.pin.firstItemId = item.id;
        existing.bestScore = item.priorityScore;
      } else if (rank === currentBestRank && item.priorityScore > existing.bestScore) {
        existing.pin.firstItemId = item.id;
        existing.bestScore = item.priorityScore;
      }
    }
  }

  const pins = Array.from(grouped.values())
    .map((entry) => entry.pin)
    .sort((a, b) => {
      const rankDiff = URGENCY_RANK[a.highestUrgency] - URGENCY_RANK[b.highestUrgency];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (b.total !== a.total) {
        return b.total - a.total;
      }
      return a.name.localeCompare(b.name);
    });

  return { pins, unmappedCount };
}
