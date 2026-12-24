// A fake Dagster on this machine for tests, so they run without Docker. It answers /graphql from
// queued replies, in order.
import { createServer } from "node:http";

export interface FakeDagster {
  /** The webserver's address, as DIPPER_DAGSTER_URL names it. */
  readonly url: string;
  /** Replies to /graphql, in order. */
  readonly replies: { readonly status?: number; readonly body: unknown }[];
  close(): void;
}

export async function startFakeDagster(): Promise<FakeDagster> {
  const replies: FakeDagster["replies"] = [];
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const reply = replies.shift() ?? { status: 500, body: { error: "No reply queued." } };
      response
        .writeHead(reply.status ?? 200, { "content-type": "application/json" })
        .end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fake Dagster has no port.");
  }
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    replies,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
