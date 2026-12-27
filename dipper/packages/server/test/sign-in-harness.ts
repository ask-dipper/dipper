// Sign-in for tests: Better Auth behind a local server, with sessions in an in-memory SQLite
// database instead of Postgres, and links recorded instead of sent. Also a stand-in that signs
// nobody in, for tests that never reach Better Auth.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { call as callServer, portOf, type Reply } from "./http-harness.ts";
import { memoryAudit } from "@dipper/core";
import { startSignIn, type SignIn, type SignInOptions } from "../src/sign-in.ts";

const GOOGLE = { clientId: "google-id", clientSecret: "secret" };

const servers: Server[] = [];

/** Better Auth counts requests in memory for the whole process, so each server gets an address. */
let clients = 0;

/** Stops every server `start` started. */
export function closeServers(): void {
  for (const server of servers.splice(0)) {
    server.close();
  }
}

const localOrigin = (port: number): string => `http://127.0.0.1:${String(port)}`;

export interface Started {
  readonly signIn: SignIn;
  readonly database: DatabaseSync;
  readonly port: number;
  /** The address sign-in names: the server's, such as http://127.0.0.1:1234, or the public one. */
  readonly baseUrl: string;
  /** The last link sent to each email. */
  readonly sent: Map<string, string>;
  /** Who each link went to, in order. */
  readonly sentTo: string[];
  /** Who access.yaml lists. Tests change it to remove someone. */
  readonly listed: Set<string>;
}

export interface Ways {
  readonly google?: boolean;
  /** Signs sessions. Left out, a new one. */
  readonly secret?: string;
  /** Use a real fixture allowlist instead of the mutable set. */
  readonly isListed?: SignInOptions["isListed"];
  readonly forgetPerson?: SignInOptions["forgetPerson"];
  readonly fetchClientFile?: SignInOptions["fetchClientFile"];
  /** Where approvals are recorded. Left out, in memory. */
  readonly audit?: SignInOptions["audit"];
  /**
   * The public HTTPS origin a proxy serves this sign-in at, such as https://acme.askdipper.com.
   * Left out, sign-in names the local server's own address.
   */
  readonly baseUrl?: string;
  /** The header the proxy names the visitor's address in. Left out, X-Forwarded-For. */
  readonly proxyHeader?: string | undefined;
}

/** The sign-in endpoints shared by the SQLite and Postgres tests. */
export type Site = Pick<Started, "port" | "baseUrl" | "sent">;

interface ProxySite {
  /** The origin a browser names when it posts to the server. */
  readonly origin: string;
  /** What a proxy in front of the server sends with every request. */
  readonly headers: Record<string, string>;
}

/** How `call` reaches the server on each port, when not as a page at the port's own address. */
const sites = new Map<number, ProxySite>();

/**
 * Makes `call` reach the server on this port as a proxy serving `origin` would: with the public
 * Host, the visitor's address in X-Forwarded-For, and `origin` as the page's site on a POST.
 */
export function behindProxy(port: number, origin: string): void {
  clients += 1;
  const headers = { host: new URL(origin).host, "x-forwarded-for": `10.0.0.${String(clients)}` };
  sites.set(port, { origin, headers });
}

/**
 * Starts sign-in behind a local server, as the web server mounts it. The server stands in for the
 * proxy, which names the client's address in X-Forwarded-For unless the test names one.
 */
