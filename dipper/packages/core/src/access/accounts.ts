// What sign-in knows about each person's account: their name, the apps they let act as them, and
// where they are signed in (concept/settings.md#your-account). Better Auth keeps all of it, so the
// web server hands commands this store beside the token store (tokens.ts). Nothing here ever holds
// a session token, an access token, or a refresh token.
import Type, { type Static } from "typebox";
import type { GrantDetails } from "./grants.ts";
import type { Invites } from "./invites.ts";
import type { TokenStore } from "./tokens.ts";
import { Role } from "./result.ts";

/** The longest name a person can give themselves, which still fits a page. */
export const NAME_LIMIT = 80;

/** How technical Dipper's words are with a person in chat (fluency.ts), least technical first. */
export const Fluency = Type.Enum(["plain", "data", "technical", "engineer"], {
  description:
    "How technical Dipper's words are in chat: plain (no SQL or technical words), data (SQL, tables and metrics, but not how the data gets there), technical (pipelines, ETL and schemas too), or engineer (everything, such as dbt models, file paths and exact errors).",
});
export type Fluency = Static<typeof Fluency>;

/** What person.fluency.set takes and returns. */
export const FluencyChoice = Type.Object({ fluency: Fluency }, { additionalProperties: false });

/** An app someone allowed to act as them, such as Claude, through Dipper's sign-in. */
export const ConnectionInfo = Type.Object({
  id: Type.String(),
  app: Type.String({ description: "The name the app gives itself. Any app can claim any name." }),
  site: Type.String({
    description: "The website the app is published at, which says who really runs it.",
  }),
  owner: Type.String({ description: "The email of the person the app acts as." }),
  scopes: Type.Array(Type.String(), {
    description:
      "What the person allowed: read, write, developer, and offline_access, which lets the app stay connected.",
  }),
  grantedAt: Type.String({ description: "When the person first allowed the app." }),
  lastUsedAt: Type.Union([Type.String(), Type.Null()], {
    description:
      "When the app last renewed its access, which it does about hourly while in use. Null for an app that can't stay connected.",
  }),
});
export type ConnectionInfo = Static<typeof ConnectionInfo>;

/** Somewhere a person is signed in: a browser, or the dipper CLI on a computer. */
export const SessionInfo = Type.Object({
  id: Type.String({ description: "Names the sign-in for session.revoke. It signs nobody in." }),
  kind: Type.Union([Type.Literal("browser"), Type.Literal("cli")]),
  device: Type.String({
    description:
      "The browser and system, such as Chrome on macOS, or the computer a CLI said it is on.",
  }),
  write: Type.Boolean({
    description: "Whether it may make changes. False for a CLI signed in with --read-only.",
  }),
  owner: Type.String({ description: "The email of the person signed in." }),
  signedInAt: Type.String(),
  lastUsedAt: Type.String({
    description: "When the sign-in was last renewed, at most a day before it was last used.",
  }),
  expiresAt: Type.String({ description: "When it ends unless it is used before then." }),
  current: Type.Boolean({ description: "Whether this call came from it." }),
});
export type SessionInfo = Static<typeof SessionInfo>;

/** What person.name.set returns. */
export const NamedPerson = Type.Object({ email: Type.String(), name: Type.String() });

/** The ID of the app connection or the sign-in that ended. */
export const RevokedAccess = Type.Object({ id: Type.String() });

/** A person's own name and picture, once they have them. */
export interface AccountProfile {
  readonly name?: string;
  /** The picture's address, from Google. */
  readonly image?: string;
}

/** The sign-in as the store knows it, before a command says which one is the caller's. */
export type StoredSession = Omit<SessionInfo, "current">;

/** Accounts in sign-in's database. An owner is an email; without one, a call covers everyone. */
export interface AccountStore {
  readonly profile: (email: string) => Promise<AccountProfile | undefined>;
  /** Says whether the person has an account to rename, which they do once they have signed in. */
  readonly rename: (email: string, name: string) => Promise<boolean>;
  readonly connections: (owner?: string) => Promise<ConnectionInfo[]>;
  /** Ends an app's access and every token it holds. Returns what ended, if there was one. */
  readonly disconnect: (id: string, owner?: string) => Promise<GrantDetails | undefined>;
  readonly sessions: (owner?: string) => Promise<StoredSession[]>;
  /** Signs a browser or a CLI out. Returns what ended, if there was one. */
  readonly endSession: (id: string, owner?: string) => Promise<GrantDetails | undefined>;
}

/** What sign-in hands every surface's commands, where people sign in. */
export interface SignInServices {
  readonly tokens?: TokenStore | undefined;
  readonly accounts?: AccountStore | undefined;
  readonly invites?: Invites | undefined;
}

/** What whoami returns: who a call is made as, what they may do, and how they are connected. */
export const Whoami = Type.Object({
  email: Type.String(),
  name: Type.Optional(Type.String({ description: "Their name. Left out until they have one." })),
  image: Type.Optional(Type.String({ description: "Their picture's address, from Google." })),
  role: Role,
  admin: Type.Boolean(),
  support: Type.Boolean(),
  groups: Type.Array(Type.String()),
  scopes: Type.Array(Type.String(), {
    description: "The sensitive data they may see, directly or through a group, such as pii.",
  }),
  fluency: Fluency,
  admins: Type.Array(Type.String(), {
    description: "The admins, who can change their role, groups, and scopes.",
  }),
  connection: Type.Object({
    surface: Type.String({ description: "Where the call came from: cli, web, mcp, or chat." }),
    via: Type.Optional(
      Type.String({ description: "How Dipper knows who is calling, such as session or signin." }),
    ),
    profile: Type.Optional(Type.String({ description: "The MCP profile, on an MCP connection." })),
    write: Type.Boolean({
      description: "Whether this connection may change anything. False means it only reads.",
    }),
  }),
});
export type Whoami = Static<typeof Whoami>;
