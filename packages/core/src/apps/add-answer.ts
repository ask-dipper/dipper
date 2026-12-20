// Add to app (concept/chat.md#answers): the ops that copy a chat answer's dataset and component
// into an app, at the first free place. Names the app already uses are kept clear of: the answer's parts
// get the next free name, and its dataset reads its inputs by the names they land under.
import { isDeepStrictEqual } from "node:util";
import { ANSWER, type AnswerParts } from "./answer.ts";
import {
  type AppOp,
  NAME,
  parseRef,
  writeRef,
  type App,
  type CubeDataset,
  type DatasetDateRange,
  datasetInputs,
  DatasetFilter,
  mapFilterLeaves,
} from "@dipper/contracts";
import { placedComponents } from "./tree.ts";

/** The longest name, less room for a number after it. */
const BASE_LENGTH = 60;

/** The name, or the name with the first number after it that nothing has taken. */
function free(base: string, taken: ReadonlySet<string>): string {
  let name = base;
  let count = 1;
  while (taken.has(name)) {
    count += 1;
    name = `${base}_${String(count)}`;
  }
  return name;
}

/** A name from what the dataset reads first, such as net_revenue for sales.net_revenue. */
function nameFor(dataset: CubeDataset): string {
  const member = dataset.measures?.[0] ?? dataset.dimensions?.[0] ?? "";
  const name = (member.split(".")[1] ?? "").toLowerCase().slice(0, BASE_LENGTH);
  return NAME.test(name) ? name : ANSWER;
}

/** A value that names an input, under the input's new name. */
function renamed<T>(value: T, names: ReadonlyMap<string, string>): T | string {
  const ref = parseRef(value);
  const name = ref === undefined ? undefined : names.get(ref.name);
  if (ref === undefined || name === undefined) {
    return value;
  }
  return writeRef({ ...ref, name });
}

/** The dataset reading its inputs under their new names. */
function reading(dataset: CubeDataset, names: ReadonlyMap<string, string>): CubeDataset {
  const { timeDimension, filters } = dataset;
  const dateRange = timeDimension?.dateRange;
  return {
    ...dataset,
    ...(dataset.segmentInputs === undefined
      ? {}
      : { segmentInputs: dataset.segmentInputs.map((ref) => renamed(ref, names)) }),
    ...(timeDimension === undefined || dateRange === undefined
      ? {}
      : {
          timeDimension: {
            ...timeDimension,
            dateRange: renamed<DatasetDateRange>(dateRange, names),
          },
        }),
    ...(filters === undefined
      ? {}
      : {
          filters: mapFilterLeaves(filters, DatasetFilter, (filter) =>
            filter.values === undefined
              ? filter
              : { ...filter, values: filter.values.map((value) => renamed(value, names)) },
          ),
        }),
  };
}

/**
 * The inputs to add, and the name each of the answer's inputs goes by in the app. An input the
 * app already has under the same name, defined the same way, is shared.
 */
function inputOps(
  app: App,
  answer: AnswerParts,
): { readonly ops: AppOp[]; readonly names: Map<string, string> } {
  const has = app.inputs ?? {};
  const taken = new Set(Object.keys(has));
  const ops: AppOp[] = [];
  const names = new Map<string, string>();
  for (const name of datasetInputs(answer.dataset)) {
    const input = Object.hasOwn(answer.inputs ?? {}, name) ? answer.inputs?.[name] : undefined;
    if (input === undefined) {
      continue;
    }
    if (Object.hasOwn(has, name) && isDeepStrictEqual(has[name], input)) {
      names.set(name, name);
      continue;
    }
    const as = free(name, taken);
    taken.add(as);
    names.set(name, as);
    ops.push({ op: "input.add", name: as, input });
  }
  return { ops, names };
}

export interface AddedAnswer {
  readonly ops: AppOp[];
  /** The new component's ID in the app. */
  readonly component: string;
}

/** The ops that add the answer to the app, with the ID its component gets. */
export function answerOps(app: App, answer: AnswerParts): AddedAnswer {
  const base = nameFor(answer.dataset);
  const dataset = free(base, new Set(Object.keys(app.datasets ?? {})));
  const ids = new Set(placedComponents(app).map(({ component }) => component.id));
  const id = free(base, ids);
  const { ops, names } = inputOps(app, answer);
  const component = { ...answer.component, id, dataset };
  const addOp: AppOp =
    app.document !== undefined
      ? {
          op: "document.block.add",
          block: {
            id: free(id, new Set(app.document.blocks.map((block) => block.id))),
            type: "component",
            component,
          },
        }
      : { op: "component.add", component };
  return {
    component: id,
    ops: [
      ...ops,
      { op: "dataset.add", name: dataset, dataset: reading(answer.dataset, names) },
      addOp,
    ],
  };
}
