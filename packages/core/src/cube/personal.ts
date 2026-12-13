// Personal data in Cube results (docs/cube-conventions.md#personal-data). The Cube model flags a
// member that holds customer details with `meta: { pii: true }`. Only people with the pii scope see its
// values. For everyone else Dipper masks them, and refuses to filter or sort by the member, since
// a filter answers whether a value exists and a sort reveals its order.
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import type { Cell } from "./schema.ts";
import { CommandError } from "../errors.ts";
import { seesContacts } from "../privacy/mask.ts";

/** What a flagged member's values show as for everyone else. */
const HIDDEN = "[hidden]";

const flagged = Compile(Type.Object({ pii: Type.Literal(true) }));

interface Described {
  readonly name: string;
  readonly meta?: unknown;
}

/** The part of Cube's /meta that carries the flags. */
interface Model {
  readonly cubes: readonly {
    readonly measures: readonly Described[];
    readonly dimensions: readonly Described[];
  }[];
}

/** Every flagged member. Alert messages withhold these values even for an owner who holds pii. */
export function personalMembers(model: Model): ReadonlySet<string> {
  const personal = new Set<string>();
  for (const cube of model.cubes) {
    for (const members of [cube.measures, cube.dimensions]) {
      for (const member of members) {
        if (flagged.Check(member.meta)) {
          personal.add(member.name);
        }
      }
    }
  }
  return personal;
}

/** Which flagged members to mask. Cube passes scopes and groups in one list. */
export function maskedMembers(
  model: Model,
  scopes: readonly string[] | undefined,
): ReadonlySet<string> {
  return seesContacts(scopes) ? new Set() : personalMembers(model);
}

/** Refuses a query that filters or sorts by a member in `personal`. */
export function refuseProbes(probed: readonly string[], personal: ReadonlySet<string>): void {
  const members = [...new Set(probed)].filter((member) => personal.has(member));
  if (members.length > 0) {
    const it = members.length === 1 ? "It is" : "They are";
    throw new CommandError(
      "restricted",
      `You can't filter or sort by ${members.join(", ")}. ${it} personal data, which only people with the pii scope see.`,
    );
  }
}

/** Decide once for this caller's column, including any time granularity. Nulls stay null. */
export function displayFor(
  column: string,
  personal: ReadonlySet<string>,
): (value: Static<typeof Cell>) => Static<typeof Cell> {
  const hidden = personal.has(memberOf(column));
  return (value) => (hidden && value !== null ? HIDDEN : value);
}

/**
 * A column's member. A time column carries its granularity, as in orders.ordered_at.day, and so
 * does a time dimension a query sorts by.
 */
export function memberOf(column: string): string {
  return column.split(".").slice(0, 2).join(".");
}
