// Membership and connector access end independently. Check both on every MCP request:
// the account version changes on removal, while each offline grant can be revoked separately.
import { randomUUID } from "node:crypto";
import { getOAuthProviderApi, type OAuthClaimExtensionInput } from "@better-auth/oauth-provider";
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

const Code = Type.Object({ code: Type.String() });
const Refresh = Type.Object({ refresh_token: Type.String() });
const Grant = Type.Object({ authorizationCodeId: Type.String({ minLength: 1 }) });

/**
 * Better Auth keeps the same authorizationCodeId across refresh rotations. It's the
 * provider's lookup key for the spent code, never the code or a refresh credential.
 * Bind the JWT to that one grant, not merely to the user or even the client.
 */
export async function grantClaims({
  ctx,
  opts,
  grantType,
  scopes,
}: OAuthClaimExtensionInput): Promise<{ grantId?: string }> {
  const provider = getOAuthProviderApi(ctx, opts);
  const body: unknown = ctx.body;
  if (grantType === "refresh_token") {
    const { refresh_token: token } = Value.Parse(Refresh, body);
    const row = await ctx.context.adapter.findOne({
      model: "oauthRefreshToken",
      where: [{ field: "token", value: await provider.hashToken(token, "refresh_token") }],
      select: ["authorizationCodeId"],
    });
    return { grantId: Value.Parse(Grant, row).authorizationCodeId };
  }
  if (grantType === "authorization_code" && scopes.includes("offline_access")) {
    const { code } = Value.Parse(Code, body);
    return { grantId: await provider.hashToken(code, "authorization_code") };
  }
  return {};
}

export interface AppAccount {
  readonly sub: string;
  readonly azp: string;
  readonly grantId?: string | undefined;
  readonly scope: string;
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
  if (account.email !== claims.email || account.accessVersion !== claims.accessVersion) {
    return false;
  }
  if (claims.grantId === undefined) {
    // Older offline JWTs have no binding. Their clients can refresh to obtain one.
    return !claims.scope.split(" ").includes("offline_access");
  }
  const live = await context.adapter.findOne({
    model: "oauthRefreshToken",
    where: [
      { field: "authorizationCodeId", value: claims.grantId },
      { field: "userId", value: claims.sub },
      { field: "clientId", value: claims.azp },
      { field: "revoked", value: null },
      { field: "expiresAt", operator: "gt", value: new Date() },
    ],
    select: ["id"],
  });
  return live !== null;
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
