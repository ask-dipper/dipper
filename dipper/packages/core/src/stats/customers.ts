// Bounded paging through the person's Cube model, ordered by the hashed customer key.
import type { Context } from "../command.ts";
import { checkMembers, load } from "../cube/client.ts";
import { cellAt, countedColumns, type ColumnBatch } from "../cube/column-page.ts";
import { requestFor } from "../query/request.ts";
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";

/** How many customers to read at most, and how many a request. */
export interface Sizes {
  readonly sample: number;
  readonly page: number;
}

/** Cube's highest limit a request, and the most customers one statistic reads. */
const SIZES: Sizes = { sample: 200_000, page: 50_000 };

interface Selection {
  readonly key: string;
  readonly fields: readonly string[];
}

type Row = QueryResult["rows"][number];
type Page = Row[] | ColumnBatch;

export async function customerRows(
  query: CubeQuery,
  selection: Selection,
  context: Context,
  { sample, page: size }: Sizes = SIZES,
): Promise<{ rows: QueryResult["rows"]; warnings: string[] }> {
  const { key } = selection;
  checkQuery(query, key);
  const request = requestFor(context, { ...query, order: [[key, "asc"]] });
  const facts = await checkMembers(context.cube, request);
  const reader = countedColumns();
  const rows: QueryResult["rows"] = [];
  const keys = new Set<string>();
  let total = 0;
  for (let offset = 0; offset < sample; offset += size) {
    const page = await load(
      context.cube,
      request,
      facts,
      { limit: size, offset, total: true },
      reader,
    );
    total = page.total ?? total;
    addRows(rows, page.rows, selection, keys);
    if (page.rows.length < size) {
      break;
    }
    if (page.total === undefined) {
      throw new CommandError("upstream", "Cube did not return the customer total.");
    }
    if (rows.length >= total) {
      break;
    }
  }
  const warnings =
    total > sample
      ? [
          `This used a sample of ${sample.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} customers, so it describes the sample.`,
        ]
      : [];
  return { rows, warnings };
}

function checkQuery(query: CubeQuery, key: string): void {
  if (
    query.limit !== undefined ||
    (query.timeDimensions ?? []).length > 0 ||
    !(query.dimensions ?? []).includes(key)
  ) {
    throw new CommandError(
      "invalid_input",
      "Customer statistics requires the hashed customer key, no time grouping, and no query limit.",
    );
  }
  const selected = [...(query.dimensions ?? []), ...(query.measures ?? [])];
  const [cube = ""] = key.split(".");
  if (selected.some((member) => !member.startsWith(`${cube}.`))) {
    throw new CommandError("invalid_input", `Select customer traits from the ${cube} cube only.`);
  }
}

function column(page: Page, name: string): (index: number) => Row[string] {
  if (Array.isArray(page)) {
    return (index) => page[index]?.[name] ?? null;
  }
  const values = page.fields.get(name);
  return values === undefined ? () => null : (index) => cellAt(values, index);
}

/** Keep only selected traits after each page. Keys are needed solely to check uniqueness. */
function addRows(rows: Row[], page: Page, selection: Selection, keys: Set<string>): void {
  const idAt = column(page, selection.key);
  const fields = selection.fields.map((name) => ({ name, at: column(page, name) }));
  const empty = Object.fromEntries<null>(selection.fields.map((name) => [name, null]));
  for (let i = 0; i < page.length; i += 1) {
    const id = idAt(i);
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || keys.has(id)) {
      throw new CommandError(
        "invalid_input",
        "Customer statistics needs exactly one row per hashed customer key.",
      );
    }
    keys.add(id);
    const row: Row = { ...empty };
    for (const { name, at } of fields) {
      row[name] = at(i);
    }
    rows.push(row);
  }
}
