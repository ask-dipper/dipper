// Runs each dataset the page's components read, once, even when several components read it, and
// again when an input it reads changes. A KPI's sparkline is read too: a dataset it names, or with
// `sparkline: true` its own dataset split by date, under sparklineRead's name. So is the dataset a
// KPI's `compare` names. Successful results are cached; failures can be retried.
import {
  compareDataset,
  defaultDriverExpandedIds,
  driverTree,
  driverTreeDatasets,
  inputsRead,
  placedComponents,
  readsDataset,
  sparklineSource,
  type App,
  type Component,
  type SparklineSource,
} from "@dipper/core/browser";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppApi, DatasetAnswer, Inputs } from "../api.ts";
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
  if (!readsDataset(component)) {
    return [];
  }
  const more = [sparklineRead(component), compareDataset(component)];
  return [component.dataset, ...more.filter((name) => name !== undefined)];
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
      const { dataset } = readOf(name);
      if (Object.hasOwn(datasets, dataset)) {
        // A derived dataset's rows also depend on the inputs the datasets it reads depend on.
        const read = inputsRead(datasets, dataset)
          .filter((input) => Object.hasOwn(inputs, input))
          .map((input) => [input, inputs[input]]);
        keys.set(name, `${name}:${JSON.stringify(read)}`);
      }
    }
  }
  return keys;
}

type Reads = ReadonlyMap<string, string>;
type Results = ReadonlyMap<string, Load<DatasetAnswer>>;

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

/** Cancels obsolete requests and keeps up to 64 inactive results for reuse. */
function prune(cache: Cache): boolean {
  const active = new Set(cache.active.values());
  let removed = false;
  for (const [key, reading] of cache.reads) {
    if (!active.has(key)) {
      cache.reads.delete(key);
      cache.results.delete(key);
      reading.abort();
      removed = true;
    }
  }
  const older = [...cache.results.keys()].filter((key) => !active.has(key));
  const evicted = older.slice(0, Math.max(0, older.length - 64));
  for (const key of evicted) {
    cache.results.delete(key);
  }
  return removed || evicted.length > 0;
}

function runReads(cache: Cache, keys: Reads, inputs: Inputs, publish: () => void): void {
  function run(name: string, key: string): void {
    const previous = cache.results.get(key);
    if (previous?.state === "loaded" || previous?.state === "loading") {
      return;
    }
    const reading = new AbortController();
    cache.reads.set(key, reading);
    cache.results.delete(key);
    cache.results.set(key, LOADING);
    publish();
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
        if (cache.active.get(name) === key) {
          run(name, key);
        }
      };
      cache.results.set(key, result.state === "failed" ? { ...result, retry } : result);
      publish();
    });
  }

  const before = cache.active;
  cache.active = keys;
  if (prune(cache)) {
    publish();
  }
  for (const [name, key] of keys) {
    if (before.get(name) !== key) {
      run(name, key);
    }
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
