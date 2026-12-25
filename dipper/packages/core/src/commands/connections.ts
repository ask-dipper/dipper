// connection.* (concept/connections.md): the outside APIs functions can read, whose keys developers
// and admins save. A key is typed in Settings or at a terminal, so it never passes through a model,
// and no command gives it back.
import Type from "typebox";
import { mayRun } from "../calls/command.ts";
import { defineCommand, type Context } from "../command.ts";
import { savedProblem } from "../connections/rules.ts";
import {
  BEARER,
  ConnectionChanged,
  ConnectionFields,
  ConnectionId,
  ConnectionList,
  ReadAnswer,
  ReadRequest,
} from "../connections/schema.ts";
import type { Connections } from "../connections/service.ts";
import { CommandError } from "../errors.ts";
import { workspaceFunctions } from "../functions/shared.ts";
import { connectionsIn } from "../functions/source.ts";
import { needsWebServer } from "../kept.ts";
import { credentialAllowsWrite, signedIn } from "../surface.ts";
import { MANAGERS } from "./access-change.ts";

const SAVERS = { ...MANAGERS, mcp: false } as const;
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
    "Lists the outside APIs that functions can read: each one's address, the paths where a POST only reads, who saved it, and the functions that use it. Never its key.",
  guidance:
    "Read this before you write a function that reads from another tool. When the tool isn't listed, a developer or an admin saves its key in [API settings](/settings/api). Never take a key in a message.",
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
        canSave: mayRun(context.person, SAVERS) && signedIn(context.surface),
      },
    };
  },
});

const connectionSave = defineCommand({
  name: "connection.save",
  description:
    "Saves an outside API's address and key, so published functions can read from it with dipper.http. The key only ever reads: Dipper refuses anything that could make a change. Use a key that is read-only in the tool itself too. Nobody can read it again.",
  input: Type.Object(
    {
      connection: ConnectionId,
      ...ConnectionFields,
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
  run: async (
    { connection: id, title, url, header = BEARER, reads = [], key, replace },
    context,
  ) => {
    const connections = savedInPerson(context);
    const problem = savedProblem({ url, header });
    if (problem !== undefined) {
      throw new CommandError("invalid_input", problem);
    }
    const saved = await connections.list();
    const taken = [...saved.connections.map((each) => each.id), ...saved.unreadable].includes(id);
    if (taken && replace !== true) {
      throw new CommandError(
        "conflict",
        `There already is a connection ${id}. Pick another ID, or pass replace: true to change it.`,
      );
    }
    const by = { savedBy: context.person.email, savedAt: context.now().toISOString() };
    await connections.save({ id, title, url, header, reads, ...by }, key);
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

/** Refuses a read by anything but a function people published, or someone who may save keys. */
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
  if (!inPerson(context) || !mayRun(person, SAVERS)) {
    throw new CommandError(
      "forbidden",
      "Only a published function run with function.run reads from an outside API. Save the code as a function first, and run it by itself, not from a script.",
    );
  }
}

const connectionRead = defineCommand({
  name: "connection.read",
  description:
    "Asks an outside API for something through a connection, as dipper.http does in a function: a GET, or a POST to a path saved as only reading. Gives the answer's status, headers and text.",
  example: { connection: "klaviyo", path: "/campaigns", params: { "page[size]": 10 } },
  input: ReadRequest,
  output: ReadAnswer,
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async (request, context) => {
    checkReader(context, request.connection);
    return { result: await live(context).read(request, context.signal) };
  },
});

export const connectionCommands = [
  connectionList,
  connectionSave,
  connectionRemove,
  connectionRead,
] as const;
