// A connection (concept/connections.md): an outside API's address with a saved key, which functions
// read or make changes through. Browser code imports this, so it reaches nothing.
import { OutsideChange } from "../usage/outside-change.ts";
import Type, { type Static } from "typebox";
import { NamedUsers } from "../access/named-users.ts";
import { McpServerList, ONE_LINE } from "../mcp/schema.ts";

/** A connection's ID, or an MCP server's: both are named the same way. */
export const OUTSIDE_ID = "^[a-z][a-z0-9-]{0,39}$";

export const ConnectionId = Type.String({
  pattern: OUTSIDE_ID,
  description:
    'The connection\'s ID, such as klaviyo: lowercase letters, digits and dashes. A function names it as dipper.http("klaviyo").',
});

/** Where the key goes in a request that names no other way. */
export const BEARER = "Authorization: Bearer {key}";

/** Advice for making a connection's key in the outside tool, for reading vs. making changes. */
export const CONNECTION_KEY_HINTS = {
  reads: "Make a read-only key in the tool, so it couldn’t change anything even outside Dipper.",
  changes: "Make a key in the tool that can do only this job, and nothing else.",
} as const;

/** Headers every request carries beside the key's. Shown to whoever sees the connection. */
const FixedHeaders = Type.Record(
  Type.String({ pattern: "^[A-Za-z][A-Za-z0-9-]{0,60}$" }),
  Type.String({ pattern: "^[\\x21-\\x7e](?:[\\x20-\\x7e]{0,198}[\\x21-\\x7e])?$" }),
  {
    maxProperties: 10,
    additionalProperties: false,
    description:
      "Other headers the API wants on every request, such as revision: 2026-10-15 for an API's version. Never a secret: people can read these. Dipper names itself in User-Agent already.",
  },
);

/** What an admin or a developer says of a connection as they save its key. */
export const ConnectionFields = {
  title: Type.String({
    pattern: ONE_LINE,
    maxLength: 60,
    description: "What people see, such as Klaviyo.",
  }),
  url: Type.String({
    minLength: 1,
    maxLength: 500,
    description:
      "The https address every request starts with, such as https://a.klaviyo.com/api. Nothing outside it can be reached.",
  }),
  header: Type.Optional(
    Type.String({
      pattern: "^[A-Za-z][A-Za-z0-9-]{0,60}: [\\x20-\\x7e]{0,60}\\{key\\}$",
      description: `The header that carries the key, with {key} in its place, such as X-Api-Key: {key}. ${BEARER} unless you say.`,
    }),
  ),
  headers: Type.Optional(FixedHeaders),
  reads: Type.Optional(
    Type.Array(
      Type.String({ pattern: "^/[\\x21-\\x22\\x24-\\x3e\\x40-\\x7e]*$", maxLength: 200 }),
      {
        maxItems: 20,
        uniqueItems: true,
        description:
          "Paths under the address where a POST only reads, such as /reports/search. Every other POST counts as a change.",
      },
    ),
  ),
};

/** Set for a key that makes changes. */
export const ConnectionChanges = Type.Optional(
  Type.Boolean({
    description:
      "Set it for a key that makes changes. Only developers, admins, and the people and groups an admin names with connection.share can then run the functions that use it.",
  }),
);

const Plain = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);
const ApiPath = Type.String({
  maxLength: 4000,
  description:
    "The path under the connection's address, such as /campaigns, or a whole address that starts with it, such as a next page's link.",
});
const ApiParams = Type.Record(Type.String(), Type.Union([Plain, Type.Array(Plain)]));

export const Connection = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  header: Type.String(),
  headers: Type.Optional(FixedHeaders),
  reads: Type.Array(Type.String()),
  /** Set for one that can make changes. It is chosen as the key is saved, and never changes. */
  changes: Type.Optional(Type.Literal(true)),
  /** Set once an admin names someone. */
  users: Type.Optional(NamedUsers),
  savedBy: Type.String(),
  savedAt: Type.String(),
});
export type Connection = Static<typeof Connection>;

export const ConnectionList = Type.Object({
  connections: Type.Array(
    Type.Object({
      ...Connection.properties,
      usedBy: Type.Array(Type.String(), { description: "The published functions that name it." }),
    }),
  ),
  /** Connections whose key can't be opened, as after the server's sign-in secret changes. */
  unreadable: Type.Array(Type.String(), {
    description: "IDs of connections whose saved key can't be opened any more. Save them again.",
  }),
  canSave: Type.Boolean({
    description:
      "Whether you may save or remove a connection: in Settings, or from chat in the form connection.key.form shows.",
  }),
});
export type ConnectionList = Static<typeof ConnectionList>;
export type ConnectionView = ConnectionList["connections"][number];

