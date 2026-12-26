// A new cube's file as Dipper writes it: YAML that Cube reads, laid out so Dipper can add a metric
// to it later (docs/cube-conventions.md#metrics-added-from-dipper).
import { Document } from "yaml";
import type { PolicyEntry } from "../model/model.ts";
import type { Measure } from "../model/write.ts";
import { readsFor, type StoredLookup } from "../model/lookups.ts";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

/** A dimension as Cube's YAML takes it, in the order its keys are written. */
export type Dimension = Readonly<Record<string, unknown>>;

export interface Printed {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mart: string;
  readonly table: string;
  readonly sql?: string;
  /** Other marts the cube reads, joined to its own. With any, the cube is written with SQL. */
  readonly lookups: readonly StoredLookup[];
  readonly meta: Readonly<Record<string, unknown>>;
  readonly measures: readonly Measure[];
  readonly dimensions: readonly Dimension[];
  readonly segments?: readonly Measure[];
  /** Left out, the cube has no policy: only for a draft Cube counts the key from. */
  readonly policy?: readonly PolicyEntry[];
}

/** The cube's file. */
export function printCube(cube: Printed): string {
  const { name, title, description, mart, lookups, meta, measures, dimensions, policy } = cube;
  const segments = cube.segments ?? [];
  const reads = readsFor({ mart, table: cube.table, lookups, source: cube.sql });
  const doc = new Document(
    {
      cubes: [
        {
          name,
          title,
          description,
          ...reads.own,
          meta: { ...meta, ...reads.meta },
          measures,
          dimensions,
          ...(segments.length === 0 ? {} : { segments }),
          ...(policy === undefined ? {} : { access_policy: policy }),
        },
      ],
    },
    WRITTEN_OUT,
  );
  const text = doc.toString({ lineWidth: 96, flowCollectionPadding: false });
  // A title is one line here, whatever it holds, so the comment can never run into the YAML.
  const also = lookups.length === 0 ? "" : `, with ${lookups.map((each) => each.mart).join(", ")}`;
  const sourceLabel =
    meta["warehouse"] === undefined
      ? `the dbt mart ${mart}`
      : cube.table === ""
        ? "custom warehouse SQL"
        : cube.table;
  return `# ${title.replace(/\s+/g, " ")}, on ${sourceLabel}${also}. Added from Dipper.\n${text}`;
}
