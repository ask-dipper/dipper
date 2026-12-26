// What people recorded about a cube's columns with cube.review (concept/metrics.md#column-facts):
// whether each is personal data, its type, whether it is different on every row, and the cube
// column it points at. They sit in the cube's own meta, so a cube on a warehouse with no dbt
// project, or with SQL written by hand, has somewhere to say what dbt says elsewhere.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { COLUMN_NAME, MODEL_NAME } from "./names.ts";

/** Where a cube's file keeps its recorded facts, inside its meta. */
export const FACTS_KEY = "source_columns";

/** One reviewed column. */
export const ColumnFact = Type.Object(
  {
    name: Type.String({
      pattern: COLUMN_NAME,
      description: "The column as the cube's table or SQL returns it, such as shipping_zip.",
    }),
    pii: Type.Boolean({
      description:
        "Whether the column holds personal details, such as an email, a street, or a postal code. Ask the person: never guess it.",
    }),
    type: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 100,
        description:
          "The column's warehouse type, such as DATE or VARCHAR. A cube's calendar join needs it to tell a plain day from a moment.",
      }),
    ),
    unique: Type.Optional(
      Type.Boolean({
        description:
          "True when no two rows share a value. Cube counts it before it is recorded, and again before a one-to-one join uses it.",
      }),
    ),
    relates_to: Type.Optional(
      Type.Object(
        {
          cube: Type.String({ pattern: MODEL_NAME, description: "The cube it points at." }),
          column: Type.String({ pattern: COLUMN_NAME, description: "That cube's column." }),
        },
        {
          additionalProperties: false,
          description: "The other cube's column this one points at, for cube.join.add to join on.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);
export type ColumnFact = Static<typeof ColumnFact>;

const Meta = Type.Object({ [FACTS_KEY]: Type.Array(Type.Unknown()) });
const Named = Type.Object({ name: Type.String({ pattern: COLUMN_NAME }) });

const columnKey = (name: string): string => name.toLowerCase();

/** SQL names match in any case. */
export const sameColumn = (a: string, b: string): boolean => columnKey(a) === columnKey(b);

/** The first repeated column, as the person spelled it the second time. */
export function repeatedColumn(columns: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const column of columns) {
    const key = columnKey(column);
    if (seen.has(key)) {
      return column;
    }
    seen.add(key);
  }
  return undefined;
}

/** The recorded list as the file has it, with entries Dipper can't read. */
export const rawFacts = (cube: { readonly meta?: unknown }): readonly unknown[] =>
  Value.Check(Meta, cube.meta) ? cube.meta[FACTS_KEY] : [];

/** The list with these facts in place of each one's own entry, or after the rest. Others stay. */
export function withFacts(raw: readonly unknown[], facts: readonly ColumnFact[]): unknown[] {
  const factFor = (entry: unknown): ColumnFact | undefined =>
    Value.Check(Named, entry) ? facts.find(({ name }) => sameColumn(name, entry.name)) : undefined;
  const placed = new Set(raw.map(factFor));
  return [
    ...raw.map((entry) => factFor(entry) ?? entry),
    ...facts.filter((fact) => !placed.has(fact)),
  ];
}

/**
 * The facts recorded on the cube. One a person wrote by hand that Dipper can't read counts as
 * personal data, so a slip in the file never shows a column.
 */
export function recordedFacts(cube: { readonly meta?: unknown }): ColumnFact[] {
  return rawFacts(cube).flatMap((fact): ColumnFact[] =>
    Value.Check(ColumnFact, fact)
      ? [fact]
      : Value.Check(Named, fact)
        ? [{ name: fact.name, pii: true }]
        : [],
  );
}

/** What is known of the columns a member reads: those marked personal, and those nobody reviewed. */
export interface ReadFacts {
  /** By lowercase name. */
  readonly personal: ReadonlySet<string>;
  readonly unreviewed: readonly string[];
}

/** Refuses a change that reads columns nobody has said are safe, and names the review they need. */
export function unreviewed(cube: string, columns: readonly string[]): CommandError {
  const [one = "", ...more] = columns;
  return new CommandError(
    "forbidden",
    `${cube} has no reviewed ${[one, ...more].join(", ")}. Run cube.review to say whether ${more.length === 0 ? "it is" : "each is"} personal data, then publish that review and try again.`,
  );
}
