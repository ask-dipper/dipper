// The scope ops access.edit takes (concept/access.md#scopes): scope.create, describe, give, and
// take. A scope is a kind of sensitive data. A person holds one directly, or through a group that
// carries it, and it never opens an app.
import { listed } from "../listed.ts";
import Type from "typebox";
import type { Access } from "../access/access.ts";
import {
  addScope,
  describeScope,
  giveScope,
  takeScope,
  type ScopeHolders,
} from "../access/edit.ts";
import {
  checkGroupOpen,
  checkMayChangeGroupsOf,
  checkScope,
  listedPerson,
} from "../access/rules.ts";
import { CommandError } from "../errors.ts";
import {
  adding,
  editOp,
  Email,
  GroupName,
  ScopeName,
  scopeInfo,
  type AccessOp,
  type Editor,
} from "./access-change.ts";

const ScopeDescription = Type.String({
  minLength: 1,
  maxLength: 200,
  pattern: "\\S",
  description: "What the scope lets people see, in a few words, such as COGS and margin.",
});

const People = Type.Optional(
  Type.Array(Email, {
    maxItems: 100,
    uniqueItems: true,
    description: "Listed people who hold the scope directly.",
  }),
);

const Groups = Type.Optional(
  Type.Array(GroupName, {
    maxItems: 50,
    uniqueItems: true,
    description: "Groups that carry the scope, so everyone in them holds it.",
  }),
);

/** The people as access.yaml spells them and the groups, checked. Throws for any it lacks. */
function holders(access: Access, people: readonly string[], groups: readonly string[]) {
  const emails = people.map((email) => {
    const person = listedPerson(access, email);
    checkMayChangeGroupsOf(person);
    return person.email;
  });
  for (const group of groups) {
    checkGroupOpen(access, group);
  }
  return { people: emails, groups: [...groups] } satisfies ScopeHolders;
}

/** "sam@acme.com and the group finance", for a commit's line. */
function namedIn({ people = [], groups = [] }: ScopeHolders): string {
  return listed([...people, ...groups.map((group) => `the group ${group}`)]);
}

/** The text with the scope's description changed. Throws when access.yaml lacks the scope. */
function describedScope(text: string, scope: string, about: string, access: Access): string {
  checkScope(access, scope);
  return describeScope(text, scope, about);
}

/** scope.give or scope.take: the holders' change, refused when it names nobody. */
function holding(
  verb: "Give" | "Take",
  change: (text: string, scope: string, holders: ScopeHolders) => string,
) {
  return (
    _context: unknown,
    { op, scope, people = [], groups = [] }: { op: string; scope: string } & ScopeHolders,
  ): Editor => {
    if (people.length === 0 && groups.length === 0) {
      throw new CommandError("invalid_input", `${op} needs people, groups, or both.`);
    }
    return (text, access) => {
      checkScope(access, scope);
      const named = holders(access, people, groups);
      return {
        text: change(text, scope, named),
        message: `${verb} ${scope} ${verb === "Give" ? "to" : "from"} ${namedIn(named)}`,
        result: (after) => scopeInfo(after, scope),
      };
    };
  };
}

/** scope.create, scope.describe, scope.give, and scope.take. */
export const scopeOps: readonly AccessOp[] = [
  editOp({
    name: "scope.create",
    about:
      "Adds a scope: a kind of sensitive data, with what it lets people see and, optionally, the listed people who hold it and the groups that carry it. A scope never opens an app or a hub. A new scope hides nothing until a cube's access policy names it.",
    fields: { scope: ScopeName, description: ScopeDescription, people: People, groups: Groups },
    edit: (_context, { scope, description, people = [], groups = [] }) =>
      adding(
        "scope",
        scope,
        (text, access) => {
          const given = holders(access, people, groups);
          return {
            text: addScope(text, scope, description, given),
            also: people.length + groups.length === 0 ? "" : `, for ${namedIn(given)}`,
          };
        },
        (after) => scopeInfo(after, scope),
      ),
  }),
  editOp({
    name: "scope.describe",
    about: "Changes what access.yaml says a scope lets people see, built-in pii and lake included.",
    fields: { scope: ScopeName, description: ScopeDescription },
    edit:
      (_context, { scope, description }) =>
      (text, access) => ({
        text: describedScope(text, scope, description, access),
        message: `Describe scope ${scope}`,
        result: (after) => scopeInfo(after, scope),
      }),
  }),
  editOp({
    name: "scope.give",
    about:
      "Gives a scope to listed people, to groups, or both, built-in pii and lake included: pii shows them customer names and emails. A group that carries a scope gives it to everyone in the group. Someone who already holds it stays as they are.",
    fields: { scope: ScopeName, people: People, groups: Groups },
    edit: holding("Give", giveScope),
  }),
  editOp({
    name: "scope.take",
    about:
      "Takes a scope from people who hold it directly, from groups that carry it, or both. A person who also holds it through a group keeps it until the group stops carrying it or they leave the group.",
    fields: { scope: ScopeName, people: People, groups: Groups },
    edit: holding("Take", takeScope),
  }),
];
