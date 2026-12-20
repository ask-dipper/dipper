// An MCP client's OAuth sign-in for tests, through Better Auth's real routes: the app's client file
// is served without the network, a person signs in and allows the app, and the app trades its code
// and later its refresh token for access tokens.
import { createHash } from "node:crypto";
import { expect } from "bun:test";
import type { Reply } from "./http-harness.ts";
import { call, signInAs, start, type Started, type Ways } from "./sign-in-harness.ts";

/** An MCP client, named by the address of the client file it publishes. */
export interface App {
  readonly clientId: string;
  readonly callback: string;
  readonly name: string;
}

/** An app at this made-up host, such as app.example. */
function appAt(host: string, name: string): App {
  return {
    clientId: `https://${host}/oauth/client.json`,
    callback: `https://${host}/callback`,
    name,
  };
}

/** The app tests connect, unless they name another. */
const TEST_APP = appAt("app.example", "Test App");
export const CLIENT_ID = TEST_APP.clientId;
export const CALLBACK = TEST_APP.callback;
const VERIFIER = "a-code-verifier-that-is-long-enough-for-pkce-0123456789";

/** A second app, for tests where one app's access must not touch another's. */
export const OTHER_APP = appAt("other.example", "Other App");

const APPS = [TEST_APP, OTHER_APP];

/** Serves an app's client file, as the app publishes it at its client ID. */
async function clientFile(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  const app = APPS.find(({ clientId }) => clientId === url);
  if (app === undefined) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  const file = {
    client_id: app.clientId,
    client_name: app.name,
    redirect_uris: [app.callback],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
  return Promise.resolve(Response.json(file, { headers: { "cache-control": "max-age=3600" } }));
}

/** Starts sign-in where the test apps can connect. */
export const startWithApp = async (ways: Ways = {}): Promise<Started> =>
  start({ ...ways, fetchClientFile: clientFile });

/** The path of the request an app sends a person's browser to, to start sign-in. */
export function authorizePath(
  started: Started,
  scope = "read offline_access",
  app: App = TEST_APP,
): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: app.clientId,
    redirect_uri: app.callback,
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
export async function exchangeCode(
  started: Started,
  callback: URL,
  app: App = TEST_APP,
): Promise<Reply> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: callback.searchParams.get("code") ?? "",
    redirect_uri: app.callback,
    client_id: app.clientId,
    code_verifier: VERIFIER,
    resource: `${started.baseUrl}/mcp`,
  });
  return call(started.port, "/api/auth/oauth2/token", form.toString());
}

/** Trades the app's refresh token for a new access token, as the app does when one expires. */
export async function refreshToken(
  started: Started,
  refresh: string,
  app: App = TEST_APP,
): Promise<Reply> {
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refresh,
    client_id: app.clientId,
    resource: `${started.baseUrl}/mcp`,
  });
  return call(started.port, "/api/auth/oauth2/token", form.toString());
}

/** Gives up a token at the revocation route, as an app does when the person disconnects it. */
export async function revokeToken(
  started: Started,
  token: string,
  app: App = TEST_APP,
): Promise<Reply> {
  const form = new URLSearchParams({ token, client_id: app.clientId });
  return call(started.port, "/api/auth/oauth2/revoke", form.toString());
}

async function tokensFor(started: Started, callback: URL, app: App): Promise<[string, string]> {
  const reply = await exchangeCode(started, callback, app);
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
  /** The app that connects: the test app, unless given. */
  readonly app?: App;
  /** The session of someone already signed in. Left out, Sam signs in. */
  readonly cookie?: string;
}

/**
 * Signs Sam in, allows the app, and returns its callback. The app asks for
 * `asked` scopes, and Sam allows `granted`, or all of them.
 */
export async function approve(
  started: Started,
  scopes: Asked = {},
): Promise<{ cookie: string; callback: URL }> {
  const app = scopes.app ?? TEST_APP;
  const cookie = scopes.cookie ?? (await signInAs(started, "sam@acme.com"));
  const path = authorizePath(started, scopes.asked, app);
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
  expect(callback.origin + callback.pathname).toBe(app.callback);
  expect(callback.searchParams.get("state")).toBe("app-state");
  return { cookie, callback };
}

/**
 * Connects an app the person already allowed, as on a second device: the browser goes straight
 * back to the app, with no consent page.
 */
export async function connectAgain(
  started: Started,
  cookie: string,
  app: App = TEST_APP,
): Promise<{ token: string; refresh: string }> {
  const path = authorizePath(started, undefined, app);
  const callback = next(await call(started.port, path, undefined, { cookie }));
  expect(callback.origin + callback.pathname).toBe(app.callback);
  const [token, refresh] = await tokensFor(started, callback, app);
  return { token, refresh };
}

/** Connects the app as Sam: the session that allowed it, its access token and its refresh token. */
export async function connect(
  started: Started,
  scopes: Asked = {},
): Promise<{ cookie: string; token: string; refresh: string }> {
  const { cookie, callback } = await approve(started, scopes);
  const [token, refresh] = await tokensFor(started, callback, scopes.app ?? TEST_APP);
  return { cookie, token, refresh };
}
