// The shapes MCP servers have on every surface (concept/mcp-servers.md). Browser-safe: it reaches
// no Node module and no MCP library.
import Type, { type Static } from "typebox";
import { NamedUsers } from "../access/named-users.ts";

/** What may happen when the chat wants to call a tool, from the freest to the strictest. */
export const McpUse = Type.Union(
  [Type.Literal("allow"), Type.Literal("ask"), Type.Literal("never")],
  {
    description:
      "allow runs the tool without asking, ask asks the person before each call, and never keeps the chat from calling it.",
  },
);
export type McpUse = Static<typeof McpUse>;

/** Whether the server marks the tool as only reading. A tool with no mark counts as a change. */
export const McpToolKind = Type.Union([Type.Literal("reads"), Type.Literal("changes")]);
export type McpToolKind = Static<typeof McpToolKind>;

export const McpServerId = Type.String({
  pattern: "^[a-z][a-z0-9-]{0,39}$",
  description: "The server's ID in mcp.yaml, such as helpdesk.",
});

/**
 * What a tool's name may hold: what the MCP specification asks for, and a slash. Permission
 * questions show it, so a server can't put a sentence there.
 */
const TOOL_NAME = "^[A-Za-z0-9_./-]{1,128}$";

/** A title on one line, so it can't pass for a line of Dipper's own in a question. */
export const ONE_LINE = String.raw`^[^\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]*\S[^\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]*$`;

export const McpToolName = Type.String({
  pattern: TOOL_NAME,
  description: "The tool's exact name on its server, such as search_tickets.",
});

/** A setting for each group of tools, and for single tools that differ from their group. */
export const McpUses = Type.Object({
  reads: McpUse,
  changes: McpUse,
  tools: Type.Record(Type.String(), McpUse),
});
export type McpUses = Static<typeof McpUses>;

/** What setting some uses takes. Null puts a tool back to its group's setting. */
export const McpUsesChange = {
  reads: Type.Optional(McpUse),
  changes: Type.Optional(McpUse),
  tools: Type.Optional(
    Type.Record(Type.String({ pattern: TOOL_NAME }), Type.Union([McpUse, Type.Null()]), {
      maxProperties: 1000,
      // Without it, a name of another shape is taken as it is.
      additionalProperties: false,
      description:
        "Single tools that differ from their group, by exact name. Null puts one back to its group's setting.",
    }),
  ),
};
const McpUsesChanged = Type.Object(McpUsesChange);
export type McpUsesChange = Static<typeof McpUsesChanged>;

const OwnUse = Type.Union([McpUse, Type.Null()], {
  description: "Null follows the workspace's limit again, whatever it becomes.",
});
/** What changing a person's own settings takes: a group can also go back to the workspace's. */
export const McpChoiceChange = {
  ...McpUsesChange,
  reads: Type.Optional(OwnUse),
  changes: Type.Optional(OwnUse),
};
const McpChoiceChanged = Type.Object(McpChoiceChange);
export type McpChoiceChange = Static<typeof McpChoiceChanged>;

export const McpSignIn = Type.Union(
  [Type.Literal("person"), Type.Literal("key"), Type.Literal("none")],
  {
    description:
      "person: each person signs in to the server as themselves. key: everyone shares one key saved in Settings. none: the server needs no sign-in.",
  },
);
export type McpSignIn = Static<typeof McpSignIn>;

/** Who saved something secret, and when. Never the secret. */
export const McpSaved = Type.Object({ by: Type.String(), at: Type.String() });
export type McpSaved = Static<typeof McpSaved>;

/** Whether this person can use the server now, and what is missing if not. */
export const McpStatus = Type.Object({
  state: Type.Union([
    Type.Literal("ready"),
    Type.Literal("sign_in"),
    Type.Literal("needs_key"),
    Type.Literal("needs_client"),
    /** Dipper has no way to reach MCP servers here. */
    Type.Literal("unavailable"),
  ]),
  /** When this person signed in. */
  since: Type.Optional(Type.String()),
});
export type McpStatus = Static<typeof McpStatus>;

