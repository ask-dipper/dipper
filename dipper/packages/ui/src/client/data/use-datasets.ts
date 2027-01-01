// Runs each dataset the page's components read, once, even when several components read it, and
// again when an input it reads changes. A KPI's sparkline is read too: a dataset it names, or with
// `sparkline: true` its own dataset split by date, under sparklineRead's name. So is the dataset a
// KPI's `compare` names. Successful results are cached; failures can be retried.
import {
  compareDataset,
  custom,
  defaultDriverExpandedIds,
  driverTree,
  driverTreeDatasets,
  namedReads,
  placedComponents,
  readsDataset,
  sparklineSource,
  tokenDatasets,
  mapChart,
  type App,
  type Component,
  type SparklineSource,
} from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppApi, DatasetAnswer, Inputs } from "../api.ts";
import {
  clearCache,
  leaveCache,
  takeCache,
  waitingCache,
  type DatasetCache,
  type DatasetSource,
} from "./dataset-cache.ts";
import { datasetInputsKey } from "./dataset-key.ts";
import { LOADING, settle, type Load } from "./load.ts";

/** The end of the name a `sparkline: true` read is kept under. No dataset's name has a space. */
const SPLIT = " sparkline";

/**
 * The name the page keeps a read under: the dataset's own, or for a KPI's `sparkline: true`, which
 * splits its dataset by date, that name with a word after it.
 */
const readName = ({ dataset, split }: SparklineSource): string =>
  split ? `${dataset}${SPLIT}` : dataset;

/** The read a name from readName stands for. */
const readOf = (name: string): SparklineSource =>
  name.endsWith(SPLIT)
    ? { dataset: name.slice(0, -SPLIT.length), split: true }
    : { dataset: name, split: false };

/** The name the page keeps the component's sparkline under, or undefined when it has none. */
export function sparklineRead(component: Component): string | undefined {
  const source = sparklineSource(component);
  return source === undefined ? undefined : readName(source);
}

/**
 * The reads a component makes: its dataset, a KPI's sparkline, the dataset its compare names, and
 * those its lines, scales and highlights read a number from.
 */
function readsOf(component: Component): string[] {
  if (driverTree.is(component)) {
    return driverTreeDatasets(component, defaultDriverExpandedIds(component.root));
  }
  if (custom.is(component)) {
    return custom.datasets(component);
  }
  if (!readsDataset(component)) {
    return [];
  }
  if (mapChart.is(component)) {
    return [
      component.dataset,
      ...mapChart.layers(component).map(({ component: layer }) => layer.dataset),
    ];
  }
  const more = [
    sparklineRead(component),
    compareDataset(component),
    ...namedReads(component).map(({ dataset }) => dataset),
  ];
  return [...new Set([component.dataset, ...more.filter((name) => name !== undefined)])];
}

/** Every read a component could make, its collapsed branches included. */
const allReadsOf = (component: Component): string[] =>
  driverTree.is(component) ? driverTreeDatasets(component) : readsOf(component);

/** Includes collapsed branches and secondary reads such as comparisons and sparklines. */
export function cardDatasets(component: Component): string[] {
  return [...new Set(allReadsOf(component).map((name) => readOf(name).dataset))];
}

/**
 * Each read a component makes, with a key made of the values of the inputs it reads. An input
 * missing from the URL takes its default, so it stays out of the key, apart from one cleared to null.
 */
function datasetKeys(app: App, inputs: Inputs): Map<string, string> {
  const datasets = app.datasets ?? {};
  const names = new Set([
    ...placedComponents(app).flatMap(({ component }) => readsOf(component)),
    // A slide's text writes numbers of its own.
    ...(app.slides === undefined ? [] : tokenDatasets(app.slides)),
  ]);
  const keys = new Map<string, string>();
  for (const name of names) {
    const { dataset } = readOf(name);
    if (Object.hasOwn(datasets, dataset)) {
      keys.set(name, `${name}:${datasetInputsKey(app, [dataset], inputs)}`);
    }
  }
  return keys;
}

type Reads = ReadonlyMap<string, string>;
type Results = ReadonlyMap<string, Load<DatasetAnswer>>;

/**
 * A grid tile needs only its own reads. Keep the same map as other tiles load. Include
 * collapsed branches too, since another tile might already have read their datasets.
 */
export function tileDatasets(component: Component): (all: Results) => Results {
  const names = allReadsOf(component);
  let selected: Results = new Map();
  return (all) => {
    if (names.some((name) => selected.get(name) !== all.get(name))) {
      const next = new Map<string, Load<DatasetAnswer>>();
      for (const name of names) {
        const load = all.get(name);
        if (load !== undefined) {
          next.set(name, load);
        }
      }
      selected = next;
    }
    return selected;
  };
}

// Allow many small KPIs, but only a few full tables. A short table can still hold long strings.
const MAX_INACTIVE_RESULTS = 64;
const MAX_INACTIVE_CELLS = 200_000;
const MAX_INACTIVE_CHARS = 2_000_000;

function characters(rows: readonly Record<string, unknown>[]): number {
  let count = 0;
  for (const row of rows) {
    for (const value of Object.values(row)) {
      if (typeof value === "string") {
        count += value.length;
      }
    }
    if (count > MAX_INACTIVE_CHARS) {
      break;
    }
  }
  return count;
}

