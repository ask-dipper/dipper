// What access.get returns, as schemas with no Node modules, so browser code can parse it too.
import Type, { type Static } from "typebox";

export const Role = Type.Union([
  Type.Literal("viewer"),
  Type.Literal("editor"),
  Type.Literal("developer"),
]);
export type Role = Static<typeof Role>;

/** How technical Dipper's words are with a person (fluency.ts), least technical first. */
export const Fluency = Type.Enum(["plain", "data", "technical", "engineer"], {
  description:
    "How technical Dipper's words are, in chat and on its pages: plain (no SQL or technical words), data (SQL, tables and metrics, but not how the data gets there), technical (pipelines, ETL and schemas too), or engineer (everything, such as dbt models, file paths and exact errors).",
});
export type Fluency = Static<typeof Fluency>;

/** A group an app or hub can name, with what access.yaml says it is for. */
export const GroupInfo = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
});
export type GroupInfo = Static<typeof GroupInfo>;

export const AccessResult = Type.Object({
  groups: Type.Array(GroupInfo),
  people: Type.Optional(
    Type.Array(Type.String(), {
      description: "Every person's email, in the file's order. Admins only.",
    }),
  ),
});
export type AccessResult = Static<typeof AccessResult>;

/** A person as access.list gives them: everyone and their scopes are left out of their groups. */
export const PersonInfo = Type.Object({
  email: Type.String(),
  role: Role,
  admin: Type.Boolean(),
  support: Type.Boolean(),
  groups: Type.Array(Type.String()),
  scopes: Type.Array(Type.String(), {
    description: "The scopes they hold directly, such as pii.",
  }),
  groupScopes: Type.Array(Type.String(), {
    description: "The scopes that come with their groups, beyond the ones they hold directly.",
  }),
  signedIn: Type.Optional(
    Type.Boolean({
      description:
        "Whether they have ever signed in. Only access.list says, and only where people sign in.",
    }),
  ),
});
export type PersonInfo = Static<typeof PersonInfo>;

/** A group as access.list gives it: what it is for, and who is in it. */
export const GroupMembers = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  builtIn: Type.Boolean({
    description: "Always false. Only groups the client declares are listed.",
  }),
  people: Type.Array(Type.String(), { description: "Each person's email, in the file's order." }),
  scopes: Type.Array(Type.String(), {
    description: "The scopes everyone in the group holds, such as profitability for finance.",
  }),
});
export type GroupMembers = Static<typeof GroupMembers>;

/** A scope as access.list gives it: what it lets people see, and who holds it. */
export const ScopeMembers = Type.Object({
  name: Type.String(),
  description: Type.Optional(Type.String()),
  builtIn: Type.Boolean({ description: "pii and warehouse: every client has them." }),
  people: Type.Array(Type.String(), {
    description: "The email of each person who holds it directly, in the file's order.",
  }),
  groups: Type.Array(Type.String(), {
    description: "Each group that carries it, so everyone in the group holds it.",
  }),
});
export type ScopeMembers = Static<typeof ScopeMembers>;

export const AccessList = Type.Object({
  people: Type.Array(PersonInfo),
  groups: Type.Array(GroupMembers),
  scopes: Type.Array(ScopeMembers),
  invites: Type.Boolean({
    description: "Whether access.person.invite can email people here.",
  }),
});
export type AccessList = Static<typeof AccessList>;

/**
 * Who is viewing, whether they signed in, were picked, and are an admin, the people the picker offers, and the
 * ways to sign in. For Settings: the name and picture of whoever signed in (never a picked person),
 * the viewing person's role, groups and scopes, and the admins who can change them.
 */
export const Session = Type.Object({
  current: Type.Union([Type.String(), Type.Null()]),
  signedIn: Type.Boolean(),
  picked: Type.Boolean(),
  sampleDataHealth: Type.Optional(Type.Literal(true)),
  admin: Type.Boolean(),
  /** Set when the viewing person is Dipper's support account. */
  support: Type.Optional(Type.Boolean()),
  name: Type.Optional(Type.String()),
  image: Type.Optional(Type.String()),
  role: Type.Union([Role, Type.Null()]),
  /** How technical the page's words are with the viewing person. */
  fluency: Fluency,
  /** The session carries groups and scopes together, as Cube receives them. */
  groups: Type.Array(Type.String()),
  admins: Type.Array(Type.String()),
  people: Type.Array(
    Type.Object({
      email: Type.String(),
      role: Role,
      admin: Type.Boolean(),
      support: Type.Optional(Type.Boolean()),
    }),
  ),
  methods: Type.Array(Type.Union([Type.Literal("google"), Type.Literal("email")])),
});
export type Session = Static<typeof Session>;

/** Where Google's sign-in starts, or where an app's sign-in goes next. */
export const AuthRedirect = Type.Object({ url: Type.String() });

/** An MCP client asking to act as the person, named by the client file at its client ID. */
export const McpClient = Type.Object({
  client_id: Type.String(),
  client_name: Type.Optional(Type.String()),
});
export type McpClient = Static<typeof McpClient>;

/** A CLI asking to sign in as the person. Its scope is there only for the one who may answer it. */
export const DeviceAuthorization = Type.Object({
  status: Type.String(),
  scope: Type.Optional(Type.String()),
});
export type DeviceAuthorization = Static<typeof DeviceAuthorization>;

/** What a rename or a removal returns: the name after it, and the files it rewrote. */
const MovedAccessName = (kind: "group" | "scope") =>
  Type.Object({
    [kind]: Type.String({ description: `The ${kind}'s name after the change.` }),
    files: Type.Array(Type.String(), {
      description: "Each file in the client repo the change rewrote, access.yaml first.",
    }),
  });

/** What became of the credentials of the people a change listed or took off. */
export const SignInsEnded = Type.Object({
  ended: Type.Boolean({
    description:
      "Whether their browser and CLI sign-ins, connected apps, and API tokens all ended with the change.",
  }),
  note: Type.Optional(Type.String({ description: "What is left to do when they didn't end." })),
});
export type SignInsEnded = Static<typeof SignInsEnded>;

export const AccessEdited = Type.Object({
  signIns: Type.Optional(SignInsEnded),
  sharedChats: Type.Optional(
    Type.String({
      description:
        "Given only when someone was removed but Dipper couldn't clear all they left, such as their part in others' shared chats: what that leaves.",
    }),
  ),
  oldName: Type.Optional(
    Type.String({
      description:
        "Given only when a renamed or removed name couldn't be taken out of every connection, personal skill, and event: what that leaves.",
    }),
  ),
  results: Type.Array(
    Type.Union([
      PersonInfo,
      GroupMembers,
      ScopeMembers,
      MovedAccessName("group"),
      MovedAccessName("scope"),
    ]),
    {
      description:
        "Each op's result, in order: the person, group, or scope as access.list gives it, or for a rename or a removal, the name after it and the files it rewrote.",
    },
  ),
});
