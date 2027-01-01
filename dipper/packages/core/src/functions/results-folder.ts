// The folder a function's table is left in for Dipper Connectors to load
// (concept/functions.md#writing-a-result). The rows go in a file and never in the run's settings,
// which Dagster keeps and shows. Dipper Connectors only reads the folder, so Dipper deletes the files.
import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { QueryResult } from "../cube/schema.ts";
import { CommandError, ifMissing } from "../errors.ts";
import { hasContactMask } from "../privacy/mask.ts";
import { sharingGroup } from "../sources/credential-files.ts";

/** How long a load has to read a result, its wait in the queue included. */
const KEPT_MS = 24 * 60 * 60 * 1000;
const FILE = /^[0-9a-f-]{36}\.jsonl$/u;
/** The longest name a column may have (function_results.py in Dipper Connectors). */
const LONGEST = 64;

type Table = Pick<QueryResult, "columns" | "rows">;
type Cell = QueryResult["rows"][number][string];

/** The types Dipper Connectors' contract takes, under function_results.types. */
export const WRITTEN_TYPES = ["number", "string", "boolean", "time"] as const;
type WrittenType = (typeof WRITTEN_TYPES)[number];

interface WrittenColumn {
  readonly name: string;
  readonly type: WrittenType;
}

/** What a load reads: the columns as the warehouse will have them, and each row in their order. */
export interface Written {
  readonly columns: readonly WrittenColumn[];
  readonly rows: readonly (readonly Cell[])[];
}

/** A column's name as a warehouse takes it: `customers.Customer ID` as customers_customer_id. */
const columnName = (name: string): string =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((part) => part !== "")
    .join("_");

function columnNames(columns: Table["columns"]): string[] {
  const names = columns.map(({ name }) => columnName(name));
  for (const [at, name] of names.entries()) {
    const given = columns[at]?.name ?? "";
    if (!/^[a-z]/u.test(name) || name.length > LONGEST) {
      throw new CommandError(
        "invalid_input",
        `The column ${given} can't be written: a name starts with a letter and has at most ${String(LONGEST)} letters, digits and underscores. Rename it in the function.`,
      );
    }
    if (names.indexOf(name) !== at) {
      throw new CommandError(
        "invalid_input",
        `Two columns would both be written as ${name}. Rename one in the function.`,
      );
    }
  }
  return names;
}

/** Refuses a value that isn't what the function worked out, which nobody would notice in a table. */
function checkCell(value: Cell, column: string): void {
  if (typeof value === "string" && hasContactMask(value)) {
    throw new CommandError(
      "forbidden",
      `The column ${column} has contact details, which are hidden from you here, so they can't be written. Leave it out, and name each person by an ID instead.`,
    );
  }
  if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new CommandError(
      "invalid_input",
      `The column ${column} has whole numbers too long to keep exactly. Have the function return them as text.`,
    );
  }
}

/** The table as it is written, or why it can't be. */
export function written({ columns, rows }: Table): Written {
  if (rows.length === 0) {
    throw new CommandError(
      "invalid_input",
      "The function returned no rows, so nothing was written and the table keeps what it has.",
    );
  }
  const names = columnNames(columns);
  const taken = columns.map(({ name, type }, at) => ({
    given: name,
    name: names[at] ?? name,
    type: WRITTEN_TYPES.find((each) => each === type) ?? ("string" as const),
  }));
  return {
    columns: taken.map(({ name, type }) => ({ name, type })),
    rows: rows.map((row) =>
      taken.map(({ given, type }) => {
        const value = row[given] ?? null;
        checkCell(value, given);
        // A column of several kinds of value is text.
        return type === "string" && value !== null ? String(value) : value;
      }),
    ),
  };
}

/** Leaves the table in the folder and gives its ID, which the load takes. */
export async function leaveResult(resultsDir: string, { columns, rows }: Written): Promise<string> {
  const folder = resolve(resultsDir);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const group = sharingGroup(await lstat(folder));
  const id = randomUUID();
  const path = join(folder, `${id}.jsonl`);
  const lines = [{ columns, rows: rows.length }, ...rows].map((line) => JSON.stringify(line));
  try {
    await writeFile(path, `${lines.join("\n")}\n`, { mode: 0o600, flag: "wx" });
    await chmod(path, group === undefined ? 0o600 : 0o640);
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
  return id;
}

/** Deletes the results a load has had a day to read, and says how many. */
export async function forgetResults(resultsDir: string, now: Date): Promise<number> {
  const folder = resolve(resultsDir);
  const files = await readdir(folder).catch(ifMissing([]));
  const old = await Promise.all(
    files
      .filter((file) => FILE.test(file))
      .map(async (file) => {
        const entry = await lstat(join(folder, file)).catch(ifMissing(undefined));
        return entry !== undefined && now.getTime() - entry.mtimeMs > KEPT_MS ? [file] : [];
      }),
  );
  const gone = old.flat();
  await Promise.all(gone.map(async (file) => rm(join(folder, file), { force: true })));
  return gone.length;
}
