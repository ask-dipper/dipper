// Whose account each row in sign-in's database belongs to: the emails of the people access.yaml
// still lists. A row of anyone else's is left out of every list, since it can't be used and goes
// the first time someone tries.
import type { AuthContext, BetterAuthOptions } from "better-auth";
import Type from "typebox";
import { Value } from "typebox/value";
import { reportError } from "./telemetry/log.ts";

const User = Type.Object({ id: Type.String(), email: Type.String() });

/** Better Auth returns 100 rows unless told otherwise, which would cut a list short silently. */
export const EVERY_ROW = 10_000;

/** The id of the account with this email. Only someone who has signed in has one. */
export async function accountId<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  email: string,
): Promise<string | undefined> {
  return (await context.internalAdapter.findUserByEmail(email))?.user.id;
}

/** The email behind access that just ended, for its audit record. A failure undoes nothing. */
export async function endedOwner<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  id: string,
): Promise<{ readonly person?: string }> {
  try {
    const user = await context.internalAdapter.findUserById(id);
    return user === null ? {} : { person: user.email };
  } catch (error) {
    reportError("audit_person_unread", error);
    return {};
  }
}

/** The listed owners' emails by account id. */
async function listedOwners<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  isListed: (email: string) => Promise<boolean>,
  accountIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(accountIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const users: unknown[] = await context.adapter.findMany({
    model: "user",
    where: [{ field: "id", operator: "in", value: ids }],
    limit: EVERY_ROW,
  });
  const owners = new Map<string, string>();
  for (const { id, email } of users.map((user) => Value.Parse(User, user))) {
    if (await isListed(email)) {
      owners.set(id, email);
    }
  }
  return owners;
}

/** Each row with its owner's email, in order, without the rows of people no longer listed. */
export async function withOwners<Options extends BetterAuthOptions, Row>(
  context: AuthContext<Options>,
  isListed: (email: string) => Promise<boolean>,
  rows: readonly Row[],
  accountOf: (row: Row) => string,
): Promise<{ readonly row: Row; readonly owner: string }[]> {
  const owners = await listedOwners(context, isListed, rows.map(accountOf));
  return rows.flatMap((row) => {
    const owner = owners.get(accountOf(row));
    return owner === undefined ? [] : [{ row, owner }];
  });
}
