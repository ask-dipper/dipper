// The MCP servers the workspace's chat can use, and the limits on their tools: mcp.list,
// mcp.server.*, mcp.limit.set, and mcp.choice.set (concept/mcp-servers.md).
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { NamedUsers } from "../access/named-users.ts";
import { mayRun } from "../calls/command.ts";
import { mayUseServer } from "../mcp/users.ts";
import { checkAudience } from "../library/audience.ts";
import { CommandError } from "../errors.ts";
import { inTurn } from "../in-turn.ts";
import {
  addMcpServer,
  editMcpServer,
  limitMcpServer,
  type McpServerFields,
  removeMcpServer,
  shareMcpServer,
} from "../mcp/edit.ts";
import { type McpServer, readMcpServers } from "../mcp/file.ts";
import type { McpIcon } from "../mcp/icon.ts";
import { KNOWN_MCP_SERVERS, providerApp, withClientOf } from "../mcp/known.ts";
import { changedUses, looserThan, NEW_LIMITS, NO_CHOICES } from "../mcp/policy.ts";
import {
  type KnownMcpServer,
  McpChanged,
  McpServerId,
  McpServerList,
  McpSignIn,
  type McpServerView,
  type McpUses,
  McpChoiceChange,
  type McpUse,
  McpUsesChange,
  ONE_LINE,
} from "../mcp/schema.ts";
import type { McpServers } from "../mcp/service.ts";
import { NOTHING } from "../strict.ts";
import {
  connectsAs,
  MCP_MANAGERS,
  mcpChoicesOf,
  mcpPerson,
  mcpServer,
  mcpSigner,
  refuseSignInClient,
} from "./mcp-access.ts";

/** A server Dipper knows, with what this workspace adds to its setup. */
function knownHere(
  context: Context,
  known: KnownMcpServer,
  servers: readonly McpServer[],
): KnownMcpServer {
  const redirectUrl = context.mcp?.redirectUrl;
  const app = redirectUrl === undefined ? undefined : providerApp(known, redirectUrl);
  return {
    ...known,
    ...clientFor(context, known, servers),
    ...(app === undefined ? {} : { app }),
  };
}

async function setupOf(
  context: Context,
  server: McpServer,
  servers: readonly McpServer[],
): Promise<NonNullable<McpServerView["setup"]>> {
  const { scopes, clientId, keyHeader } = server;
  const secret = await context.mcp?.secret(server);
  const sharedWith = withClientOf(server, servers)
    .filter((each) => each.clientId === clientId && each.id !== server.id)
    .map((each) => each.title);
  return {
    scopes: [...scopes],
    ...(clientId === undefined ? {} : { clientId }),
    ...(keyHeader === undefined ? {} : { keyHeader }),
    ...(secret === undefined ? {} : { secret }),
    ...(sharedWith.length === 0 ? {} : { sharedWith }),
    ...(clientId !== undefined && clientId === context.mcp?.signInClientId
      ? { usesSignInClient: true as const }
      : {}),
  };
}

async function viewOf(
  context: Context,
  server: McpServer,
  servers: readonly McpServer[],
): Promise<McpServerView> {
  const { id, title, url, signIn, limits, users } = server;
  const signer = (await mcpSigner(context, server)) ?? mcpPerson(context);
  return {
    id,
    title,
    url,
    signIn,
    limits,
    ...(users === undefined ? {} : { users }),
    mine: (await mcpChoicesOf(context, signer)).get(id) ?? NO_CHOICES,
    status: (await context.mcp?.status(server, signer)) ?? { state: "unavailable" },
    ...(mayRun(context.person, MCP_MANAGERS)
      ? { setup: await setupOf(context, server, servers) }
      : {}),
  };
}

/** The client a new server uses, where another of the same provider's servers has one. */
function clientFor(
  { mcp }: Context,
  server: Pick<McpServer, "url" | "signIn">,
  servers: readonly McpServer[],
): { readonly clientId?: string } {
  const first = withClientOf(server, servers).find(
    ({ clientId }) => clientId !== mcp?.signInClientId,
  );
  return first === undefined ? {} : { clientId: first.clientId };
}

