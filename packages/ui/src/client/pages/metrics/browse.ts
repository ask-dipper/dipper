// What the person is looking at on the Metrics page: what they typed, the area they picked, and
// the metric shown in full. A new address, such as search opening another metric, shows that
// metric whatever was typed.
import type { Metric } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import { addressMetric, useAddressedMetric } from "./address.ts";
import { areaOf } from "../../data/metric-area.ts";
import { isUnlistedMetric, listedMetrics, matching, metricNamed } from "./shown.ts";

export interface Browse {
  readonly query: string;
  /** The cube whose metrics are shown, or undefined for all of them. */
  readonly area: string | undefined;
  /** Whether unlisted supporting metrics are shown in the list. */
  readonly showUnlisted: boolean;
  /** The metric picked from the list or named by the address. */
  readonly picked: string | undefined;
  /** The metric the address named last, which the list scrolls to. */
  readonly addressed: string | undefined;
  readonly search: (query: string) => void;
  readonly showArea: (area: string | undefined) => void;
  readonly toggleUnlisted: () => void;
  readonly pick: (name: string) => void;
  /** Clears the search and the area. */
  readonly clear: () => void;
}

/** The page's browsing state. The address after "#" names the metric. */
export function useBrowse(): Browse {
  const addressed = useAddressedMetric();
  const [seen, setSeen] = useState(addressed);
  const [scrollTo, setScrollTo] = useState(addressed);
  const [picked, setPicked] = useState(addressed);
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<string>();
  const [showUnlisted, setShowUnlisted] = useState(false);
  if (addressed !== seen) {
    setSeen(addressed);
    setScrollTo(addressed);
    setPicked(addressed);
    setQuery("");
    setArea(undefined);
  }
  const pick = useCallback((name: string) => {
    setPicked(name);
    setScrollTo(undefined);
    // The address now names the picked metric, which is no reason to clear the search.
    setSeen(name);
    addressMetric(name);
  }, []);
  const toggleUnlisted = useCallback(() => {
    setShowUnlisted((before) => !before);
  }, []);
  const clear = useCallback(() => {
    setQuery("");
    setArea(undefined);
  }, []);
  return {
    query,
    area,
    showUnlisted,
    picked,
    addressed: scrollTo,
    search: setQuery,
    showArea: setArea,
    toggleUnlisted,
    pick,
    clear,
  };
}

/** What the list shows for the metrics metric.list sent. */
interface MetricsView {
  /** How many metrics have rows, before the search and area narrow them. */
  readonly listed: number;
  readonly shown: readonly Metric[];
  /** Whether unlisted metrics are currently shown (toggled on or opened by direct address). */
  readonly showingUnlisted: boolean;
  /** The metric shown in full: the picked one if it's shown, or else the first. */
  readonly current: Metric | undefined;
  /** The row to scroll to, for the metric the address named. */
  readonly scrollTo: string | undefined;
}

export function viewOf(metrics: readonly Metric[], browse: Browse): MetricsView {
  const showingUnlisted = browse.showUnlisted || isUnlistedMetric(metrics, browse.addressed);
  const listed = listedMetrics(metrics, showingUnlisted);
  const { area, query } = browse;
  const inArea = area === undefined ? listed : listed.filter((metric) => areaOf(metric) === area);
  const shown = matching(inArea, query);
  const picked = metricNamed(metrics, browse.picked);
  return {
    listed: listed.length,
    shown,
    showingUnlisted,
    current: shown.find((metric) => metric.name === picked) ?? shown[0],
    scrollTo: metricNamed(metrics, browse.addressed),
  };
}
