// Personal API tokens (concept/external-mcp.md), kept by Better Auth's api-key plugin. A script or
// an MCP client such as Claude Code sends one as `Authorization: Bearer dipper_…`, to /mcp or the
// web API, and reads Dipper as the token's owner. Dipper keeps only a hash of each token. The token
// commands (packages/core/src/commands/tokens.ts) make, list, and revoke them through TokenStore.
import { accountId, endedOwner, EVERY_ROW, withOwners } from "./account-owners.ts";
import { revokeAppGrants } from "./app-grants.ts";
import { forgetProfile, unlinkGoogle } from "./google-accounts.ts";
import { apiKey } from "@better-auth/api-key";
import {
  accessOf,
  CommandError,
  type TokenDays,
  type TokenInfo,
  type TokenStore,
} from "@dipper/core";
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

/**
 * The unexpired tokens, of one account or of everyone, oldest first, with their listed owners'
 * emails (account-owners.ts).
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
    limit: EVERY_ROW,
  });
  const parsed = rows.map((row) => Value.Parse(Row, row));
  const owned = await withOwners(context, isListed, parsed, (row) => row.referenceId);
  return owned.map(({ row, owner }) => infoOf(row, owner));
}

/**
 * Membership ended or restarted. Close every browser and CLI session and count the deleted API
 * keys. The link to Google goes first, so it can't open a new session, and the name and picture go
 * too: the address may be someone else's when it is next listed.
 */
async function revokeAllOf<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  email: string,
): Promise<number> {
  const found = await context.internalAdapter.findUserByEmail(email);
  if (found === null) {
    return 0;
  }
  await unlinkGoogle(context, found.user.id);
  await context.internalAdapter.deleteUserSessions(found.user.id);
  await revokeAppGrants(context, found.user.id);
  // A CLI sign-in they allowed but the CLI hasn't collected yet would outlive the sessions.
  await context.adapter.deleteMany({
    model: "deviceCode",
    where: [{ field: "userId", value: found.user.id }],
  });
  const ended = await context.adapter.deleteMany({
    model: "apikey",
    where: [{ field: "referenceId", value: found.user.id }],
  });
  await forgetProfile(context, found.user.id);
  return ended;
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
      const userId = await accountId(await auth.$context, owner);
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
      const userId = await accountId(context, owner);
      return userId === undefined ? [] : listTokens(context, isListed, userId);
    },
    revoke: async (id: string, owner?: string) => {
      const context = await auth.$context;
      const userId = owner === undefined ? undefined : await accountId(context, owner);
      if (owner !== undefined && userId === undefined) {
        return undefined;
      }
      const mine = userId === undefined ? [] : [{ field: "referenceId", value: userId }];
      const which = { model: "apikey", where: [{ field: "id", value: id }, ...mine] };
      const row: unknown = await context.adapter.findOne(which);
      if ((await context.adapter.deleteMany(which)) === 0) {
        return undefined;
      }
      const ended = { grant: "token" as const, id, scopes: accessOf(false) };
      return Value.Check(Row, row)
        ? {
            ...ended,
            expires: row.expiresAt.toISOString(),
            ...(await endedOwner(context, row.referenceId)),
          }
        : ended;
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