export const mcpList = defineCommand({
  name: "mcp.list",
  description:
    "Lists the MCP servers the workspace added, such as a helpdesk or a mailbox, whether you are signed in to each, and what the workspace and you allow their tools to do.",
  guidance:
    "Read it to see which outside tools this person can use now. A server whose status is sign_in needs them to sign in as themselves in Settings, MCP sign-ins: say so and link to /settings/mcp.",
  input: NOTHING,
  output: McpServerList,
  effects: "read",
  role: "viewer",
  mcp: false,
  run: async (_input, context) => {
    const servers = await readMcpServers(context.repoDir);
    const manages = mayRun(context.person, MCP_MANAGERS);
    const added = new Set(servers.flatMap(({ id, url }) => [id, url]));
    const redirectUrl = manages ? context.mcp?.redirectUrl : undefined;
    return {
      result: {
        servers: await Promise.all(
          servers
            .filter((each) => mayUseServer(context.person, each))
            .map(async (each) => viewOf(context, each, servers)),
        ),
        known: manages
          ? KNOWN_MCP_SERVERS.filter(({ id, url }) => !added.has(id) && !added.has(url)).map(
              (known) => knownHere(context, known, servers),
            )
          : [],
        ...(redirectUrl === undefined ? {} : { redirectUrl }),
      },
    };
  },
});

const Title = Type.String({
  pattern: ONE_LINE,
  maxLength: 60,
  description: "The name people see, such as Helpdesk.",
});
const Url = Type.String({
  pattern: "^[!-~]+$",
  maxLength: 500,
  description: "The server's https address, such as https://mcp.example.com/mcp.",
});
const Scopes = Type.Array(Type.String({ pattern: "^\\S+$" }), {
  maxItems: 100,
  description:
    "The OAuth scopes to ask for. Leave out to ask for what the server suggests. Google needs them.",
});
const ClientId = Type.String({
  pattern: "^\\S+$",
  maxLength: 500,
  description:
    "The ID of the OAuth client an admin registered with the provider, for one that takes no new apps by itself, such as Google. It isn't secret. Its secret is saved in Settings.",
});
const KeyHeader = Type.String({
  pattern: "^[A-Za-z][A-Za-z0-9-]{0,60}$",
  description: "The header a shared key goes in, when it isn't a bearer token in Authorization.",
});

const NewServer = Type.Object(
  {
    server: McpServerId,
    title: Type.Optional(Title),
    url: Type.Optional(Url),
    signIn: Type.Optional(McpSignIn),
    scopes: Type.Optional(Scopes),
    clientId: Type.Optional(ClientId),
    keyHeader: Type.Optional(KeyHeader),
  },
  { additionalProperties: false },
);

/** What Dipper knows of the server. Its scopes are only for its own address and sign-in. */
function knownFields(input: Static<typeof NewServer>): Partial<McpServerFields> {
  const known = KNOWN_MCP_SERVERS.find(({ id }) => id === input.server);
  if (known === undefined) {
    return {};
  }
  const { title, url, signIn, scopes } = known;
  const same = (input.url ?? url) === url && (input.signIn ?? signIn) === "person";
  return { title, url, signIn, ...(same ? { scopes } : {}) };
}

/** What to add: what the caller gave, over what Dipper knows of the server. */
function newServer(
  context: Context,
  input: Static<typeof NewServer>,
  servers: readonly McpServer[],
): McpServerFields {
  const { title, url, signIn = "person", ...rest } = { ...knownFields(input), ...input };
  if (title === undefined || url === undefined) {
    const ids = KNOWN_MCP_SERVERS.map(({ id }) => id).join(", ");
    throw new CommandError(
      "invalid_input",
      `Dipper doesn't know a server ${input.server}, so give its title and url. It knows ${ids}.`,
    );
  }
  return { ...clientFor(context, { url, signIn }, servers), ...rest, title, url, signIn };
}

