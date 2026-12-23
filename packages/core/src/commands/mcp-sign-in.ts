// Signing in to MCP servers, and the shared keys and client secrets admins save
// (concept/mcp-servers.md#sign-ins-and-keys). All of it happens in the web app's Settings, so no
// secret or sign-in passes through a model.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  McpChanged,
  McpPage,
  McpProvider,
  McpServerId,
  McpSignIn,
  McpSignedIn,
  McpSignInStarted,
} from "../mcp/schema.ts";
import { MCP_MANAGERS, mcpInWebApp, mcpPerson, mcpServer } from "./mcp-access.ts";

const WEB_ONLY = { mcp: false, agent: false, webSession: true } as const;

export const mcpSignInStart = defineCommand({
  name: "mcp.signin.start",
  description:
    "Starts signing you in to an MCP server as yourself, and gives the provider's page to open.",
  input: Type.Object({ server: McpServerId, page: McpPage }, { additionalProperties: false }),
  output: McpSignInStarted,
  effects: "write",
  role: "viewer",
  ...WEB_ONLY,
  run: async ({ server: id, page }, context) => {
    const mcp = mcpInWebApp(context);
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
  ...WEB_ONLY,
  run: async (back, context) => {
    const { server, page } = await mcpInWebApp(context).finishSignIn(mcpPerson(context), back);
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
  ...WEB_ONLY,
  run: async ({ server: id }, context) => {
    await mcpInWebApp(context).signOut(await mcpServer(context, id), mcpPerson(context));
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
  ...WEB_ONLY,
  run: async ({ server: id }, context) => {
    const mcp = mcpInWebApp(context);
    return { result: { host: await mcp.provider(await mcpServer(context, id)) } };
  },
});

export const mcpSecretSet = defineCommand({
  name: "mcp.secret.set",
  description:
    "Saves the key everyone shares for an MCP server, or the secret of the OAuth client an admin registered for it. Nobody can read it again.",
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
  ...WEB_ONLY,
  run: async ({ server: id, secret, provider, ...saw }, context) => {
    const mcp = mcpInWebApp(context);
    const server = await mcpServer(context, id);
    const { url, signIn, clientId } = server;
    if (url !== saw.url || signIn !== saw.signIn || clientId !== saw.clientId) {
      throw new CommandError(
        "conflict",
        `Someone changed how Dipper connects to ${server.title}. Reload the page and check it first.`,
      );
    }
    if (signIn === "none") {
      throw new CommandError("invalid_input", `${server.title} takes no key.`);
    }
    await mcp.saveSecret(server, { secret, by: context.person.email, provider });
    return { result: { server: id } };
  },
});

export const mcpSecretRemove = defineCommand({
  name: "mcp.secret.remove",
  description: "Removes an MCP server's shared key, or the secret of its OAuth client.",
  input: Type.Object({ server: McpServerId }, { additionalProperties: false }),
  output: McpChanged,
  effects: "write",
  ...MCP_MANAGERS,
  ...WEB_ONLY,
  run: async ({ server: id }, context) => {
    await mcpInWebApp(context).removeSecret(await mcpServer(context, id));
    return { result: { server: id } };
  },
});
