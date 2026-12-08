import { useEffect, useMemo, useRef, useState } from "react";
import type * as LeafletNs from "leaflet";
import { useT, type TranslationKey } from "../i18n/i18n.js";
import {
  selectVerifiedMapSummary,
  type PlaceCoordinateOption,
  type QueueItem,
  type VerifiedPlacePin
} from "../state/queueReducer.js";
import type { ExtractedReport } from "../../../server/src/triage/schema.js";

type UrgencyLevel = ExtractedReport["urgency"];
type TranslateFn = (key: TranslationKey, vars?: Record<string, string | number>) => string;

const PURBA_MEDINIPUR_CENTER: [number, number] = [22.02, 87.85];
const DEFAULT_ZOOM = 9;
const MAX_ZOOM = 15;
const OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

const MARKER_STYLE_BY_URGENCY: Readonly<
  Record<UrgencyLevel, { color: string; fillColor: string; radius: number }>
> = {
  critical: { color: "#fecaca", fillColor: "#dc2626", radius: 13 },
  high: { color: "#fed7aa", fillColor: "#ea580c", radius: 11 },
  medium: { color: "#fef08a", fillColor: "#ca8a04", radius: 9 },
  low: { color: "#cbd5e1", fillColor: "#475569", radius: 7 }
};

const URGENCY_COLUMNS: readonly UrgencyLevel[] = ["critical", "high", "medium", "low"];

function formatPinSummary(pin: VerifiedPlacePin, t: TranslateFn): string {
  const chunks = URGENCY_COLUMNS.filter((level) => pin.counts[level] > 0).map((level) =>
    t(`map.countChunk.${level}` as TranslationKey, { count: pin.counts[level] })
  );
  const reportWord = pin.total === 1 ? t("map.verifiedWordSingular") : t("map.verifiedWordPlural");
  return t("map.placeSummary", {
    place: pin.name,
    chunks: chunks.join(", "),
    total: pin.total,
    reportWord
  });
}

export interface VerifiedMapProps {
  items: readonly QueueItem[];
  places: readonly PlaceCoordinateOption[];
  onShowInQueue: (itemId: string) => void;
}

