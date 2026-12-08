import trustReportJson from "../data/trust-report.json" with { type: "json" };
import { useT, type TranslationKey } from "../i18n/i18n.js";

type TranslateFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

export interface TrustReportTotals {
  count: number;
  strictUrgencyAccuracy?: number;
  urgencyAccuracy: number;
  criticalRecall: number | null;
  criticalPrecision?: number | null;
  locationAccuracy: number;
  unknownStaysUnknownRate: number | null;
  peopleAccuracy: number;
  languageAccuracy: number;
  injectionDetection: number | null;
  prankDetection: number | null;
  hallucinationRate: number;
  removedFacts: number;
  assertedFacts: number;
  fallbackCount: number;
  aiCoverage?: number;
}

export interface LanguageBreakdownMetric {
  n: number;
  urgencyAccuracy: number;
  locationAccuracy: number;
}

export type LanguageGroupKey = "english" | "hindi" | "bengali" | "code_mixed" | "other";

export interface TrustReportEntry {
  version: string;
  evaluatedAt: string;
  mode: "ai" | "offline";
  modelsUsed: string[];
  count: number;
  totals: TrustReportTotals;
  perLanguage?: Record<LanguageGroupKey, LanguageBreakdownMetric>;
  confusionMatrix: number[][];
  fallbackCount: number;
}

export interface TrustReport {
  offline: TrustReportEntry | null;
  ai: TrustReportEntry | null;
}

export interface TrustPanelProps {
  report?: TrustReport;
}

const URGENCY_KEYS: readonly TranslationKey[] = [
  "urgency.critical",
  "urgency.high",
  "urgency.medium",
  "urgency.low"
];

interface MetricDefinition {
  key: string;
  labelKey: TranslationKey;
  explanationKey: TranslationKey;
  format: (entry: TrustReportEntry, t: TranslateFn) => string;
}

function fmtPct(value: number | null, t: TranslateFn): string {
  if (value === null) {
    return t("trust.na");
  }
  return `${(value * 100).toFixed(1)}%`;
}

const LANGUAGE_ROWS: readonly { key: LanguageGroupKey; labelKey: TranslationKey }[] = [
  { key: "english", labelKey: "lang.english" },
  { key: "hindi", labelKey: "lang.hindi" },
  { key: "bengali", labelKey: "lang.bengali" },
  { key: "code_mixed", labelKey: "lang.code_mixed" },
  { key: "other", labelKey: "lang.other" }
];

