// connection.* (concept/connections.md): the outside APIs functions can reach, whose keys developers
// and admins save. A key is typed in Settings, in the form chat shows, or at a terminal, so it never passes through a model,
// and no command gives it back.
import { isDeepStrictEqual } from "node:util";
import Type from "typebox";
import { mayRun } from "../calls/command.ts";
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
  ConnectionList,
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

const connectionList = defineCommand({
  name: "connection.list",
  description:
    "Lists the outside APIs that functions can reach: each one's address, whether it can make changes and who may use it then, the paths where a POST only reads, who saved it, and the functions that use it. Never its key.",
  guidance:
    "Read this before you write a function that reads from another tool or changes something there. When the tool isn't listed, show a developer or an admin its key form with connection.key.form. Never take a key in a message.",
  input: Type.Object({}, { additionalProperties: false }),
  output: ConnectionList,
  effects: "read",
  role: "editor",
  orAdmin: true,
  mcp: "developer",
  run: async (_input, context) => {
    const { connections, unreadable } = await live(context).list();
    const functions = await workspaceFunctions(context.repoDir);
    return {
      result: {
        connections: connections.map((connection) => ({
          ...connection,
          usedBy: functions
            .filter(({ source }) => connectionsIn(source).includes(connection.id))
            .map(({ name }) => name),
        })),
        unreadable: [...unreadable],
        // From chat a person saves one in the form the agent shows.
        canSave:
          mayRun(context.person, SAVERS) &&
          (context.surface.name === "chat" || signedIn(context.surface)),
      },
    };
  },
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
    "Forgets a connection and its key at once. Functions that read through it fail from then on. To end the key itself, revoke it in the tool too.",
  input: Type.Object({ connection: ConnectionId }, { additionalProperties: false }),
  output: ConnectionChanged,
  effects: "write",
  ...SAVERS,
  ...IN_PERSON,
  run: async ({ connection: id }, context) => {
    await savedInPerson(context).remove(id);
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

const connectionShare = defineCommand({
  name: "connection.share",
  description:
    "Sets which people and groups may run the functions that make changes through a connection, beside developers and admins, who always may. For admins. Replaces whoever was named before, and holds from the next run, so a routine of someone left out stops making changes.",
  input: Type.Object(
    { connection: ConnectionId, ...NamedUsers.properties },
    { additionalProperties: false },
  ),
  output: ConnectionChanged,
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: false,
  run: async ({ connection: id, people, groups }, context) => {
    const connections = live(context);
    if ((await connections.get(id))?.changes !== true) {
      throw new CommandError(
        "invalid_input",
        `${id} isn't a connection that makes changes. Anyone who can run a function may read through one.`,
      );
    }
    const checked = await checkAudience(context, { people, groups, workspace: false });
    await connections.share(id, { people: checked.people, groups: checked.groups });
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