/** What only the people who set servers up see. */
const McpSetup = Type.Object({
  scopes: Type.Array(Type.String()),
  clientId: Type.Optional(Type.String()),
  keyHeader: Type.Optional(Type.String()),
  /** The shared key, or the OAuth client's secret. */
  secret: Type.Optional(McpSaved),
  /** The other servers that use the same client and secret, by title. */
  sharedWith: Type.Optional(Type.Array(Type.String())),
  /** Its client is the one people sign in to Dipper with, which no server may use. */
  usesSignInClient: Type.Optional(Type.Literal(true)),
});

export const McpServerView = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  signIn: McpSignIn,
  /** The workspace's limits. */
  limits: McpUses,
  /** This person's own settings, which only ever tighten the limits. */
  mine: McpUses,
  /** Who may use it, beside developers and admins. Left out, everyone may. */
  users: Type.Optional(NamedUsers),
  status: McpStatus,
  setup: Type.Optional(McpSetup),
});
export type McpServerView = Static<typeof McpServerView>;

/** A server Dipper knows the address of. */
/** An app to register with a provider, filled in for this workspace. */
export const McpProviderApp = Type.Object({
  /** The provider's page for a new app, opened with the manifest already in it. */
  url: Type.String(),
  /** What the app is, to paste where the page doesn't open filled in. */
  manifest: Type.String(),
});
export type McpProviderApp = Static<typeof McpProviderApp>;

export const KnownMcpServer = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  signIn: McpSignIn,
  /** The provider takes no new apps by itself, so an admin registers one and enters its client ID. */
  needsClient: Type.Optional(Type.Literal(true)),
  /** Its servers can all use one client, which an admin registers once. */
  provider: Type.Optional(Type.Literal("google")),
  /** How to register that client. */
  clientNote: Type.Optional(Type.String()),
  /** The app that gives the client, where the provider takes one ready-made. */
  app: Type.Optional(McpProviderApp),
  /** The client another of the provider's servers uses here, which this one uses too if added. */
  clientId: Type.Optional(Type.String()),
  scopes: Type.Optional(Type.Array(Type.String())),
  /** The product's own website, for its icon where the server gives none. */
  site: Type.Optional(Type.String()),
  /** Its icon, where neither the server nor the website gives one of its own. */
  icon: Type.Optional(Type.String()),
  /** What to know before adding it. */
  note: Type.Optional(Type.String()),
});
export type KnownMcpServer = Static<typeof KnownMcpServer>;

export const McpServerList = Type.Object({
  servers: Type.Array(McpServerView),
  /** Servers Dipper has settings for that aren't added yet. Only for people who may add one. */
  known: Type.Array(KnownMcpServer),
  /** The address to register with a provider that asks for a redirect URI. */
  redirectUrl: Type.Optional(Type.String()),
});
export type McpServerList = Static<typeof McpServerList>;

export const McpToolView = Type.Object({
  name: Type.String(),
  title: Type.Optional(Type.String()),
  description: Type.String(),
  kind: McpToolKind,
  /** What the workspace allows. */
  limit: McpUse,
  /** What applies to this person: the stricter of the limit and their own setting. */
  use: McpUse,
});
export type McpToolView = Static<typeof McpToolView>;

export const McpToolList = Type.Object({
  server: Type.String(),
  tools: Type.Array(McpToolView),
  /** How many more match. Only the chat gets part of them. */
  more: Type.Integer(),
});
export type McpToolList = Static<typeof McpToolList>;

/** Where the browser goes to sign in. */
export const McpSignInStarted = Type.Object({ url: Type.String() });

/** The settings page a sign-in started from, and goes back to. */
export const McpPage = Type.Union([Type.Literal("mcp"), Type.Literal("mcp-servers")]);
export type McpPage = Static<typeof McpPage>;

export const McpSignedIn = Type.Object({
  server: Type.String(),
  title: Type.String(),
  page: McpPage,
});
export type McpSignedIn = Static<typeof McpSignedIn>;

/** The server a change was made to. */
export const McpChanged = Type.Object({ server: Type.String() });

/** The host an MCP server's sign-in sends a client secret to. */
export const McpProvider = Type.Object({ host: Type.String() });
