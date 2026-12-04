// Who may change whom in access.yaml (concept/access.md#changing-people-and-groups). Admins and
// developers manage people and groups. Only an admin grants or takes the admin flag, or changes an
// admin. Nobody changes or removes themselves, so nobody locks themselves out and a workspace with
// an admin keeps one. Support accounts are Dipper's host's, so Dipper never changes one.
import { DIPPER_GROUP, isBuiltInGroup, type Access, type Person } from "./access.ts";
import { CommandError } from "../errors.ts";

/** Groups Dipper never puts anyone in or takes anyone out of. */
const FIXED_GROUPS: readonly string[] = ["everyone"];

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The listed person with this email. Throws not_found when access.yaml doesn't list them. */
export function listedPerson(access: Access, email: string): Person {
  const person = access.people.find((each) => same(each.email, email));
  if (person === undefined) {
    throw new CommandError(
      "not_found",
      `${email} isn't listed in access.yaml. access.edit's person.add lists them first.`,
    );
  }
  return person;
}

/** Throws unless the group is one whose people Dipper may change. */
export function checkGroupOpen(access: Access, group: string): void {
  if (FIXED_GROUPS.includes(group)) {
    throw new CommandError("invalid_input", "Everyone is in the everyone group. It can't change.");
  }
  if (access.scopes.some((each) => each.name === group)) {
    throw new CommandError(
      "invalid_input",
      `${group} is a scope, not a group. access.edit's scope.give and scope.take change who holds it.`,
    );
  }
  if (!access.groups.some((each) => each.name === group)) {
    throw new CommandError("not_found", `access.yaml has no group ${group}.`);
  }
}

/** Throws when a new group or scope can't take the name: a built-in one, or one the file has. */
export function checkNameFree(access: Access, name: string): void {
  if (isBuiltInGroup(name) || name === DIPPER_GROUP) {
    throw new CommandError("invalid_input", `${name} is a built-in name. Pick another.`);
  }
  for (const [noun, taken] of [
    ["group", access.groups],
    ["scope", access.scopes],
  ] as const) {
    if (taken.some((each) => each.name === name)) {
      throw new CommandError("conflict", `access.yaml already has the ${noun} ${name}.`);
    }
  }
}

/** Throws unless access.yaml has the scope. */
export function checkScope(access: Access, scope: string): void {
  if (!access.scopes.some((each) => each.name === scope)) {
    throw new CommandError(
      "not_found",
      `access.yaml has no scope ${scope}. access.edit's scope.create adds one.`,
    );
  }
}

/** Throws when the person is Dipper's own support account, which Dipper never changes. */
function checkNotSupport(target: Person): void {
  if (target.support) {
    throw new CommandError(
      "forbidden",
      `${target.email} is Dipper's support account. Dipper's host changes it in the client repo.`,
    );
  }
}

/** Throws unless the actor may change the target's groups: anyone but a support account. */
export function checkMayChangeGroupsOf(target: Person): void {
  checkNotSupport(target);
}

/**
 * Throws unless the actor may change or remove the target: never themselves or a support account,
 * and an admin only when the actor is one.
 */
export function checkMayChange(actor: Person, target: Person): void {
  checkNotSupport(target);
  if (same(actor.email, target.email)) {
    throw new CommandError(
      "forbidden",
      "Nobody changes their own role or admin flag, or removes themselves. Ask another admin.",
    );
  }
  if (target.admin && !actor.admin) {
    throw new CommandError("forbidden", `${target.email} is an admin. Only an admin changes one.`);
  }
}

/** Throws unless the actor may grant or take the admin flag: only admins may. */
export function checkMaySetAdmin(actor: Person, admin: boolean | undefined): void {
  if (admin !== undefined && !actor.admin) {
    throw new CommandError("forbidden", "Only an admin makes someone an admin or takes it away.");
  }
}
