// A fake Cube on this machine for app tests, so they run without Docker. It answers /meta from a
// member list per group and /load from queued replies, or as the test says, and records each /load
// query. Like fixtures/client/model, only Dipper's own group sees the coverage cubes.
import { createServer, type Server, type ServerResponse } from "node:http";
import type { CubeConnection } from "./client.ts";

interface FakeMember {
  readonly name: string;
  readonly kind: "measure" | "dimension" | "segment";
  readonly granularities?: string[];
  /** A measure's aggregation, such as sum. */
  readonly aggType?: string;
  readonly title?: string;
  readonly shortTitle?: string;
  readonly description?: string;
  /** Such as number, string, or time. */
  readonly type?: string;
  /** The member's meta in the model, such as its aliases. */
  readonly meta?: Record<string, unknown>;
}

export interface FakeCube {
  readonly cube: CubeConnection;
  /** Members by group. Callers see the members of every group they're in. */
  readonly members: Map<string, FakeMember[]>;
  /**
   * Members by group as a draft of the model would have them. While it holds any, a /meta request
   * that names a draft is answered from it, so a test can tell the draft from the live model.
   */
  readonly draftMembers: Map<string, FakeMember[]>;
  /** Each cube's meta, by cube name, such as the sources it reads. */
  readonly cubeMeta: Map<string, Record<string, unknown>>;
  /** Each cube's own title and description, by cube name. */
  readonly cubeWording: Map<string, { title?: string; description?: string }>;
  /**
   * Replies to /load, in order: Cube's `annotation` and `data`, or a function of the query for
   * loads that run at once and arrive in either order. A query that asks for its total gets the
   * number of rows in `data`, unless the reply sets `total`.
   */
  readonly replies: (
    Record<string, unknown> | ((query: unknown) => Record<string, unknown> | undefined)
  )[];
  /** The queries /load received. */
  readonly queries: unknown[];
  /** The groups of each /meta request, in order. */
  readonly metaReads: string[][];
  close(): void;
}

export interface FakeCubeOptions {
  /**
   * Answers each /load itself, in place of the queued replies: at once, later, or never, as a Cube
   * that holds a query does.
   */
  readonly load?: (
    query: unknown,
    response: ServerResponse,
    cache: unknown,
    draft: string | undefined,
  ) => void;
  /** Why a draft model can't compile, when a test needs Cube to refuse its /meta. */
  readonly draftError?: (draft: string) => { status: number; message: string } | undefined;
  /** Why the live model can't compile, while a test's model file is broken. */
  readonly modelError?: () => { status: number; message: string } | undefined;
  /** What each /meta waits for before it is answered, as a slow Cube makes a caller wait. */
  readonly beforeMeta?: () => Promise<void>;
}

function cacheOf(body: unknown): unknown {
  return typeof body === "object" && body !== null && "cache" in body ? body.cache : undefined;
}

