// The ops access.edit takes to add, change, and remove people in access.yaml
// (concept/access.md#changing-people-and-groups). Only an admin grants or takes the admin flag or
// changes an admin, nobody changes themselves, and Dipper never changes a support account.
import Type from "typebox";
import type { Role } from "../access/access.ts";
import { addPerson, changePerson, removePerson, type PersonChange } from "../access/edit.ts";
import {
  checkGroupOpen,
  checkMayChange,
  checkMaySetAdmin,
  checkScope,
  listedPerson,
} from "../access/rules.ts";
import { CommandError } from "../errors.ts";
import { editOp, Email, GroupName, personInfo, ScopeName, type AccessOp } from "./access-change.ts";

const RoleInput = Type.Union(
  [Type.Literal("viewer"), Type.Literal("editor"), Type.Literal("developer")],
  {
    description:
      "viewer sees and asks; editor also makes apps, hubs, and events; developer also changes the Cube model.",
  },
);

const Admin = Type.Boolean({
  description: "Whether they are an admin, whatever their role. Only an admin sets it.",
});

const article = (role: Role): string => (role === "editor" ? "an" : "a");

/** "Make sam@acme.com an editor", or "Take admin from sam@acme.com", for a commit's line. */
function changeMessage(email: string, { role, admin }: PersonChange): string {
  const becomes = [
    ...(role === undefined ? [] : [`${article(role)} ${role}`]),
    ...(admin === true ? ["an admin"] : []),
  ];
  const made = becomes.length === 0 ? [] : [`Make ${email} ${becomes.join(" and ")}`];
  const taken =
    admin === false ? [`${made.length === 0 ? "Take" : "take"} admin from ${email}`] : [];
  return [...made, ...taken].join(", and ");
}

/** person.add, person.change, and person.remove. */
export const personOps: readonly AccessOp[] = [
  editOp({
    name: "person.add",
    about:
      "Lists a new person in access.yaml, so they can sign in, with a role and, optionally, groups, scopes, and the admin flag.",
    fields: {
      email: Email,
      role: RoleInput,
      admin: Type.Optional(Admin),
      groups: Type.Optional(Type.Array(GroupName, { maxItems: 50, uniqueItems: true })),
      scopes: Type.Optional(Type.Array(ScopeName, { maxItems: 50, uniqueItems: true })),
    },
    edit: (context, { email, role, admin, groups = [], scopes = [] }) => {
      checkMaySetAdmin(context.person, admin);
      return (text, access) => {
        for (const group of groups) {
          checkGroupOpen(access, group);
        }
        for (const scope of scopes) {
          checkScope(access, scope);
        }
        const asAdmin = admin === true ? " and an admin" : "";
        return {
          text: addPerson(text, { email, role, admin: admin === true, groups, scopes }),
          message: `Add ${email} as ${article(role)} ${role}${asAdmin}`,
          result: (after) => personInfo(listedPerson(after, email)),
        };
      };
    },
  }),
  editOp({
    name: "person.change",
    about:
      "Changes a listed person's role, their admin flag, or both. Nobody changes themselves, and only an admin changes an admin or the flag.",
    fields: { email: Email, role: Type.Optional(RoleInput), admin: Type.Optional(Admin) },
    edit: (context, { email, role, admin }) => {
      const change = {
        ...(role === undefined ? {} : { role }),
        ...(admin === undefined ? {} : { admin }),
      };
      if (role === undefined && admin === undefined) {
        throw new CommandError("invalid_input", "person.change needs a role, admin, or both.");
      }
      checkMaySetAdmin(context.person, admin);
      return (text, access) => {
        const target = listedPerson(access, email);
        checkMayChange(context.person, target);
        return {
          text: changePerson(text, target.email, change),
          message: changeMessage(target.email, change),
          result: (after) => personInfo(listedPerson(after, target.email)),
        };
      };
    },
  }),
  editOp({
    name: "person.remove",
    about:
      "Takes a person off access.yaml, so they can't sign in and their API tokens stop working. Apps they own keep them as owner until an admin picks another. They leave the shared chats others invited them to. A new account at the same address won't inherit those chats or the person's stable links. Nobody removes themselves, and only an admin removes an admin.",
    fields: { email: Email },
    edit:
      (context, { email }) =>
      (text, access) => {
        const target = listedPerson(access, email);
        checkMayChange(context.person, target);
        return {
          text: removePerson(text, target.email),
          message: `Remove ${target.email}`,
          result: () => personInfo(target),
        };
      },
  }),
];
