// What the audit guard needs to know of commands that give or take away people's access: which
// calls may only take it away, and which of their fields the audit may keep.
import Type from "typebox";
import { Value } from "typebox/value";
import { knownScopes } from "../access/grants.ts";
import { personKey } from "../access/person.ts";
import { strict } from "../strict.ts";
import { AccountChange, type AuditMetadata } from "./audit.ts";

const REVOKES = new Set([
  "token.revoke",
  "connected_app.revoke",
  "session.revoke",
  "conversation.person.remove",
  "conversation.leave",
  "conversation.remove",
  "note.withdraw",
  "brief.remove",
]);

/** Whether the call only ends a credential or a part in a chat, so an audit outage must not stop it. */
export const revokes = (command: string): boolean => REVOKES.has(command);

const Text = Type.Optional(Type.String());
const Texts = Type.Optional(Type.Array(Type.String()));
// Renaming or removing a whole group or scope rewrites apps and Cube policies too, so it isn't here.
const RemovalOp = Type.Union([
  Type.Object({ op: Type.Literal("person.remove"), email: Text }, strict),
  Type.Object({ op: Type.Literal("group.remove_people"), group: Text, people: Texts }, strict),
  Type.Object(
    { op: Type.Literal("scope.take"), scope: Text, people: Texts, groups: Texts },
    strict,
  ),
  Type.Object(
    {
      op: Type.Literal("person.change"),
      email: Text,
      role: Text,
      admin: Type.Optional(Type.Literal(false)),
    },
    strict,
  ),
]);
const Removals = Type.Object({ ops: Type.Array(RemovalOp, { minItems: 1 }) }, strict);
const Ops = Type.Object({ ops: Type.Array(Type.Unknown()) });

/**
 * Whether an access.edit might only take access away. access.edit itself settles it, by comparing
 * who holds what before and after while it holds the lock (access/narrows.ts).
 */
export const mayOnlyRemove = (input: unknown): boolean => Value.Check(Removals, input);

function changeOf(op: unknown): AccountChange[] {
  const known: unknown = Value.Clean(AccountChange, structuredClone(op));
  if (!Value.Check(AccountChange, known)) {
    return [];
  }
  const keyed: unknown = {
    ...known,
    ...("email" in known ? { email: personKey(known.email) } : {}),
    ...("people" in known ? { people: known.people.map(personKey) } : {}),
  };
  return Value.Check(AccountChange, keyed) ? [keyed] : [];
}

/** What to keep of the call as it is reserved. Its input has passed the command's schema. */
export function accessDetails(command: string, input: unknown): AuditMetadata | undefined {
  if (command === "token.create") {
    return { grant: "token", scopes: knownScopes(["read"]) };
  }
  if (command !== "access.edit" || !Value.Check(Ops, input)) {
    return undefined;
  }
  const changes = input.ops.flatMap(changeOf);
  // Some of the changes would read as all of them.
  return changes.length === input.ops.length ? { grant: "account", changes } : undefined;
}
