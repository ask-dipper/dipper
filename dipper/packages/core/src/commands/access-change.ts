// What the commands that change access.yaml share (concept/access.md#changing-people-and-groups):
// the schemas of a group's name and a person's email, who may run them, and one change to the
// file, committed as the person like a publish. Dipper reads access.yaml on every request, so a
// change takes effect on the next one, with no restart.
import Type, {
  type Static,
  type TLiteral,
  type TObject,
  type TProperties,
  type TSchema,
} from "typebox";
import { Value } from "typebox/value";
import {
  builtInKind,
  EVERYONE,
  findPerson,
  parseAccess,
  type Access,
  type Person,
} from "../access/access.ts";
import { narrows } from "../access/narrows.ts";
import type { GroupMembers, PersonInfo, ScopeMembers } from "../access/result.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import type { GroupFile } from "../access/group-files.ts";
import { describeErrors } from "../schema/describe.ts";
import { strict } from "../strict.ts";
import { checkMayChangeGroupsOf, checkNameFree, listedPerson } from "../access/rules.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import type { RepoChange } from "../repo/files.ts";

const ACCESS_FILE = "access.yaml";

/** Admins and developers change people and groups. */
export const MANAGERS = { role: "developer", orAdmin: true, mcp: "developer" } as const;

export const COMMITS_ACCESS =
  "Commits access.yaml as you, and takes effect on the next request. Admins and developers only.";

export const ScopeName = Type.String({
  pattern: "^[a-z][a-z0-9_]{0,39}$",
  description:
    "The scope's name in access.yaml: lowercase letters, digits, and underscores, starting with a letter, such as profitability.",
});

export const GroupName = Type.String({
  pattern: "^[a-z][a-z0-9_]{0,39}$",
  description:
    "The group's name in access.yaml: lowercase letters, digits, and underscores, starting with a letter, such as brand.",
});

export const Email = Type.String({
  pattern: "^[^@\\s]+@[^@\\s]+$",
  maxLength: 254,
  description: "A person's email, as they sign in with it.",
});

/**
 * The caller as access.yaml has them under the write lock, which a change goes by: an earlier
 * change can have taken them off, or their say over people, since they asked. Without this, two
 * admins who remove each other at once would leave a workspace with none.
 */
export function callerNow(context: Context, text: string): Context {
  const person = findPerson(text, context.person.email);
  if (!mayRun(person, MANAGERS)) {
    throw new CommandError("forbidden", "Only an admin or a developer changes access.yaml.");
  }
  return { ...context, person };
}

/**
 * Reads access.yaml, hands it to `edit`, which throws to refuse the change, then writes and
 * commits the new text as the person. Changes run one at a time, so each reads the file the one
 * before it left. `beforeWrite` runs once the change is allowed, and stops it by throwing.
 */
export async function changeAccess<T>(
  context: Context,
  edit: Editor<T>,
  beforeWrite?: () => Promise<void>,
  alsoWrite?: () => Promise<readonly RepoChange[]>,
): Promise<{ readonly result: T }> {
  const result = await changeRepoFile(context, ACCESS_FILE, async (before) => {
    if (before === undefined) {
      throw new CommandError("invalid_file", "The client repo has no access.yaml.");
    }
    const access = parseAccess(before);
    const change = edit(before, access);
    const after = parseAccess(change.text);
    context.confirmRemoval?.(narrows(access, after));
    await beforeWrite?.();
    const also = await alsoWrite?.();
    return {
      text: change.text,
      message: change.message,
      result: change.result(after),
      ...(also === undefined || also.length === 0 ? {} : { also }),
    };
  });
  return { result };
}

/** The person as access.list gives them, omitting everyone and distinguishing direct scopes. */
export function personInfo(person: Person): PersonInfo {
  const own = person.ownScopes ?? [];
  return {
    email: person.email,
    role: person.role,
    admin: person.admin,
    support: person.support,
    groups: person.groups.filter((group) => group !== EVERYONE),
    scopes: [...own],
    groupScopes: (person.scopes ?? []).filter((scope) => !own.includes(scope)),
  };
}

/** The people in the group, by email, in the file's order. */
function peopleIn(access: Access, group: string): string[] {
  return access.people.filter((person) => person.groups.includes(group)).map(({ email }) => email);
}

