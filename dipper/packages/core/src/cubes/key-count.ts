// Cube counts a key dbt doesn't test (concept/metrics.md#the-cube): the rows of a draft and the
// key's distinct values, from a draft the live model never holds.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import type { Located } from "../model/model.ts";
import { editCube } from "../model/member-edit.ts";
import { runInCube } from "../model/publish.ts";
import { addMember, type Measure, type Place } from "../model/write.ts";

const ROWS = "dipper_rows";
const KEYS = "dipper_keys";

/** A cube draft file with two count measures for checking key uniqueness. */
export interface KeyCheck extends DraftFile {
  readonly cube: string;
}

/** Count every row for a primary key or a join. A lookup counts only rows with a full key. */
export function keyMeasures(sql: string, rowsWhere?: string): [Measure, Measure] {
  return [
    {
      name: ROWS,
      type: "count",
      // Cube counts the key where a count names nothing, which skips a row without one.
      ...(rowsWhere === undefined ? {} : { sql: "1", filters: [{ sql: rowsWhere }] }),
    },
    { name: KEYS, sql, type: "count_distinct" },
  ];
}

/**
 * Add the two private measures to a copy of an existing cube's file. The copy has no access
 * policy, so one that lists its members can't hide the counts. With `rowsWhere`, only those rows
 * are counted, as a side of a join whose empty keys simply match nothing.
 */
export function withKeyCounts(
  { file, text, cube }: Located,
  sql: string,
  rowsWhere?: string,
): KeyCheck {
  const [rows, keys] = keyMeasures(sql, rowsWhere);
  const place: Place = { cube: cube.name, list: "measures" };
  const open = editCube(text, cube.name, {
    own: { access_policy: undefined, public: undefined },
    meta: {},
  });
  return { file, cube: cube.name, text: addMember(addMember(open, place, rows), place, keys) };
}

/** The mart's rows and the key's distinct values, as Cube counts them from the draft. */
export async function countKey(
  context: Context,
  check: KeyCheck,
): Promise<{ rows: number; keys: number }> {
  const rowCount = `${check.cube}.${ROWS}`;
  const keyCount = `${check.cube}.${KEYS}`;
  const { rows: found } = await withCubeDraft(context, check, async (cube) =>
    runInCube(context, cube, {
      what: "the cube's key",
      done: "published",
      query: { measures: [rowCount, keyCount], limit: 1 },
    }),
  );
  const rows = found[0]?.[rowCount];
  const keys = found[0]?.[keyCount];
  if (typeof rows !== "number" || typeof keys !== "number") {
    throw new CommandError("upstream", "Cube didn't count the cube's key.");
  }
  return { rows, keys };
}
