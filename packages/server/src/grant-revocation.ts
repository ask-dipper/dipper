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
  revoked: Type.Optional(Type.Unknown()),
  rotationReplayExpiresAt: Type.Optional(Type.Unknown()),
});

interface Held {
  /** The connection the refresh token belongs to. */
  readonly grant: string;
  /**
   * Whether the token was already traded or revoked, and the half minute in which Better Auth
   * answers a retry of that trade is over. Better Auth then takes it for stolen.
   */
  readonly spent: boolean;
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
  const retryUntil = row.rotationReplayExpiresAt;
  const retrying = retryUntil instanceof Date && retryUntil.getTime() >= Date.now();
  const spent = row.revoked !== null && row.revoked !== undefined && !retrying;
  return { grant: row.authorizationCodeId, spent };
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
  if (!(await isRevoked(adapter, grant))) {
    await adapter.create({ model: REVOKED, data: { grant, revokedAt: new Date(now) } });
  }
}

const Revocation = Type.Object({ token: Type.String({ minLength: 1 }) });
const Refresh = Type.Object({
  grant_type: Type.Literal("refresh_token"),
  refresh_token: Type.String(),
});
const TokenRequest = Type.Union([
  Type.Object({ grant_type: Type.Literal("authorization_code"), code: Type.String() }),
  Refresh,
]);

/** The refresh token a request to this route hands over, to give up or, if spent, to misuse. */
function refreshTokenSent(path: string | undefined, body: unknown): [string, "any" | "spent"] | [] {
  if (path === "/oauth2/revoke" && Value.Check(Revocation, body)) {
    return [body.token, "any"];
  }
  if (path === "/oauth2/token" && Value.Check(Refresh, body)) {
    return [body.refresh_token, "spent"];
  }
  return [];
}

/**
 * Keeps the list of revoked connections. Whoever sends a refresh token to the revocation route
 * holds the connection, so list it before Better Auth answers: a refresh that is under way then
 * can't leave a working token behind. A spent refresh token sent for a new one ends its
 * connection too, as Better Auth already ends the refresh tokens.
 */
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
          matcher: (context) => refreshTokenSent(context.path, context.body).length > 0,
          handler: createAuthMiddleware(async (context) => {
            const [token, when] = refreshTokenSent(context.path, context.body);
            if (token === undefined) {
              return;
            }
            const { adapter } = context.context;
            const held = await refreshTokenHeld(adapter, token);
            if (held !== undefined && (when === "any" || held.spent)) {
              await revoke(adapter, held.grant);
            }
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
      if (await isRevoked(adapter, grant)) {
        throw new APIError("BAD_REQUEST", {
          error: "invalid_grant",
          error_description: "invalid refresh token",
        });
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
