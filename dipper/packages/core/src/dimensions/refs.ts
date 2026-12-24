// The members a dimension's sql names in braces (concept/metrics.md#dimensions): other dimensions
// of its cube or of a cube it joins, never metrics or segments, and never itself, however far round.
import { CommandError } from "../errors.ts";
import { membersRead } from "../metrics/plan.ts";
import { findCube, type Located, type ModelMember } from "../model/model.ts";
import { isPersonal } from "../model/policy.ts";

/** The dimensions a dimension reads, by full name, and whether one of them is customer details. */
export interface DimensionRefs {
  readonly members: string[];
  readonly personal: boolean;
}

const BRACED = /\{(\w+(?:\.\w+)?)\}/g;

function dimensionNamed(model: readonly Located[], member: string): ModelMember | undefined {
  const [cubeName = "", name = ""] = member.split(".");
  return (findCube(model, cubeName).cube.dimensions ?? []).find((each) => each.name === name);
}

/** The dimensions a model dimension's sql names in braces, by full name. */
function namedBy(model: readonly Located[], member: string): string[] {
  const [cubeName = ""] = member.split(".");
  const sql = dimensionNamed(model, member)?.sql ?? "";
  return [...sql.matchAll(BRACED)]
    .map(([, ref = ""]) => (ref.includes(".") ? ref : `${cubeName}.${ref}`))
    .filter((ref) => !ref.endsWith(".CUBE") && ref !== `${cubeName}.${cubeName}`);
}

/** Throws when following what the dimensions read comes back to the one being drafted. */
function mustNotLoop(model: readonly Located[], self: string, members: readonly string[]): void {
  const seen = new Set<string>();
  const queue = [...members];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (next === self) {
      throw new CommandError(
        "invalid_input",
        `${self} would read itself through the dimensions in braces. Read the mart's columns instead.`,
      );
    }
    if (!seen.has(next)) {
      seen.add(next);
      queue.push(...namedBy(model, next));
    }
  }
}

/**
 * The dimensions the drafted dimension's braces name. Throws when one is a metric or a segment,
 * isn't in this cube or one it joins, or reads the drafted dimension back.
 */
export function dimensionRefs(
  model: readonly Located[],
  home: Located,
  self: string,
  refs: readonly string[],
): DimensionRefs {
  const members = membersRead(model, home, refs);
  const others = members.filter((member) => dimensionNamed(model, member) === undefined);
  if (others.length > 0) {
    throw new CommandError(
      "invalid_input",
      `${others.join(", ")} isn't a dimension. A dimension's sql reads the mart's columns and other dimensions, not metrics or segments.`,
    );
  }
  mustNotLoop(model, self, members);
  const personal = members.some((member) => isPersonal(dimensionNamed(model, member)?.meta));
  return { members, personal };
}
