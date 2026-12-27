// The fetch a sign-in uses (concept/mcp-servers.md#sign-ins-and-keys). What it posts holds codes,
// refresh tokens, and client secrets, and the MCP server names where to post them. So a client
// secret goes only to the provider the admin saw as they saved it, and a refusal passes on only its
// error code: the MCP library puts the rest of a refusal in its log and its error messages.
import type { FetchLike } from "@modelcontextprotocol/client";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { parsedJson } from "../json.ts";

/** What a provider gives for a code, a refresh token, or a new client. */
const Granted = Type.Union([
  Type.Object({ access_token: Type.String() }),
  Type.Object({ client_id: Type.String() }),
]);
const Refused = Type.Object({ error: Type.String({ pattern: "^[a-z_]{1,64}$" }) });

/** The reply to a post, as it came when it grants something, or else as its error code alone. */
async function withoutItsWords(response: Response): Promise<Response> {
  const text = await response.text();
  const body = parsedJson(text);
  if (response.ok && Value.Check(Granted, body)) {
    const headers = { "content-type": "application/json" };
    return new Response(text, { status: response.status, headers });
  }
  const error = Value.Check(Refused, body) ? body.error : "server_error";
  return Response.json({ error }, { status: response.ok ? 400 : response.status });
}

export interface SignInFetchOptions {
  readonly signal: AbortSignal;
  /** The only host a post may go to, when a client secret is among what it holds. */
  readonly onlyTo?: string | undefined;
}

export function signInFetch(fetch: FetchLike, { signal, onlyTo }: SignInFetchOptions): FetchLike {
  return async (url, init) => {
    if (init?.method !== "POST") {
      return fetch(url, { ...init, signal });
    }
    const { host } = new URL(url);
    if (onlyTo !== undefined && host !== onlyTo) {
      const message = `The server now sends sign-ins to ${host}, not ${onlyTo}. An admin has to check it and save the client secret again in Settings → MCP servers.`;
      throw new CommandError("conflict", message);
    }
    return withoutItsWords(await fetch(url, { ...init, signal }));
  };
}