export function VerifiedMap({ items, places, onShowInQueue }: VerifiedMapProps) {
  const { t } = useT();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof LeafletNs | null>(null);
  const mapInstanceRef = useRef<LeafletNs.Map | null>(null);
  const layerGroupRef = useRef<LeafletNs.LayerGroup | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const summary = useMemo(() => selectVerifiedMapSummary(items, places), [items, places]);

  useEffect(() => {
    let cancelled = false;

    async function initMap() {
      const container = mapContainerRef.current;
      if (!container) {
        return;
      }

      const [leafletModule] = await Promise.all([
        import("leaflet"),
        import("leaflet/dist/leaflet.css")
      ]);
      if (cancelled || !mapContainerRef.current) {
        return;
      }

      const L = ((leafletModule as unknown as { default?: typeof LeafletNs }).default ??
        leafletModule) as typeof LeafletNs;

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const map = L.map(mapContainerRef.current, {
        center: PURBA_MEDINIPUR_CENTER,
        zoom: DEFAULT_ZOOM,
        maxZoom: MAX_ZOOM,
        attributionControl: true,
        zoomAnimation: !prefersReducedMotion,
        fadeAnimation: !prefersReducedMotion,
        markerZoomAnimation: !prefersReducedMotion
      });

      L.tileLayer(OSM_TILE_URL, {
        attribution: OSM_ATTRIBUTION,
        maxZoom: MAX_ZOOM
      }).addTo(map);

      const layerGroup = L.layerGroup().addTo(map);

      leafletRef.current = L;
      mapInstanceRef.current = map;
      layerGroupRef.current = layerGroup;
      setMapReady(true);
    }

    void initMap();

    return () => {
      cancelled = true;
      setMapReady(false);
      layerGroupRef.current?.clearLayers();
      layerGroupRef.current = null;
      mapInstanceRef.current?.remove();
      mapInstanceRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const layerGroup = layerGroupRef.current;
    if (!mapReady || !L || !layerGroup) {
      return;
    }

    layerGroup.clearLayers();

    for (const pin of summary.pins) {
      const style = MARKER_STYLE_BY_URGENCY[pin.highestUrgency];
      const marker = L.circleMarker([pin.lat, pin.lng], {
        radius: style.radius,
        color: style.color,
        fillColor: style.fillColor,
        weight: 2,
        opacity: 1,
        fillOpacity: 0.85
      });

      const summaryText = formatPinSummary(pin, t);
      marker.bindTooltip(summaryText, { direction: "top" });

      const popupEl = document.createElement("span");
      popupEl.textContent = summaryText;
      marker.bindPopup(popupEl);

      marker.addTo(layerGroup);
    }
  }, [mapReady, summary.pins, t]);

  return (
    <section aria-labelledby="map-section-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="map-section-heading" className="text-lg sm:text-xl font-bold text-white">
          {t("map.heading")}
        </h2>
        <a
          href="#verified-places-table"
          className="sr-only focus:not-sr-only focus:inline-flex min-h-11 items-center rounded-md bg-sky-600 px-3 py-2 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          {t("map.skipToTable")}
        </a>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 sm:p-4 space-y-3">
        <div
          ref={mapContainerRef}
          role="region"
          aria-label={t("map.regionLabel")}
          className="relative z-0 h-[340px] sm:h-[420px] w-full rounded-lg border border-slate-700 bg-slate-950 overflow-hidden"
        />

        {!mapReady && <p className="text-xs text-slate-300">{t("map.loading")}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <p>{t("map.unverifiedSummary", { count: summary.unmappedCount })}</p>
          <p>{t("map.attribution")}</p>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 sm:p-4 overflow-x-auto">
        <table
          id="verified-places-table"
          className="w-full text-left text-xs sm:text-sm border-collapse"
        >
          <caption className="text-left text-base font-semibold text-white pb-2">
            {t("map.tableCaption")}
          </caption>
          <thead>
            <tr className="border-b border-slate-800 text-slate-300">
              <th scope="col" className="py-2 pr-3 font-medium">
                {t("map.table.place")}
              </th>
              {URGENCY_COLUMNS.map((level) => (
                <th key={level} scope="col" className="py-2 px-2 text-right font-medium">
                  {t(`urgency.${level}` as TranslationKey)}
                </th>
              ))}
              <th scope="col" className="py-2 px-2 text-right font-medium">
                {t("map.table.total")}
              </th>
              <th scope="col" className="py-2 pl-3 text-right font-medium">
                {t("map.table.action")}
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.pins.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-4 text-sm text-slate-300">
                  {t("map.table.empty")}
                </td>
              </tr>
            ) : (
              summary.pins.map((pin) => (
                <tr key={pin.key} className="border-b border-slate-800/70 last:border-b-0">
                  <th scope="row" className="py-2 pr-3 font-medium text-slate-100">
                    {pin.name}
                  </th>
                  {URGENCY_COLUMNS.map((level) => (
                    <td key={level} className="py-2 px-2 text-right tabular-nums text-slate-200">
                      {pin.counts[level]}
                    </td>
                  ))}
                  <td className="py-2 px-2 text-right tabular-nums font-semibold text-sky-200">
                    {pin.total}
                  </td>
                  <td className="py-2 pl-3 text-right">
                    <button
                      type="button"
                      aria-label={t("map.showInQueueAria", { place: pin.name })}
                      onClick={() => onShowInQueue(pin.firstItemId)}
                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-md border border-sky-400/60 bg-sky-950/70 px-3 py-1.5 text-xs font-semibold leading-snug text-sky-100 hover:bg-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
                    >
                      {t("map.showInQueue")}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default VerifiedMap;
