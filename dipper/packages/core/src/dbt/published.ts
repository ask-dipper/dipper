// The personal-data marks Dipper Connectors publishes for the columns of its staging tables, for a
// snapshot that watches one (concept/data-stack.md#snapshots).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readStaging, type Staging } from "../toolkit/library.ts";

/** The published staging tables, or undefined without a contract Dipper can read, such as an old one. */
async function stagingOf({ sources }: Pick<Context, "sources">): Promise<Staging | undefined> {
  if (sources === undefined) {
    return undefined;
  }
  try {
    return await readStaging(sources);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Whether each column of the table holds personal data, by lowercase name. It lacks a
 * column whose mark isn't published: any of a table that isn't Dipper Connectors', or of a toolkit
 * from before it published marks.
 */
export async function publishedPii(
  context: Pick<Context, "sources">,
  table: string,
): Promise<ReadonlyMap<string, boolean>> {
  const staging = await stagingOf(context);
  const columns = Object.values(staging?.by_source ?? {}).flatMap((tables) =>
    Object.entries(tables).flatMap(([name, listed]) =>
      name.toLowerCase() === table.toLowerCase() ? listed : [],
    ),
  );
  return new Map(
    columns.flatMap(({ name, pii }) => (pii === undefined ? [] : [[name.toLowerCase(), pii]])),
  );
}
