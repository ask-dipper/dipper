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
  placedComponents,
  readsDataset,
  sparklineSource,
  mapChart,
  type App,
  type Component,
  type SparklineSource,
} from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppApi, DatasetAnswer, Inputs } from "../api.ts";
import { inlineMetricDatasets } from "../document/inline-metrics.ts";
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

/** The reads a component makes: its dataset, a KPI's sparkline, and the dataset its compare names. */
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
  const more = [sparklineRead(component), compareDataset(component)];
  return [component.dataset, ...more.filter((name) => name !== undefined)];
}

/** Includes collapsed branches and secondary reads such as comparisons and sparklines. */
export function cardDatasets(component: Component): string[] {
  const reads = driverTree.is(component) ? driverTreeDatasets(component) : readsOf(component);
  return [...new Set(reads.map((name) => readOf(name).dataset))];
}

function addDatasetKey(
  keys: Map<string, string>,
  app: App,
  datasets: Readonly<Record<string, NonNullable<App["datasets"]>[string]>>,
  inputs: Inputs,
  name: string,
): void {
  if (keys.has(name)) {
    return;
  }
  const { dataset } = readOf(name);
  if (Object.hasOwn(datasets, dataset)) {
    keys.set(name, `${name}:${datasetInputsKey(app, [dataset], inputs)}`);
  }
}

/**
 * Each read a component makes, with a key made of the values of the inputs it reads. An input
 * missing from the URL takes its default, so it stays out of the key, apart from one cleared to null.
 */
function datasetKeys(app: App, inputs: Inputs): Map<string, string> {
  const keys = new Map<string, string>();
  const datasets = app.datasets ?? {};
  for (const { component } of placedComponents(app)) {
    for (const name of readsOf(component)) {
      addDatasetKey(keys, app, datasets, inputs, name);
    }
  }
  if (app.document !== undefined) {
    for (const name of inlineMetricDatasets(app.document.blocks)) {
      addDatasetKey(keys, app, datasets, inputs, name);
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
  const names = driverTree.is(component) ? driverTreeDatasets(component) : readsOf(component);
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

interface Source {
  readonly appId: string;
  readonly api: AppApi;
}

interface Cache {
  readonly source: Source;
  readonly results: Map<string, Load<DatasetAnswer>>;
  readonly reads: Map<string, AbortController>;
  active: Reads;
  api: AppApi;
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
function prune(cache: Cache): boolean {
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

function runReads(cache: Cache, keys: Reads, inputs: Inputs, publish: () => void): void {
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
          publish();
        }
      };
      cache.results.set(key, result.state === "failed" ? { ...result, retry } : result);
      publish();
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
    publish();
  }
}

export function useDatasets(
  app: App,
  inputs: Inputs,
  api: AppApi,
): ReadonlyMap<string, Load<DatasetAnswer>> {
  const keys = useMemo(() => datasetKeys(app, inputs), [app, inputs]);
  const underlying = api.datasetSource ?? api;
  const source = useMemo(() => ({ appId: app.id, api: underlying }), [app.id, underlying]);
  const cache = useRef<Cache>(undefined);
  const [snapshot, setSnapshot] = useState<{ source: Source; results: Results }>();
  useEffect(() => {
    return () => {
      const previous = cache.current;
      if (previous?.source === source) {
        cache.current = undefined;
        previous.active = new Map();
        previous.results.clear();
        for (const reading of previous.reads.values()) {
          reading.abort();
        }
        previous.reads.clear();
      }
    };
  }, [source]);
  useEffect(() => {
    if (cache.current?.source !== source) {
      cache.current = {
        source,
        api,
        active: new Map(),
        results: new Map(),
        reads: new Map(),
      };
    }
    const working = cache.current;
    working.api = api;
    runReads(working, keys, inputs, () => {
      if (cache.current === working) {
        setSnapshot({ source, results: new Map(working.results) });
      }
    });
  }, [source, keys, inputs, api]);
  const results = snapshot?.source === source ? snapshot.results : undefined;
  return useMemo(
    () => new Map([...keys].map(([name, key]) => [name, results?.get(key) ?? LOADING])),
    [keys, results],
  );
}
