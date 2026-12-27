// What the action audit keeps about a grant of access, or its end (concept/measurement.md#access-
// grants). These fields are the whole list. Never add a name someone typed for a token or an app, a
// computer's name, an address, or a token, code or secret in any form, hashed or cut short.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";

const Scope = Type.Enum(["read", "write", "developer", "offline_access"]);

/** An API token, a connected app, or a sign-in: a CLI's, or a browser's that someone ended. */
export const GrantDetails = Type.Object(
  {
    grant: Type.Enum(["token", "app", "cli", "browser"]),
    /** The database's own ID for the row, which gives nobody access. */
    id: Type.Optional(Type.String({ pattern: "^[A-Za-z0-9_-]{1,64}$" })),
    scopes: Type.Optional(Type.Array(Scope, { uniqueItems: true })),
    expires: Type.Optional(Type.String({ maxLength: 32 })),
    /** Whose access it is, when someone else acted. */
    person: Type.Optional(Type.String()),
  },
  strict,
);
export type GrantDetails = Static<typeof GrantDetails>;

/** The known scopes among these. An app's request can hold any text. */
export function knownScopes(scopes: readonly string[]): NonNullable<GrantDetails["scopes"]> {
  return Scope.enum.filter((scope) => scopes.includes(scope));
}

/** What a sign-in or a connection that may change things holds, and one that only reads. */
export const accessOf = (write: boolean): NonNullable<GrantDetails["scopes"]> =>
  knownScopes(write ? ["read", "write"] : ["read"]);
