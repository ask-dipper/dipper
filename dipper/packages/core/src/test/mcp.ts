// A made-up helpdesk's MCP server and its sign-in, answered in memory, so tests of MCP servers run
// offline. It checks what a real provider does: the client, the redirect address, PKCE, and tokens.
import { createHash } from "node:crypto";
import type { FetchLike } from "@modelcontextprotocol/client";
import Type from "typebox";
import { Value } from "typebox/value";

export const HELPDESK = "https://mcp.helpdesk.example/mcp";
const HIDDEN = "/oauth/described.json";
const ISSUER = "https://login.helpdesk.example";

const TOOLS = [
  {
    name: "search_tickets",
    description: "Finds tickets by words in them.",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "reply_ticket",
    description: "Sends the customer a reply.",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
    annotations: { readOnlyHint: false },
  },
  // A name that reads as a sentence, which no question may show.
  { name: "a search that changes nothing", inputSchema: { type: "object" } },
  // No annotations, so it counts as a change.
  { name: "delete_ticket", description: "Deletes a ticket.", inputSchema: { type: "object" } },
];

const Rpc = Type.Object({
  id: Type.Optional(Type.Union([Type.String(), Type.Number()])),
  method: Type.String(),
  params: Type.Optional(
    Type.Object({
      name: Type.Optional(Type.String()),
      arguments: Type.Optional(Type.Unknown()),
    }),
  ),
});

const json = (value: unknown, status = 200): Response => Response.json(value, { status });

/** What a sign-in sends back to Dipper. */
interface Agreed {
  readonly state: string;
  readonly code: string;
  readonly iss: string;
}

interface Grant {
  readonly challenge: string;
  readonly client: string;
  readonly redirect: string;
}

/** The ID and secret a form's client gives, in the form or in the Authorization header. */
function clientOf(request: Request, form: URLSearchParams): { id: string; secret: string } {
  const basic = /^Basic (.+)$/u.exec(request.headers.get("authorization") ?? "")?.[1];
  const [id = "", secret = ""] =
    basic === undefined
      ? [form.get("client_id") ?? "", form.get("client_secret") ?? ""]
      : Buffer.from(basic, "base64").toString().split(":").map(decodeURIComponent);
  return { id, secret };
}

/** The provider people sign in with: it registers apps, and gives and renews tokens. */
class Provider {
  /** The admin's own client, as the provider knows it now. */
  admin: HelpdeskOptions["client"];
  /** Where it says to trade codes, in place of its own address. */
  tokenEndpoint = `${ISSUER}/token`;
  /** What the next trade answers in place of tokens. */
  reply: { readonly status: number; readonly body: string } | undefined;
  /** The client secret each trade came with, or "" for none. */
  readonly secrets: string[] = [];
  /** The client each came from. */
  readonly clients: string[] = [];
  /** Holds each trade of a code or a refresh token until it is done. */
  hold: Promise<unknown> | undefined;

  readonly access = new Set<string>();
  readonly refresh = new Set<string>();
  private readonly registered = new Set<string>();
  private readonly grants = new Map<string, Grant>();
  private count = 0;

  private next(name: string): string {
    this.count += 1;
    return `${name}-${String(this.count)}`;
  }

  private issue(): Response {
    const tokens = { access_token: this.next("access"), refresh_token: this.next("refresh") };
    this.access.add(tokens.access_token);
    this.refresh.add(tokens.refresh_token);
    return json({ ...tokens, token_type: "Bearer", expires_in: 3600 });
  }

  /** Whether the form trades a code this provider gave, once, to the app it gave it to. */
  private trades(form: URLSearchParams): boolean {
    const code = form.get("code") ?? "";
    const grant = this.grants.get(code);
    this.grants.delete(code);
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    return (
      grant?.challenge === challenge &&
      grant.client === form.get("client_id") &&
      grant.redirect === form.get("redirect_uri")
    );
  }

  private token(request: Request, form: URLSearchParams): Response {
    const { id, secret } = clientOf(request, form);
    this.secrets.push(secret);
    this.clients.push(id);
    if (this.admin !== undefined && (id !== this.admin.id || secret !== this.admin.secret)) {
      return json({ error: "invalid_client" }, 401);
    }
    if (this.reply !== undefined) {
      return new Response(this.reply.body, { status: this.reply.status });
    }
    form.set("client_id", id);
    // Refresh tokens work once, as OAuth 2.1 asks.
    const valid =
      form.get("grant_type") === "refresh_token"
        ? this.refresh.delete(form.get("refresh_token") ?? "")
        : this.trades(form);
    return valid ? this.issue() : json({ error: "invalid_grant" }, 400);
  }

  private async register(request: Request): Promise<Response> {
    const client = this.next("client");
    this.registered.add(client);
    const asked: unknown = await request.json();
    return json({ ...Object(asked), client_id: client }, 201);
  }

