// People's accounts, as the account commands read and change them (packages/core/src/commands/
// people.ts, connections.ts, and sessions.ts): names, connected apps, and sign-ins, from Better
// Auth's database. No session, access, or refresh token ever leaves here.
import {
  accessOf,
  knownScopes,
  type AccountProfile,
  type AccountStore,
  type ConnectionInfo,
  type StoredSession,
} from "@dipper/core";
import type { AuthContext, BetterAuthOptions } from "better-auth";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { accountId, endedOwner, EVERY_ROW, withOwners } from "./account-owners.ts";
import { revokeAppConnection } from "./app-grants.ts";
import { browserNamed } from "./device-name.ts";

/** A date from the database, which Better Auth returns as a Date. */
const When = Type.Refine(Type.Unsafe<Date>({}), (value) => value instanceof Date);

const SessionRow = Type.Object({
  id: Type.String(),
  userId: Type.String(),
  createdAt: When,
  updatedAt: When,
  expiresAt: When,
  userAgent: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  cliScope: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  cliMachine: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

/** Where a sign-in is: a CLI on the computer it named (device-sign-in.ts), or a browser. */
function deviceOf({
  userAgent,
  cliScope,
  cliMachine,
}: Pick<Static<typeof SessionRow>, "userAgent" | "cliScope" | "cliMachine">): Pick<
  StoredSession,
  "kind" | "device" | "write"
> {
  if (typeof cliScope !== "string") {
    return { kind: "browser", device: browserNamed(userAgent), write: true };
  }
  const device = typeof cliMachine === "string" ? `Dipper CLI on ${cliMachine}` : "Dipper CLI";
  return { kind: "cli", device, write: cliScope === "write" };
}

const ConsentRow = Type.Object({
  id: Type.String(),
  userId: Type.String(),
  clientId: Type.String(),
  scopes: Type.Array(Type.String()),
  createdAt: When,
});
type ConsentRow = Static<typeof ConsentRow>;

const ClientRow = Type.Object({
  clientId: Type.String(),
  name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const RenewedRow = Type.Object({ createdAt: When });
const TokenRow = Type.Object({ token: Type.String() });

export interface AccountAuth<Options extends BetterAuthOptions> {
  readonly $context: Promise<AuthContext<Options>>;
}

/** An account's own name and picture, without an empty name or a missing picture. */
function profileOfUser(user: {
  readonly name: string;
  readonly image?: string | null | undefined;
}): AccountProfile {
  const { name, image } = user;
  return {
    ...(name.trim() === "" ? {} : { name }),
    ...(image === undefined || image === null || image === "" ? {} : { image }),
  };
}

/** What narrows a read to one owner's rows: nothing for everyone, and no rows for no account. */
async function ownRows<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  owner: string | undefined,
): Promise<{ field: string; value: string }[] | undefined> {
  if (owner === undefined) {
    return [];
  }
  const id = await accountId(context, owner);
  return id === undefined ? undefined : [{ field: "userId", value: id }];
}

async function listSessions<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  isListed: (email: string) => Promise<boolean>,
  owner: string | undefined,
): Promise<StoredSession[]> {
  const own = await ownRows(context, owner);
  if (own === undefined) {
    return [];
  }
  const found: unknown[] = await context.adapter.findMany({
    model: "session",
    where: [{ field: "expiresAt", operator: "gt", value: new Date() }, ...own],
    sortBy: { field: "updatedAt", direction: "desc" },
    limit: EVERY_ROW,
  });
  const rows = found.map((row) => Value.Parse(SessionRow, row));
  const owned = await withOwners(context, isListed, rows, (row) => row.userId);
  return owned.map(({ row, owner: email }) => ({
    id: row.id,
    ...deviceOf(row),
    owner: email,
    signedInAt: row.createdAt.toISOString(),
    lastUsedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

/** The names apps give themselves, by client ID. */
async function clientNames<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  clientIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (clientIds.length === 0) {
    return new Map();
  }
  const found: unknown[] = await context.adapter.findMany({
    model: "oauthClient",
    where: [{ field: "clientId", operator: "in", value: [...new Set(clientIds)] }],
    limit: EVERY_ROW,
  });
  return new Map(
    found.flatMap((row) => {
      const { clientId, name } = Value.Parse(ClientRow, row);
      return typeof name === "string" && name.trim() !== "" ? [[clientId, name] as const] : [];
    }),
  );
}

/** The website an app's client file is published at. Its client ID is that file's address. */
const siteOf = (clientId: string): string =>
  URL.canParse(clientId) ? new URL(clientId).host : clientId;

/** When the app last traded its refresh token, or null when it holds none. */
async function lastRenewed<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  { userId, clientId }: ConsentRow,
): Promise<string | null> {
  const [latest]: unknown[] = await context.adapter.findMany({
    model: "oauthRefreshToken",
    where: [
      { field: "userId", value: userId },
      { field: "clientId", value: clientId },
    ],
    sortBy: { field: "createdAt", direction: "desc" },
    limit: 1,
  });
  return latest === undefined ? null : Value.Parse(RenewedRow, latest).createdAt.toISOString();
}

async function listConnections<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  isListed: (email: string) => Promise<boolean>,
  owner: string | undefined,
): Promise<ConnectionInfo[]> {
  const own = await ownRows(context, owner);
  if (own === undefined) {
    return [];
  }
  const found: unknown[] = await context.adapter.findMany({
    model: "oauthConsent",
    where: own,
    sortBy: { field: "createdAt", direction: "asc" },
    limit: EVERY_ROW,
  });
  const rows = found.map((row) => Value.Parse(ConsentRow, row));
  const owned = await withOwners(context, isListed, rows, (row) => row.userId);
  const names = await clientNames(
    context,
    owned.map(({ row }) => row.clientId),
  );
  return Promise.all(
    owned.map(async ({ row, owner: email }) => {
      const site = siteOf(row.clientId);
      return {
        id: row.id,
        app: names.get(row.clientId) ?? site,
        site,
        owner: email,
        scopes: row.scopes,
        grantedAt: row.createdAt.toISOString(),
        lastUsedAt: await lastRenewed(context, row),
      };
    }),
  );
}

/** The row with this ID, when it is the owner's or anyone's may be ended. */
async function ownRow<Options extends BetterAuthOptions>(
  context: AuthContext<Options>,
  model: "session" | "oauthConsent",
  id: string,
  owner: string | undefined,
): Promise<unknown> {
  const own = await ownRows(context, owner);
  return own === undefined
    ? null
    : context.adapter.findOne({ model, where: [{ field: "id", value: id }, ...own] });
}

/** Accounts in Better Auth's database. `isListed` says whether access.yaml lists an owner. */
export function accountStore<Options extends BetterAuthOptions>(
  auth: AccountAuth<Options>,
  isListed: (email: string) => Promise<boolean>,
): AccountStore {
  return {
    profile: async (email) => {
      const found = await (await auth.$context).internalAdapter.findUserByEmail(email);
      return found === null ? undefined : profileOfUser(found.user);
    },
    rename: async (email, name) => {
      const context = await auth.$context;
      const id = await accountId(context, email);
      if (id === undefined) {
        return false;
      }
      await context.internalAdapter.updateUser(id, { name });
      return true;
    },
    connections: async (owner) => listConnections(await auth.$context, isListed, owner),
    disconnect: async (id, owner) => {
      const context = await auth.$context;
      const found = await ownRow(context, "oauthConsent", id, owner);
      if (found === null) {
        return undefined;
      }
      const row = Value.Parse(ConsentRow, found);
      await revokeAppConnection(context, row);
      return {
        grant: "app",
        id,
        scopes: knownScopes(row.scopes),
        ...(await endedOwner(context, row.userId)),
      };
    },
    sessions: async (owner) => listSessions(await auth.$context, isListed, owner),
    endSession: async (id, owner) => {
      const context = await auth.$context;
      const row = await ownRow(context, "session", id, owner);
      if (row === null) {
        return undefined;
      }
      await context.internalAdapter.deleteSession(Value.Parse(TokenRow, row).token);
      const { userId, expiresAt, ...session } = Value.Parse(SessionRow, row);
      const { kind, write } = deviceOf(session);
      return {
        grant: kind,
        id,
        ...(kind === "cli" ? { scopes: accessOf(write) } : {}),
        expires: expiresAt.toISOString(),
        ...(await endedOwner(context, userId)),
      };
    },
  };
}