/** Every tool Dipper reaches: the outside APIs functions use, and the MCP servers the chat uses. */
export const Connected = Type.Object({
  ...Type.Partial(ConnectionList, {}).properties,
  ...Type.Partial(McpServerList, {}).properties,
});
export type Connected = Static<typeof Connected>;

/** How Dipper reaches a tool. One tool can be connected both ways, under one ID. */
const ConnectionKind = Type.Enum(["api", "mcp"], {
  description:
    "api for an outside API functions reach with a saved key, or mcp for an MCP server whose tools the chat uses.",
});

/** A connection of either kind, by ID. */
export const OfKind = {
  kind: ConnectionKind,
  connection: Type.String({
    pattern: OUTSIDE_ID,
    description: "The connection's ID in connection.list, such as klaviyo.",
  }),
};

/** The read that tries a key once it is saved. */
const KeyTry = Type.Object(
  {
    path: ApiPath,
    params: Type.Optional(ApiParams),
  },
  {
    additionalProperties: false,
    description:
      "A small GET the key should be allowed, such as one page with one item. Dipper sends it once the key is saved, to say whether the key works.",
  },
);

const KeyHelp = Type.String({
  minLength: 1,
  maxLength: 400,
  description:
    "Where in the tool to make the key and what to let it do, in a sentence or two from the tool's own documentation, such as: In Klaviyo, open Settings > API keys and create a read-only key.",
});

/** What the agent fills in on a connection's key form. Everything but the key. */
export const ConnectionKeyAsk = Type.Object(
  {
    connection: ConnectionId,
    ...ConnectionFields,
    changes: ConnectionChanges,
    help: KeyHelp,
    try: KeyTry,
  },
  { additionalProperties: false },
);

/** A connection's key form, which the chat draws for the person to enter the key in. */
export const ConnectionKeyForm = Type.Object({
  ...Type.Omit(Connection, ["users", "savedBy", "savedAt", "changes"]).properties,
  changes: Type.Boolean(),
  help: KeyHelp,
  try: KeyTry,
  key: Type.Object(
    {
      set: Type.Boolean(),
      setBy: Type.Optional(Type.String()),
      setAt: Type.Optional(Type.String()),
    },
    { description: "Whether a key is saved with exactly these details, by whom, and when." },
  ),
  replaces: Type.Optional(
    Type.String({
      description:
        "The address the connection is saved with now, when its details differ from the form's. Saving the form puts it in the saved one's place.",
    }),
  ),
});
export type ConnectionKeyForm = Static<typeof ConnectionKeyForm>;

export const ConnectionChanged = Type.Object({ connection: Type.String() });

export const ApiRequest = Type.Object(
  {
    connection: ConnectionId,
    method: Type.Optional(Type.Enum(["GET", "POST", "PUT", "PATCH", "DELETE"])),
    path: ApiPath,
    params: Type.Optional(ApiParams),
    headers: Type.Optional(Type.Record(Type.String(), Type.String())),
    json: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);
export type ApiRequest = Static<typeof ApiRequest>;

export const ApiAnswer = Type.Object({
  status: Type.Number(),
  headers: Type.Record(Type.String(), Type.String()),
  text: Type.String(),
});
export type ApiAnswer = Static<typeof ApiAnswer>;

/** What a function is told of a change in a dry run, which sends none, so it has no answer. */
export const Held = Type.Object({ held: Type.Literal(true) });
export type Held = Static<typeof Held>;

/** One change function.apply made, or tried to. */
export const MadeChange = Type.Object({
  request: Type.String(),
  ...Type.Pick(OutsideChange, ["state", "status", "answer"]).properties,
});
export type MadeChange = Static<typeof MadeChange>;

/** What function.apply did. */
export const AppliedResult = Type.Object({
  function: Type.String(),
  summary: Type.Optional(Type.String()),
  warnings: Type.Array(Type.String()),
  changes: Type.Array(MadeChange, { description: "Each change it made or tried, in order." }),
});
export type AppliedResult = Static<typeof AppliedResult>;
