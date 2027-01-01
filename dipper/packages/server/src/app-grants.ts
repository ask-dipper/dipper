// Membership and connector access end independently. Check both on every MCP request:
// the account version changes on removal, while each offline grant can be revoked separately.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { getOAuthProviderApi, type OAuthClaimExtensionInput } from "@better-auth/oauth-provider";
import { knownScopes } from "@dipper/core";
import type { AuthContext, BetterAuthOptions } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import type { GrantAudit } from "./grant-audit.ts";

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

const Withdrawn = Type.Object({
  authorizationCodeId: Type.String(),
  userId: Type.String(),
  clientId: Type.String(),
  scopes: Type.Array(Type.String()),
});

const Withdrawal = Type.Object({ token: Type.String() });

/** The app gave up its own access, so only its token says whose it was. */
async function withdrawn(context: AuthContext, row: unknown) {
  const { authorizationCodeId, userId, clientId, scopes } = Value.Parse(Withdrawn, row);
  const user = await context.internalAdapter.findUserById(userId);
  if (user === null) {
    throw new Error("The account behind a withdrawn grant is gone.");
  }
  const consent = await consentOf(context, userId, clientId);
  return {
    person: user.email,
    surface: "mcp" as const,
    key: `app:${authorizationCodeId}`,
    details: {
      grant: "app" as const,
      ...(consent === undefined ? {} : { id: consent.id }),
      scopes: knownScopes(scopes),
    },
  };
}

/**
 * Only after Better Auth has revoked a refresh token, forget that grant's spent rows.
 * Otherwise a retry of the revoke or a failed refresh looks like replay to the provider,
 * which invalidates every grant for the same user and client. A normal rotation also sets
 * revoked, but sets rotatedAt too: never discard replay protection for an active grant.
 */
export const forgetWithdrawnGrant = (audit: GrantAudit): ReturnType<typeof createAuthMiddleware> =>
  createAuthMiddleware(async (ctx) => {
    const body: unknown = ctx.body;
    if (ctx.path !== "/oauth2/revoke" || !Value.Check(Withdrawal, body)) {
      return;
    }
    const provider = ctx.context.getPlugin("oauth-provider");
    if (!provider) {
      return;
    }
    const api = getOAuthProviderApi(ctx, provider.options);
    const adapter = ctx.context.adapter;
    const row: unknown = await adapter.findOne({
      model: "oauthRefreshToken",
      where: [
        { field: "token", value: await api.hashToken(body.token, "refresh_token") },
        { field: "revoked", operator: "ne", value: null },
        { field: "rotatedAt", value: null },
      ],
    });
    if (Value.Check(Grant, row)) {
      await adapter.deleteMany({
        model: "oauthRefreshToken",
        where: [
          { field: "authorizationCodeId", value: row.authorizationCodeId },
          { field: "revoked", operator: "ne", value: null },
        ],
      });
      await audit.ended("connected_app.withdraw", async () => withdrawn(ctx.context, row));
    }
  });

export interface AppAccount {
  readonly sub: string;
  readonly azp: string;
  readonly grantId?: string | undefined;
  readonly scope: string;
  readonly email: string;
  readonly accessVersion?: string | undefined;
  /** When the token was signed, in seconds. */
  readonly iat?: number | undefined;
}

/** A date from the database, which Better Auth returns as a Date. */
export const When = Type.Refine(Type.Unsafe<Date>({}), (value) => value instanceof Date);
const Consent = Type.Object({
  id: Type.String(),
  createdAt: When,
  updatedAt: When,
  scopes: Type.Array(Type.String()),
});

/** The person's approval of the app, if they gave one. */
export async function consentOf<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  userId: string,
  clientId: string,
): Promise<Static<typeof Consent> | undefined> {
  const consent: unknown = await context.adapter.findOne({
    model: "oauthConsent",
    where: [
      { field: "userId", value: userId },
      { field: "clientId", value: clientId },
    ],
  });
  return Value.Check(Consent, consent) ? consent : undefined;
}

/**
 * Whether the person still allows the app, and did when the token was signed. Disconnecting an app
 * deletes its consent, which stops its live tokens, even one without offline access, whose only
 * binding is the app. Allowing it again makes a new consent, which revives none of them.
 */
async function stillAllowed<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  { sub, azp, iat }: AppAccount,
): Promise<boolean> {
  const consent = await consentOf(context, sub, azp);
  return (
    consent !== undefined &&
    iat !== undefined &&
    iat >= Math.floor(consent.createdAt.getTime() / 1000)
  );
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
  if (!(await stillAllowed(context, claims))) {
    return false;
  }
  if (claims.grantId === undefined) {
    // Older offline JWTs have no binding. Their clients can refresh to obtain one.
    return !claims.scope.split(" ").includes("offline_access");
  }
  const grantId = claims.grantId;
  const findLive = async () =>
    context.adapter.findOne({
      model: "oauthRefreshToken",
      where: [
        { field: "authorizationCodeId", value: grantId },
        { field: "userId", value: claims.sub },
        { field: "clientId", value: claims.azp },
        { field: "revoked", value: null },
        { field: "expiresAt", operator: "gt", value: new Date() },
      ],
      select: ["id"],
    });
  if ((await findLive()) !== null) {
    return true;
  }
  // Rotation retires the old row just before inserting its successor. Retry a miss
  // once, but never treat a recently revoked row itself as proof of access.
  await delay(25);
  return (await findLive()) !== null;
}

/**
 * Ends one app's access as one person: every grant it holds, its live tokens, and the approval.
 * The tokens go again after the approval does, in case the app renewed one in between.
 */
export async function revokeAppConnection<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  consent: { readonly userId: string; readonly clientId: string },
): Promise<void> {
  const where = [
    { field: "userId", value: consent.userId },
    { field: "clientId", value: consent.clientId },
  ];
  const deleteTokens = async () => {
    for (const model of ["oauthAccessToken", "oauthRefreshToken"]) {
      await context.adapter.deleteMany({ model, where });
    }
  };
  await deleteTokens();
  await context.adapter.deleteMany({ model: "oauthConsent", where });
  await deleteTokens();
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
