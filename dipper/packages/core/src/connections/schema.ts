// A connection (concept/connections.md): an outside API's address with a saved key, which functions
// read through. Browser code imports this, so it reaches nothing.
import Type, { type Static } from "typebox";
import { ONE_LINE } from "../mcp/schema.ts";

export const ConnectionId = Type.String({
  pattern: "^[a-z][a-z0-9-]{0,39}$",
  description:
    'The connection\'s ID, such as klaviyo: lowercase letters, digits and dashes. A function names it as dipper.http("klaviyo").',
});

/** Where the key goes in a request that names no other way. */
export const BEARER = "Authorization: Bearer {key}";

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
  reads: Type.Optional(
    Type.Array(
      Type.String({ pattern: "^/[\\x21-\\x22\\x24-\\x3e\\x40-\\x7e]*$", maxLength: 200 }),
      {
        maxItems: 20,
        uniqueItems: true,
        description:
          "Paths under the address where a POST only reads, such as /reports/search. Every other POST is refused.",
      },
    ),
  ),
};

export const Connection = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  header: Type.String(),
  reads: Type.Array(Type.String()),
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
  canSave: Type.Boolean({ description: "Whether you may save or remove a connection here." }),
});
export type ConnectionList = Static<typeof ConnectionList>;
export type ConnectionView = ConnectionList["connections"][number];

export const ConnectionChanged = Type.Object({ connection: Type.String() });

const Plain = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);

export const ReadRequest = Type.Object(
  {
    connection: ConnectionId,
    method: Type.Optional(Type.Enum(["GET", "POST"])),
    path: Type.String({
      maxLength: 4000,
      description:
        "The path under the connection's address, such as /campaigns, or a whole address that starts with it, such as a next page's link.",
    }),
    params: Type.Optional(Type.Record(Type.String(), Type.Union([Plain, Type.Array(Plain)]))),
    headers: Type.Optional(Type.Record(Type.String(), Type.String())),
    json: Type.Optional(Type.Unknown()),
  },
  { additionalProperties: false },
);
export type ReadRequest = Static<typeof ReadRequest>;

export const ReadAnswer = Type.Object({
  status: Type.Number(),
  headers: Type.Record(Type.String(), Type.String()),
  text: Type.String(),
});
export type ReadAnswer = Static<typeof ReadAnswer>;
