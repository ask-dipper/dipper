// The token commands (concept/external-mcp.md): each person makes, lists, and revokes their own
// tokens, and admins list and revoke everyone's. Only someone signed in to the web app reaches the
// store, so Claude, ChatGPT, and scripts can't, and an agent never makes a token
// (concept/commands.md).
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { signedIn } from "../surface.ts";
import { NewToken, RevokedToken, TokenDays, TokenInfo, type TokenStore } from "../access/tokens.ts";

function storeOf(context: Context): TokenStore {
  if (!signedIn(context.surface) || context.tokens === undefined) {
    throw new CommandError(
      "forbidden",
      "Only someone signed in to Dipper's web app can see or change tokens.",
    );
  }
  return context.tokens;
}

export const tokenCreate = defineCommand({
  name: "token.create",
  webSession: true,
  description:
    "Makes a personal API token that reads Dipper as you, for scripts and MCP clients such as Claude Code. The result holds the token, which nobody can see again.",
  input: Type.Object(
    {
      name: Type.String({
        pattern: "\\S",
        maxLength: 32,
        description: "What the token is for, such as Claude Code on my laptop.",
      }),
      days: TokenDays,
    },
    { additionalProperties: false },
  ),
  output: NewToken,
  effects: "write",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async ({ name, days }, context) => ({
    result: await storeOf(context).create(context.person.email, name.trim(), days),
  }),
});

export const tokenList = defineCommand({
  name: "token.list",
  webSession: true,
  description: "Lists your API tokens, or everyone's for an admin, without the tokens themselves.",
  input: Type.Object(
    {
      everyone: Type.Optional(
        Type.Boolean({ description: "Lists every person's tokens. Admins only." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(TokenInfo),
  effects: "read",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async ({ everyone = false }, context) => {
    if (everyone && !context.person.admin) {
      throw new CommandError("forbidden", "Only admins can list everyone's tokens.");
    }
    return { result: await storeOf(context).list(everyone ? undefined : context.person.email) };
  },
});

export const tokenRevoke = defineCommand({
  name: "token.revoke",
  webSession: true,
  description: "Revokes one of your API tokens, or anyone's for an admin, so it stops working.",
  input: Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
  output: RevokedToken,
  effects: "write",
  role: "viewer",
  mcp: false,
  agent: false,
  run: async ({ id }, context) => {
    const { person } = context;
    if (!(await storeOf(context).revoke(id, person.admin ? undefined : person.email))) {
      throw new CommandError("not_found", `You have no token with the ID ${id}.`);
    }
    return { result: { id } };
  },
});
