// Bounded paging through the person's Cube model, ordered by the hashed customer key.
import type { Context } from "../command.ts";
import { checkMembers, load } from "../cube/client.ts";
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

export async function customerRows(
  query: CubeQuery,
  key: string,
  context: Context,
  { sample, page: size }: Sizes = SIZES,
): Promise<{ rows: QueryResult["rows"]; warnings: string[] }> {
  checkQuery(query, key);
  const request = requestFor(context, { ...query, order: [[key, "asc"]] });
  const facts = await checkMembers(context.cube, request);
  const rows: QueryResult["rows"] = [];
  const keys = new Set<string>();
  let total = 0;
  for (let offset = 0; offset < sample; offset += size) {
    const page = await load(context.cube, request, facts, { limit: size, offset, total: true });
    total = page.total ?? total;
    addRows(rows, page.rows, { key, keys });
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
  if (selected.some((member) => !member.startsWith("customers."))) {
    throw new CommandError("invalid_input", "Select customer traits from the customers cube only.");
  }
}

function addRows(
  rows: QueryResult["rows"],
  page: QueryResult["rows"],
  identity: { key: string; keys: Set<string> },
): void {
  for (const row of page) {
    const id = row[identity.key];
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || identity.keys.has(id)) {
      throw new CommandError(
        "invalid_input",
        "Customer statistics needs exactly one row per hashed customer key.",
      );
    }
    identity.keys.add(id);
    rows.push(row);
  }
}
