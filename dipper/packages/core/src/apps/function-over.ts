// The calculation of a function dataset (concept/datasets.md#function-datasets): one of the shared
// Python functions, or an analysis step's own (concept/analyses.md#steps), over the rows of the datasets it reads, which were read as the person.
import {
  functionParams,
  type App,
  type FunctionDataset,
  type PythonDataset,
} from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { wrongCall } from "../functions/arguments.ts";
import { calculated, resultOf, sandboxOf } from "../functions/calculate.ts";
import type { FunctionResult } from "../functions/schema.ts";
import { foundFunction, sharedFunction, wholeBundle, type Bundle } from "../functions/shared.ts";
import { columnsOf, sentTable } from "../functions/tables.ts";
import { describeSource } from "../functions/source.ts";
import { firstSentence, listed } from "../listed.ts";
import { maskFor } from "../surface.ts";
import type { Calculate } from "./derived-run.ts";
import { readsForItself } from "./function-datasets.ts";

interface Asked {
  readonly app: string;
  /** The dataset's name in the app. */
  readonly name: string;
  readonly dataset: FunctionDataset | PythonDataset;
  readonly inputs: App["inputs"];
  readonly draft?: boolean | undefined;
}

const refuse = (message: string) => new CommandError("invalid_input", message);

/** What the sandbox and people call the function. A step's own is named as an app's own are. */
const calledBy = ({ app, name, dataset }: Asked): string =>
  dataset.source === "python" ? `apps.${app}.${name}` : dataset.function;

/** The function, with everything it uses. */
async function load(context: Context, asked: Asked): Promise<{ source: string; bundle: Bundle }> {
  const { name, dataset, draft = false } = asked;
  const find = async (each: string) =>
    foundFunction(await sharedFunction(context, each, draft), each);
  const called = calledBy(asked);
  const found =
    dataset.source === "python"
      ? { name: called, source: dataset.code }
      : await find(dataset.function);
  const bundle = await wholeBundle(find, found);
  if (bundle.reads) {
    throw refuse(readsForItself(name, called));
  }
  return { source: found.source, bundle };
}

/** The one table a dataset shows of those the function returned. */
function shown(asked: Asked, { tables }: Pick<FunctionResult, "tables">) {
  const names = Object.keys(tables);
  const { name, dataset } = asked;
  const wanted = dataset.source === "python" ? undefined : dataset.table;
  const only = wanted ?? (names.length === 1 ? names[0] : undefined);
  const table = only !== undefined && Object.hasOwn(tables, only) ? tables[only] : undefined;
  if (table !== undefined) {
    return table;
  }
  const returned = `Dataset ${name}: ${calledBy(asked)} returned`;
  throw refuse(
    names.length === 0
      ? `${returned} no table, and a dataset needs one.`
      : wanted === undefined
        ? `${returned} the tables ${listed(names)}. ${dataset.source === "python" ? "Return the one to show." : "Name the one to show in the dataset's table."}`
        : `${returned} no table ${wanted}. It returned ${listed(names)}.`,
  );
}

/**
 * The dataset's own sentence on how it works, or the first of a saved function's docstring. A step's
 * docstring is part of its code, which not everyone may see.
 */
function howOf(dataset: Asked["dataset"], source: string): string | undefined {
  if (dataset.how !== undefined || dataset.source === "python") {
    return dataset.how;
  }
  const described = describeSource(source);
  return "problems" in described ? undefined : firstSentence(described.summary);
}

/** Runs the function over one period's rows, or reuses an equal run (functions/calculate.ts). */
export function functionOver(context: Context, asked: Asked): Calculate {
  const { name, dataset, inputs = {} } = asked;
  const called = calledBy(asked);
  // Refused before anything is read where nothing can run it.
  sandboxOf(context);
  let loading: ReturnType<typeof load> | undefined;
  return async (tables, values) => {
    loading ??= load(context, asked);
    const [{ source, bundle }, mask] = await Promise.all([loading, maskFor(context)]);
    const params = dataset.source === "python" ? {} : functionParams(dataset, inputs, values);
    const wrong = wrongCall(source, dataset.tables, params);
    if (wrong !== undefined) {
      throw refuse(`Dataset ${name}: ${called} can't take that. ${wrong}`);
    }
    const given = {
      name: called,
      tables: Object.fromEntries(
        tables.map((table) => [table.name, sentTable(table.result, mask)]),
      ),
      params,
    };
    const { returned } = await calculated(context, bundle, given);
    const columns = columnsOf(tables.map(({ result }) => result));
    const result = resultOf(returned, { columns, warnings: [] });
    return { ...shown(asked, result), how: howOf(dataset, source), warnings: result.warnings };
  };
}
