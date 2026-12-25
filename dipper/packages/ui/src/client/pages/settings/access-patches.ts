// What a change to a person, a group, or a scope does to the list on screen, so it shows before
// the server answers. The list is read again after each change, which settles anything else.
import type { AccessList, PersonInfo } from "@dipper/core/browser";
import type { Patch } from "../../data/ahead.ts";
import type { Holding, Named } from "../../stack-api.ts";

type Names = readonly string[];

/** The names with these put in or taken out. */
const ticked = (from: Names, names: Names, on: boolean): string[] =>
  on ? [...new Set([...from, ...names])] : from.filter((name) => !names.includes(name));

/** The scopes that come with the person's groups, beyond the ones they hold directly. */
function throughGroups({ groups, scopes }: PersonInfo, access: AccessList): string[] {
  const carried = access.groups.filter(({ name }) => groups.includes(name));
  return ticked(
    carried.flatMap((group) => group.scopes),
    scopes,
    false,
  );
}

/** Puts people in a group or takes them out, or gives a scope to people and groups or takes it. */
export const holds =
  ({ kind, name, people = [], groups = [] }: Holding, on: boolean): Patch<AccessList> =>
  (access) => {
    const field = kind === "group" ? "groups" : "scopes";
    const next: AccessList = {
      ...access,
      people: access.people.map((person) =>
        people.includes(person.email)
          ? { ...person, [field]: ticked(person[field], [name], on) }
          : person,
      ),
      groups: access.groups.map((group) => ({
        ...group,
        ...(kind === "group" && group.name === name
          ? { people: ticked(group.people, people, on) }
          : {}),
        ...(groups.includes(group.name) ? { scopes: ticked(group.scopes, [name], on) } : {}),
      })),
      scopes: access.scopes.map((scope) =>
        kind === "scope" && scope.name === name
          ? {
              ...scope,
              people: ticked(scope.people, people, on),
              groups: ticked(scope.groups, groups, on),
            }
          : scope,
      ),
    };
    return {
      ...next,
      people: next.people.map((person) => ({
        ...person,
        groupScopes: throughGroups(person, next),
      })),
    };
  };

/** Changes the role or the admin flag of the people with these emails. */
export const people =
  (emails: Names, set: Partial<Pick<PersonInfo, "role" | "admin">>): Patch<AccessList> =>
  (access) => ({
    ...access,
    people: access.people.map((person) =>
      emails.includes(person.email) ? { ...person, ...set } : person,
    ),
  });

/** Changes what a group is for, or what a scope shows. */
export const describes = ({ kind, name }: Named, description: string): Patch<AccessList> => {
  const say = <T extends { readonly name: string }>(each: T): T =>
    each.name === name ? { ...each, description } : each;
  return (access) =>
    kind === "group"
      ? { ...access, groups: access.groups.map(say) }
      : { ...access, scopes: access.scopes.map(say) };
};