/**
 * Forgets the sign-ins, the key, and everyone's own settings for a server. A client secret it
 * shares stays while another server uses it.
 */
async function forgetServer(context: Context, server: McpServer): Promise<void> {
  const { id } = server;
  await context.mcp?.forgetServer(id);
  await context.mcpChoices?.forget(id);
  const others = (await readMcpServers(context.repoDir)).filter((each) => each.id !== id);
  await context.mcp?.removeUnused(server, others);
}

export const mcpServerAdd = defineCommand({
  name: "mcp.server.add",
  description:
    "Adds an MCP server for the workspace's chat to use, in mcp.yaml. Give a server Dipper knows by its ID alone, such as gorgias, or any other with a title and address. New tools that only read run without asking, and all others ask first.",
  guidance:
    "Use when a developer or admin wants the chat to reach another service through MCP. Read mcp.list first: known holds the servers Dipper has settings for, with what each needs. Never take a key or secret in chat. Google's servers share one client: where known gives a clientId, leave clientId out and Dipper uses that one. Where known gives an app and they have no client ID yet, don't add the server or write out the app's address or manifest: send them to Settings, MCP servers, Add server, which opens the provider's page with the app filled in. After adding, tell them to open Settings, MCP servers to save a key or client secret if it needs one, and that each person signs in for themselves in Settings, MCP sign-ins.",
  example: { server: "gorgias" },
  input: NewServer,
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  run: async (input, context) => {
    const fields = newServer(context, input, await readMcpServers(context.repoDir));
    refuseSignInClient(context, fields.clientId);
    await addMcpServer(context, input.server, fields);
    // One of the same ID may have been taken out by hand, which leaves its sign-ins and key.
    await forgetServer(context, await mcpServer(context, input.server));
    return { result: { server: input.server } };
  },
});

export const mcpServerEdit = defineCommand({
  name: "mcp.server.edit",
  description:
    "Changes an MCP server's title, address, or way of signing in. After its address changes, saved keys and sign-ins stop working and people sign in again.",
  input: Type.Object(
    {
      server: McpServerId,
      title: Type.Optional(Title),
      url: Type.Optional(Url),
      signIn: Type.Optional(McpSignIn),
      scopes: Type.Optional(Type.Union([Scopes, Type.Null()])),
      clientId: Type.Optional(Type.Union([ClientId, Type.Null()])),
      keyHeader: Type.Optional(Type.Union([KeyHeader, Type.Null()])),
    },
    { additionalProperties: false },
  ),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  run: async ({ server: id, ...fields }, context) => {
    refuseSignInClient(context, fields.clientId);
    const before = await mcpServer(context, id);
    await editMcpServer(context, id, fields);
    const servers = await readMcpServers(context.repoDir);
    if (!servers.some((each) => each.id === id && connectsAs(each, before))) {
      context.mcp?.endSignIns(id);
    }
    await context.mcp?.removeUnused(before, servers);
    return { result: { server: id } };
  },
});

