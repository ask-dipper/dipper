// Signing in to MCP servers, and the shared keys and client secrets admins save
// (concept/mcp-servers.md#sign-ins-and-keys). All of it happens in the web app's Settings or on
// the CLI, so no secret or sign-in passes through a model.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readMcpServers, serverNamed, type McpServer } from "../mcp/file.ts";
import {
  McpChanged,
  McpPage,
  McpProvider,
  McpServerId,
  McpSignIn,
  McpSignedIn,
  McpSignInStarted,
} from "../mcp/schema.ts";
import {
  connectsAs,
  MCP_MANAGERS,
  mcpInPerson,
  mcpPerson,
  mcpServer,
  refuseSignInClient,
} from "./mcp-access.ts";

const IN_PERSON = { mcp: false, agent: false, webSession: true } as const;

export const mcpSignInStart = defineCommand({
  name: "mcp.signin.start",
  description:
    "Starts signing you in to an MCP server as yourself, and gives the provider's page to open in the browser where you are signed in to Dipper, which finishes it.",
  input: Type.Object({ server: McpServerId, page: McpPage }, { additionalProperties: false }),
  output: McpSignInStarted,
  effects: "write",
  role: "viewer",
  ...IN_PERSON,
  run: async ({ server: id, page }, context) => {
    const mcp = mcpInPerson(context);
    const server = await mcpServer(context, id);
    if (server.signIn !== "person") {
      throw new CommandError("invalid_input", `People don't sign in to ${server.title}.`);
    }
    const url = await mcp.startSignIn(server, { person: mcpPerson(context), page });
    return { result: { url } };
  },
});

const FromProvider = Type.String({ maxLength: 8000 });

export const mcpSignInFinish = defineCommand({
  name: "mcp.signin.finish",
  description: "Finishes a sign-in to an MCP server with what its provider sent you back with.",
  input: Type.Object(
    {
      state: FromProvider,
      code: Type.Optional(FromProvider),
      iss: Type.Optional(FromProvider),
      error: Type.Optional(FromProvider),
    },
    { additionalProperties: false },
  ),
  output: McpSignedIn,
  effects: "write",
  role: "viewer",
  ...IN_PERSON,
  run: async (back, context) => {
    const { server, page } = await mcpInPerson(context).finishSignIn(mcpPerson(context), back);
    return { result: { server: server.id, title: server.title, page } };
  },
});

export const mcpSignOut = defineCommand({
  name: "mcp.signout",
  description:
    "Signs you out of an MCP server: Dipper forgets your sign-in to it. To end it at the provider too, remove Dipper from the apps in your account there.",
  input: Type.Object({ server: McpServerId }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  role: "viewer",
  ...IN_PERSON,
  run: async ({ server: id }, context) => {
    // Someone who may not use the server any more can still end their sign-in to it.
    const server = serverNamed(await readMcpServers(context.repoDir), id);
    await mcpInPerson(context).signOut(server, mcpPerson(context));
    return { result: { server: id } };
  },
});

export const mcpProviderGet = defineCommand({
  name: "mcp.provider.get",
  description:
    "Finds the address an MCP server's sign-in sends its OAuth client's secret to, for an admin to check before saving it.",
  input: Type.Object({ server: McpServerId }, { additionalProperties: false }),
  output: McpProvider,
  effects: "read",
  ...MCP_MANAGERS,
  ...IN_PERSON,
  run: async ({ server: id }, context) => {
    const mcp = mcpInPerson(context);
    return { result: { host: await mcp.provider(await mcpServer(context, id)) } };
  },
});

/** The server, unless it changed since the admin saw it. */
async function serverAsSeen(
  context: Context,
  id: string,
  saw: Parameters<typeof connectsAs>[1],
): Promise<McpServer> {
  const server = await mcpServer(context, id);
  if (!connectsAs(server, saw)) {
    throw new CommandError(
      "conflict",
      `Someone changed how Dipper connects to ${server.title}. Reload the page and check it first.`,
    );
  }
  return server;
}

export const mcpSecretSet = defineCommand({
  name: "mcp.secret.set",
  description:
    "Saves the key everyone shares for an MCP server, or the secret of the OAuth client an admin registered for it. Google's servers with the same client share its secret. Nobody can read it again.",
  input: Type.Object(
    {
      server: McpServerId,
      secret: Type.String({ pattern: "^\\S+$", maxLength: 8000 }),
      /** The server as the admin saw it, so a secret can't go to what someone just made of it. */
      url: Type.String(),
      signIn: McpSignIn,
      clientId: Type.Optional(Type.String()),
      /** For a client secret, the host mcp.provider.get gave, as the admin saw it. */
      provider: Type.Optional(Type.String()),
    },
    { additionalProperties: false },
  ),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  ...IN_PERSON,
  run: async ({ server: id, secret, provider, ...saw }, context) => {
    const mcp = mcpInPerson(context);
    const server = await serverAsSeen(context, id, saw);
    if (server.signIn === "none") {
      throw new CommandError("invalid_input", `${server.title} takes no key.`);
    }
    refuseSignInClient(context, server.clientId);
    await mcp.saveSecret(server, { secret, by: context.person.email, provider });
    // Asking the provider takes a while, in which the server may have gone or got another client.
    const servers = await readMcpServers(context.repoDir);
    if (!servers.some((each) => each.id === id)) {
      await mcp.forgetServer(id);
    }
    await mcp.removeUnused(server, servers);
    await serverAsSeen(context, id, saw);
    return { result: { server: id } };
  },
});

export const mcpSecretRemove = defineCommand({
  name: "mcp.secret.remove",
  description:
    "Removes an MCP server's shared key, or the secret of its OAuth client, for every server that shares it.",
  input: Type.Object({ server: McpServerId }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  ...IN_PERSON,
  run: async ({ server: id }, context) => {
    await mcpInPerson(context).removeSecret(await mcpServer(context, id));
    return { result: { server: id } };
  },
});
