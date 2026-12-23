// A hosted Dipper for tests: real HTTP on a free port of this machine, with each route answered by
// the test. Better Auth's device endpoints answer in the shapes of its 1.7.14 source.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { main } from "../src/cli.ts";
import type { Io } from "../src/io.ts";

/** One request as the host got it. */
export interface Got {
  readonly path: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: unknown;
}

type Route = (got: Got, response: ServerResponse) => unknown;

const servers: Server[] = [];

export function closeHosts(): void {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
}

/** Answers JSON, with 200 unless a status is given. */
export function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

/** Serves the routes by path. Any other path is 404. */
export async function startHost(
  routes: Readonly<Record<string, Route>>,
): Promise<{ readonly url: string; readonly got: Got[] }> {
  const got: Got[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const body: unknown = text === "" ? undefined : JSON.parse(text);
      const seen = { path: request.url ?? "", headers: request.headers, body };
      got.push(seen);
      const route = routes[seen.path.split("?")[0] ?? ""];
      if (route === undefined) {
        response.writeHead(404).end();
      } else {
        route(seen, response);
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { url: `http://127.0.0.1:${String(port)}`, got };
}

/** What a run printed: on stdout, on stderr, and to stdout as bytes. */
interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly raw: string;
}

interface Laptop {
  readonly home: string;
  /** The pages the CLI opened in the browser. */
  readonly opened: readonly string[];
  /** How long the CLI waited each time, in milliseconds. */
  readonly pauses: readonly number[];
  readonly run: (args: string[], more?: Partial<Io>) => Promise<Ran>;
}

/** A person's computer with no sign-ins, on which each test runs the CLI. */
export async function laptop(env: Readonly<Record<string, string>> = {}): Promise<Laptop> {
  const home = await mkdtemp(join(tmpdir(), "dipper-laptop-"));
  const opened: string[] = [];
  const pauses: number[] = [];
  const run = async (args: string[], more: Partial<Io> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const output = new PassThrough();
    const raw: Buffer[] = [];
    output.on("data", (chunk: Buffer) => raw.push(chunk));
    const code = await main(args, {
      env: { HOME: home, DISPLAY: ":0", ...env },
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      openPage: (url) => opened.push(url),
      pause: async (ms) => {
        pauses.push(ms);
        return Promise.resolve();
      },
      streams: { input: new PassThrough(), output },
      ...more,
    });
    return { code, out: out.join("\n"), err: err.join("\n"), raw: Buffer.concat(raw).toString() };
  };
  return { home, opened, pauses, run };
}

/** The value a run printed. */
export function printed({ out }: { readonly out: string }): unknown {
  const value: unknown = JSON.parse(out);
  return value;
}

const DEVICE = {
  device_code: "device-code",
  user_code: "ABCD2345",
  expires_in: 1800,
  interval: 5,
};

/** Better Auth's routes for a sign-in that `polls` answers, one entry a poll. */
export function deviceRoutes(
  polls: readonly ({ error: string } | { scope: string })[],
  page = "/connect/device",
): Record<string, Route> {
  let polled = 0;
  return {
    "/api/auth/device/code": ({ headers }, response) => {
      const uri = new URL(page, `http://${headers.host ?? ""}`).href;
      json(response, {
        ...DEVICE,
        verification_uri: uri,
        verification_uri_complete: `${uri}?user_code=${DEVICE.user_code}`,
      });
    },
    "/api/auth/device/token": (_got, response) => {
      const answer = polls[polled] ?? { error: "expired_token" };
      polled += 1;
      if ("error" in answer) {
        json(response, { ...answer, error_description: "As Better Auth says it." }, 400);
        return;
      }
      const token = { access_token: "session-token", token_type: "Bearer", expires_in: 604_800 };
      json(response, { ...token, ...answer });
    },
    "/api/auth/get-session": ({ headers }, response) => {
      json(
        response,
        headers.authorization === "Bearer session-token"
          ? { session: { id: "s" }, user: { email: "sam@acme.com" } }
          : null,
      );
    },
    "/api/auth/sign-out": (_got, response) => {
      json(response, { success: true });
    },
  };
}