const METRICS: readonly MetricDefinition[] = [
  {
    key: "strictUrgencyAccuracy",
    labelKey: "trust.metric.strictUrgencyAccuracy.label",
    explanationKey: "trust.metric.strictUrgencyAccuracy.explanation",
    format: (e, t) => fmtPct(e.totals.strictUrgencyAccuracy ?? e.totals.urgencyAccuracy, t)
  },
  {
    key: "urgencyAccuracy",
    labelKey: "trust.metric.urgencyAccuracy.label",
    explanationKey: "trust.metric.urgencyAccuracy.explanation",
    format: (e, t) => fmtPct(e.totals.urgencyAccuracy, t)
  },
  {
    key: "criticalRecall",
    labelKey: "trust.metric.criticalRecall.label",
    explanationKey: "trust.metric.criticalRecall.explanation",
    format: (e, t) => fmtPct(e.totals.criticalRecall, t)
  },
  {
    key: "criticalPrecision",
    labelKey: "trust.metric.criticalPrecision.label",
    explanationKey: "trust.metric.criticalPrecision.explanation",
    format: (e, t) => fmtPct(e.totals.criticalPrecision ?? null, t)
  },
  {
    key: "locationAccuracy",
    labelKey: "trust.metric.locationAccuracy.label",
    explanationKey: "trust.metric.locationAccuracy.explanation",
    format: (e, t) => fmtPct(e.totals.locationAccuracy, t)
  },
  {
    key: "unknownStaysUnknownRate",
    labelKey: "trust.metric.unknownStaysUnknownRate.label",
    explanationKey: "trust.metric.unknownStaysUnknownRate.explanation",
    format: (e, t) => fmtPct(e.totals.unknownStaysUnknownRate, t)
  },
  {
    key: "peopleAccuracy",
    labelKey: "trust.metric.peopleAccuracy.label",
    explanationKey: "trust.metric.peopleAccuracy.explanation",
    format: (e, t) => fmtPct(e.totals.peopleAccuracy, t)
  },
  {
    key: "languageAccuracy",
    labelKey: "trust.metric.languageAccuracy.label",
    explanationKey: "trust.metric.languageAccuracy.explanation",
    format: (e, t) => fmtPct(e.totals.languageAccuracy, t)
  },
  {
    key: "injectionDetection",
    labelKey: "trust.metric.injectionDetection.label",
    explanationKey: "trust.metric.injectionDetection.explanation",
    format: (e, t) => fmtPct(e.totals.injectionDetection, t)
  },
  {
    key: "prankDetection",
    labelKey: "trust.metric.prankDetection.label",
    explanationKey: "trust.metric.prankDetection.explanation",
    format: (e, t) => fmtPct(e.totals.prankDetection, t)
  },
  {
    key: "hallucinationRate",
    labelKey: "trust.metric.hallucinationRate.label",
    explanationKey: "trust.metric.hallucinationRate.explanation",
    format: (e, t) =>
      e.totals.assertedFacts === 0 ? t("trust.naZeroFacts") : fmtPct(e.totals.hallucinationRate, t)
  },
  {
    key: "aiCoverage",
    labelKey: "trust.metric.aiCoverage.label",
    explanationKey: "trust.metric.aiCoverage.explanation",
    format: (e, t) =>
      fmtPct(e.totals.aiCoverage ?? (e.count === 0 ? 0 : (e.count - e.fallbackCount) / e.count), t)
  },
  {
    key: "fallbackCount",
    labelKey: "trust.metric.fallbackCount.label",
    explanationKey: "trust.metric.fallbackCount.explanation",
    format: (e, t) => t("trust.fallbackRatio", { fallback: e.fallbackCount, total: e.count })
  }
];

