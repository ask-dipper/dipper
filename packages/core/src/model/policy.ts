// What a cube's access policy and its members' meta say of who sees a member
// (docs/cube-conventions.md), read from the model's files.
import Type from "typebox";
import { Value } from "typebox/value";
import type { ModelCube, PolicyEntry } from "./model.ts";

/** The group every person is in. A member it sees, everyone sees. */
export const EVERYONE = "everyone";
const Pii = Type.Object({ pii: Type.Literal(true) });

/** Whether a member's meta flags it as personal data (pii: true). */
export const isPersonal = (meta: unknown): boolean => Value.Check(Pii, meta);

/** Whether a cube's policy lets a group see the member with this short name. */
export function sees(cube: ModelCube, group: string, name: string): boolean {
  const policy = cube.access_policy;
  if (policy === undefined) {
    return true;
  }
  return policy.some(
    (entry) => (entry.group === group || entry.group === EVERYONE) && allows(entry, name),
  );
}

function allows({ member_level: level }: PolicyEntry, name: string): boolean {
  const { includes = "*", excludes = [] } = level ?? {};
  return (includes === "*" || includes.includes(name)) && !excludes.includes(name);
}