/** The scope as access.list gives it. Throws not_found when access.yaml lacks it. */
export function scopeInfo(access: Access, name: string): ScopeMembers {
  const scope = access.scopes.find((each) => each.name === name);
  if (scope === undefined) {
    throw new CommandError("not_found", `access.yaml has no scope ${name}.`);
  }
  return {
    ...scope,
    builtIn: builtInKind(name) === "scope",
    people: access.people
      .filter((person) => (person.ownScopes ?? []).includes(name))
      .map(({ email }) => email),
    groups: access.groups.filter((group) => group.scopes.includes(name)).map((group) => group.name),
  };
}

/** The group as access.list gives it. Throws not_found when access.yaml lacks it. */
export function groupInfo(access: Access, name: string): GroupMembers {
  const group = access.groups.find((each) => each.name === name);
  if (group === undefined) {
    throw new CommandError("not_found", `access.yaml has no group ${name}.`);
  }
  const { scopes, ...about } = group;
  return {
    ...about,
    builtIn: builtInKind(name) === "group",
    people: peopleIn(access, name),
    scopes: [...scopes],
  };
}

/**
 * The people's emails as access.yaml spells them. Throws for anyone it doesn't list, and for a
 * support account.
 */
export function listedEmails(access: Access, people: readonly string[]): string[] {
  return people.map((email) => {
    const person = listedPerson(access, email);
    checkMayChangeGroupsOf(person);
    return person.email;
  });
}

/** One change to access.yaml as an op makes it: the new text, the commit's line, and its result. */
type Edited = GroupMembers | PersonInfo | ScopeMembers;

export interface Edit<T = Edited> {
  readonly text: string;
  readonly message: string;
  readonly result: (after: Access) => T;
}

/** What an op does to access.yaml as it reads now. Throws to refuse the change. */
export type Editor<T = Edited> = (text: string, access: Access) => Edit<T>;

/** A rename of a group or a scope, or its removal when `to` is left out (name-moves.ts). */
export interface Move {
  readonly kind: "group" | "scope";
  readonly name: string;
  readonly to?: string;
  /** Throws to refuse the move for one file that names the name, before it is rewritten. */
  readonly refuse?: ((name: string, file: GroupFile) => void) | undefined;
}

/**
 * One op access.edit takes, such as group.create: its input, which names it under op, and what
 * it does. Most change access.yaml alone; a rename or a removal changes every file that names the
 * name, and goes on its own.
 */
export interface AccessOp {
  readonly name: string;
  readonly Input: TSchema;
  readonly edit?: (context: Context, input: unknown) => Editor;
  readonly move?: (input: unknown) => Move;
}

/** An op's input: its name under op, and its own fields. */
type OpInput<P extends TProperties> = TObject<{ op: TLiteral<string> } & P>;

function opInput<P extends TProperties>(name: string, about: string, fields: P): OpInput<P> {
  return Type.Object({ op: Type.Literal(name), ...fields }, { ...strict, description: about });
}

/** The input as the op's schema reads it. access.edit's schema checked it already. */
function checked<S extends TSchema>(Input: S, input: unknown): Static<S> {
  if (!Value.Check(Input, input)) {
    throw new CommandError("invalid_input", describeErrors(Input, input));
  }
  return input;
}

/** An op that changes access.yaml alone. */
export function editOp<const P extends TProperties>(spec: {
  readonly name: string;
  readonly about: string;
  readonly fields: P;
  readonly edit: (context: Context, input: Static<OpInput<P>>) => Editor;
}): AccessOp {
  const Input = opInput(spec.name, spec.about, spec.fields);
  return {
    name: spec.name,
    Input,
    edit: (context, input) => spec.edit(context, checked(Input, input)),
  };
}

/** A rename or a removal, which changes every file that names the name. */
export function moveOp<const P extends TProperties>(spec: {
  readonly name: string;
  readonly about: string;
  readonly fields: P;
  readonly move: (input: Static<OpInput<P>>) => Move;
}): AccessOp {
  const Input = opInput(spec.name, spec.about, spec.fields);
  return { name: spec.name, Input, move: (input) => spec.move(checked(Input, input)) };
}

/** A new group or scope's op: refused when a group or a scope already has the name. */
export function adding(
  noun: "group" | "scope",
  name: string,
  add: (text: string, access: Access) => { readonly text: string; readonly also: string },
  result: (after: Access) => Edited,
): Editor {
  return (before, access) => {
    checkNameFree(access, name);
    const { text, also } = add(before, access);
    return { text, message: `Add ${noun} ${name}${also}`, result };
  };
}
