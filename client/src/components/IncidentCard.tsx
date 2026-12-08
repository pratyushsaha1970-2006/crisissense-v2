import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type {
  ExtractedReport,
  TraceEntry,
  VulnerableGroup
} from "../../../server/src/triage/schema.js";
import { DEFAULT_PLACES, type PlaceOption } from "../data/places.js";
import type { EditPatch, QueueItem } from "../state/queueReducer.js";
import { useT, type TranslationKey } from "../i18n/i18n.js";

type UrgencyLevel = ExtractedReport["urgency"];
type ResourceType = ExtractedReport["resourcesNeeded"][number];
type LanguageType = ExtractedReport["language"];
type TranslateFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

const VULNERABLE_GROUP_KEYS: Record<VulnerableGroup, TranslationKey> = {
  elderly: "vulnerable.elderly",
  child: "vulnerable.child",
  pregnant: "vulnerable.pregnant",
  medical_dependency: "vulnerable.medical_dependency",
  disability: "vulnerable.disability"
};

const URGENCY_OPTIONS: readonly UrgencyLevel[] = ["critical", "high", "medium", "low"];

const RESOURCE_KEYS: Record<ResourceType, TranslationKey> = {
  rescue_boat: "resource.rescue_boat",
  ambulance: "resource.ambulance",
  medical_team: "resource.medical_team",
  fire_service: "resource.fire_service",
  evacuation: "resource.evacuation",
  food: "resource.food",
  drinking_water: "resource.drinking_water",
  shelter: "resource.shelter",
  power_restoration: "resource.power_restoration",
  police: "resource.police",
  other: "resource.other"
};

const LANGUAGE_KEYS: Record<LanguageType, TranslationKey> = {
  english: "lang.english",
  hindi: "lang.hindi",
  bengali: "lang.bengali",
  code_mixed: "lang.code_mixed",
  other: "lang.other"
};

const OPERATOR_STATUS_KEYS: Record<QueueItem["operatorStatus"], TranslationKey> = {
  Pending: "card.operatorStatus.pending",
  "Confirmed by operator": "card.operatorStatus.confirmed",
  "Edited by operator": "card.operatorStatus.edited",
  Rejected: "card.operatorStatus.rejected"
};

function formatTraceEntry(entry: TraceEntry, t: TranslateFn): string {
  const sourceLabel =
    entry.source === "ai"
      ? entry.model
        ? t("card.traceAiModel", { model: entry.model })
        : t("card.traceAi")
      : entry.source === "cache"
        ? t("card.traceCache")
        : t("card.traceRules");
  const parts = [`${entry.agent} ${entry.version}`, sourceLabel];
  if (entry.note) {
    parts.push(entry.note);
  }
  return parts.join(" · ");
}

const URGENCY_BADGE_STYLES: Record<
  UrgencyLevel,
  { labelKey: TranslationKey; classes: string; icon: "alert" | "warning" | "clock" | "info" }
> = {
  critical: {
    labelKey: "urgency.badge.critical",
    classes: "bg-red-700 text-white border-red-400",
    icon: "alert"
  },
  high: {
    labelKey: "urgency.badge.high",
    classes: "bg-orange-200 text-orange-950 border-orange-500",
    icon: "warning"
  },
  medium: {
    labelKey: "urgency.badge.medium",
    classes: "bg-yellow-200 text-yellow-950 border-yellow-500",
    icon: "clock"
  },
  low: {
    labelKey: "urgency.badge.low",
    classes: "bg-slate-700 text-slate-100 border-slate-500",
    icon: "info"
  }
};

