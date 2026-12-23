// Personal API tokens (concept/external-mcp.md), kept by Better Auth's api-key plugin. A script or
// an MCP client such as Claude Code sends one as `Authorization: Bearer dipper_…`, to /mcp or the
// web API, and reads Dipper as the token's owner. Dipper keeps only a hash of each token. The token
// commands (packages/core/src/commands/tokens.ts) make, list, and revoke them through TokenStore.
import { revokeAppGrants } from "./app-grants.ts";
import { apiKey } from "@better-auth/api-key";
import { CommandError } from "@dipper/core";
import type { TokenDays, TokenInfo, TokenStore } from "@dipper/core";
import type { AuthContext, BetterAuthOptions } from "better-auth";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

const PREFIX = "dipper_";
const DAY_SECONDS = 24 * 60 * 60;

/** Better Auth's plugin for tokens, which last 7 to 90 days and have no limit on their use. */
export function apiTokenPlugin(): ReturnType<typeof apiKey> {
  return apiKey({
    defaultPrefix: PREFIX,
    // Each token counts its uses in the database, and by default allows 10 a day.
    rateLimit: { enabled: false },
    keyExpiration: { minExpiresIn: 7, maxExpiresIn: 90 },
    // The prefix and 4 more characters, which tell a person's tokens apart in a list.
    startingCharactersConfig: { charactersLength: PREFIX.length + 4 },
  });
}

/**
 * The plugin's own routes, which the server turns off. They would let a person make a token that
 * outlasts 90 days, or change or delete one, around the token commands' rules.
 */
export const API_TOKEN_ROUTES = [
  "/api-key/create",
  "/api-key/update",
  "/api-key/delete",
  "/api-key/list",
  "/api-key/get",
];

type Endpoints = ReturnType<typeof apiKey>["endpoints"];

/** The parts of a started Better Auth that tokens use. */
export interface TokenAuth<Options extends BetterAuthOptions> {
  readonly api: Pick<Endpoints, "createApiKey" | "verifyApiKey">;
  readonly $context: Promise<AuthContext<Options>>;
}

/** A date from the database, which Better Auth returns as a Date. */
const When = Type.Refine(Type.Unsafe<Date>({}), (value) => value instanceof Date);

/** A token's row in the database, without the hash. */
const Row = Type.Object({
  id: Type.String(),
  name: Type.String(),
  start: Type.String(),
  referenceId: Type.String(),
  createdAt: When,
  expiresAt: When,
  lastRequest: Type.Union([When, Type.Null()]),
});
type Row = Static<typeof Row>;

const User = Type.Object({ id: Type.String(), email: Type.String() });

function infoOf(row: Row, owner: string): TokenInfo {
  return {
    id: row.id,
    name: row.name,
    start: row.start,
    owner,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastRequest?.toISOString() ?? null,
  };
}

/** The id of the account with this email, if they have ever signed in. */
async function userIdOf<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  email: string,
): Promise<string | undefined> {
  return (await context.internalAdapter.findUserByEmail(email))?.user.id;
}

/**
 * The unexpired tokens, of one account or of everyone, oldest first, with their owners' emails.
 * A token whose owner access.yaml no longer lists is left out: it can't be used, and goes the
 * first time someone tries.
 */
async function listTokens<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  isListed: (email: string) => Promise<boolean>,
  userId?: string,
): Promise<TokenInfo[]> {
  const rows: unknown[] = await context.adapter.findMany({
    model: "apikey",
    where: [
      { field: "expiresAt", operator: "gt", value: new Date() },
      ...(userId === undefined ? [] : [{ field: "referenceId", value: userId }]),
    ],
    sortBy: { field: "createdAt", direction: "asc" },
  });
  if (rows.length === 0) {
    return [];
  }
  const parsed = rows.map((row) => Value.Parse(Row, row));
  const ownerIds = [...new Set(parsed.map((row) => row.referenceId))];
  const users: unknown[] = await context.adapter.findMany({
    model: "user",
    where: [{ field: "id", operator: "in", value: ownerIds }],
  });
  const emails = new Map(users.map((user) => Value.Parse(User, user)).map((u) => [u.id, u.email]));
  const listed = new Set<string>();
  for (const email of new Set(emails.values())) {
    if (await isListed(email)) {
      listed.add(email);
    }
  }
  return parsed.flatMap((row) => {
    const owner = emails.get(row.referenceId);
    return owner !== undefined && listed.has(owner) ? [infoOf(row, owner)] : [];
  });
}

