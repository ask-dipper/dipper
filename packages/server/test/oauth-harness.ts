// An MCP client's OAuth sign-in for tests, through Better Auth's real routes: the app's client file
// is served without the network, a person signs in and allows the app, and the app trades its code
// and later its refresh token for access tokens.
import { createHash } from "node:crypto";
import { expect } from "bun:test";
import type { Reply } from "./http-harness.ts";
import { call, signInAs, start, type Site, type Started, type Ways } from "./sign-in-harness.ts";

/** The app that connects, named by the address of the client file it publishes. */
export const CLIENT_ID = "https://app.example/oauth/client.json";
export const CALLBACK = "https://app.example/callback";
const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";

/** Serves the app's client file, as the app publishes it at its client ID. */
export async function clientFile(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== CLIENT_ID) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  const file = {
    client_id: CLIENT_ID,
    client_name: "Test App",
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
  return Promise.resolve(Response.json(file, { headers: { "cache-control": "max-age=3600" } }));
}

/** Starts sign-in where the app can connect. */
export const startWithApp = async (ways: Ways = {}): Promise<Started> =>
  start({ ...ways, fetchClientFile: clientFile });

/** The path of the request an app sends a person's browser to, to start sign-in. */
export function authorizePath(started: Site, scope = "read offline_access"): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK,
    scope,
    state: "app-state",
    code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${started.baseUrl}/mcp`,
  });
  return `/api/auth/oauth2/authorize?${query.toString()}`;
}

/** A string field of a JSON reply. */
export function field(body: unknown, name: string): string {
  const value: unknown =
    typeof body === "object" && body !== null && name in body
      ? Object.entries(body).find(([key]) => key === name)?.[1]
      : undefined;
  return typeof value === "string" ? value : "";
}

/** Where a reply sends the browser, from its Location header or its JSON. */
export function next(reply: Reply): URL {
  const location = reply.headers["location"];
  const url = typeof location === "string" ? location : field(JSON.parse(reply.body), "url");
  return new URL(url, "http://127.0.0.1");
}

/** Trades the code in the app's callback for an access and a refresh token, as the app does. */
export async function exchangeCode(started: Site, callback: URL): Promise<Reply> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: callback.searchParams.get("code") ?? "",
    redirect_uri: CALLBACK,
    client_id: CLIENT_ID,
    code_verifier: VERIFIER,
    resource: `${started.baseUrl}/mcp`,
  });
  return call(started.port, "/api/auth/oauth2/token", form.toString());
}

/** Trades the app's refresh token for a new access token, as the app does when one expires. */
export async function refreshToken(started: Site, refresh: string): Promise<Reply> {
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refresh,
    client_id: CLIENT_ID,
    resource: `${started.baseUrl}/mcp`,
  });
  return call(started.port, "/api/auth/oauth2/token", form.toString());
}

/** Withdraws one offline grant through the provider's public revocation endpoint. */
export async function revoke(started: Site, refresh: string): Promise<Reply> {
  const request = new URLSearchParams({
    token: refresh,
    token_type_hint: "refresh_token",
    client_id: CLIENT_ID,
  });
  return call(started.port, "/api/auth/oauth2/revoke", request.toString());
}

async function tokensFor(started: Site, callback: URL): Promise<[string, string]> {
  const reply = await exchangeCode(started, callback);
  expect(reply.status).toBe(200);
  const tokens: unknown = JSON.parse(reply.body);
  const pair: [string, string] = [field(tokens, "access_token"), field(tokens, "refresh_token")];
  expect(pair).not.toContain("");
  return pair;
}

export interface Asked {
  /** The scopes the app asks for. */
  readonly asked?: string;
  /** The scopes the person allows: all that were asked, unless given. */
  readonly granted?: string;
  /** The session of someone already signed in. Left out, Sam signs in. */
  readonly cookie?: string;
}

/**
 * Signs Sam in, allows the app, and returns its callback. The app asks for
 * `asked` scopes, and Sam allows `granted`, or all of them.
 */
export async function approve(
  started: Site,
  scopes: Asked = {},
): Promise<{ cookie: string; callback: URL }> {
  const cookie = scopes.cookie ?? (await signInAs(started, "sam@acme.com"));
  const path = authorizePath(started, scopes.asked);
  const asked = await call(started.port, path, undefined, { cookie });
  const allow = next(asked);
  expect(allow.pathname).toBe("/connect/allow");
  const answer = { accept: true, oauth_query: allow.search.slice(1) };
  const allowed = await call(
    started.port,
    "/api/auth/oauth2/consent",
    scopes.granted === undefined ? answer : { ...answer, scope: scopes.granted },
    { cookie },
  );
  const callback = next(allowed);
  expect(callback.origin + callback.pathname).toBe(CALLBACK);
  expect(callback.searchParams.get("state")).toBe("app-state");
  return { cookie, callback };
}

/** Connects the app as Sam: the session that allowed it, its access token and its refresh token. */
export async function connect(
  started: Site,
  scopes: Asked = {},
): Promise<{ cookie: string; token: string; refresh: string }> {
  const { cookie, callback } = await approve(started, scopes);
  const [token, refresh] = await tokensFor(started, callback);
  return { cookie, token, refresh };
}
