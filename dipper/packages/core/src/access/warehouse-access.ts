import type { Role } from "./result.ts";

export function warehouseAccess(person: {
  readonly role: Role;
  readonly scopes?: readonly string[] | undefined;
}): boolean {
  return person.role === "developer" || person.scopes?.includes("warehouse") === true;
}
