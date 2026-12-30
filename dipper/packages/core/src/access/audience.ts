// Read access is never granted by activation. Check the owner's normal rules as well.
import { isDeepStrictEqual } from "node:util";
import { CommandError, invalidInput } from "../errors.ts";
import type { Audience, Delivery } from "../schema/document.ts";
import type { Person, Access } from "./access.ts";
export { matchesAudience } from "./audience-match.ts";

/** Names a later group or scope must not inherit. */
export function deliveryNames({ audience, alwaysFor }: Delivery): string[] {
  return [audience, alwaysFor].flatMap((who) => [...(who?.groups ?? []), ...(who?.scopes ?? [])]);
}

function checkNames(access: Access, audience: Audience | undefined) {
  for (const kind of ["groups", "scopes"] as const) {
    for (const name of audience?.[kind] ?? []) {
      if (!access[kind].some((item) => item.name === name)) {
        throw invalidInput(`There is no ${name} in the workspace's ${kind}. Check access.list.`);
      }
    }
  }
}

function changesPolicy(next: Delivery, before?: Delivery) {
  return (
    next.activation === "always" ||
    before?.activation === "always" ||
    !isDeepStrictEqual(next.audience, before?.audience) ||
    !isDeepStrictEqual(next.alwaysFor, before?.alwaysFor)
  );
}

export function checkDelivery(
  person: Person,
  access: Access,
  next: Delivery,
  before?: Delivery,
): void {
  if (!person.admin && changesPolicy(next, before)) {
    throw new CommandError(
      "forbidden",
      "Only an admin can change who may read a document or what Dipper always reads.",
    );
  }
  if (next.alwaysFor && next.activation !== "always") {
    throw invalidInput("Set activation to always to specify alwaysFor.");
  }
  checkNames(access, next.audience);
  checkNames(access, next.alwaysFor);
}
