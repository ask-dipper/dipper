// The numbers a deck draws, read as the person may see them.
import { slideTable, type DatasetResult, type SlideTable } from "@dipper/core/browser";

export type SlideTables = Readonly<Record<string, SlideTable>>;

/** Reads each dataset into a table. One that fails is left out if `skip` says so, or fails the rest. */
export async function readSlideTables(
  names: readonly string[],
  read: (name: string) => Promise<DatasetResult>,
  skip: (error: unknown) => boolean,
): Promise<SlideTables> {
  const tables = await Promise.all(
    names.map(async (name) => {
      try {
        return [[name, slideTable((await read(name)).current.rows)] as const];
      } catch (error) {
        if (skip(error)) {
          return [];
        }
        throw error;
      }
    }),
  );
  return Object.fromEntries(tables.flat());
}