function UrgencyIcon({ type }: { type: "alert" | "warning" | "clock" | "info" }) {
  switch (type) {
    case "alert":
      return (
        <svg
          className="h-4 w-4 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l6.518 11.591c.75 1.334-.213 2.98-1.742 2.98H3.48c-1.53 0-2.492-1.646-1.743-2.98L8.257 3.1zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-7a1 1 0 00-1 1v3a1 1 0 002 0V7a1 1 0 00-1-1z"
            clipRule="evenodd"
          />
        </svg>
      );
    case "warning":
      return (
        <svg
          className="h-4 w-4 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v4a1 1 0 102 0V7zm-1 7a1 1 0 100-2 1 1 0 000 2z"
            clipRule="evenodd"
          />
        </svg>
      );
    case "clock":
      return (
        <svg
          className="h-4 w-4 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-12a1 1 0 10-2 0v4a1 1 0 00.293.707l2.5 2.5a1 1 0 001.414-1.414L11 9.586V6z"
            clipRule="evenodd"
          />
        </svg>
      );
    case "info":
      return (
        <svg
          className="h-4 w-4 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
            clipRule="evenodd"
          />
        </svg>
      );
  }
}

export interface IncidentCardProps {
  item: QueueItem;
  mergedReports?: readonly QueueItem[];
  places?: readonly Pick<PlaceOption, "key" | "name">[];
  onConfirm: (id: string) => void;
  onEdit: (id: string, patch: EditPatch) => void;
  onReject: (id: string) => void;
  onUndoReject: (id: string) => void;
  onSplit?: (id: string) => void;
  onRetry?: (id: string, text: string) => void | Promise<void>;
  isRetrying?: boolean;
}

