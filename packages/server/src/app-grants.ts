// A signed MCP access token is otherwise valid until it expires, even if its refresh token
// and consent were deleted and the person then rejoined. Keep a random version on the account
// across restarts. It changes only when access is revoked. It isn't a credential.
//
// One app's connection ends on its own when the app gives up its refresh token. Its access tokens
// carry nothing that names the connection, so find it from what Better Auth stores.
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

/** What an access token says about the connection it came from. */
export interface AppGrant {
  readonly sub: string;
  /** The app's client ID. */
  readonly azp: string;
  /** When the token was signed, in seconds. */
  readonly iat: number;
  readonly scopes: readonly string[];
}

const OFFLINE = "offline_access";

const RefreshRows = Type.Array(
  Type.Object({ authorizationCodeId: Type.Optional(Type.Union([Type.String(), Type.Null()])) }),
);

/**
 * Whether the connection an access token came from still stands. Better Auth signs each access
 * token alongside a refresh token it stores with the same time, and every refresh token after it
 * keeps the ID of the code the app first traded. The connection stands while one of those is
 * unrevoked: refreshing revokes the old one as it stores the new one, and revoking, or sending a
 * spent one again, leaves none. A token from a second this person connected the app twice in
 * needs both connections to stand. A token without offline access has no connection to revoke.
 */
export async function currentGrant<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  grant: AppGrant,
): Promise<boolean> {
  if (!grant.scopes.includes(OFFLINE)) {
    return true;
  }
  const ofGrant = [
    { field: "userId", value: grant.sub },
    { field: "clientId", value: grant.azp },
  ];
  const issued: unknown = await context.adapter.findMany({
    model: "oauthRefreshToken",
    where: [...ofGrant, { field: "createdAt", value: new Date(grant.iat * 1000) }],
  });
  const codes = new Set(Value.Parse(RefreshRows, issued).map((row) => row.authorizationCodeId));
  if (codes.size === 0) {
    return false;
  }
  for (const code of codes) {
    if (typeof code !== "string") {
      return false;
    }
    const standing = await context.adapter.count({
      model: "oauthRefreshToken",
      where: [
        ...ofGrant,
        { field: "authorizationCodeId", value: code },
        { field: "revoked", operator: "eq", value: null },
      ],
    });
    if (standing === 0) {
      return false;
    }
  }
  return true;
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
