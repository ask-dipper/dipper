// The token commands (concept/external-mcp.md): each person makes, lists, and revokes their own
// tokens, and admins list and revoke everyone's. Only someone signed in to the web app or
// on a CLI that may write reaches the store, so Claude, ChatGPT, and scripts can't, and an agent
// never makes a token (concept/commands.md).
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { NewToken, RevokedToken, TokenDays, TokenInfo, type TokenStore } from "../access/tokens.ts";
import { knownScopes } from "../access/grants.ts";
import { auditEnded, credentialStore, ownerOf, revocableBy } from "./sign-in-store.ts";

const storeOf = (context: Context): TokenStore =>
  credentialStore(context, context.tokens, "tokens");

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
  example: { name: "Nightly export", days: 30 },
  run: async ({ name, days }, context) => {
    const made = await storeOf(context).create(context.person.email, name.trim(), days);
    const { id, expiresAt: expires } = made;
    context.auditDetails?.({ grant: "token", id, scopes: knownScopes(["read"]), expires });
    return { result: made };
  },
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
    const owner = ownerOf(context, everyone, "tokens");
    return { result: await storeOf(context).list(owner) };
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
    const ended = await storeOf(context).revoke(id, revocableBy(context));
    if (ended === undefined) {
      // Never repeat the ID: someone may have pasted the token itself.
      throw new CommandError("not_found", "You have no token with that ID.");
    }
    auditEnded(context, ended);
    return { result: { id } };
  },
});
