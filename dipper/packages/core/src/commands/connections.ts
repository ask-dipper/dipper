// connection.* (concept/connections.md): the other tools Dipper reaches. Functions reach an outside
// API, whose key developers and admins save, and the chat an MCP server (mcp-servers.ts). A key is typed in Settings, in the form chat shows, or at a terminal, so it never passes through a model,
// and no command gives it back.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { hasRole } from "../access/access.ts";
import { mayRun } from "../calls/command.ts";
import { shareMcpServer } from "../mcp/edit.ts";
import { NOTHING } from "../strict.ts";
import { removeServer, serversFor } from "./mcp-servers.ts";
import { NamedUsers } from "../access/named-users.ts";
import { defineCommand, type Context } from "../command.ts";
import { apiChange } from "../connections/api-change.ts";
import { checkedRequest, SAVERS, savedProblem } from "../connections/rules.ts";
import {
  ApiAnswer,
  ApiRequest,
  BEARER,
  ConnectionChanged,
  ConnectionChanges,
  ConnectionFields,
  ConnectionId,
  OUTSIDE_ID,
  ConnectionKeyAsk,
  ConnectionKeyForm,
  type ConnectionList,
  Connected,
  OfKind,
  Held,
  type Connection,
} from "../connections/schema.ts";
import type { Connections } from "../connections/service.ts";
import { CommandError } from "../errors.ts";
import { checkAudience } from "../library/audience.ts";
import { workspaceFunctions } from "../functions/shared.ts";
import { connectionsIn } from "../functions/source.ts";
import { needsWebServer } from "../kept.ts";
import { auditOf } from "../usage/audit.ts";
import { credentialAllowsWrite, maskFor, signedIn } from "../surface.ts";
import { OutsideChange } from "../usage/outside-change.ts";

const IN_PERSON = { mcp: false, agent: false, webSession: true } as const;

function live(context: Context): Connections {
  if (context.connections === undefined) {
    throw needsWebServer(context, "Reaching an outside API", "This web server reaches none.");
  }
  return context.connections;
}

/** Whether the person is here themselves, in the web app or on a CLI that may write. */
const inPerson = ({ surface }: Context): boolean =>
  (surface.name === "web" || surface.name === "cli") && credentialAllowsWrite(surface);

function savedInPerson(context: Context): Connections {
  if (!inPerson(context)) {
    throw new CommandError("forbidden", "Do this in Dipper's web app, in Settings, or on its CLI.");
  }
  return live(context);
}

/** The outside APIs, for who may see them. Nothing where this process reaches none. */
async function apisFor(context: Context): Promise<Partial<ConnectionList>> {
  const { connections: kept, person, repoDir, surface } = context;
  if (kept === undefined || !(hasRole(person, "editor") || person.admin)) {
    return {};
  }
  const { connections, unreadable } = await kept.list();
  const functions = await workspaceFunctions(repoDir);
  return {
    connections: connections.map((connection) => ({
      ...connection,
      usedBy: functions
        .filter(({ source }) => connectionsIn(source).includes(connection.id))
        .map(({ name }) => name),
    })),
    unreadable: [...unreadable],
    // From chat a person saves one in the form the agent shows.
    canSave: mayRun(person, SAVERS) && (surface.name === "chat" || signedIn(surface)),
  };
}

const connectionList = defineCommand({
  name: "connection.list",
  description:
    "Lists the other tools Dipper reaches. connections are the outside APIs functions use, for editors and admins: each one's address, whether it can make changes and who may use it then, the paths where a POST only reads, who saved it, and the functions that use it. They are left out where this Dipper reaches none. servers are the MCP servers whose tools the chat uses, such as a helpdesk or a mailbox: whether you are signed in to each, and what the workspace and you allow its tools to do. They are left out over Dipper's own MCP server. Never a key.",
  guidance:
    "Read this before you write a function that reads from another tool or changes something there, and to see which outside tools this person can use now. When an API isn't listed, show a developer or an admin its key form with connection.key.form. Never take a key in a message. A server whose status is sign_in needs them to sign in as themselves in Settings, MCP sign-ins: say so and link to /settings/mcp.",
  input: NOTHING,
  output: Connected,
  effects: "read",
  role: "viewer",
  mcp: "developer",
  run: async (_input, context) => ({
    result: {
      ...(await apisFor(context)),
      ...(context.surface.name === "mcp" ? {} : await serversFor(context)),
    },
  }),
});

