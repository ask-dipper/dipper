// Signing in to an MCP server as a person, with OAuth (concept/mcp-servers.md#signing-in). The MCP
// library finds the server's provider, registers Dipper with it, and trades codes and refresh tokens.
// This module gives it what is kept, and takes back what to keep.
import { randomBytes } from "node:crypto";
import {
  auth,
  discoverOAuthServerInfo,
  extractWWWAuthenticateParams,
  type FetchLike,
  LATEST_PROTOCOL_VERSION,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { CommandError } from "../errors.ts";
import { version } from "../version.ts";
import { MCP_SIGN_INS } from "./failures.ts";
import type { McpServer } from "./file.ts";
import type { SignIn } from "./records.ts";

/** Where people come back to after signing in, and how Dipper describes itself to providers. */
export interface McpAddresses {
  readonly redirectUrl: string;
  /** The page that describes Dipper (clientDocument), where a provider can reach it. */
  readonly clientUrl?: string | undefined;
}

const MCP_CALLBACK_PATH = "/connect/mcp";
export const MCP_CLIENT_PATH = "/connect/mcp-client.json";

/** The addresses for a web server people reach at `origin`. Only a public one can describe itself. */
export function mcpAddresses(origin: string): McpAddresses {
  return {
    redirectUrl: new URL(MCP_CALLBACK_PATH, origin).href,
    clientUrl: origin.startsWith("https://") ? new URL(MCP_CLIENT_PATH, origin).href : undefined,
  };
}

const describeClient = (redirectUrl: string): OAuthClientMetadata => ({
  client_name: "Dipper",
  redirect_uris: [redirectUrl],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
});

/** What a provider that reads a client's own page finds there. It holds nothing private. */
export function clientDocument(origin: string): unknown {
  const { redirectUrl, clientUrl } = mcpAddresses(origin);
  return { client_id: clientUrl, client_uri: origin, ...describeClient(redirectUrl) };
}

/** The client an admin registered with the provider, if the server has one. */
export function registeredClient(
  server: McpServer,
  secret: string | undefined,
): StoredOAuthClientInformation | undefined {
  return server.clientId === undefined
    ? undefined
    : {
        client_id: server.clientId,
        ...(secret === undefined ? {} : { client_secret: secret }),
      };
}

/** Where a server describes its sign-in, and the scopes it asks for. Either may be left out. */
export interface SignInHint {
  readonly metadataUrl?: string | undefined;
  readonly scope?: string | undefined;
}

const HELLO = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "dipper", version },
  },
};

/** Asks the server with no sign-in, since some say how to sign in only as they refuse. */
export async function signInHint({ url }: McpServer, fetchFn: FetchLike): Promise<SignInHint> {
  const response = await fetchFn(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(HELLO),
  });
  await response.body?.cancel();
  if (response.status !== 401) {
    return {};
  }
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
  return { metadataUrl: resourceMetadataUrl?.href, scope };
}

const metadataAt = ({ metadataUrl }: SignInHint): { readonly resourceMetadataUrl?: URL } =>
  metadataUrl === undefined ? {} : { resourceMetadataUrl: new URL(metadataUrl) };

/** The host that the server's sign-in sends codes, refresh tokens, and client secrets to. */
export async function providerHost(
  server: McpServer,
  hint: SignInHint,
  fetchFn: FetchLike,
): Promise<string> {
  const { authorizationServerUrl, authorizationServerMetadata: metadata } =
    await discoverOAuthServerInfo(server.url, { ...metadataAt(hint), fetchFn });
  return new URL(metadata?.token_endpoint ?? "/token", authorizationServerUrl).host;
}

/** One person's sign-in to one server, from the click to the provider's answer. */
export interface Attempt {
  readonly server: McpServer;
  readonly addresses: McpAddresses;
  /** Names the attempt in the address the provider sends the person back to. */
  readonly state: string;
  /** What the server said as it refused a request with no sign-in. */
  readonly hint: SignInHint;
  client: StoredOAuthClientInformation | undefined;
  verifier: string;
  discovery: OAuthDiscoveryState | undefined;
  goTo: URL | undefined;
  tokens: StoredOAuthTokens | undefined;
}

export function newAttempt({
  server,
  addresses,
  client,
  hint,
}: Pick<Attempt, "server" | "addresses" | "client" | "hint">): Attempt {
  return {
    server,
    addresses,
    hint,
    state: randomBytes(32).toString("base64url"),
    client,
    verifier: "",
    discovery: undefined,
    goTo: undefined,
    tokens: undefined,
  };
}