export function IncidentCard({
  item,
  mergedReports = [],
  places = DEFAULT_PLACES,
  onConfirm,
  onEdit,
  onReject,
  onUndoReject,
  onSplit,
  onRetry,
  isRetrying = false
}: IncidentCardProps) {
  const { t } = useT();
  const [isEditing, setIsEditing] = useState(false);
  const [urgencyDraft, setUrgencyDraft] = useState<UrgencyLevel>(item.report.urgency);
  const [locationDraft, setLocationDraft] = useState(item.report.location ?? "");
  const [placeKeyDraft, setPlaceKeyDraft] = useState(item.place?.key ?? "");
  const [peopleDraft, setPeopleDraft] = useState(
    item.report.peopleCount !== null ? String(item.report.peopleCount) : ""
  );
  const [editError, setEditError] = useState<string | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const editUrgencyRef = useRef<HTMLSelectElement | null>(null);

  const headingId = `incident-heading-${item.id}`;
  const cardDomId = `incident-card-${item.id}`;
  const urgencyBadge = URGENCY_BADGE_STYLES[item.report.urgency];
  const confidencePercent = Math.round(item.report.confidence * 100);
  const isRejected = item.operatorStatus === "Rejected";
  const evidenceQuotes = item.report.evidence
    .map((quote) => quote.trim())
    .filter((quote) => quote.length > 0);

  const pendingFocusEditButtonRef = useRef(false);

  useEffect(() => {
    if (isEditing) {
      editUrgencyRef.current?.focus();
    } else if (pendingFocusEditButtonRef.current) {
      pendingFocusEditButtonRef.current = false;
      editButtonRef.current?.focus();
    }
  }, [isEditing]);

  function openEditForm() {
    setUrgencyDraft(item.report.urgency);
    setLocationDraft(item.report.location ?? "");
    setPlaceKeyDraft(item.place?.key ?? "");
    setPeopleDraft(item.report.peopleCount !== null ? String(item.report.peopleCount) : "");
    setEditError(null);
    setIsEditing(true);
  }

  const closeEditForm = useCallback((restoreFocus = false) => {
    if (restoreFocus) {
      pendingFocusEditButtonRef.current = true;
    }
    setIsEditing(false);
    setEditError(null);
  }, []);

  useEffect(() => {
    if (!isEditing) {
      return;
    }
    function handleDocumentKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeEditForm(true);
      }
    }
    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDocumentKeyDown);
    };
  }, [isEditing, closeEditForm]);

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEditError(null);

    const trimmedLocation = locationDraft.trim();
    if (trimmedLocation.length > 120) {
      setEditError(t("card.edit.errorLocationLength"));
      return;
    }

    const trimmedPeople = peopleDraft.trim();
    let parsedPeople: number | null = null;
    if (trimmedPeople !== "") {
      if (!/^\d+$/.test(trimmedPeople)) {
        setEditError(t("card.edit.errorPeopleInt"));
        return;
      }
      const num = Number(trimmedPeople);
      if (!Number.isSafeInteger(num) || num < 0 || num > 100000) {
        setEditError(t("card.edit.errorPeopleRange"));
        return;
      }
      parsedPeople = num;
    }

    const chosenPlace = placeKeyDraft
      ? places.find((candidate) => candidate.key === placeKeyDraft)
      : undefined;

    const patch: EditPatch = {
      urgency: urgencyDraft,
      location: trimmedLocation === "" ? null : trimmedLocation,
      peopleCount: parsedPeople
    };
    if (chosenPlace) {
      patch.place = { key: chosenPlace.key, name: chosenPlace.name };
    } else if (item.place !== null) {
      patch.place = null;
    }

    onEdit(item.id, patch);
    setIsEditing(false);
  }

  return (
    <article
      id={cardDomId}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold leading-snug tracking-wide ${urgencyBadge.classes}`}
          >
            <UrgencyIcon type={urgencyBadge.icon} />
            <span>{t(urgencyBadge.labelKey)}</span>
          </span>

          <h3 id={headingId} className="text-sm font-semibold text-slate-100">
            {t("card.reportTitle", { id: item.id })}
          </h3>

          {item.needsVerification && (
            <span className="inline-flex items-center rounded-md border border-amber-400 bg-amber-300 px-2.5 py-1 text-xs font-bold leading-snug text-slate-950">
              {t("card.needsVerificationBadge")}
            </span>
          )}

          {item.duplicates.length > 0 && (
            <span className="inline-flex items-center rounded-md border border-indigo-400/60 bg-indigo-950/70 px-2.5 py-1 text-xs font-bold leading-snug text-indigo-100">
              {t("card.reportCountBadge", { count: 1 + item.duplicates.length })}
            </span>
          )}
        </div>

        <span className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-medium leading-snug text-slate-200">
          {t(OPERATOR_STATUS_KEYS[item.operatorStatus])}
        </span>
      </div>

      <p className="text-sm font-bold text-white leading-snug">
        {t("card.whyLabel", { reason: item.report.reason })}
      </p>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.locationLabel")}</dt>
          <dd className="text-slate-100">
            {item.report.location ? (
              <span>
                {item.report.location}
                {item.place
                  ? ` (${item.place.name}${item.placeVerified ? t("card.placeVerified") : ""})`
                  : ""}
              </span>
            ) : (
              <span className="italic text-slate-300">{t("card.unknown")}</span>
            )}
          </dd>
        </div>

        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.peopleLabel")}</dt>
          <dd className="text-slate-100">
            {item.report.peopleCount !== null ? item.report.peopleCount : t("card.unknown")}
          </dd>
        </div>

        <div className="flex gap-1.5 sm:col-span-2">
          <dt className="text-slate-400">{t("card.injuriesLabel")}</dt>
          <dd className="text-slate-100">
            {item.report.injuries.length > 0
              ? item.report.injuries.join(", ")
              : t("card.noneReported")}
          </dd>
        </div>

        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.languageLabel")}</dt>
          <dd className="text-slate-100">{t(LANGUAGE_KEYS[item.report.language])}</dd>
        </div>

        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.confidenceLabel")}</dt>
          <dd className="text-slate-100">{confidencePercent}%</dd>
        </div>

        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.priorityScoreLabel")}</dt>
          <dd className="text-slate-100">{t("card.scoreValue", { score: item.priorityScore })}</dd>
        </div>

        <div className="flex gap-1.5">
          <dt className="text-slate-400">{t("card.respondWithinLabel")}</dt>
          <dd className="text-slate-100">{item.responseTarget}</dd>
        </div>
      </dl>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">
          {t("card.resourcesHeading")}
        </p>
        {item.report.resourcesNeeded.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {item.report.resourcesNeeded.map((resource) => (
              <li
                key={resource}
                className="rounded-md border border-sky-500/40 bg-sky-950/70 px-2.5 py-1 text-xs font-medium leading-snug text-sky-100"
              >
                {t(RESOURCE_KEYS[resource])}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-400">{t("card.noneSuggested")}</p>
        )}
      </div>

      {item.suggestions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">
            {t("card.teamsHeading")}
          </p>
          <ul className="space-y-1.5">
            {item.suggestions.map((suggestion) => (
              <li
                key={suggestion.unitId}
                className="rounded-lg border border-teal-500/40 bg-teal-950/40 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-teal-100">{suggestion.label}</span>
                <span className="text-slate-300"> — {suggestion.rationale}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {item.duplicates.length > 0 && (
        <details className="rounded-lg border border-indigo-500/40 bg-indigo-950/30 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium text-indigo-100 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400">
            {t("card.mergedReportsSummary", { count: 1 + item.duplicates.length })}
          </summary>
          <div className="mt-2 space-y-2 border-t border-indigo-500/30 pt-2 text-xs text-slate-200">
            {item.mergeReason && (
              <p className="font-semibold text-indigo-200">
                {t("card.mergeReason", { reason: item.mergeReason })}
              </p>
            )}
            <ul className="list-disc pl-5 space-y-1">
              {mergedReports.map((merged) => (
                <li key={merged.id}>
                  <span className="font-semibold">
                    {t("card.mergedItemPrefix", { id: merged.id })}
                  </span>{" "}
                  {merged.originalText}
                </li>
              ))}
            </ul>
            {onSplit && (
              <button
                type="button"
                aria-label={t("card.splitAria", { id: item.id })}
                onClick={() => onSplit(item.id)}
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-md border border-indigo-400/60 bg-indigo-900/70 px-3 py-1.5 text-xs font-semibold leading-snug text-indigo-100 hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                {t("card.split")}
              </button>
            )}
          </div>
        </details>
      )}

      {item.vulnerableGroups.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">
            {t("card.vulnerableHeading")}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {item.vulnerableGroups.map((group) => (
              <li
                key={group}
                className="rounded-md border border-purple-400/50 bg-purple-950/70 px-2.5 py-1 text-xs font-medium leading-snug text-purple-100"
              >
                {t(VULNERABLE_GROUP_KEYS[group])}
              </li>
            ))}
          </ul>
        </div>
      )}

      {item.relatedTo && item.relatedTo.length > 0 && (
        <div className="rounded-lg border border-indigo-400/50 bg-indigo-950/50 px-3 py-2 text-xs text-indigo-100">
          {t("card.relatedNotice", {
            ids: item.relatedTo.join(", "),
            reasonSuffix: item.relatedReason
              ? t("card.relatedReasonSuffix", { reason: item.relatedReason })
              : ""
          })}
        </div>
      )}

      {item.needsVerification && item.verificationReasons.length > 0 && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-950/40 p-3 space-y-1">
          <p className="text-xs font-semibold text-amber-200">{t("card.verificationReasons")}</p>
          <ul className="list-disc pl-5 text-xs text-amber-100 space-y-0.5">
            {item.verificationReasons.map((reason, index) => (
              <li key={`${item.id}-reason-${index}`}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 pt-1">
        <span>{item.source === "ai" ? t("card.sourceAi") : t("card.sourceFallback")}</span>
      </div>

      {item.trace.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 space-y-1">
          <p className="text-xs font-semibold text-slate-300">{t("card.decisionTrail")}</p>
          <ul className="space-y-0.5 text-xs text-slate-300">
            {item.trace.map((entry, index) => (
              <li key={`${item.id}-trace-${index}`}>{formatTraceEntry(entry, t)}</li>
            ))}
          </ul>
        </div>
      )}

      <details className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium text-slate-200 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400">
          {t("card.originalMessageSummary")}
        </summary>
        <div className="mt-2 space-y-2 border-t border-slate-800 pt-2 text-xs text-slate-200">
          <p className="whitespace-pre-wrap break-words">{item.originalText}</p>
          <div>
            <p className="font-semibold text-slate-300 mb-1">{t("card.evidenceHeading")}</p>
            {evidenceQuotes.length > 0 ? (
              <ul className="list-disc pl-5 space-y-0.5 text-slate-300">
                {evidenceQuotes.map((quote, idx) => (
                  <li key={`${item.id}-ev-${idx}`}>{quote}</li>
                ))}
              </ul>
            ) : (
              <p className="text-slate-400">{t("card.none")}</p>
            )}
          </div>
        </div>
      </details>

      {isEditing && (
        <form
          onSubmit={handleEditSubmit}
          noValidate
          className="rounded-lg border border-sky-500/50 bg-slate-950 p-3 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`edit-urgency-${item.id}`}
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                {t("card.edit.urgencyLabel")}
              </label>
              <select
                ref={editUrgencyRef}
                id={`edit-urgency-${item.id}`}
                value={urgencyDraft}
                onChange={(e) => setUrgencyDraft(e.target.value as UrgencyLevel)}
                className="min-h-11 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                {URGENCY_OPTIONS.map((level) => (
                  <option key={level} value={level}>
                    {t(`urgency.${level}` as TranslationKey)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={`edit-place-${item.id}`}
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                {t("card.edit.placeLabel")}
              </label>
              <select
                id={`edit-place-${item.id}`}
                value={placeKeyDraft}
                onChange={(e) => setPlaceKeyDraft(e.target.value)}
                className="min-h-11 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              >
                <option value="">{t("card.edit.placeNone")}</option>
                {places.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor={`edit-location-${item.id}`}
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                {t("card.edit.locationLabel")}
              </label>
              <input
                id={`edit-location-${item.id}`}
                type="text"
                value={locationDraft}
                onChange={(e) => setLocationDraft(e.target.value)}
                className="min-h-11 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              />
            </div>

            <div>
              <label
                htmlFor={`edit-people-${item.id}`}
                className="block text-xs font-medium text-slate-200 mb-1"
              >
                {t("card.edit.peopleLabel")}
              </label>
              <input
                id={`edit-people-${item.id}`}
                type="number"
                min={0}
                step={1}
                value={peopleDraft}
                onChange={(e) => setPeopleDraft(e.target.value)}
                className="min-h-11 w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
              />
            </div>
          </div>

          {editError && (
            <p role="alert" className="text-xs font-medium text-rose-300">
              {editError}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold leading-snug text-white hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            >
              {t("card.edit.save")}
            </button>
            <button
              type="button"
              onClick={() => closeEditForm(true)}
              className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-md border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-medium leading-snug text-slate-100 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {t("card.edit.cancel")}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        {!isRejected ? (
          <>
            <button
              type="button"
              aria-label={t("card.confirmAria", { id: item.id })}
              onClick={() => onConfirm(item.id)}
              className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-emerald-500/60 bg-emerald-900/70 px-3.5 py-2 text-sm font-semibold leading-snug text-emerald-100 hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              {t("card.confirm")}
            </button>
            <button
              ref={editButtonRef}
              type="button"
              aria-label={t("card.editAria", { id: item.id })}
              onClick={openEditForm}
              className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-slate-600 bg-slate-800 px-3.5 py-2 text-sm font-semibold leading-snug text-slate-100 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            >
              {t("card.edit")}
            </button>
            <button
              type="button"
              aria-label={t("card.rejectAria", { id: item.id })}
              onClick={() => onReject(item.id)}
              className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-rose-500/60 bg-rose-950/70 px-3.5 py-2 text-sm font-semibold leading-snug text-rose-100 hover:bg-rose-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300"
            >
              {t("card.reject")}
            </button>
            {item.source === "fallback" && (
              <button
                type="button"
                aria-label={t("card.retryAria", { id: item.id })}
                disabled={isRetrying}
                onClick={() => {
                  if (onRetry) {
                    void onRetry(item.id, item.originalText);
                  }
                }}
                className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-amber-500/60 bg-amber-950/70 px-3.5 py-2 text-sm font-semibold leading-snug text-amber-100 hover:bg-amber-900 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
              >
                {isRetrying ? t("card.retrying") : t("card.retryWithAi")}
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            aria-label={t("card.undoRejectAria", { id: item.id })}
            onClick={() => onUndoReject(item.id)}
            className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-slate-600 bg-slate-800 px-3.5 py-2 text-sm font-semibold leading-snug text-slate-100 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            {t("card.undoReject")}
          </button>
        )}
      </div>
    </article>
  );
}
