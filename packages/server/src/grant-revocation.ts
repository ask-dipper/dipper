// One connection of an app ends when the app gives up its refresh token (RFC 7009), while the
// person stays signed in and their other connections stand. Better Auth then refuses that refresh
// token, but a signed access token would stay valid until it expires. So each access token names
// its connection, and a revoked connection is kept on a list that /mcp and refreshing both check.
//
// A connection is named by the stored form of the code the app first traded, which Better Auth
// keeps on every refresh token that follows from it.
import { createHash } from "node:crypto";
import type { OAuthProviderExtension } from "@better-auth/oauth-provider";
import type { AuthContext, BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { stripAccessTokenAuthorizationScheme } from "better-auth/oauth2";
import Type from "typebox";
import { Value } from "typebox/value";

const REVOKED = "oauthRevokedGrant";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than a refresh token lasts (30 days), after which nothing of a connection is valid. */
const KEEP_MS = 31 * DAY_MS;

/**
 * How Better Auth stores codes and refresh tokens: its own default, set here so that finding a
 * connection from a token doesn't depend on what the library does unasked.
 */
export const storedToken = (token: string): string =>
  createHash("sha256").update(token).digest("base64url");

type Adapter = Pick<AuthContext["adapter"], "findOne" | "count" | "create" | "deleteMany">;

const RefreshRow = Type.Object({
  authorizationCodeId: Type.String({ minLength: 1 }),
  clientId: Type.String(),
  revoked: Type.Optional(Type.Unknown()),
  expiresAt: Type.Optional(Type.Unknown()),
  rotationReplayExpiresAt: Type.Optional(Type.Unknown()),
});

interface Held {
  /** The connection the refresh token belongs to. */
  readonly grant: string;
  /** The app the connection is with. */
  readonly clientId: string;
  /** Whether the token was already traded for a new one, or revoked. */
  readonly used: boolean;
  /** Whether the token is past its 30 days, when Better Auth refuses it and does no more. */
  readonly expired: boolean;
  /** Whether Better Auth still answers a retry of that trade, for half a minute after it. */
  readonly retrying: boolean;
}

/** What Better Auth still has of a refresh token. */
async function refreshTokenHeld(adapter: Adapter, token: string): Promise<Held | undefined> {
  const row: unknown = await adapter.findOne({
    model: "oauthRefreshToken",
    where: [{ field: "token", value: storedToken(token) }],
  });
  if (!Value.Check(RefreshRow, row)) {
    return undefined;
  }
  const now = Date.now();
  const retryUntil = row.rotationReplayExpiresAt;
  return {
    grant: row.authorizationCodeId,
    clientId: row.clientId,
    used: row.revoked !== null && row.revoked !== undefined,
    expired: row.expiresAt instanceof Date && row.expiresAt.getTime() < now,
    retrying: retryUntil instanceof Date && retryUntil.getTime() >= now,
  };
}

async function isRevoked(adapter: Adapter, grant: string): Promise<boolean> {
  const count = await adapter.count({ model: REVOKED, where: [{ field: "grant", value: grant }] });
  return count > 0;
}

async function revoke(adapter: Adapter, grant: string): Promise<void> {
  const now = Date.now();
  await adapter.deleteMany({
    model: REVOKED,
    where: [{ field: "revokedAt", operator: "lt", value: new Date(now - KEEP_MS) }],
  });
  if (await isRevoked(adapter, grant)) {
    return;
  }
  try {
    await adapter.create({ model: REVOKED, data: { grant, revokedAt: new Date(now) } });
  } catch (error) {
    // Another request listed it between the check and the write.
    if (!(await isRevoked(adapter, grant))) {
      throw error;
    }
  }
}

const Revocation = Type.Object({
  token: Type.String({ minLength: 1 }),
  token_type_hint: Type.Optional(Type.String()),
  client_id: Type.Optional(Type.String()),
});
const Refresh = Type.Object({
  grant_type: Type.Literal("refresh_token"),
  refresh_token: Type.String(),
});
const TokenRequest = Type.Union([
  Type.Object({ grant_type: Type.Literal("authorization_code"), code: Type.String() }),
  Refresh,
]);

const refused = (): APIError =>
  new APIError("BAD_REQUEST", {
    error: "invalid_grant",
    error_description: "invalid refresh token",
  });

/**
 * An app gives up a refresh token. Whoever holds the token holds the connection, so list the
 * connection before Better Auth revokes the token: a refresh that is under way then can't leave
 * a working token behind. Returns whether the token was used before, when Better Auth would end
 * every connection the person has with the app, not this one alone.
 */
async function giveUp(adapter: Adapter, body: unknown): Promise<boolean> {
  if (!Value.Check(Revocation, body) || body.token_type_hint === "access_token") {
    return false;
  }
  const held = await refreshTokenHeld(adapter, stripAccessTokenAuthorizationScheme(body.token));
  // Better Auth revokes nothing for another app, or for one that doesn't name itself here.
  if (held === undefined || (body.client_id !== undefined && body.client_id !== held.clientId)) {
    return false;
  }
  await revoke(adapter, held.grant);
  return held.used;
}

/**
 * An app trades a refresh token for new tokens. Refuses a revoked connection, before Better Auth
 * can answer a retry with the tokens it gave out last. A used token, past its retry and not yet
 * expired, is taken for stolen: end its connection, and leave the person's other connections with the app standing,
 * which Better Auth would end too.
 */
async function checkRefresh(adapter: Adapter, body: unknown): Promise<void> {
  if (!Value.Check(Refresh, body)) {
    return;
  }
  const held = await refreshTokenHeld(adapter, body.refresh_token);
  if (held === undefined) {
    return;
  }
  if (await isRevoked(adapter, held.grant)) {
    throw refused();
  }
  if (held.used && !held.retrying && !held.expired) {
    await revoke(adapter, held.grant);
    throw refused();
  }
}

/** Keeps the list of revoked connections, ahead of Better Auth's revocation and token routes. */
export function grantRevocation(): BetterAuthPlugin {
  return {
    id: "dipper-grant-revocation",
    schema: {
      [REVOKED]: {
        fields: {
          grant: { type: "string", required: true, unique: true },
          revokedAt: { type: "date", required: true },
        },
      },
    },
    hooks: {
      before: [
        {
          matcher: (context) => context.path === "/oauth2/revoke",
          handler: createAuthMiddleware(async (context) => {
            const usedBefore = await giveUp(context.context.adapter, context.body);
            // Revoking twice succeeds, as RFC 7009 has it.
            return usedBefore ? context.json({}) : undefined;
          }),
        },
        {
          matcher: (context) => context.path === "/oauth2/token",
          handler: createAuthMiddleware(async (context) => {
            await checkRefresh(context.context.adapter, context.body);
          }),
        },
      ],
    },
  };
}

/**
 * Names the connection in each access token, as the `grant` claim, and refuses to refresh a
 * revoked one. The first token names the code the app trades, and a refreshed one the connection
 * of the refresh token it came from.
 */
export const grantClaim: OAuthProviderExtension = {
  claims: {
    accessToken: async ({ ctx }) => {
      const body: unknown = ctx.body;
      if (!Value.Check(TokenRequest, body)) {
        return {};
      }
      if (body.grant_type === "authorization_code") {
        return { grant: storedToken(body.code) };
      }
      const { adapter } = ctx.context;
      const held = await refreshTokenHeld(adapter, body.refresh_token);
      if (held === undefined) {
        return {};
      }
      const { grant } = held;
      // Again, for a connection revoked since the route's check.
      if (await isRevoked(adapter, grant)) {
        throw refused();
      }
      return { grant };
    },
  },
};

/**
 * Whether the connection an access token names still stands. A token signed before Dipper named
 * connections has no claim, and lasts until it expires, within the hour.
 */
export async function currentGrant<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  grant: string | undefined,
): Promise<boolean> {
  return grant === undefined || !(await isRevoked(context.adapter, grant));
}