  async answer(request: Request, path: string): Promise<Response> {
    if (path === "/register") {
      return this.register(request);
    }
    if (path === "/token") {
      await this.hold;
      return this.token(request, new URLSearchParams(await request.text()));
    }
    return path === "/.well-known/oauth-authorization-server"
      ? json({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: this.tokenEndpoint,
          registration_endpoint: `${ISSUER}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none", "client_secret_basic"],
        })
      : json({}, 404);
  }

  agree(page: string): Agreed {
    const asked = new URL(page).searchParams;
    const get = (name: string) => asked.get(name) ?? "";
    const known = this.registered.has(get("client_id")) || get("client_id") === this.admin?.id;
    if (!known || get("code_challenge_method") !== "S256") {
      throw new Error("The provider doesn't know this app.");
    }
    const code = this.next("code");
    this.grants.set(code, {
      challenge: get("code_challenge"),
      client: get("client_id"),
      redirect: get("redirect_uri"),
    });
    return { state: get("state"), code, iss: ISSUER };
  }
}

export interface HelpdeskOptions {
  /** A client an admin registered, which must prove itself with this secret. */
  readonly client?: { readonly id: string; readonly secret: string };
  /** Says where its sign-in is described, and what to ask for, only as it refuses a request. */
  readonly hidden?: true;
  /** Takes this key in place of a sign-in. */
  readonly key?: string;
  /** Lists its tools to anyone, as some servers do. */
  readonly openList?: true;
}

/** Answers only by failing, once the request is given up on. */
const aborted = async (signal: AbortSignal): Promise<Response> =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error("Aborted."));
    });
  });

/** A helpdesk where nobody is signed in yet. */
export class Helpdesk {
  /** Each request's method and address, in order. */
  readonly requests: string[] = [];
  /** Each tool call that got through, with the access token it carried. */
  readonly calls: { readonly tool: string; readonly input: unknown; readonly token: string }[] = [];
  /** What the next tool call answers in place of its usual text. */
  answer:
    | { readonly text: string; readonly isError?: boolean; readonly structuredContent?: unknown }
    | undefined;
  /** The provider, for a test to change what it says. */
  readonly provider = new Provider();
  /** The status a tool's next answer comes with, in place of 200. */
  status = 200;
  /** Whether it stops answering once connected. */
  stalls = false;
  /** Runs as it's asked to list its tools, and holds the list until it's done. */
  listing: (() => Promise<void>) | undefined;
  private readonly options: HelpdeskOptions;

  constructor(options: HelpdeskOptions) {
    this.options = options;
    this.provider.admin = options.client;
  }

  readonly fetch: FetchLike = async (url, init) => {
    const request = new Request(url, init);
    const { pathname, origin } = new URL(request.url);
    this.requests.push(`${request.method} ${origin}${pathname}`);
    if (origin === ISSUER) {
      return this.provider.answer(request, pathname);
    }
    const described =
      this.options.hidden === true ? HIDDEN : "/.well-known/oauth-protected-resource";
    return pathname.startsWith(described)
      ? json({ resource: HELPDESK, authorization_servers: [ISSUER] })
      : this.mcp(request);
  };

  /** Agrees to the page a sign-in opened, as a person would, and gives what comes back. */
  agree(page: string): Agreed {
    return this.provider.agree(page);
  }

  /** Stops taking the access tokens given so far, as when they run out. */
  expire(): void {
    this.provider.access.clear();
  }

  /** Stops taking refresh tokens too, as when the person removes Dipper there. */
  revoke(): void {
    this.expire();
    this.provider.refresh.clear();
  }

  private async mcp(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return new Response(null, { status: 405 });
    }
    const body = Value.Parse(Rpc, await request.json());
    const bearer = (request.headers.get("authorization") ?? "").replace("Bearer ", "");
    const { key, openList } = this.options;
    const open = openList === true && body.method !== "tools/call";
    if (open || this.provider.access.has(bearer) || bearer === key) {
      return this.rpc(body, bearer, request.signal);
    }
    const hidden = this.options.hidden === true;
    const path = hidden ? HIDDEN : "/.well-known/oauth-protected-resource/mcp";
    const metadata = `resource_metadata="${new URL(path, HELPDESK).href}"`;
    const scope = hidden ? `, scope="tickets:read"` : "";
    const headers = { "www-authenticate": `Bearer ${metadata}${scope}` };
    return new Response(null, { status: 401, headers });
  }

  /** The answer to a tool call, as the test set it. */
  private answered(id: unknown): Response {
    const { answer = { text: "Ticket 12: Where is my order?" }, status } = this;
    this.answer = undefined;
    this.status = 200;
    const { text, isError = false, structuredContent } = answer;
    const result = { content: [{ type: "text", text }], isError, structuredContent };
    return json({ jsonrpc: "2.0", id, result }, status);
  }

  private async rpc(
    { id, method, params }: Type.Static<typeof Rpc>,
    token: string,
    signal: AbortSignal,
  ): Promise<Response> {
    const result = (value: unknown) => json({ jsonrpc: "2.0", id, result: value });
    switch (method) {
      case "notifications/initialized":
        // Left unanswered while the server stalls.
        return this.stalls ? aborted(signal) : new Response(null, { status: 202 });
      case "initialize":
        return result({
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "helpdesk", version: "1" },
        });
      case "tools/list":
        await this.listing?.();
        return result({ tools: TOOLS });
      case "tools/call":
        this.calls.push({ tool: params?.name ?? "", input: params?.arguments, token });
        return this.answered(id);
      default:
        return new Response(null, { status: 202 });
    }
  }
}