export async function start(ways: Ways = {}): Promise<Started> {
  const mounted: { signIn?: SignIn } = {};
  clients += 1;
  const client = `10.0.0.${String(clients)}`;
  const http = createServer((request, response) => {
    request.headers["x-forwarded-for"] ??= client;
    void mounted.signIn?.handler(request, response);
  });
  servers.push(http);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const port = portOf(http);
  const baseUrl = ways.baseUrl ?? localOrigin(port);
  sites.set(port, { origin: baseUrl, headers: {} });
  const sent = new Map<string, string>();
  const sentTo: string[] = [];
  const listed = new Set(["sam@acme.com"]);
  const sendLink = async (email: string, link: string) => {
    sent.set(email, link);
    sentTo.push(email);
    return Promise.resolve();
  };
  const database = new DatabaseSync(":memory:");
  const signIn = await startSignIn({
    secret: ways.secret ?? randomUUID(),
    baseUrl,
    database,
    proxyHeader: ways.proxyHeader ?? "x-forwarded-for",
    ...(ways.google === true ? { google: GOOGLE } : {}),
    sendLink,
    isListed: ways.isListed ?? (async (email) => Promise.resolve(listed.has(email))),
    forgetPerson: ways.forgetPerson,
    fetchClientFile: ways.fetchClientFile,
    audit: ways.audit ?? memoryAudit(),
  });
  mounted.signIn = signIn;
  return { signIn, database, port, baseUrl, sent, sentTo, listed };
}

/** Calls the server: a GET without a body, else a POST of the body as JSON or, if a string, a form. */
export async function call(
  port: number,
  path: string,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<Reply> {
  const type = typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json";
  // A browser names the page's site on every POST, and Better Auth refuses one from elsewhere.
  const site = sites.get(port);
  const origin = body === undefined ? {} : { origin: site?.origin ?? localOrigin(port) };
  const headers = { "content-type": type, ...origin, ...site?.headers, ...extra };
  // An empty origin stands for a caller that isn't a page, which sends no such header.
  const sent = Object.entries(headers).filter(([name, value]) => name !== "origin" || value !== "");
  return callServer(port, path, { body, headers: Object.fromEntries(sent) });
}

/** The cookies a reply sets, as a Cookie header sends them back. */
export function cookiesOf(reply: Reply): string {
  const cookies = reply.headers["set-cookie"] ?? [];
  return (Array.isArray(cookies) ? cookies : [cookies])
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

/** Asks for a link for this email, and returns the path the link opens, if one was sent. */
async function askForLink(started: Site, email: string): Promise<string | undefined> {
  const reply = await call(started.port, "/api/auth/sign-in/magic-link", {
    email,
    callbackURL: "/apps/weekly-sales",
  });
  if (reply.status !== 200) {
    throw new Error(`Asking for a link answered ${String(reply.status)}.`);
  }
  const link = started.sent.get(email);
  return link === undefined ? undefined : new URL(link).pathname + new URL(link).search;
}

/** Signs a listed person in with an emailed link, and returns their session cookie. */
export async function signInAs(started: Site, email: string): Promise<string> {
  const opened = await call(started.port, (await askForLink(started, email)) ?? "");
  return cookiesOf(opened);
}

const unexpected = async (): Promise<never> =>
  Promise.reject(new Error("The test didn't expect this."));

/**
 * Sign-in that signs nobody in: no ways to, no session, no app, no token, and a handler that does
 * nothing. A test replaces the parts it reaches, and reaching the tokens fails.
 */
export function fakeSignIn(overrides: Partial<SignIn> = {}): SignIn {
  return {
    methods: [],
    handler: async () => Promise.resolve(),
    emailOf: async () => Promise.resolve(undefined),
    sessionIdOf: async () => Promise.resolve(undefined),
    mcpPersonOf: async () => Promise.resolve(undefined),
    tokenEmailOf: async () => Promise.resolve(undefined),
    mcpChallenge: "Bearer",
    tokens: { create: unexpected, list: unexpected, revoke: unexpected, revokeAll: unexpected },
    accounts: {
      // Every visit asks for a name, and Home's first steps ask for connected apps.
      profile: async () => Promise.resolve(undefined),
      connections: async () => Promise.resolve([]),
      rename: unexpected,
      disconnect: unexpected,
      sessions: unexpected,
      endSession: unexpected,
    },
    cliPersonOf: async () => Promise.resolve(undefined),
    invites: { signedIn: async () => Promise.resolve(new Set()) },
    ...overrides,
  };
}