/** A key saved for reading never comes to make changes, nor the other way round. */
function checkKind(
  id: string,
  {
    before,
    unreadable,
    changes,
  }: {
    readonly before: Connection | undefined;
    readonly unreadable: boolean;
    readonly changes: boolean;
  },
): void {
  // One that can't be opened no longer says which it was.
  const switches =
    before === undefined ? unreadable && changes : (before.changes ?? false) !== changes;
  if (switches) {
    throw new CommandError(
      "conflict",
      `${id} ${before?.changes === true ? "makes changes" : "only reads"}, and a connection never switches. Save another one with an ID of its own, such as ${id}-${changes ? "changes" : "reads"}, or remove ${id} first.`,
    );
  }
}

type Details = Pick<Connection, "title" | "url" | "header" | "headers" | "reads">;

/** Everything about a connection but its key, or a refusal that says what is wrong with it. */
function detailsOf({
  title,
  url,
  header = BEARER,
  headers,
  reads = [],
}: Pick<Details, "title" | "url"> & Partial<Details>): Details {
  const problem = savedProblem({ url, header, ...(headers && { headers }) });
  if (problem !== undefined) {
    throw new CommandError("invalid_input", problem);
  }
  return { title, url, header, ...(headers && { headers }), reads };
}

/** Whether a saved connection reaches the same place in the same way. Its name may differ. */
const sameDetails = (saved: Connection, asked: Details): boolean =>
  isDeepStrictEqual(
    [saved.url, saved.header, saved.headers ?? {}, saved.reads],
    [asked.url, asked.header, asked.headers ?? {}, asked.reads],
  );

const connectionKeyForm = defineCommand({
  name: "connection.key.form",
  description:
    "Shows a developer or an admin a form in chat for an outside API's key, with its address, how it takes the key, and where to make one filled in. The person checks the address and enters the key, which goes straight to Dipper's keychain: never to you or the chat. Once it is saved, Dipper tries it with one read and tells you how that went. Returns the form and whether a key is saved with these details, never a key.",
  guidance:
    "Use when someone wants Dipper to read from or change something in a tool that connection.list doesn't have, or when a saved one has the wrong address or header. Don't send them to Settings to work it out. First read the tool's own API documentation with web.read for the address, the header that carries the key, any header every request needs, a small GET to try, and where to make a key that only reads. Set changes only when they asked to change something in the tool. To correct a saved one, use its ID.",
  example: {
    connection: "klaviyo",
    title: "Klaviyo",
    url: "https://a.klaviyo.com/api",
    header: "Authorization: Klaviyo-API-Key {key}",
    headers: { revision: "2026-10-15" },
    help: "In Klaviyo, open Settings > API keys and create a private key with read-only access.",
    try: { path: "/lists", params: { "page[size]": 1 } },
  },
  input: ConnectionKeyAsk,
  output: ConnectionKeyForm,
  effects: "read",
  ...SAVERS,
  run: async ({ connection: id, changes = false, help, try: trial, ...given }, context) => {
    const asked = { id, ...detailsOf(given) };
    checkedRequest({ ...asked, savedBy: "", savedAt: "" }, { connection: id, ...trial });
    const saved = await live(context).list();
    const before = saved.connections.find((each) => each.id === id);
    checkKind(id, { before, unreadable: saved.unreadable.includes(id), changes });
    const form = { ...asked, changes, help, try: trial };
    if (before === undefined) {
      return { result: { ...form, key: { set: false } } };
    }
    return {
      result: sameDetails(before, asked)
        ? { ...form, key: { set: true, setBy: before.savedBy, setAt: before.savedAt } }
        : { ...form, key: { set: false }, replaces: before.url },
    };
  },
});

