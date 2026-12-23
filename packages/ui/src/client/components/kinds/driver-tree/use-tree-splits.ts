// Client state and async fetching for live ad-hoc driver-tree dimension splits.
import type {
  DatasetResult,
  DriverNodeOrigin,
  DriverNodeSplitSpec,
  DriverNodeSplitState,
  SplitDimension,
} from "@dipper/core/browser";
import { useEffect, useEffectEvent, useMemo } from "react";
import { ApiError } from "../../../api.ts";
import type { Load } from "../../../data/load.ts";
import { store } from "../../../data/store.ts";
import { usePage } from "../../../page.ts";
import { useLazyReads } from "./use-lazy-reads.ts";

interface Split {
  readonly spec: DriverNodeSplitSpec;
  readonly origin: DriverNodeOrigin;
}
type Splits = ReadonlyMap<string, Split>;

export interface TreeSplitsResult {
  readonly splits: ReadonlyMap<string, DriverNodeSplitState>;
  readonly dimensionsFor: (dataset: string) => Load<readonly SplitDimension[]> | undefined;
  readonly loadDimensions: (dataset: string) => void;
  readonly splitNode: (nodeId: string, spec: DriverNodeSplitSpec, origin: DriverNodeOrigin) => void;
  readonly clearSplit: (nodeId: string) => void;
  readonly retrySplit: (nodeId: string) => void;
}

/** The read, whose failure says what the person tried unless Dipper has its own message. */
async function splitRead<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (cause) {
    throw cause instanceof ApiError
      ? cause
      : new ApiError("Couldn't split by this dimension.", { cause });
  }
}

/** Matches the node and the nodes its split added. */
const under =
  (nodeId: string) =>
  (id: string): boolean =>
    id === nodeId || id.startsWith(`${nodeId}__split__`);

const without = (splits: Splits, nodeId: string): Map<string, Split> =>
  new Map([...splits].filter(([id]) => !under(nodeId)(id)));

function stateOf(spec: DriverNodeSplitSpec, load: Load<DatasetResult>): DriverNodeSplitState {
  if (load.state === "loading") {
    return { status: "loading", spec };
  }
  return load.state === "failed"
    ? { status: "error", spec, message: load.message, code: load.code }
    : { status: "ready", spec, result: load.value };
}

/** A dataset's dimensions, read when its split menu first opens. */
function useDimensions(): Pick<TreeSplitsResult, "dimensionsFor" | "loadDimensions"> {
  const { api, app } = usePage();
  const { loads, read } = useLazyReads<readonly SplitDimension[]>(app.id);
  return {
    dimensionsFor: (dataset) => loads.get(dataset),
    loadDimensions: (dataset) => {
      const list = api.listSplitDimensions;
      const load = loads.get(dataset);
      if (list !== undefined && (load === undefined || load.state === "failed")) {
        read(dataset, async () =>
          splitRead(list(app.id, dataset).then(({ dimensions }) => dimensions)),
        );
      }
    },
  };
}

/** The splits the person made on this app. A new `requestKey`, as for new filters, reads them again. */
export function useTreeSplits(requestKey: string): TreeSplitsResult {
  const { api, app, inputs } = usePage();
  const made = useMemo(() => ({ app: app.id, splits: store<Splits>(new Map()) }), [app.id]).splits;
  const reads = useLazyReads<DatasetResult>(app.id);
  const dimensions = useDimensions();

  const readSplit = (nodeId: string, { spec, origin }: Split): void => {
    reads.drop(under(nodeId));
    reads.read(nodeId, async (signal) =>
      splitRead(
        api.runDataset(app.id, origin.dataset, inputs, {
          splitBy: spec.dimension,
          ...(origin.slice.length === 0 ? {} : { slice: origin.slice }),
          signal,
        }),
      ),
    );
  };
  const readAll = useEffectEvent(() => {
    for (const [nodeId, split] of made.get()) {
      readSplit(nodeId, split);
    }
  });
  useEffect(() => {
    readAll();
  }, [requestKey]);

  const current = made.use();
  const splits = useMemo(() => {
    const states = new Map<string, DriverNodeSplitState>();
    for (const [nodeId, load] of reads.loads) {
      const split = current.get(nodeId);
      if (split !== undefined) {
        states.set(nodeId, stateOf(split.spec, load));
      }
    }
    return states;
  }, [current, reads.loads]);

  return {
    splits,
    ...dimensions,
    splitNode: (nodeId, spec, origin) => {
      made.set(without(made.get(), nodeId).set(nodeId, { spec, origin }));
      readSplit(nodeId, { spec, origin });
    },
    clearSplit: (nodeId) => {
      made.set(without(made.get(), nodeId));
      reads.drop(under(nodeId));
    },
    retrySplit: (nodeId) => {
      const split = made.get().get(nodeId);
      if (split !== undefined) {
        readSplit(nodeId, split);
      }
    },
  };
}
