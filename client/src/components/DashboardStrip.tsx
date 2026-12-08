import { useT } from "../i18n/i18n.js";
import type { DashboardStats } from "../state/queueReducer.js";

export interface DashboardStripProps {
  stats: DashboardStats;
}

export function DashboardStrip({ stats }: DashboardStripProps) {
  const { t } = useT();
  const { open, needsVerification, confirmed, rejected, mergedDuplicates, latestBatch } = stats;
  const batchText =
    latestBatch.total === 0
      ? t("dashboard.noBatchYet")
      : t("dashboard.latestBatchValue", {
          ai: latestBatch.aiResults,
          aiPct: latestBatch.aiPercent,
          backup: latestBatch.fallbackResults,
          backupPct: latestBatch.backupPercent
        });

  return (
    <section
      aria-label={t("dashboard.ariaLabel")}
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="rounded-lg border border-red-400/50 bg-red-950/50 px-3 py-2">
          <dt className="text-xs font-medium text-red-200">{t("dashboard.criticalOpen")}</dt>
          <dd className="text-lg font-bold text-red-50 tabular-nums">{open.critical}</dd>
        </div>

        <div className="rounded-lg border border-orange-400/50 bg-orange-950/50 px-3 py-2">
          <dt className="text-xs font-medium text-orange-200">{t("dashboard.highOpen")}</dt>
          <dd className="text-lg font-bold text-orange-50 tabular-nums">{open.high}</dd>
        </div>

        <div className="rounded-lg border border-yellow-400/50 bg-yellow-950/50 px-3 py-2">
          <dt className="text-xs font-medium text-yellow-200">{t("dashboard.mediumOpen")}</dt>
          <dd className="text-lg font-bold text-yellow-50 tabular-nums">{open.medium}</dd>
        </div>

        <div className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2">
          <dt className="text-xs font-medium text-slate-300">{t("dashboard.lowOpen")}</dt>
          <dd className="text-lg font-bold text-slate-100 tabular-nums">{open.low}</dd>
        </div>

        <div className="rounded-lg border border-amber-400/50 bg-amber-950/50 px-3 py-2">
          <dt className="text-xs font-medium text-amber-200">{t("dashboard.needsVerification")}</dt>
          <dd className="text-lg font-bold text-amber-50 tabular-nums">{needsVerification}</dd>
        </div>

        <div className="rounded-lg border border-emerald-400/40 bg-emerald-950/40 px-3 py-2">
          <dt className="text-xs font-medium text-emerald-200">{t("dashboard.confirmed")}</dt>
          <dd className="text-lg font-bold text-emerald-50 tabular-nums">{confirmed}</dd>
        </div>

        <div className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2">
          <dt className="text-xs font-medium text-slate-300">{t("dashboard.rejected")}</dt>
          <dd className="text-lg font-bold text-slate-100 tabular-nums">{rejected}</dd>
        </div>

        <div className="rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2">
          <dt className="text-xs font-medium text-slate-300">{t("dashboard.mergedDuplicates")}</dt>
          <dd className="text-lg font-bold text-slate-100 tabular-nums">{mergedDuplicates}</dd>
        </div>

        <div className="col-span-2 lg:col-span-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2">
          <dt className="text-xs font-medium text-slate-300">{t("dashboard.latestBatchLabel")}</dt>
          <dd className="text-sm font-semibold text-slate-100 mt-0.5">{batchText}</dd>
        </div>
      </dl>
    </section>
  );
}
