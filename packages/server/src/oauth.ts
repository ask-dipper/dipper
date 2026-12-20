// OAuth for /mcp (concept/external-mcp.md), so Claude, ChatGPT, and other MCP clients act as the
// person who signs in. An app names itself with a client file it publishes at an https address
// (CIMD), and nobody can register an app by asking (no DCR). A person signs in at /connect and allows
// the app on the consent page at /connect/allow, and the app then sends a short-lived access
// token, a JWT for /mcp alone, with every request.
import { accountClaims, type AppAccount } from "./app-grants.ts";
import { grantClaim, storedToken } from "./grant-revocation.ts";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import type { McpPerson } from "@dipper/mcp-server";
import { jwt } from "better-auth/plugins/jwt";
import {
  createLocalJWKSet,
  errors,
  jwtVerify,
  type JSONWebKeySet,
  type JWTVerifyGetKey,
} from "jose";
import Type from "typebox";
import { Value } from "typebox/value";

/**
 * Where Better Auth sends someone with an app's request: the page that signs them in, then the page
 * where they allow the app, the first time.
 */
const LOGIN_PAGE = "/connect";
const ALLOW_PAGE = "/connect/allow";

/**
 * The scopes /mcp knows. Every token needs read; write lets the app change what the person can,
 * such as drafting and publishing apps. developer lets a developer's app also reach the developer
 * MCP profile (model, dbt, source, access, routine, theme, and unmasked warehouse commands).
 * offline_access lets an app refresh its token without asking again.
 */
const READ = "read";
const WRITE = "write";
const DEVELOPER = "developer";
const SCOPES = [READ, WRITE, DEVELOPER, "offline_access"];

export interface OAuthOptions {
  /** The web app's public address. */
  readonly baseUrl: string;
  /** Fetches an app's client file. Tests pass one that answers without the network. */
  readonly fetchClientFile?: ClientMetadataResourceFetch | undefined;
}

/** The address /mcp is at, which every access token for it names as its audience. */
export const mcpResource = (baseUrl: string): string => `${baseUrl}/mcp`;

/** Better Auth's plugins for OAuth: JWT signing, the MCP sign-in server, and client files. */
export function oauthPlugins({
  baseUrl,
  fetchClientFile,
}: OAuthOptions): [ReturnType<typeof jwt>, ReturnType<typeof mcp>, ReturnType<typeof cimd>] {
  return [
    // The person's session never becomes a JWT. Only access tokens for /mcp do.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: mcpResource(baseUrl),
      loginPage: LOGIN_PAGE,
      consentPage: ALLOW_PAGE,
      scopes: SCOPES,
      // Only a person signing in gets a token, and nobody adds, changes, or lists apps or resources.
      grantTypes: ["authorization_code", "refresh_token"],
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      customAccessTokenClaims: ({ user }) => (user ? accountClaims(user) : {}),
      storeTokens: { hash: storedToken },
      extensions: [grantClaim],
    }),
    cimd({
      fetchClientMetadataResource: fetchClientFile ?? fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
    }),
  ];
}

/**
 * The WWW-Authenticate challenge for a request to /mcp without a valid token. It points the app to
 * the metadata that names Dipper's sign-in server, so the app starts sign-in.
 */
export function mcpChallenge(baseUrl: string): string {
  const metadata = `${baseUrl}/.well-known/oauth-protected-resource/mcp`;
  return `Bearer resource_metadata="${metadata}", scope="${SCOPES.join(" ")}"`;
}

const JWKS_TTL_MS = 5 * 60_000;
const UNKNOWN_KID_COOLDOWN_MS = 30_000;

interface SigningKeys {
  readonly resolve: JWTVerifyGetKey;
  readonly ids: ReadonlySet<string | undefined>;
  readonly expiresAt: number;
}