// Measure a result only when it first leaves the page. Don't keep it alive to remember its size.
const sizes = new WeakMap<DatasetAnswer, { cells: number; chars: number }>();

function sizeOf(answer: DatasetAnswer) {
  const known = sizes.get(answer);
  if (known !== undefined) {
    return known;
  }
  const { columns, current, comparison, note, totals } = answer;
  const cells =
    Math.max(1, columns.length) * (current.rows.length + (comparison?.rows.length ?? 0));
  // A table that already exceeds the cell limit doesn't need a scan.
  if (cells > MAX_INACTIVE_CELLS) {
    return { cells, chars: 0 };
  }
  const chars =
    characters(current.rows) +
    characters(comparison?.rows ?? []) +
    characters(columns) +
    (note?.length ?? 0) +
    (totals === undefined ? 0 : characters([totals]));
  const size = { cells, chars };
  sizes.set(answer, size);
  return size;
}

/** Keep recent successes that fit, leaving all the page's current reads alone. */
function prune(cache: DatasetCache): boolean {
  const active = new Set(cache.active.values());
  let slots = MAX_INACTIVE_RESULTS;
  let cells = MAX_INACTIVE_CELLS;
  let chars = MAX_INACTIVE_CHARS;
  let removed = false;
  for (const [key, result] of [...cache.results].reverse()) {
    if (active.has(key)) {
      continue;
    }
    if (result.state === "loaded" && slots > 0) {
      const size = sizeOf(result.value);
      if (size.cells <= cells && size.chars <= chars) {
        slots -= 1;
        cells -= size.cells;
        chars -= size.chars;
        continue;
      }
    }
    const reading = cache.reads.get(key);
    cache.reads.delete(key);
    cache.results.delete(key);
    reading?.abort();
    removed = true;
  }
  return removed;
}

function runReads(cache: DatasetCache, keys: Reads, inputs: Inputs): void {
  function run(name: string, key: string): boolean {
    const previous = cache.results.get(key);
    if (previous?.state === "loading") {
      return false;
    }
    // Reusing a filter combination moves it to the recent end of the map.
    cache.results.delete(key);
    if (previous?.state === "loaded") {
      cache.results.set(key, previous);
      return false;
    }
    const reading = new AbortController();
    cache.reads.set(key, reading);
    cache.results.set(key, LOADING);
    const {
      api,
      source: { appId },
    } = cache;
    const { dataset, split } = readOf(name);
    const answer = api.runDataset(appId, dataset, inputs, {
      ...(split ? { sparkline: true } : {}),
      signal: reading.signal,
    });
    void settle(answer).then((result) => {
      if (cache.reads.get(key) !== reading) {
        return;
      }
      cache.reads.delete(key);
      const retry = () => {
        if (cache.active.get(name) === key && run(name, key)) {
          cache.publish();
        }
      };
      cache.results.set(key, result.state === "failed" ? { ...result, retry } : result);
      cache.publish();
    });
    return true;
  }

  const before = cache.active;
  cache.active = keys;
  let changed = prune(cache);
  for (const [name, key] of keys) {
    if (before.get(name) !== key && run(name, key)) {
      changed = true;
    }
  }
  // One snapshot for the whole batch, then publish each result as it arrives.
  if (changed) {
    cache.publish();
  }
}

/** `handsOver`: on Full screen, leave the results for the app's page (dataset-cache.ts). */
export function useDatasets(
  app: App,
  inputs: Inputs,
  api: AppApi,
  { handsOver = false }: { readonly handsOver?: boolean } = {},
): ReadonlyMap<string, Load<DatasetAnswer>> {
  const keys = useMemo(() => datasetKeys(app, inputs), [app, inputs]);
  const underlying = api.datasetSource ?? api;
  const source = useMemo(() => ({ appId: app.id, api: underlying }), [app.id, underlying]);
  const cache = useRef<DatasetCache>(undefined);
  // Results a window left show in the first draw, with no loading state before them.
  const [snapshot, setSnapshot] = useState<{ source: DatasetSource; results: Results } | undefined>(
    () => {
      const waiting = waitingCache(source);
      return waiting && { source, results: new Map(waiting.results) };
    },
  );
  useEffect(() => {
    return () => {
      const previous = cache.current;
      if (previous?.source === source) {
        cache.current = undefined;
        if (!handsOver || !leaveCache(previous)) {
          clearCache(previous);
        }
      }
    };
  }, [source, handsOver]);
  useEffect(() => {
    if (cache.current?.source !== source) {
      const taken = takeCache(source);
      const opened: DatasetCache = taken ?? {
        source,
        api,
        active: new Map(),
        results: new Map(),
        reads: new Map(),
        publish: () => undefined,
      };
      opened.publish = () => {
        if (cache.current === opened) {
          setSnapshot({ source, results: new Map(opened.results) });
        }
      };
      cache.current = opened;
      if (taken !== undefined) {
        // A read may have ended since the first draw.
        opened.publish();
      }
    }
    const working = cache.current;
    working.api = api;
    runReads(working, keys, inputs);
  }, [source, keys, inputs, api]);
  const results = snapshot?.source === source ? snapshot.results : undefined;
  return useMemo(
    () => new Map([...keys].map(([name, key]) => [name, results?.get(key) ?? LOADING])),
    [keys, results],
  );
}