export const mcpServerRemove = defineCommand({
  name: "mcp.server.remove",
  description:
    "Removes an MCP server from the workspace, with its limits, its shared key, and everyone's sign-ins to it. It changes nothing in the service itself.",
  input: Type.Object({ server: McpServerId }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  run: async ({ server: id }, context) => {
    const server = await mcpServer(context, id);
    await removeMcpServer(context, id);
    await forgetServer(context, server);
    return { result: { server: id } };
  },
});

export const mcpServerShare = defineCommand({
  name: "mcp.server.share",
  description:
    "Sets which people and groups may use an MCP server, beside developers and admins, who always may. Replaces whoever was named before. With everyone: true, the whole workspace may, as for a new server. Holds from the next call, in routines too.",
  guidance:
    "Use when a service should be for one team, such as a helpdesk for support. Read mcp.list first for who may use it now.",
  example: { server: "helpdesk", people: [], groups: ["support"] },
  input: Type.Union([
    Type.Object({ server: McpServerId, ...NamedUsers.properties }, { additionalProperties: false }),
    Type.Object(
      { server: McpServerId, everyone: Type.Literal(true) },
      { additionalProperties: false },
    ),
  ]),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  run: async (input, context) => {
    const { server } = input;
    if ("everyone" in input) {
      await shareMcpServer(context, server, null);
      return { result: { server } };
    }
    const { people, groups } = input;
    const named = await checkAudience(context, { people, groups, workspace: false });
    await shareMcpServer(context, server, { people: named.people, groups: named.groups });
    return { result: { server } };
  },
});

export const mcpLimitSet = defineCommand({
  name: "mcp.limit.set",
  description:
    "Sets what an MCP server's tools may do for everyone: run without asking, ask first, or never run. One setting covers the tools that only read and one covers the rest, and single tools can differ. The setting holds everywhere, routines included.",
  guidance:
    "To turn off a server's write tools, set changes to never. Use tools only for ones that should differ from their group, by the exact names mcp.tool.find gives. Say which tools a change affects before asking.",
  example: { server: "helpdesk", changes: "never" },
  input: Type.Object({ server: McpServerId, ...McpUsesChange }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  run: async ({ server, ...change }, context) => {
    await limitMcpServer(context, server, change);
    return { result: { server } };
  },
});

/** Refuses a choice the workspace's limit already rules out, which would do nothing. */
function refuseLooser(limits: McpUses, change: McpChoiceChange): void {
  // A tool's kind isn't known here, so one with no limit of its own is checked against the freer
  // of the groups' limits. The stricter setting applies to each call either way.
  const freer = looserThan(limits.reads, limits.changes) ? limits.reads : limits.changes;
  const chosen: (readonly [McpUse | null | undefined, McpUse])[] = [
    [change.reads, limits.reads],
    [change.changes, limits.changes],
    ...Object.entries(change.tools ?? {}).map(([name, use]) => {
      const own = Object.hasOwn(limits.tools, name) ? limits.tools[name] : undefined;
      return [use, own ?? freer] as const;
    }),
  ];
  if (chosen.some(([use, limit]) => typeof use === "string" && looserThan(use, limit))) {
    throw new CommandError(
      "forbidden",
      "The workspace's limit is stricter than that. You can only tighten it for yourself.",
    );
  }
}

export const mcpChoiceSet = defineCommand({
  name: "mcp.choice.set",
  description:
    "Sets what an MCP server's tools may do in your own chats and routines, within the workspace's limits. The stricter of the two applies.",
  example: { server: "helpdesk", reads: "ask" },
  input: Type.Object({ server: McpServerId, ...McpChoiceChange }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  role: "viewer",
  mcp: false,
  run: async ({ server: id, ...change }, context) => {
    const { mcpChoices } = context;
    if (mcpChoices === undefined) {
      throw new CommandError("not_set_up", "Dipper has nowhere to keep your settings here.");
    }
    const server = await mcpServer(context, id);
    refuseLooser(server.limits, change);
    const person = mcpPerson(context);
    // Each change reads the settings and writes them all, so two at once would lose one.
    await inTurn(`mcp-choice:${person}:${id}`, context.signal, async () => {
      const before = (await mcpChoices.list(person)).get(id) ?? NO_CHOICES;
      const uses = changedUses(before, change);
      await mcpChoices.set(person, { server: id, uses, at: context.now().toISOString() });
    });
    return { result: { server: id } };
  },
});

/**
 * The picture of a server the workspace added, or of one Dipper knows, for the web app. It isn't a
 * command: a picture is no use to an agent or a script.
 */
export async function mcpIconOf(
  mcp: Pick<McpServers, "icon">,
  repoDir: string,
  id: string,
): Promise<McpIcon | undefined> {
  const added = (await readMcpServers(repoDir)).find((server) => server.id === id);
  const known = KNOWN_MCP_SERVERS.find((server) => server.id === id);
  const server =
    added ?? (known === undefined ? undefined : { scopes: [], limits: NEW_LIMITS, ...known });
  return server === undefined ? undefined : mcp.icon(server);
}
