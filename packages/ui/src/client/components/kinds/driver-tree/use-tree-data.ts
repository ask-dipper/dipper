// Combines eager page.datasets reads with lazy branch expansion, retry, and hover sparkline fetches.
import {
  driverTreeDatasets,
  type DatasetResult,
  type DriverDatasetState,
  type DriverNodeOrigin,
  type DriverTreeComponent,
} from "@dipper/core/browser";
import { useEffect, useEffectEvent, useMemo } from "react";
import type { Load } from "../../../data/load.ts";
import { usePage } from "../../../page.ts";
import { useLazyReads } from "./use-lazy-reads.ts";

export interface TreeDataResult {
  readonly datasetStates: ReadonlyMap<string, DriverDatasetState>;
  readonly sparklines: ReadonlyMap<string, DriverDatasetState>;
  readonly settled: boolean;
  readonly retryDataset: (dataset: string) => void;
  readonly requestSparkline: (dataset: string, origin?: DriverNodeOrigin) => void;
}

function stateOf(load: Load<DatasetResult> | undefined): DriverDatasetState {
  if (load === undefined || load.state === "loading") {
    return { status: "loading" };
  }
  return load.state === "failed"
    ? { status: "error", message: load.message, code: load.code }
    : { status: "ready", result: load.value };
}

/** Each node's series over time, read when the person first hovers over it. */
function useSparklines(
  requestKey: string,
): Pick<TreeDataResult, "sparklines" | "requestSparkline"> {
  const { api, app, inputs } = usePage();
  const { loads, has, read } = useLazyReads<DatasetResult>(requestKey);
  const sparklines = useMemo(
    () => new Map([...loads].map(([name, load]) => [name, stateOf(load)])),
    [loads],
  );
  return {
    sparklines,
    requestSparkline: (dataset, origin) => {
      if (has(dataset)) {
        return;
      }
      const from = origin?.isAdHoc === true ? origin : { dataset, slice: [] };
      read(dataset, async (signal) =>
        api.runDataset(app.id, from.dataset, inputs, {
          sparkline: true,
          ...(from.slice.length === 0 ? {} : { slice: from.slice }),
          signal,
        }),
      );
    },
  };
}

/** Branches and hover series belong to one set of filters: a new `requestKey` drops both. */
export function useTreeData(
  component: DriverTreeComponent,
  expandedIds: ReadonlySet<string>,
  requestKey: string,
): TreeDataResult {
  const { api, app, inputs, datasets } = usePage();
  const branches = useLazyReads<DatasetResult>(requestKey);
  const { sparklines, requestSparkline } = useSparklines(requestKey);
  const needed = useMemo(
    () => driverTreeDatasets(component, expandedIds),
    [component, expandedIds],
  );

  const readBranch = (dataset: string): void => {
    branches.read(dataset, async (signal) => api.runDataset(app.id, dataset, inputs, { signal }));
  };
  const readMissing = useEffectEvent(() => {
    for (const name of needed) {
      if (!datasets.has(name) && !branches.has(name)) {
        readBranch(name);
      }
    }
  });
  useEffect(() => {
    readMissing();
  }, [needed, api, app.id, inputs, requestKey]);

  const datasetStates = useMemo(
    () =>
      new Map(
        needed.map((name) => [name, stateOf(branches.loads.get(name) ?? datasets.get(name))]),
      ),
    [branches.loads, needed, datasets],
  );
  return {
    datasetStates,
    sparklines,
    requestSparkline,
    settled: [...datasetStates.values()].every(({ status }) => status !== "loading"),
    retryDataset: (dataset) => {
      const load = datasets.get(dataset);
      if (load?.state === "failed" && load.retry !== undefined) {
        load.retry();
      } else {
        readBranch(dataset);
      }
    },
  };
}
