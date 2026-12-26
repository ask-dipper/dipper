// A connection (concept/connections.md): an outside API's address with a saved key, which functions
// read or make changes through. Browser code imports this, so it reaches nothing.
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
          "Paths under the address where a POST only reads, such as /reports/search. Every other POST counts as a change.",
      },
    ),
  ),
};

const Names = Type.Array(Type.String({ minLength: 1, maxLength: 254 }), {
  uniqueItems: true,
  maxItems: 100,
});

/** Who may use a connection that makes changes, beside developers and admins. */
export const ConnectionUsers = { people: Names, groups: Names };

export const Connection = Type.Object({
  id: Type.String(),
  title: Type.String(),
  url: Type.String(),
  header: Type.String(),
  reads: Type.Array(Type.String()),
  /** Set for one that can make changes. It is chosen as the key is saved, and never changes. */
  changes: Type.Optional(Type.Literal(true)),
  /** Set once an admin names someone. */
  users: Type.Optional(Type.Object(ConnectionUsers)),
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

export const ApiRequest = Type.Object(
  {
    connection: ConnectionId,
    method: Type.Optional(Type.Enum(["GET", "POST", "PUT", "PATCH", "DELETE"])),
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
export type ApiRequest = Static<typeof ApiRequest>;

export const ApiAnswer = Type.Object({
  status: Type.Number(),
  headers: Type.Record(Type.String(), Type.String()),
  text: Type.String(),
});
export type ApiAnswer = Static<typeof ApiAnswer>;

/** What the function is told of a change: it waits until the function ends, so it has no answer. */
export const Held = Type.Object({ held: Type.Literal(true) });
export type Held = Static<typeof Held>;

/**
 * One change a function made through a connection. `unsure` is one the tool never answered, so it
 * may or may not have happened. It is what every change is until its answer is kept.
 */
export const OutsideChange = Type.Object({
  id: Type.String(),
  at: Type.String(),
  person: Type.String({ description: "Whom it was made as." }),
  function: Type.String(),
  connection: Type.String(),
  request: Type.String({
    description: "What was sent, shortened, with contact details left out.",
  }),
  state: Type.Enum(["made", "refused", "unsure"]),
  status: Type.Union([Type.Number(), Type.Null()]),
  answer: Type.Union([Type.String(), Type.Null()], {
    description: "The start of what the tool said, with contact details left out.",
  }),
});
export type OutsideChange = Static<typeof OutsideChange>;

/** What function.apply did. */
export const AppliedResult = Type.Object({
  function: Type.String(),
  summary: Type.Optional(Type.String()),
  warnings: Type.Array(Type.String()),
  changes: Type.Array(Type.Pick(OutsideChange, ["request", "state", "status", "answer"])),
  unsent: Type.Integer({
    minimum: 0,
    description: "How many weren't sent, since the tool asked Dipper to slow down.",
  }),
});
export type AppliedResult = Static<typeof AppliedResult>;
