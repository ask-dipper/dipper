// cube.change of a cube's lookups (docs/cube-conventions.md#lookups-added-from-dipper): the
// lookups given replace the cube's, none takes the cube back to its mart's table, and a lookup
// column a member reads can't be taken away. Nothing is written here.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { warehouseTable } from "../model/warehouse.ts";
import { readRelations, readSchemas } from "../marts/dbt.ts";
import type { Located } from "../model/model.ts";
import { readersOf } from "../model/visibility.ts";
import { planLookups, type LookupCount } from "./lookup-plan.ts";
import {
  lookupsIn,
  nameOfPicked,
  readsFor,
  type LookupAsk,
  type StoredLookup,
} from "../model/lookups.ts";
import { findMart } from "./members.ts";
import type { columnsOf } from "../model/reads.ts";
import { describedColumns, martNameOf, tablesOf } from "../model/reads.ts";

/** The cube's own keys and meta keys once its lookups change, and what Cube must count first. */
export interface LookupChange {
  readonly own: ReturnType<typeof readsFor>["own"];
  readonly meta: ReturnType<typeof readsFor>["meta"];
  readonly lookups: StoredLookup[];
  readonly counts: LookupCount[];
  readonly warnings: string[];
}

/** Throws unless Dipper reads the cube as its mart with lookups: on a table, or written with them. */
function mustBeReadable({ cube }: Located, marts: Parameters<typeof columnsOf>[1]): void {
  const hand = cube.sql !== undefined && lookupsIn(cube) === undefined;
  if (hand || describedColumns(cube, marts) === undefined) {
    throw new CommandError(
      "conflict",
      hand
        ? `The ${cube.name} cube reads SQL of its own, written by hand, so its lookups are written in that SQL, with cube.edit. A join to another cube with cube.join.add needs no change to its SQL.`
        : `The ${cube.name} cube doesn't read a dbt mart Dipper knows, so Dipper can't give it lookups. Describe ${martNameOf(cube) ?? "its mart"} with dbt.draft first.`,
    );
  }
}

/** Throws when a lookup column that goes away is read by one of the cube's members. */
function mustBeUnread(
  { cube }: Located,
  was: readonly StoredLookup[],
  now: readonly StoredLookup[],
): void {
  const kept = new Set(
    now.flatMap(({ columns }) => columns.map((c) => nameOfPicked(c).toLowerCase())),
  );
  const gone = was
    .flatMap(({ columns }) => columns.map(nameOfPicked))
    .filter((name) => !kept.has(name.toLowerCase()));
  const uses = gone.flatMap((name) =>
    readersOf(cube, name).map((member) => `${cube.name}.${member} reads ${name}`),
  );
  if (uses.length > 0) {
    throw new CommandError(
      "conflict",
      `The change takes away lookup columns the cube still reads: ${uses.join("; ")}. Change or remove those first.`,
    );
  }
}

/** The cube's lookups as asked. Throws when they can't be. */
export async function planLookupChange(
  context: Context,
  model: readonly Located[],
  home: Located,
  asks: readonly LookupAsk[],
): Promise<LookupChange> {
  if (warehouseTable(home.cube) !== undefined) {
    throw new CommandError(
      "conflict",
      "Keep the reviewed warehouse SQL and lookups. Use cube.join.add to join another cube.",
    );
  }
  const [marts, schemas] = await Promise.all([
    readRelations(context.repoDir),
    readSchemas(context.repoDir),
  ]);
  mustBeReadable(home, marts);
  const mart = findMart(marts, martNameOf(home.cube) ?? "");
  const [table = ""] = tablesOf(home.cube);
  const was = lookupsIn(home.cube)?.lookups ?? [];
  const planned = planLookups(asks, {
    mart,
    marts,
    known: { tables: model.flatMap(({ cube }) => tablesOf(cube)), marts, schemas },
    was,
    warehouse: context.cube.warehouse,
  });
  mustBeUnread(home, was, planned.lookups);
  return { ...readsFor({ mart: mart.name, table, lookups: planned.lookups }), ...planned };
}
