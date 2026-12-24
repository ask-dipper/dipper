import { isDeepStrictEqual } from "node:util";
import type { Person } from "../access/access.ts";
import { CommandError } from "../errors.ts";

/**
 * For any member granted by a group or a scope, the granting name in this intersection
 * belongs to every person. Thus every positive grant (including everyone) holds for
 * every participant. Keep scopes distinct: a carried scope never grants membership.
 * Only use this viewer for governed data. It owns no conversations or other private state.
 */
export function commonViewer(people: readonly Person[]): Person {
  const [first, ...rest] = people;
  if (!first) {
    throw new CommandError("forbidden", "A shared answer needs a current audience.");
  }
  return {
    email: first.email,
    role: "viewer",
    admin: false,
    support: false,
    groups: first.groups.filter((group) => rest.every((p) => p.groups.includes(group))),
    scopes: (first.scopes ?? []).filter((scope) =>
      rest.every((p) => p.scopes?.includes(scope) === true),
    ),
  };
}

/**
 * An arbitrary row policy, join, aggregate or mask need not be monotone. Release a
 * successful result R only if the intersection and every person independently got R.
 * Even in that case the only result that leaves here is the intersection's.
 */
export async function sharedRead<T>(
  people: readonly Person[],
  read: (person: Person) => Promise<T | undefined>,
): Promise<T | undefined> {
  const common = await read(commonViewer(people));
  if (common === undefined) {
    return undefined;
  }
  for (const person of people) {
    if (!isDeepStrictEqual(common, await read(person))) {
      return undefined;
    }
  }
  return common;
}
