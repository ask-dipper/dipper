// People and groups named for one thing, such as a connection that makes changes or an MCP server.
// Browser code imports this, so it reaches nothing.
import Type, { type Static } from "typebox";
import type { Person } from "./access.ts";

const Names = Type.Array(Type.String({ minLength: 1, maxLength: 254 }), {
  uniqueItems: true,
  maxItems: 100,
});

export const NamedUsers = Type.Object(
  { people: Names, groups: Names },
  { additionalProperties: false },
);
export type NamedUsers = Static<typeof NamedUsers>;

/** Whether the person is named, or is in a group that is. */
export const isNamed = (
  users: NamedUsers | undefined,
  { email, groups }: Pick<Person, "email" | "groups">,
): boolean =>
  users?.people.includes(email.toLowerCase()) === true ||
  groups.some((group) => users?.groups.includes(group) === true);
