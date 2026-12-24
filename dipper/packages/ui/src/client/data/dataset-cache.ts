// The dataset results a drawn app holds. They normally go when the app leaves the screen. Full
// screen on a Home window keeps that window's results, and its reads still running, for the page
// that opens in its place, so the page doesn't run every query again.
import type { AppApi, DatasetAnswer } from "../api.ts";
import type { Load } from "./load.ts";

export interface DatasetSource {
  readonly appId: string;
  readonly api: AppApi;
}

export interface DatasetCache {
  source: DatasetSource;
  readonly results: Map<string, Load<DatasetAnswer>>;
  readonly reads: Map<string, AbortController>;
  active: ReadonlyMap<string, string>;
  api: AppApi;
  /** Shows the results as they are now. */
  publish: () => void;
}

/** How long the results wait for the page to open. A page that never opens must not hold them. */
const WAIT_MS = 10_000;

interface Handoff {
  cache?: DatasetCache;
  readonly timer: number;
}

let handoff: Handoff | undefined;

export function clearCache(cache: DatasetCache): void {
  cache.publish = () => undefined;
  cache.active = new Map();
  cache.results.clear();
  for (const reading of cache.reads.values()) {
    reading.abort();
  }
  cache.reads.clear();
}

function endHandoff(): void {
  if (handoff?.cache !== undefined) {
    clearCache(handoff.cache);
  }
  window.clearTimeout(handoff?.timer);
  handoff = undefined;
}

/** Call before opening a window's app as a page: the window then leaves its results behind. */
export function startHandoff(): void {
  endHandoff();
  handoff = { timer: window.setTimeout(endHandoff, WAIT_MS) };
}

/** Leaves a closing window's results for the page. False when no page is opening from it. */
export function leaveCache(cache: DatasetCache): boolean {
  if (handoff === undefined || handoff.cache !== undefined) {
    return false;
  }
  cache.publish = () => undefined;
  handoff.cache = cache;
  return true;
}

/** The results left for this app, without taking them. */
export function waitingCache({ appId, api }: DatasetSource): DatasetCache | undefined {
  const cache = handoff?.cache;
  return cache?.source.appId === appId && cache.source.api === api ? cache : undefined;
}

/** Takes the results left for this app, if any. */
export function takeCache(source: DatasetSource): DatasetCache | undefined {
  const cache = waitingCache(source);
  if (cache !== undefined) {
    window.clearTimeout(handoff?.timer);
    handoff = undefined;
    cache.source = source;
    // Every read counts as new to the page, so one that failed runs again.
    cache.active = new Map();
  }
  return cache;
}
