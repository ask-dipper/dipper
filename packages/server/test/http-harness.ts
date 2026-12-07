// HTTP for tests, over node:http: the port a server got, and one call to it with the reply read
// whole, as it came or as JSON.
import { request as httpRequest } from "node:http";
import type { AddressInfo, Server } from "node:net";

/** The port the server listens on, or 0 if it isn't listening on one. */
export function portOf(server: Server): number {
  const address: AddressInfo | string | null = server.address();
  return typeof address === "object" && address !== null ? address.port : 0;
}

export interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  /** The reply's body as it came, unparsed. */
  readonly body: string;
}

export interface CallOptions {
  /** GET without a body, else POST. */
  readonly method?: string;
  /** A string goes as it is, and anything else as JSON. */
  readonly body?: unknown;
  /** Added to a JSON content type, which they may replace. */
  readonly headers?: Record<string, string>;
}

/** Calls the server on this machine at this port, and reads the whole reply. */
export async function call(port: number, path: string, options: CallOptions = {}): Promise<Reply> {
  const { body } = options;
  const method = options.method ?? (body === undefined ? "GET" : "POST");
  const headers = { "content-type": "application/json", ...options.headers };
  return new Promise<Reply>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text });
      });
    });
    req.on("error", reject);
    req.end(body === undefined || typeof body === "string" ? body : JSON.stringify(body));
  });
}

export interface JsonCallOptions extends CallOptions {
  /** The person the picker acts as, named in the query as `as`. */
  readonly as?: string;
}

export interface JsonReply {
  readonly status: number;
  /** The reply's body, parsed. An empty reply has none. */
  readonly body: unknown;
}

/** Calls the server as `call` does, as the person if one is named, and reads the reply as JSON. */
export async function callJson(
  port: number,
  path: string,
  options: JsonCallOptions = {},
): Promise<JsonReply> {
  const { as, ...rest } = options;
  const query =
    as === undefined ? "" : `${path.includes("?") ? "&" : "?"}as=${encodeURIComponent(as)}`;
  const reply = await call(port, path + query, rest);
  const body: unknown = reply.body === "" ? undefined : JSON.parse(reply.body);
  return { status: reply.status, body };
}
