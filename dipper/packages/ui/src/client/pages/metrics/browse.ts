// What the person is looking at on the Metrics page: what they typed, the area they picked, and
// the metric or draft shown in full. A new address, such as search opening another metric, shows
// that metric whatever was typed or open.
import type { Metric } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import { addressMetric, useAddressedMetric } from "./address.ts";
import { areaOf } from "../../data/metric-area.ts";
import { isUnlistedMetric, listedMetrics, matching, metricNamed } from "./shown.ts";

export interface Browse {
  readonly query: string;
  /** The cube whose metrics are shown, or undefined for all of them. */
  readonly area: string | undefined;
  /** Whether the person asked to see unlisted metrics, or undefined until they choose. */
  readonly unlisted: boolean | undefined;
  /** The metric picked from the list or named by the address. */
  readonly picked: string | undefined;
  /** The metric a link or search named last, whatever was picked since. */
  readonly addressed: string | undefined;
  /** The same metric until another is picked, which the list scrolls to. */
  readonly scrollTo: string | undefined;
  /** The draft open in place of a metric, by name. */
  readonly draft: string | undefined;
  readonly search: (query: string) => void;
  readonly showArea: (area: string | undefined) => void;
  readonly showUnlisted: (show: boolean) => void;
  readonly pick: (name: string) => void;
  /** Opens a draft, or closes the one open. */
  readonly openDraft: (name: string | undefined) => void;
  /** Clears the search and the area. */
  readonly clear: () => void;
}

/** The page's browsing state. The address after "#" names the metric. */
export function useBrowse(): Browse {
  const address = useAddressedMetric();
  const [seen, setSeen] = useState(address);
  const [addressed, setAddressed] = useState(address);
  const [scrollTo, setScrollTo] = useState(address);
  const [picked, setPicked] = useState(address);
  const [draft, openDraft] = useState<string>();
  const [query, setQuery] = useState("");
  const [area, setArea] = useState<string>();
  const [unlisted, showUnlisted] = useState<boolean>();
  if (address !== seen) {
    setSeen(address);
    setAddressed(address);
    setScrollTo(address);
    setPicked(address);
    openDraft(undefined);
    setQuery("");
    setArea(undefined);
    // Hiding them earlier doesn't hide one the address names now.
    showUnlisted((before) => (before === true ? true : undefined));
  }
  const pick = useCallback((name: string) => {
    setPicked(name);
    setScrollTo(undefined);
    // The address now names the picked metric, which is no reason to clear the search.
    setSeen(name);
    addressMetric(name);
  }, []);
  const clear = useCallback(() => {
    setQuery("");
    setArea(undefined);
  }, []);
  return {
    query,
    area,
    unlisted,
    picked,
    addressed,
    scrollTo,
    draft,
    search: setQuery,
    showArea: setArea,
    showUnlisted,
    pick,
    openDraft,
    clear,
  };
}

/** What the list shows for the metrics metric.list sent. */
interface MetricsView {
  /** How many metrics have rows, before the search and area narrow them. */
  readonly listed: number;
  readonly shown: readonly Metric[];
  /** The metric shown in full: the picked one if it's shown, or else the first. */
  readonly current: Metric | undefined;
  /** The row to scroll to, for the metric the address named. */
  readonly scrollTo: string | undefined;
}

/** Whether unlisted metrics show: as the person chose, or else when the address named one. */
export const showsUnlisted = (metrics: readonly Metric[], browse: Browse): boolean =>
  browse.unlisted ?? isUnlistedMetric(metrics, browse.addressed);

export function viewOf(metrics: readonly Metric[], browse: Browse): MetricsView {
  const listed = listedMetrics(metrics, showsUnlisted(metrics, browse));
  const { area, query } = browse;
  const inArea = area === undefined ? listed : listed.filter((metric) => areaOf(metric) === area);
  const shown = matching(inArea, query);
  const picked = metricNamed(metrics, browse.picked);
  return {
    listed: listed.length,
    shown,
    current: shown.find((metric) => metric.name === picked) ?? shown[0],
    scrollTo: metricNamed(metrics, browse.scrollTo),
  };
}
