// Reading people and groups, and changing groups (concept/access.md#changing-people-and-groups):
// access.list, and the group ops access.edit takes: group.create, describe, add_people, and
// remove_people. The chat and the CLI run them, not the external MCP.
import { listed } from "../listed.ts";
import Type from "typebox";
import { parseAccess, type Access } from "../access/access.ts";
import { addGroup, addPeople, describeGroup, removePeople } from "../access/edit.ts";
import { readAccessFile } from "../access/file.ts";
import type { GroupMembers } from "../access/result.ts";
import { AccessList } from "../access/result.ts";
import { checkGroupOpen, checkMayChangeGroupsOf, listedPerson } from "../access/rules.ts";
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import {
  adding,
  editOp,
  Email,
  GroupName,
  groupInfo,
  MANAGERS,
  personInfo,
  scopeInfo,
  type AccessOp,
} from "./access-change.ts";

const GroupDescription = Type.String({
  minLength: 1,
  maxLength: 200,
  pattern: "\\S",
  description: "What the group is for, in a few words, such as Brand team: campaigns and creative.",
});

const People = Type.Array(Email, { minItems: 1, maxItems: 100, uniqueItems: true });

export const accessList = defineCommand({
  name: "access.list",
  description:
    "Lists everyone who can sign in, with their role, admin flag, groups, scopes, and whether they have signed in yet, every group with what it is for, who is in it, and the scopes it carries, and every scope with who holds it. The everyone group, which holds every person, is left out. Admins and developers only.",
  input: NOTHING,
  output: AccessList,
  effects: "read",
  ...MANAGERS,
  run: async (_input, context) => {
    const access = parseAccess(await readAccessFile(context.repoDir));
    const emails = access.people.map(({ email }) => email);
    const signedIn = await context.invites?.signedIn(emails);
    return {
      result: {
        people: access.people.map((person) => ({
          ...personInfo(person),
          ...(signedIn === undefined ? {} : { signedIn: signedIn.has(person.email.toLowerCase()) }),
        })),
        invites: context.invites !== undefined,
        groups: access.groups
          .filter(({ name }) => name !== "everyone")
          .map(({ name }) => groupInfo(access, name, false)),
        scopes: access.scopes.map(({ name }) => scopeInfo(access, name)),
      },
    };
  },
});

/** The people's emails as access.yaml spells them. Throws for anyone it doesn't list. */
function listedEmails(access: Access, people: readonly string[]): string[] {
  return people.map((email) => {
    const person = listedPerson(access, email);
    checkMayChangeGroupsOf(person);
    return person.email;
  });
}

const groupOf = (access: Access, name: string): GroupMembers => groupInfo(access, name, false);

/** group.create, group.describe, group.add_people, and group.remove_people. */
export const groupOps: readonly AccessOp[] = [
  editOp({
    name: "group.create",
    about:
      "Adds a group, with what it is for and, optionally, the people in it, who must already be listed. A new group sees in Cube only what everyone sees until a cube's access policy names it. An app is restricted to it with app.set.",
    fields: { group: GroupName, description: GroupDescription, people: Type.Optional(People) },
    edit: (_context, { group, description, people = [] }) =>
      adding(
        "group",
        group,
        (text, access) => {
          const emails = listedEmails(access, people);
          return {
            text: addGroup(text, group, description, emails),
            also: emails.length === 0 ? "" : `, with ${listed(emails)}`,
          };
        },
        (after) => groupOf(after, group),
      ),
  }),
  editOp({
    name: "group.describe",
    about: "Changes what access.yaml says a group is for.",
    fields: { group: GroupName, description: GroupDescription },
    edit:
      (_context, { group, description }) =>
      (text) => ({
        text: describeGroup(text, group, description),
        message: `Describe group ${group}`,
        result: (after) => groupOf(after, group),
      }),
  }),
  editOp({
    name: "group.add_people",
    about:
      "Puts listed people in a group, which opens the apps and hubs shared with it and gives them the scopes it carries. Someone already in it stays as they are. A scope, such as pii, is given with scope.give.",
    fields: { group: GroupName, people: People },
    edit:
      (_context, { group, people }) =>
      (text, access) => {
        checkGroupOpen(access, group);
        const emails = listedEmails(access, people);
        return {
          text: addPeople(text, group, emails),
          message: `Add ${listed(emails)} to ${group}`,
          result: (after) => groupOf(after, group),
        };
      },
  }),
  editOp({
    name: "group.remove_people",
    about: "Takes people out of a group. Someone not in it stays as they are.",
    fields: { group: GroupName, people: People },
    edit:
      (_context, { group, people }) =>
      (text, access) => {
        checkGroupOpen(access, group);
        const emails = listedEmails(access, people);
        return {
          text: removePeople(text, group, emails),
          message: `Remove ${listed(emails)} from ${group}`,
          result: (after) => groupOf(after, group),
        };
      },
  }),
];