function providerFor(attempt: Attempt): OAuthClientProvider {
  const { redirectUrl, clientUrl } = attempt.addresses;
  return {
    redirectUrl,
    ...(clientUrl === undefined ? {} : { clientMetadataUrl: clientUrl }),
    clientMetadata: describeClient(redirectUrl),
    state: () => attempt.state,
    clientInformation: () => attempt.client,
    saveClientInformation: (client) => {
      attempt.client = client;
    },
    tokens: () => attempt.tokens,
    saveTokens: (tokens) => {
      attempt.tokens = tokens;
    },
    redirectToAuthorization: (url) => {
      attempt.goTo = url;
    },
    saveCodeVerifier: (verifier) => {
      attempt.verifier = verifier;
    },
    codeVerifier: () => attempt.verifier,
    saveDiscoveryState: (state) => {
      attempt.discovery = state;
    },
    discoveryState: () => attempt.discovery,
  };
}

/** The scopes mcp.yaml names, or else those the server asked for. */
function scopeOf({ server: { scopes }, hint }: Attempt): { readonly scope?: string } {
  const scope = scopes.length === 0 ? hint.scope : scopes.join(" ");
  return scope === undefined ? {} : { scope };
}

/** Google renews a sign-in only when it was asked to as the person signed in. */
function withRenewal(url: URL): URL {
  if (url.hostname === "accounts.google.com") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
  }
  return url;
}

/** Starts the attempt, and gives the provider's page to send the person to. */
export async function askToSignIn(attempt: Attempt, fetchFn: FetchLike): Promise<string> {
  await auth(providerFor(attempt), {
    serverUrl: attempt.server.url,
    ...scopeOf(attempt),
    ...metadataAt(attempt.hint),
    fetchFn,
    forceReauthorization: true,
  });
  // The browser goes wherever this says, so an address that runs script must not get through.
  if (attempt.goTo?.protocol !== "https:") {
    throw new CommandError(
      "upstream",
      `${attempt.server.title} gave no https address to sign in at.`,
    );
  }
  return withRenewal(attempt.goTo).href;
}

/** What the provider sent the person back with. */
export interface Answer {
  readonly code: string;
  readonly iss?: string | undefined;
}

/** The client without the secret an admin saved for it, which stays only where they saved it. */
export function withoutSecret(
  server: McpServer,
  client: StoredOAuthClientInformation,
): StoredOAuthClientInformation {
  if (client.client_id !== server.clientId) {
    return client;
  }
  const { client_secret: _secret, ...kept } = client;
  return kept;
}

/** Trades the provider's code for the person's sign-in. */
export async function completeSignIn(
  attempt: Attempt,
  { code, iss }: Answer,
  fetchFn: FetchLike,
): Promise<Omit<SignIn, "at">> {
  await auth(providerFor(attempt), {
    serverUrl: attempt.server.url,
    authorizationCode: code,
    ...(iss === undefined ? {} : { iss }),
    fetchFn,
  });
  const { client, tokens, hint } = attempt;
  if (client === undefined || tokens === undefined) {
    throw new CommandError("upstream", `${attempt.server.title} didn't finish the sign-in.`);
  }
  return {
    client: withoutSecret(attempt.server, client),
    tokens,
    metadataUrl: hint.metadataUrl,
  };
}

/**
 * Trades the refresh token for a new sign-in. Throws UnauthorizedError when the provider no longer
 * takes it, and any other error when it couldn't be asked, so a passing fault keeps the sign-in.
 */
export async function renewedTokens(
  attempt: Attempt,
  fetchFn: FetchLike,
): Promise<StoredOAuthTokens> {
  const { server } = attempt;
  const refused = (scope: string) => {
    // The provider refused the client an admin registered, not the person, whose sign-in still
    // counts once the admin puts that right.
    if (scope === "client" && attempt.client?.client_id === server.clientId) {
      const message = `${server.title} didn't take the client ID or its secret. Ask an admin to check them in Settings → MCP servers.`;
      throw new CommandError("not_set_up", message);
    }
    throw new UnauthorizedError("The provider no longer takes the sign-in.");
  };
  const provider = { ...providerFor(attempt), invalidateCredentials: refused };
  const outcome = await auth(provider, {
    serverUrl: server.url,
    ...metadataAt(attempt.hint),
    fetchFn,
  });
  if (outcome !== "AUTHORIZED" || attempt.tokens === undefined) {
    const message = `Dipper couldn't renew the sign-in to ${server.title}. Try again, or sign in again in ${MCP_SIGN_INS}.`;
    throw new CommandError("upstream", message);
  }
  return attempt.tokens;
}
