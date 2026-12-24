// A fake Dagster on this machine for tests, so they run without Docker. It answers /graphql from
// queued replies, in order, or by the request, and records each request.
import { createServer } from "node:http";

interface FakeReply {
  readonly status?: number;
  readonly body: unknown;
}

interface Asked {
  readonly query: string;
  readonly variables?: unknown;
}

export interface FakeDagster {
  /** The webserver's address, as DIPPER_DAGSTER_URL names it. */
  readonly url: string;
  /** Replies to /graphql, in order. */
  readonly replies: FakeReply[];
  /** Answers a request by its query, before any queued reply. */
  replyTo?: (query: string, variables: unknown) => FakeReply | undefined;
  /** Each request it received. */
  readonly received: Asked[];
  close(): void;
}

function isAsked(value: unknown): value is Asked {
  return (
    typeof value === "object" &&
    value !== null &&
    "query" in value &&
    typeof value.query === "string"
  );
}

export async function startFakeDagster(): Promise<FakeDagster> {
  const replies: FakeReply[] = [];
  const received: Asked[] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const asked: unknown = JSON.parse(text);
      if (isAsked(asked)) {
        received.push(asked);
      }
      const matched = isAsked(asked) ? fake.replyTo?.(asked.query, asked.variables) : undefined;
      const reply = matched ??
        replies.shift() ?? { status: 500, body: { error: "No reply queued." } };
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
  const fake: FakeDagster = {
    url: `http://127.0.0.1:${String(address.port)}`,
    replies,
    received,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
  return fake;
}