export async function startFakeCube(options: FakeCubeOptions = {}): Promise<FakeCube> {
  const members = new Map<string, FakeMember[]>([
    [
      "dipper",
      [
        { name: "coverage.source", kind: "dimension", type: "string" },
        { name: "coverage.complete_until", kind: "dimension", type: "string" },
        { name: "landing_page_coverage.source", kind: "dimension", type: "string" },
        { name: "landing_page_coverage.complete_until", kind: "dimension", type: "string" },
      ],
    ],
  ]);
  const draftMembers: FakeCube["draftMembers"] = new Map();
  const cubeMeta = new Map<string, Record<string, unknown>>();
  const cubeWording: FakeCube["cubeWording"] = new Map();
  const model = { members, draftMembers, cubeMeta, cubeWording, metaReads: [] };
  const replies: FakeCube["replies"] = [];
  const queries: unknown[] = [];
  const server: Server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    const received = (body: unknown): unknown => {
      const query =
        typeof body === "object" && body !== null && "query" in body ? body.query : body;
      queries.push(query);
      return query;
    };
    const queued = (query: unknown): object | undefined => {
      const next = replies.shift();
      return withTotal(query, typeof next === "function" ? next(query) : next);
    };
    request.on("end", () => {
      const { groups, draft } = claimsOf(request.headers.authorization ?? "");
      const body: unknown = text === "" ? undefined : JSON.parse(text);
      const isMeta = request.url?.endsWith("/meta") === true;
      if (isMeta) {
        void sendMeta(response, options, model, groups, draft);
      } else if (options.load !== undefined) {
        options.load(received(body), response, cacheOf(body), draft);
      } else {
        send(response, queued(received(body)));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fake Cube has no port.");
  }
  return {
    cube: { apiUrl: `http://127.0.0.1:${String(address.port)}/cubejs-api/v1`, secret: "test" },
    ...model,
    replies,
    queries,
    // A held /load keeps its connection open, which would keep the server from closing.
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

async function sendMeta(
  response: ServerResponse,
  options: FakeCubeOptions,
  model: Pick<FakeCube, "members" | "draftMembers" | "cubeMeta" | "cubeWording" | "metaReads">,
  groups: string[],
  draft: string | undefined,
): Promise<void> {
  const error = draft === undefined ? options.modelError?.() : options.draftError?.(draft);
  if (error !== undefined) {
    response.writeHead(error.status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: error.message }));
    return;
  }
  const members =
    draft !== undefined && model.draftMembers.size > 0 ? model.draftMembers : model.members;
  const reply = meta({ ...model, members }, groups);
  await options.beforeMeta?.();
  send(response, reply);
}

/** Sends the reply as JSON, or a 500 where there is none. */
function send(response: ServerResponse, reply: object | undefined): void {
  response.writeHead(reply === undefined ? 500 : 200, { "content-type": "application/json" });
  response.end(JSON.stringify(reply ?? { error: "No reply queued." }));
}

/** A query that asks for its total gets the reply's row count, unless the reply has its own. */
function withTotal(query: unknown, reply: Record<string, unknown> | undefined): object | undefined {
  const asks = typeof query === "object" && query !== null && "total" in query && query.total;
  if (reply === undefined || asks !== true || "total" in reply) {
    return reply;
  }
  const { data } = reply;
  return { ...reply, total: Array.isArray(data) ? data.length : 0 };
}

/**
 * Reads the groups from the token without checking it, and the draft it names, if any.
 * cube.test.ts checks the signature.
 */
function claimsOf(authorization: string): { groups: string[]; draft?: string } {
  const [, payload = ""] = authorization.split(".");
  const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString() || "{}");
  if (typeof claims !== "object" || claims === null) {
    return { groups: [] };
  }
  const groups = "groups" in claims && Array.isArray(claims.groups) ? claims.groups : [];
  return {
    groups: groups.filter((g) => typeof g === "string"),
    ...("draft" in claims && typeof claims.draft === "string" ? { draft: claims.draft } : {}),
  };
}

/** A reply to Dipper's query of a coverage cube: each source's time, or null for unknown. */
export function coverageReply(
  times: Record<string, string | null>,
  cube = "coverage",
): Record<string, unknown> {
  const column = { type: "string", title: "" };
  return {
    annotation: {
      measures: {},
      dimensions: { [`${cube}.source`]: column, [`${cube}.complete_until`]: column },
      timeDimensions: {},
    },
    data: Object.entries(times).map(([source, time]) => ({
      [`${cube}.source`]: source,
      [`${cube}.complete_until`]: time,
    })),
  };
}

/** The member list the groups see, noted among the fake's /meta reads. */
function meta(
  model: Pick<FakeCube, "members" | "cubeMeta" | "cubeWording" | "metaReads">,
  groups: string[],
): object {
  const { members, cubeMeta, cubeWording, metaReads } = model;
  metaReads.push(groups);
  const visible = groups.flatMap((group) => members.get(group) ?? []);
  const cubeOf = (member: FakeMember) => member.name.split(".", 1)[0] ?? member.name;
  return {
    cubes: [...new Set(visible.map(cubeOf))].map((name) => ({
      name,
      ...cubeWording.get(name),
      meta:
        cubeMeta.get(name) ??
        (name === "coverage" || name === "landing_page_coverage"
          ? { report_coverage: true }
          : undefined),
      ...describe(visible.filter((member) => cubeOf(member) === name)),
    })),
  };
}

function describe(visible: readonly FakeMember[]): object {
  const ofKind = (kind: FakeMember["kind"]) => visible.filter((member) => member.kind === kind);
  return {
    measures: ofKind("measure").map(({ kind: _kind, granularities: _none, ...rest }) => rest),
    dimensions: ofKind("dimension").map(({ kind: _kind, granularities = [], ...rest }) => ({
      ...rest,
      granularities: granularities.map((name) => ({ name })),
    })),
    segments: ofKind("segment").map(({ name, title, shortTitle, description }) => ({
      name,
      title,
      shortTitle,
      description,
    })),
  };
}
