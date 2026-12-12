// A signed MCP access token is otherwise valid until it expires, even if its refresh token
// and consent were deleted and the person then rejoined. Keep a random version on the account
// across restarts. It changes only when access is revoked. It isn't a credential.
import { randomUUID } from "node:crypto";
import type { AuthContext, BetterAuthOptions } from "better-auth";
import Type from "typebox";
import { Value } from "typebox/value";

const Account = Type.Object({
  email: Type.String(),
  accessVersion: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

/** Before the first revocation the column is null, so previously issued tokens keep working. */
export function accountClaims(user: unknown): { email: string; accessVersion: string | undefined } {
  const { email, accessVersion } = Value.Parse(Account, user);
  return { email, accessVersion: accessVersion ?? undefined };
}

export interface AppAccount {
  readonly sub: string;
  readonly email: string;
  readonly accessVersion?: string | undefined;
}

export async function currentAccount<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  claims: AppAccount,
): Promise<boolean> {
  const user: unknown = await context.adapter.findOne({
    model: "user",
    where: [{ field: "id", value: claims.sub }],
    select: ["email", "accessVersion"],
  });
  if (user === null) {
    return false;
  }
  const account = accountClaims(user);
  return account.email === claims.email && account.accessVersion === claims.accessVersion;
}

/** Remove offline access and consent too. A new grant must start with a fresh approval. */
export async function revokeAppGrants<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
): Promise<void> {
  for (const model of ["oauthAccessToken", "oauthRefreshToken", "oauthConsent"]) {
    await context.adapter.deleteMany({ model, where: [{ field: "userId", value: userId }] });
  }
  await context.adapter.update({
    model: "user",
    where: [{ field: "id", value: userId }],
    update: { accessVersion: randomUUID() },
  });
}
