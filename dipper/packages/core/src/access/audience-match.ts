import type { Audience } from "../schema/document.ts";
import type { Role } from "./result.ts";

interface Reader {
  readonly role: Role;
  readonly admin: boolean;
  readonly groups: readonly string[];
  readonly scopes?: readonly string[] | undefined;
}

function overlaps(allowed: readonly string[] = [], held: readonly string[] = []) {
  return allowed.some((name) => held.includes(name));
}

export function warehouseAccess(person: Pick<Reader, "role" | "scopes">): boolean {
  return person.role === "developer" || person.scopes?.includes("warehouse") === true;
}

/** A selector can only narrow the readers established by the owning document type. */
export function matchesAudience(person: Reader, audience: Audience | undefined): boolean {
  if (audience === undefined) {
    return true;
  }
  const { admins, warehouse, groups, scopes, roles } = audience;
  return (
    (admins === true && person.admin) ||
    (warehouse === true && warehouseAccess(person)) ||
    roles?.includes(person.role) === true ||
    overlaps(groups, person.groups) ||
    overlaps(scopes, person.scopes)
  );
}
