// A fake Dagster on this machine for tests, so they run without Docker. It answers /graphql from
// queued replies, recorded from a real Dagster (dagster/fixtures), and records each request.
import { createServer } from "node:http";

/** One reply: a JSON body with a status, text that isn't JSON, or no answer at all. */
type FakeReply =
  { readonly status?: number; readonly body: unknown } | { readonly text: string } | "silent";

/** A listing as Dagster answers LIST, recorded in dagster/fixtures. */
interface Listing {
  readonly data: {
    readonly repositoriesOrError: {
      readonly nodes: readonly {
        readonly name: string;
        readonly location: { readonly name: string };
        readonly pipelines: readonly { readonly name: string; readonly tags: readonly unknown[] }[];
      }[];
    };
  };
}

/**
 * Dagster's replies to NAMES and then ONE_JOB for one job of a recorded listing: the jobs' names
 * and tags with the repository's partition sets, then that job as the listing has it, as Dagster
 * 1.13.28 answers both.
 */
export function jobReplies(listing: Listing, name: string): FakeReply[] {
  const nodes = listing.data.repositoriesOrError.nodes;
  const names = nodes.map((repository) => ({
    ...repository,
    pipelines: repository.pipelines.map((job) => ({ name: job.name, tags: job.tags })),
  }));
  const job = nodes
    .flatMap((repository) => repository.pipelines)
    .find((each) => each.name === name);
  return [
    {
      body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes: names } } },
    },
    { body: { data: { pipelineOrError: { __typename: "Pipeline", ...job } } } },
  ];
}

export interface FakeDagster {
  /** The webserver's address, as DIPPER_DAGSTER_URL names it. */
  readonly url: string;
  /** Replies to /graphql, in order. */
  readonly replies: FakeReply[];
  /** Serves requests by query when concurrent calls can arrive in either order. */
  replyTo?: (query: string, variables: unknown) => FakeReply | undefined;
  /** What /graphql received: each request's query and variables. */
  readonly received: { query: string; variables: unknown }[];
  close(): void;
}

interface Asked {
  readonly query: string;
  readonly variables?: unknown;
}

function isAsked(value: unknown): value is Asked {
  return typeof value === "object" && value !== null && "query" in value;
}

export async function startFakeDagster(): Promise<FakeDagster> {
  const replies: FakeReply[] = [];
  const received: FakeDagster["received"] = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const asked: unknown = JSON.parse(text);
      if (request.url === "/graphql" && isAsked(asked)) {
        received.push({ query: asked.query, variables: asked.variables });
      }
      const matched = isAsked(asked) ? fake.replyTo?.(asked.query, asked.variables) : undefined;
      const reply = matched ??
        replies.shift() ?? { status: 500, body: { error: "No reply queued." } };
      if (reply === "silent") {
        return;
      }
      if ("text" in reply) {
        response.writeHead(200, { "content-type": "text/html" }).end(reply.text);
        return;
      }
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