/** Membership ended or restarted. Close every browser and CLI session and count the deleted API keys. */
async function revokeAllOf<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  email: string,
): Promise<number> {
  const found = await context.internalAdapter.findUserByEmail(email);
  if (found === null) {
    return 0;
  }
  await context.internalAdapter.deleteUserSessions(found.user.id);
  await revokeAppGrants(context, found.user.id);
  // A CLI sign-in they allowed but the CLI hasn't collected yet would outlive the sessions.
  await context.adapter.deleteMany({
    model: "deviceCode",
    where: [{ field: "userId", value: found.user.id }],
  });
  return context.adapter.deleteMany({
    model: "apikey",
    where: [{ field: "referenceId", value: found.user.id }],
  });
}

/**
 * Tokens in Better Auth's database, as the token commands use them. `isListed` says whether
 * access.yaml lists an owner, so a list leaves out tokens nobody can use.
 */
export function tokenStore<Options extends BetterAuthOptions>(
  auth: TokenAuth<Options>,
  isListed: (email: string) => Promise<boolean>,
): TokenStore {
  return {
    create: async (owner: string, name: string, days: TokenDays) => {
      const userId = await userIdOf(await auth.$context, owner);
      if (userId === undefined) {
        // An operator's CLI can name someone who never has.
        throw new CommandError(
          "not_found",
          `${owner} has never signed in to this Dipper, so it can't keep a token for them yet. Sign in once, then try again.`,
        );
      }
      const made = await auth.api.createApiKey({
        body: { userId, name, expiresIn: days * DAY_SECONDS },
      });
      const row = Value.Parse(Row, { ...made, lastRequest: null });
      return { ...infoOf(row, owner), token: made.key };
    },
    list: async (owner?: string) => {
      const context = await auth.$context;
      if (owner === undefined) {
        return listTokens(context, isListed);
      }
      const userId = await userIdOf(context, owner);
      return userId === undefined ? [] : listTokens(context, isListed, userId);
    },
    revoke: async (id: string, owner?: string) => {
      const context = await auth.$context;
      const userId = owner === undefined ? undefined : await userIdOf(context, owner);
      if (owner !== undefined && userId === undefined) {
        return false;
      }
      const mine = userId === undefined ? [] : [{ field: "referenceId", value: userId }];
      const deleted = await context.adapter.deleteMany({
        model: "apikey",
        where: [{ field: "id", value: id }, ...mine],
      });
      return deleted > 0;
    },
    revokeAll: async (owner: string) => revokeAllOf(await auth.$context, owner),
  };
}

/**
 * Reads the owner's email from a request's personal token: one Dipper made, unexpired and not
 * revoked. Using it records when it was last used.
 */
export function apiTokenReader<Options extends BetterAuthOptions>(
  auth: TokenAuth<Options>,
): (authorization: string | undefined) => Promise<string | undefined> {
  return async (authorization) => {
    const key = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
    if (key?.startsWith(PREFIX) !== true) {
      return undefined;
    }
    const verified = await auth.api.verifyApiKey({ body: { key } });
    if (!verified.valid || verified.key === null) {
      return undefined;
    }
    const owner = await (
      await auth.$context
    ).internalAdapter.findUserById(verified.key.referenceId);
    return owner?.email;
  };
}
