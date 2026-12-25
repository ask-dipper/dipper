// The calculation of a function dataset (concept/datasets.md#function-datasets): one of the shared
// Python functions over the rows of the datasets it reads, which were read as the person.
import { functionParams, type App, type FunctionDataset } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { wrongCall } from "../functions/arguments.ts";
import { calculated, resultOf, sandboxOf } from "../functions/calculate.ts";
import type { FunctionResult } from "../functions/schema.ts";
import { foundFunction, sharedFunction, wholeBundle, type Bundle } from "../functions/shared.ts";
import { columnsOf, sentTable } from "../functions/tables.ts";
import { listed } from "../listed.ts";
import { maskFor } from "../surface.ts";
import type { Calculate } from "./derived-run.ts";
import { readsForItself } from "./function-datasets.ts";

interface Asked {
  /** The dataset's name in the app. */
  readonly name: string;
  readonly dataset: FunctionDataset;
  readonly inputs: App["inputs"];
  readonly draft?: boolean | undefined;
}

const refuse = (message: string) => new CommandError("invalid_input", message);

/** The function, with everything it uses. */
async function load(
  context: Context,
  { name, dataset, draft = false }: Asked,
): Promise<{ source: string; bundle: Bundle }> {
  const find = async (each: string) =>
    foundFunction(await sharedFunction(context, each, draft), each);
  const found = await find(dataset.function);
  const bundle = await wholeBundle(find, found);
  if (bundle.reads) {
    throw refuse(readsForItself(name, dataset.function));
  }
  return { source: found.source, bundle };
}

/** The one table a dataset shows of those the function returned. */
function shown({ name, dataset }: Asked, { tables }: Pick<FunctionResult, "tables">) {
  const names = Object.keys(tables);
  const only = dataset.table ?? (names.length === 1 ? names[0] : undefined);
  const table = only !== undefined && Object.hasOwn(tables, only) ? tables[only] : undefined;
  if (table !== undefined) {
    return table;
  }
  const returned = `Dataset ${name}: ${dataset.function} returned`;
  throw refuse(
    names.length === 0
      ? `${returned} no table, and a dataset needs one.`
      : dataset.table === undefined
        ? `${returned} the tables ${listed(names)}. Name the one to show in the dataset's table.`
        : `${returned} no table ${dataset.table}. It returned ${listed(names)}.`,
  );
}

/** Runs the function over one period's rows, or reuses an equal run (functions/calculate.ts). */
export function functionOver(context: Context, asked: Asked): Calculate {
  const { name, dataset, inputs = {} } = asked;
  // Refused before anything is read where nothing can run it.
  sandboxOf(context);
  let loading: ReturnType<typeof load> | undefined;
  return async (tables, values) => {
    loading ??= load(context, asked);
    const [{ source, bundle }, mask] = await Promise.all([loading, maskFor(context)]);
    const params = functionParams(dataset, inputs, values);
    const wrong = wrongCall(source, dataset.tables, params);
    if (wrong !== undefined) {
      throw refuse(`Dataset ${name}: ${dataset.function} can't take that. ${wrong}`);
    }
    const given = {
      name: dataset.function,
      tables: Object.fromEntries(
        tables.map((table) => [table.name, sentTable(table.result, mask)]),
      ),
      params,
    };
    const { returned } = await calculated(context, bundle, given);
    const columns = columnsOf(tables.map(({ result }) => result));
    const result = resultOf(returned, { columns, warnings: [] });
    return { ...shown(asked, result), warnings: result.warnings };
  };
}