/** Keep jose's local resolver so it can reuse imported keys, not just the raw JWKS. */
function keyResolver(keys: () => Promise<JSONWebKeySet>): JWTVerifyGetKey {
  let cached: SigningKeys | undefined;
  let pending: Promise<SigningKeys> | undefined;
  let refreshAfter = 0;

  const load = async () => {
    pending ??= Promise.resolve()
      .then(keys)
      .then((jwks) => {
        const now = Date.now();
        cached = {
          resolve: createLocalJWKSet(jwks),
          ids: new Set(jwks.keys.map((key) => key.kid)),
          expiresAt: now + JWKS_TTL_MS,
        };
        refreshAfter = now + UNKNOWN_KID_COOLDOWN_MS;
        return cached;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };

  const afterMiss = async (previous: SigningKeys) => {
    if (cached !== previous) {
      return cached;
    }
    if (pending !== undefined) {
      return pending;
    }
    const now = Date.now();
    if (now >= refreshAfter) {
      // Count failed early refreshes too, so arbitrary kid values can't flood the database.
      refreshAfter = now + UNKNOWN_KID_COOLDOWN_MS;
      return load();
    }
    return undefined;
  };

  return async (header, input) => {
    const current = cached === undefined || Date.now() >= cached.expiresAt ? await load() : cached;
    try {
      return await current.resolve(header, input);
    } catch (error) {
      if (
        !(error instanceof errors.JWKSNoMatchingKey) ||
        typeof header.kid !== "string" ||
        current.ids.has(header.kid)
      ) {
        throw error;
      }
      const next = await afterMiss(current);
      if (next === undefined) {
        throw error;
      }
      return next.resolve(header, input);
    }
  };
}

/** The claims Dipper needs from an access token. */
const Identity = Type.String({ pattern: "\\S" });
const Claims = Type.Object({
  email: Identity,
  azp: Identity,
  sub: Identity,
  scope: Type.String(),
  // The app's connection, which tokens signed before Dipper named connections lack.
  grant: Type.Optional(Identity),
  accessVersion: Type.Optional(Identity),
  // Dipper cannot verify a proof of possession. Never accept a token bound to one.
  cnf: Type.Optional(Type.Never()),
});

function personFromScopes(email: string, scopes: readonly string[]): McpPerson {
  const hasWrite = scopes.includes(WRITE);
  return {
    email,
    scope: hasWrite ? "write" : "read",
    via: "app",
    ...(hasWrite && scopes.includes(DEVELOPER) ? { profile: "developer" } : {}),
  };
}

/**
 * Reads the email, and whether it may write, from a request's access token for /mcp. The token must carry Dipper's signature,
 * say it is an access token, name /mcp as its audience and an app as its holder, be unexpired, and
 * grant `read`. Check the signed account, its current access version, and the app's connection
 * before using it.
 * `keys` reads the signing keys, and only for a token that parses.
 */
export function tokenReader(
  baseUrl: string,
  keys: () => Promise<JSONWebKeySet>,
  isCurrent: (token: AppAccount & { readonly grant?: string }) => Promise<boolean>,
): (authorization: string | undefined) => Promise<McpPerson | undefined> {
  const options = {
    issuer: `${baseUrl}/api/auth`,
    audience: mcpResource(baseUrl),
    // JOSE checks the timestamp only when the token carries one.
    requiredClaims: ["exp", "azp"],
    typ: "at+jwt",
  };
  const keyFor = keyResolver(keys);
  return async (authorization) => {
    const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
    if (token === undefined) {
      return undefined;
    }
    let payload;
    try {
      ({ payload } = await jwtVerify(token, keyFor, options));
    } catch (error) {
      if (error instanceof errors.JOSEError) {
        return undefined;
      }
      throw error;
    }
    if (!Value.Check(Claims, payload)) {
      return undefined;
    }
    const scopes = payload.scope.split(" ");
    if (!scopes.includes(READ) || !(await isCurrent(payload))) {
      return undefined;
    }
    return personFromScopes(payload.email, scopes);
  };
}
