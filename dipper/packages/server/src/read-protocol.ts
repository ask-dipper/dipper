// What the main thread and its read workers send each other (read-pool.ts, read-worker.ts). Each
// side checks every message, since a mistake here could answer one person with another's data.
import { Activity, type Config } from "@dipper/core";
import Type, { type Static, type TSchema } from "typebox";
import type { ErrorFields } from "./telemetry/log.ts";

const closed = { additionalProperties: false } as const;

/** The settings that hold a secret no read needs. They stay on the main thread. */
type Secrets = "auth" | "databaseUrl" | "feedback" | "decisions";

/** The settings a worker gets, which is every other one: leaving a new one out is a type error. */
const ReaderConfig = Type.Object(
  {
    repoDir: Type.String(),
    cube: Type.Object(
      {
        apiUrl: Type.String(),
        secret: Type.String(),
        warehouse: Type.Optional(Type.Enum(["duckdb", "snowflake"])),
      },
      closed,
    ),
    outboundProxyUrl: Type.Optional(Type.String()),
    dagsterUrl: Type.Optional(Type.String()),
    sampleDataHealth: Type.Optional(Type.Literal(true)),
    sandbox: Type.Optional(
      Type.Object(
        {
          image: Type.String(),
          runtime: Type.Optional(Type.Union([Type.String(), Type.Undefined()])),
        },
        closed,
      ),
    ),
    sandboxUnavailable: Type.Optional(Type.Enum(["no_image", "no_runtime"])),
    webUrl: Type.Optional(Type.String()),
    publicUrl: Type.Optional(Type.String()),
    clientIpHeader: Type.Optional(Type.String()),
    client: Type.Optional(Type.String()),
    release: Type.Optional(Type.String()),
    dataDir: Type.Optional(Type.String()),
    piAuthFile: Type.Optional(Type.String()),
    aiServerKeys: Type.Optional(Type.Immutable(Type.Array(Type.String()))),
    aiHostLimit: Type.Optional(Type.Union([Type.Number(), Type.Literal("none")])),
    aiPrivateHosts: Type.Optional(Type.Immutable(Type.Array(Type.String()))),
    aiLocal: Type.Optional(Type.Literal(true)),
    sources: Type.Optional(
      Type.Object(
        { contract: Type.String(), settingsDir: Type.String(), repoDir: Type.String() },
        closed,
      ),
    ),
    connectorsChangelog: Type.Optional(Type.String()),
    warehouse: Type.Optional(
      Type.Object({ kind: Type.String(), database: Type.Optional(Type.String()) }, closed),
    ),
    simClockFile: Type.Optional(Type.String()),
  } satisfies Record<Exclude<keyof Config, Secrets>, TSchema>,
  closed,
);

/** What a worker starts with. */
export const ReaderStart = Type.Object(
  {
    config: ReaderConfig,
    databaseUrl: Type.String(),
    /** How many workers there are, which share Cube with the main thread. */
    workers: Type.Integer({ minimum: 1 }),
    /** Whether the main thread has a Home mirror, which home.metric.list says. */
    homeMirror: Type.Boolean(),
  },
  closed,
);
export type ReaderStart = Static<typeof ReaderStart>;

/** The settings without the secrets only the main thread uses. */
export function readerConfig(config: Config): ReaderStart["config"] {
  const {
    auth,
    databaseUrl,
    feedback,
    decisions,
    ...rest
  }: Pick<Config, Secrets> & Omit<Config, Secrets> = config;
  return rest;
}

/**
 * Where a call for a worker came from, as surfaceOf (commands.ts) worked it out. A headless render
 * isn't here: it may read only its own page, which the main thread checks.
 */
export const ReadSurface = Type.Union([
  Type.Object(
    { name: Type.Literal("web"), via: Type.Enum(["picker", "session", "token"]) },
    closed,
  ),
  Type.Object(
    {
      name: Type.Literal("cli"),
      via: Type.Enum(["operator", "signin", "token"]),
      scope: Type.Enum(["read", "write"]),
    },
    closed,
  ),
]);

/** One command call for a worker to answer. The worker checks who the person is for itself. */
export const ReadJob = Type.Object({
  name: Type.String(),
  input: Type.Unknown(),
  email: Type.String(),
  surface: ReadSurface,
  /** The web request it is for, which its log lines carry. */
  requestId: Type.Optional(Type.String()),
});
export type ReadJob = Static<typeof ReadJob>;

/** From the main thread. */
export const ToReader = Type.Union([
  Type.Object({ type: Type.Literal("run"), id: Type.Integer(), job: ReadJob }, closed),
  /** Nobody waits for the job any more. */
  Type.Object({ type: Type.Literal("abort"), id: Type.Integer() }, closed),
  /** A change to the client repo ended, so later jobs may not join reads from before it. */
  Type.Object({ type: Type.Literal("repo-changed") }, closed),
  Type.Object({ type: Type.Literal("ping") }, closed),
  Type.Object({ type: Type.Literal("close") }, closed),
]);
export type ToReader = Static<typeof ToReader>;

/** The usage events of one job, as a command records them (concept/measurement.md#usage-events). */
const Usage = Type.Array(
  Type.Object(
    {
      at: Type.String(),
      command: Type.String(),
      person: Type.String(),
      surface: Type.Enum(["cli", "mcp", "web", "chat", "schedule", "sandbox"]),
      app: Type.Union([Type.String(), Type.Null()]),
      ms: Type.Number(),
      ok: Type.Boolean(),
      activity: Type.Optional(Activity),
    },
    closed,
  ),
);

/** From a worker. */
export const FromReader = Type.Union([
  Type.Object({ type: Type.Literal("ready") }, closed),
  Type.Object({ type: Type.Literal("pong") }, closed),
  Type.Object(
    {
      type: Type.Literal("answered"),
      id: Type.Integer(),
      /** Whether the command worked. */
      ok: Type.Boolean(),
      /** The envelope as JSON, in a Uint8Array that moves here without a copy. */
      body: Type.Refine(
        Type.Unknown(),
        (value) => value instanceof Uint8Array,
        () => "must be bytes",
      ),
      usage: Usage,
    },
    closed,
  ),
  /** The command needs the main thread, which runs all of it again and records it. */
  Type.Object({ type: Type.Literal("needs-main"), id: Type.Integer() }, closed),
  /** The command threw something other than a CommandError. Only what a log line may say leaves. */
  Type.Object(
    {
      type: Type.Literal("crashed"),
      id: Type.Integer(),
      error: Type.Object(
        {
          error: Type.String(),
          release: Type.String(),
          command: Type.Optional(Type.String()),
          reference: Type.Optional(Type.String()),
          at: Type.Optional(Type.String()),
        } satisfies Record<keyof ErrorFields, TSchema>,
        closed,
      ),
      usage: Usage,
    },
    closed,
  ),
  /** A line for the main thread to log, since a worker never prints. */
  Type.Object(
    {
      type: Type.Literal("log"),
      event: Type.Enum(["draft_unreadable", "usage_store_failed"]),
      error: Type.String(),
      requestId: Type.Optional(Type.String()),
    },
    closed,
  ),
]);
export type FromReader = Static<typeof FromReader>;
