// Cube counts a key dbt doesn't test (concept/metrics.md#the-cube): the rows of a draft and the
// key's distinct values, from a draft the live model never holds.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";

/** A cube draft file with two count measures for checking key uniqueness. */
export interface KeyCheck extends DraftFile {
  readonly rows: string;
  readonly keys: string;
}

/** The mart's rows and the key's distinct values, as Cube counts them from the draft. */
export async function countKey(
  context: Context,
  check: KeyCheck,
): Promise<{ rows: number; keys: number }> {
  const { rows: found } = await withCubeDraft(context, check, async (cube) =>
    runInCube(context, cube, {
      what: "the cube's key",
      done: "published",
      query: { measures: [check.rows, check.keys], limit: 1 },
    }),
  );
  const rows = found[0]?.[check.rows];
  const keys = found[0]?.[check.keys];
  if (typeof rows !== "number" || typeof keys !== "number") {
    throw new CommandError("upstream", "Cube didn't count the cube's key.");
  }
  return { rows, keys };
}
