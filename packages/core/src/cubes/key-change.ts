// Changing a published cube's key (concept/metrics.md#changing-a-cube): the dimension that is its
// primary key now stops being one, and the columns asked for become it, as cube.draft makes a key.
// Cube counts a key dbt doesn't test before the change is written. Nothing is written here.
import type { Warehouse } from "../cube/client.ts";
import { CommandError, invalidInput } from "../errors.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { setMemberKeys, editPolicy } from "../metrics/member-edit.ts";
import type { ModelCube, PolicyEntry } from "../model/model.ts";
import { addMember } from "../model/write.ts";
import { joinedKeySql, keySql, testsKey } from "./key-sql.ts";
import { columnOf } from "./members.ts";
import type { CubeMart } from "./reads.ts";

/** The draft Cube counts a key from, and the counts' names. */
export interface KeyCount extends DraftFile {
  readonly rows: string;
  readonly keys: string;
  readonly columns: readonly string[];
}

export interface KeyChange {
  readonly text: string;
  /** The key's columns, with commas between. */
  readonly column: string;
  readonly tested: boolean;
  /** Set when dbt doesn't test the key, for Cube to count it. */
  readonly keyCount?: KeyCount;
}

interface Asked {
  readonly file: string;
  readonly text: string;
  readonly cube: ModelCube;
  readonly mart: CubeMart;
  readonly primaryKey: string | readonly string[];
  readonly warehouse: Warehouse | undefined;
}

const refOf = (cube: string, name: string) => ({
  place: { cube, list: "dimensions" as const },
  name,
});

/** The key's columns. Throws when one repeats, the YAML lacks it, or a lookup brings it. */
function columnsOf(mart: CubeMart, asked: string | readonly string[]): readonly string[] {
  const columns = typeof asked === "string" ? [asked] : asked;
  const twice = columns.find((column, index) => columns.indexOf(column) !== index);
  if (twice !== undefined) {
    throw invalidInput(`primary_key names ${twice} twice.`);
  }
  for (const column of columns) {
    columnOf(mart, column);
    // A lookup's column is empty where a row has no match, so it can't tell rows apart.
    if (mart.columns.some(({ name, from }) => name === column && from.mart !== mart.name)) {
      throw invalidInput(`${column} comes from a lookup, so it can't be the cube's key.`);
    }
  }
  return columns;
}

/** The file with no dimension marked as the key. */
function unkeyed(text: string, cube: ModelCube): string {
  return (cube.dimensions ?? [])
    .filter(({ primary_key: key }) => key === true)
    .reduce(
      (each, { name }) => setMemberKeys(each, refOf(cube.name, name), { primary_key: undefined }),
      text,
    );
}

/** The file with the columns marked as the key: a dimension that reads the one column, or a hidden one. */
function keyed(
  text: string,
  cube: ModelCube,
  columns: readonly string[],
): { text: string; added?: string } {
  const [only, ...more] = columns;
  const reads = (cube.dimensions ?? []).find(({ sql }) => more.length === 0 && sql === only);
  if (reads !== undefined) {
    const shown = reads.public === undefined ? { public: true } : {};
    return {
      text: setMemberKeys(text, refOf(cube.name, reads.name), { primary_key: true, ...shown }),
    };
  }
  const name = columns.join("_").toLowerCase();
  if ((cube.dimensions ?? []).some((each) => each.name === name)) {
    throw new CommandError(
      "conflict",
      `${cube.name} already has a dimension named ${name}, so Dipper can't add its key under that name.`,
    );
  }
  const dimension = {
    name,
    sql: joinedKeySql(columns),
    type: "string",
    primary_key: true,
    public: false,
  };
  return {
    text: addMember(text, { cube: cube.name, list: "dimensions" }, dimension),
    added: name,
  };
}

/** The policy with the added key among the members each line lists, since every group needs it. */
function withKey(policy: readonly PolicyEntry[], key: string): PolicyEntry[] | undefined {
  const listed = policy.some(({ member_level: level }) => Array.isArray(level?.includes));
  if (!listed) {
    return undefined;
  }
  return policy.map((entry) => {
    const includes = entry.member_level?.includes;
    return Array.isArray(includes) && !includes.includes(key)
      ? { ...entry, member_level: { ...entry.member_level, includes: [...includes, key] } }
      : entry;
  });
}

/** Throws when the one column asked for is the cube's one key already. */
function mustChange(cube: ModelCube, columns: readonly string[]): void {
  const now = (cube.dimensions ?? []).filter(({ primary_key: key }) => key === true);
  const [was, ...others] = now;
  const [only, ...more] = columns;
  if (others.length === 0 && more.length === 0 && only !== undefined && was?.sql === only) {
    throw invalidInput(`${only} is already the key of ${cube.name}.`);
  }
}

/** The draft Cube counts the key's rows and distinct values from. */
function countOf(
  { file, text, cube }: { file: string; text: string; cube: ModelCube },
  columns: readonly string[],
  warehouse: Warehouse | undefined,
): KeyCount {
  const place = { cube: cube.name, list: "measures" as const };
  const counted = addMember(addMember(text, place, { name: "dipper_rows", type: "count" }), place, {
    name: "dipper_keys",
    sql: keySql(columns, warehouse),
    type: "count_distinct",
  });
  return {
    file,
    text: counted,
    rows: `${cube.name}.dipper_rows`,
    keys: `${cube.name}.dipper_keys`,
    columns,
  };
}

/** The cube's file with its key changed to the columns asked for. Throws when it can't be. */
export function changeKey({ file, text, cube, mart, primaryKey, warehouse }: Asked): KeyChange {
  const columns = columnsOf(mart, primaryKey);
  mustChange(cube, columns);
  const marked = keyed(unkeyed(text, cube), cube, columns);
  const policy =
    marked.added === undefined ? undefined : withKey(cube.access_policy ?? [], marked.added);
  const changed = policy === undefined ? marked.text : editPolicy(marked.text, cube.name, policy);
  const tested = testsKey(mart, columns);
  return {
    text: changed,
    column: columns.join(", "),
    tested,
    ...(tested ? {} : { keyCount: countOf({ file, text: changed, cube }, columns, warehouse) }),
  };
}