const connectionSave = defineCommand({
  name: "connection.save",
  description:
    "Saves an outside API's address and key, so published functions can use it with dipper.http. The key only ever reads, and Dipper refuses anything that could make a change, unless you save it with changes: true. Which of the two it is never switches, so save another connection, with a key of its own, for the other. Nobody can read a key again.",
  input: Type.Object(
    {
      connection: ConnectionId,
      ...ConnectionFields,
      changes: ConnectionChanges,
      key: Type.String({ pattern: "^[\\x21-\\x7e]+$", minLength: 8, maxLength: 8000 }),
      replace: Type.Optional(
        Type.Boolean({ description: "Set it to change a connection that is already saved." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: ConnectionChanged,
  effects: "write",
  ...SAVERS,
  ...IN_PERSON,
  run: async ({ connection: id, changes = false, key, replace, ...given }, context) => {
    const connections = savedInPerson(context);
    const details = detailsOf(given);
    const saved = await connections.list();
    const taken = [...saved.connections.map((each) => each.id), ...saved.unreadable].includes(id);
    if (taken && replace !== true) {
      throw new CommandError(
        "conflict",
        `There already is a connection ${id}. Pick another ID, or pass replace: true to change it.`,
      );
    }
    const before = saved.connections.find((each) => each.id === id);
    checkKind(id, { before, unreadable: saved.unreadable.includes(id), changes });
    const kind: Pick<Connection, "changes" | "users"> = changes
      ? { changes, ...(before?.users === undefined ? {} : { users: before.users }) }
      : {};
    const by = { savedBy: context.person.email, savedAt: context.now().toISOString() };
    await connections.save({ id, ...details, ...kind, ...by }, key);
    return { result: { connection: id } };
  },
});

const connectionRemove = defineCommand({
  name: "connection.remove",
  description:
    "Forgets a connection and its key at once. Functions that read through an outside API fail from then on. An MCP server goes with its limits and everyone's sign-ins to it. To end the key itself, revoke it in the tool too, where nothing changes.",
  input: Type.Object(OfKind, { additionalProperties: false }),
  output: ConnectionChanged,
  effects: "write",
  ...SAVERS,
  mcp: false,
  run: async ({ kind, connection: id }, context) => {
    await (kind === "mcp" ? removeServer(context, id) : live(context).remove(id));
    return { result: { connection: id } };
  },
});

/**
 * Refuses a read by anything but a function people published, or someone who may save keys. They may
 * look for themselves or have the chat look, but not from a script.
 */
function checkReader(context: Context, id: string): void {
  const { surface, person } = context;
  if (surface.name === "sandbox" && surface.connections !== undefined) {
    if (surface.connections.includes(id)) {
      return;
    }
    throw new CommandError(
      "forbidden",
      `Write the connection's ID out in the function, as dipper.http("${id}"), so people see what it reaches.`,
    );
  }
  const inChat = surface.name === "chat";
  if (!(inChat || inPerson(context)) || !mayRun(person, SAVERS)) {
    throw new CommandError(
      "forbidden",
      inChat
        ? "Only a developer or an admin can look at what an outside API returns. Anyone can run the published functions that read from it."
        : "Only a published function run with function.run reaches an outside API. Save the code as a function first, and run it by itself, not from a script.",
    );
  }
}

/** The most of an answer the chat is given. A function reads all of it. */
const SHOWN = 20_000;

/** What the chat is given of an answer. A cut can leave half an email address, so it comes last. */
async function shownIn(context: Context, answer: ApiAnswer): Promise<ApiAnswer> {
  if (context.surface.name !== "chat") {
    return answer;
  }
  const text = (await maskFor(context))(answer.text);
  const of = `${SHOWN.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")}`;
  return text.length <= SHOWN
    ? { ...answer, text }
    : {
        ...answer,
        text: `${text.slice(0, SHOWN)}\n[Cut here: ${of} characters. Ask for a smaller page or fewer fields, or write a function to work through all of it.]`,
      };
}

const connectionRequest = defineCommand({
  name: "connection.request",
  description:
    "Asks an outside API for something through a connection, as dipper.http does in a function: a GET, or a POST to a path saved as only reading. Gives the answer's status, headers and text. Saves nothing. A request that could change something is only for a function that function.apply runs.",
  guidance:
    "Use when a developer or an admin wants to see what another tool holds or what its answers look like, such as their email lists. Ask for a small page. Its numbers aren't governed, so say they come from the tool. For an answer that takes many requests or a calculation, or one people will want again, write a function.",
  example: { connection: "klaviyo", path: "/campaigns", params: { "page[size]": 10 } },
  input: ApiRequest,
  output: Type.Union([ApiAnswer, Held]),
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (request, context): Promise<{ result: ApiAnswer | Held }> => {
    checkReader(context, request.connection);
    const answer = await live(context).read(request, context.signal);
    if (answer !== undefined) {
      return { result: await shownIn(context, answer) };
    }
    if (context.onChange === undefined) {
      throw new CommandError(
        "forbidden",
        "That could change something in the other tool, which only a function does, with function.apply.",
      );
    }
    return { result: await context.onChange(apiChange(live(context), request)) };
  },
});

/** Names who may run the functions that change things through an API. Only an admin says so. */
async function shareApi(context: Context, id: string, users: NamedUsers | null): Promise<void> {
  if (!context.person.admin) {
    throw new CommandError("forbidden", "Only an admin says who may make changes through an API.");
  }
  const connections = live(context);
  if ((await connections.get(id))?.changes !== true) {
    throw new CommandError(
      "invalid_input",
      `${id} isn't a connection that makes changes. Anyone who can run a function may read through one.`,
    );
  }
  if (users === null) {
    throw new CommandError("invalid_input", "Name who may make changes. It can't be everyone.");
  }
  await connections.share(id, users);
}

const connectionShare = defineCommand({
  name: "connection.share",
  description:
    "Sets which people and groups may use a connection, beside developers and admins, who always may. Replaces whoever was named before, and holds from the next call, in routines too. For an outside API that makes changes, it is who may run the functions that do, and only an admin sets it. For an MCP server, it is who may use its tools, and everyone: true opens it to the whole workspace, as for a new server.",
  guidance:
    "Use when a service should be for one team, such as a helpdesk for support. Read connection.list first for who may use it now.",
  example: { kind: "mcp", connection: "helpdesk", people: [], groups: ["support"] },
  input: Type.Union([
    Type.Object({ ...OfKind, ...NamedUsers.properties }, { additionalProperties: false }),
    Type.Object({ ...OfKind, everyone: Type.Literal(true) }, { additionalProperties: false }),
  ]),
  output: ConnectionChanged,
  effects: "write",
  ...SAVERS,
  mcp: false,
  run: async (input, context) => {
    const { kind, connection: id } = input;
    const named =
      "everyone" in input
        ? null
        : await checkAudience(context, {
            people: input.people,
            groups: input.groups,
            workspace: false,
          });
    const users = named && { people: named.people, groups: named.groups };
    await (kind === "mcp" ? shareMcpServer : shareApi)(context, id, users);
    return { result: { connection: id } };
  },
});

const connectionChanges = defineCommand({
  name: "connection.changes",
  description:
    "Lists what Dipper changed in other tools, through a connection or an MCP server, the newest first: when, as whom, by which function or in chat, what was sent, and what the tool answered. A change made with someone's own sign-in names the tool alone. One that is unknown was sent and never answered, so it may or may not have happened.",
  guidance:
    "Use when someone asks what Dipper changed in another tool, or whether a change went through.",
  input: Type.Object(
    {
      connection: Type.Optional(
        Type.String({
          pattern: OUTSIDE_ID,
          description: "A connection's ID, or an MCP server's.",
        }),
      ),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ changes: Type.Array(OutsideChange) }),
  effects: "read",
  role: "developer",
  orAdmin: true,
  mcp: "developer",
  run: async ({ connection, limit = 50 }, context) => {
    return { result: { changes: await auditOf(context).changes({ connection, limit }) } };
  },
});

export const connectionCommands = [
  connectionList,
  connectionKeyForm,
  connectionSave,
  connectionRemove,
  connectionShare,
  connectionRequest,
  connectionChanges,
] as const;