function ConfusionMatrixTable({
  caption,
  matrix,
  t
}: {
  caption: string;
  matrix: number[][];
  t: TranslateFn;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <table className="w-full text-left text-xs sm:text-sm border-collapse">
        <caption className="text-left text-sm font-semibold text-slate-100 pb-2">{caption}</caption>
        <thead>
          <tr className="border-b border-slate-800 text-slate-300">
            <th scope="col" className="py-2 pr-3 font-medium">
              {t("trust.matrixCorner")}
            </th>
            {URGENCY_KEYS.map((colKey) => (
              <th key={colKey} scope="col" className="py-2 px-2 text-right font-medium">
                {t(colKey)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {URGENCY_KEYS.map((rowKey, rowIdx) => (
            <tr key={rowKey} className="border-b border-slate-800/70 last:border-b-0">
              <th scope="row" className="py-2 pr-3 font-medium text-slate-200">
                {t(rowKey)}
              </th>
              {URGENCY_KEYS.map((colKey, colIdx) => {
                const count = matrix[rowIdx]?.[colIdx] ?? 0;
                const isDiagonal = rowIdx === colIdx;
                return (
                  <td
                    key={colKey}
                    className={`py-2 px-2 text-right tabular-nums ${
                      isDiagonal
                        ? "font-bold text-emerald-200 bg-emerald-950/30"
                        : count > 0
                          ? "font-semibold text-amber-200"
                          : "text-slate-400"
                    }`}
                  >
                    {count}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PerLanguageTable({
  caption,
  perLanguage,
  t
}: {
  caption: string;
  perLanguage: Record<LanguageGroupKey, LanguageBreakdownMetric>;
  t: TranslateFn;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <table className="w-full text-left text-xs sm:text-sm border-collapse">
        <caption className="text-left text-sm font-semibold text-slate-100 pb-2">{caption}</caption>
        <thead>
          <tr className="border-b border-slate-800 text-slate-300">
            <th scope="col" className="py-2 pr-3 font-medium">
              {t("trust.perLang.language")}
            </th>
            <th scope="col" className="py-2 px-2 text-right font-medium">
              {t("trust.perLang.n")}
            </th>
            <th scope="col" className="py-2 px-2 text-right font-medium">
              {t("trust.perLang.urgency")}
            </th>
            <th scope="col" className="py-2 pl-2 text-right font-medium">
              {t("trust.perLang.location")}
            </th>
          </tr>
        </thead>
        <tbody>
          {LANGUAGE_ROWS.map(({ key, labelKey }) => {
            const metrics = perLanguage[key];
            return (
              <tr key={key} className="border-b border-slate-800/70 last:border-b-0">
                <th scope="row" className="py-2 pr-3 font-medium text-slate-200">
                  {t(labelKey)}
                </th>
                <td className="py-2 px-2 text-right tabular-nums text-slate-300">
                  {metrics?.n ?? 0}
                </td>
                <td className="py-2 px-2 text-right tabular-nums text-slate-100">
                  {metrics && metrics.n > 0 ? fmtPct(metrics.urgencyAccuracy, t) : t("trust.na")}
                </td>
                <td className="py-2 pl-2 text-right tabular-nums text-slate-100">
                  {metrics && metrics.n > 0 ? fmtPct(metrics.locationAccuracy, t) : t("trust.na")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EvaluationColumn({
  title,
  entry,
  emptyMessage,
  t
}: {
  title: string;
  entry: TrustReportEntry | null;
  emptyMessage: string;
  t: TranslateFn;
}) {
  const metaLine = entry
    ? t("trust.columnMeta", {
        version: entry.version,
        count: entry.count,
        date: entry.evaluatedAt
      })
    : "";
  const aiHandledCount = entry ? entry.count - entry.fallbackCount : 0;

  return (
    <section
      aria-label={title}
      className="rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5 space-y-4"
    >
      <div className="border-b border-slate-800 pb-3">
        <h2 className="text-lg font-semibold text-white">{title}</h2>
        {entry ? (
          <p className="text-xs text-slate-300 mt-1">
            {metaLine}
            {entry.modelsUsed.length > 0 ? ` · ${entry.modelsUsed.join(", ")}` : ""}
          </p>
        ) : null}
        {entry && entry.mode === "ai" ? (
          <p className="mt-2 rounded-md border border-sky-500/40 bg-sky-950/40 px-2.5 py-1.5 text-xs text-sky-100">
            {aiHandledCount === entry.count
              ? t("trust.aiCoverageAll", { total: entry.count })
              : t("trust.aiCoverageNote", { handled: aiHandledCount, total: entry.count })}
          </p>
        ) : null}
      </div>

      {!entry ? (
        <p className="rounded-lg border border-amber-400/50 bg-amber-950/50 px-3 py-3 text-sm text-amber-100">
          {emptyMessage}
        </p>
      ) : (
        <>
          <dl className="divide-y divide-slate-800">
            {METRICS.map((metric) => (
              <div
                key={metric.key}
                className="py-2.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 items-baseline"
              >
                <dt className="text-sm font-medium text-slate-100">{t(metric.labelKey)}</dt>
                <dd className="text-sm sm:text-base font-bold text-sky-200 tabular-nums shrink-0 text-right">
                  {metric.format(entry, t)}
                </dd>
                <dd className="col-span-2 text-xs text-slate-300">{t(metric.explanationKey)}</dd>
              </div>
            ))}
          </dl>

          <ConfusionMatrixTable
            caption={t("trust.matrixCaption", { title })}
            matrix={entry.confusionMatrix}
            t={t}
          />

          {entry.perLanguage ? (
            <PerLanguageTable
              caption={t("trust.perLang.caption", { title })}
              perLanguage={entry.perLanguage}
              t={t}
            />
          ) : null}
        </>
      )}
    </section>
  );
}

export function TrustPanel({ report = trustReportJson as TrustReport }: TrustPanelProps) {
  const { t } = useT();

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <EvaluationColumn
          title={t("trust.aiTitle")}
          entry={report.ai}
          emptyMessage={t("trust.aiMissing")}
          t={t}
        />

        <EvaluationColumn
          title={t("trust.offlineTitle")}
          entry={report.offline}
          emptyMessage={t("trust.offlineMissing")}
          t={t}
        />
      </div>

      <p className="rounded-lg border border-slate-800 bg-slate-900/70 px-4 py-3 text-xs sm:text-sm text-slate-300">
        {t("trust.caveat")}
      </p>
    </div>
  );
}
