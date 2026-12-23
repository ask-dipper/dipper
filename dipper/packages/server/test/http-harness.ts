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
