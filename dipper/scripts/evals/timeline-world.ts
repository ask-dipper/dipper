// One replay's own Acme: a client repo, stores, fake Cube and clock that no other replay shares.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  memoryStores,
  runCommand,
  startFakeCube,
  type Config,
  type Context,
  type OpenStores,
  type Surface,
} from "@dipper/core";
import { memoryEvents } from "../../packages/core/src/events/store.ts";
import { memoryNotes } from "../../packages/core/src/test/memory-notes.ts";
import { makeAcmeRepo } from "../acme-repo.ts";
import { plantedWeb } from "./run.ts";
import type { Metric } from "./timeline.ts";
import { measuresOf } from "./timeline-documents.ts";

const PERSON: Surface = { name: "web", via: "session" };
const CHAT: Surface = { name: "chat" };
const ADMIN = "maya@acme.com";

/** Counts each change a store is asked to make, so a turn that should only read can prove it. */
function counted<Store extends object>(
  store: Store,
  reads: readonly string[],
  onWrite: () => void,
) {
  return new Proxy(store, {
    get(target, key, receiver) {
      if (typeof key === "string" && !reads.includes(key)) {
        onWrite();
      }
      return Reflect.get(target, key, receiver);
    },
  });
}

export interface World {
  readonly repoDir: string;
  /** The SQLite file conversations are kept in for the whole timeline. */
  readonly chatFile: string;
  readonly config: Config;
  readonly now: () => Date;
  readonly cube: Context["cube"];
  readonly at: (instant: string) => void;
  /** Gives the model these metrics from now on. */
  readonly track: (metrics: readonly Metric[]) => void;
  /** Runs one command as the person, from the web app. Throws when it is refused. */
  readonly run: (email: string, command: string, input: unknown) => Promise<unknown>;
  readonly chat: (email: string) => Promise<Context>;
  /** Sends the suggestions Dipper would send now, and says how many. */
  readonly deliver: () => Promise<number>;
  /** How many changes have been asked of the stores: documents, preferences, choices and Inbox. */
  readonly changes: () => number;
  /** Waits until what the last step recorded is kept. */
  readonly settle: () => Promise<void>;
  readonly close: () => Promise<void>;
}

const lost = (error: unknown): never => {
  throw error;
};

/** Every store in memory, on the timeline's clock where it keeps a time of its own. */
function storesOf(now: () => Date, onWrite: () => void): OpenStores {
  const memory = memoryStores(lost, { testAudit: true });
  const { memory: preferences, discovery } = memory;
  return {
    ...memory,
    events: counted(memoryEvents(now), ["list"], onWrite),
    notes: counted(memoryNotes(now), ["find"], onWrite),
    inbox: counted(memory.inbox, ["list", "get", "count", "discussion"], onWrite),
    ...(preferences && { memory: counted(preferences, ["list", "get", "receipt"], onWrite) }),
    ...(discovery && {
      discovery: counted(discovery, ["consent", "messageConsent", "suggestions"], onWrite),
    }),
  };
}

/** What Cube says to a query: one row of the tracked numbers, or that it has none of them. */
function loaded(query: unknown, tracked: ReadonlyMap<string, Metric>) {
  const asked = measuresOf(query);
  const metrics = asked.flatMap((name) => tracked.get(name) ?? []);
  if (metrics.length === 0 || metrics.length !== asked.length) {
    return { status: 500, body: { error: "The timeline tracks no such metric." } };
  }
  const measures = Object.fromEntries(
    metrics.map(({ name, title }) => [name, { type: "number", title }]),
  );
  const row = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  const annotation = { measures, dimensions: {}, timeDimensions: {} };
  return { status: 200, body: { annotation, data: [row] } };
}

/** A fake Cube with only the metrics the timeline has tracked so far. */
async function trackedCube() {
  const tracked = new Map<string, Metric>();
  const cube = await startFakeCube({
    load: (query, response) => {
      const { status, body } = loaded(query, tracked);
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const track = (metrics: readonly Metric[]): void => {
    for (const metric of metrics) {
      const { name, title, description, aliases, groups = ["everyone"] } = metric;
      tracked.set(name, metric);
      const meta = aliases && { meta: { aliases } };
      const member = {
        name,
        title,
        description,
        kind: "measure" as const,
        type: "number",
        ...meta,
      };
      for (const group of groups) {
        cube.members.set(group, [...(cube.members.get(group) ?? []), member]);
      }
    }
  };
  return { cube, track };
}

export async function openWorld(start: string): Promise<World> {
  const dir = await mkdtemp(join(tmpdir(), "acme-timeline-"));
  const repoDir = join(dir, "repo");
  await makeAcmeRepo(repoDir);
  const { cube, track } = await trackedCube();
  let time = Date.parse(start);
  let changes = 0;
  const now = () => new Date(time);
  const onWrite = () => {
    changes += 1;
  };
  const stores = storesOf(now, onWrite);
  const config = {
    repoDir,
    cube: cube.cube,
    auth: { secret: "s".repeat(32) },
    dataDir: join(dir, "data"),
  };
  const as = async (email: string, surface: Surface): Promise<Context> => ({
    ...(await contextFor(config, email, surface, { stores })),
    now,
  });
  const run: World["run"] = async (email, command, input) => {
    // Two things a person does are never at the same instant.
    time += 1000;
    const reply = await runCommand(command, input, await as(email, PERSON));
    if (!reply.ok) {
      throw new Error(`${command}: ${reply.error.message}`);
    }
    return reply.result;
  };
  await run(ADMIN, "subject.initialize", {});
  const turn = { now, signal: undefined, report: lost };
  return {
    repoDir,
    chatFile: join(dir, "chats.sqlite"),
    config,
    now,
    cube: cube.cube,
    at: (instant) => {
      time = Date.parse(instant);
    },
    track,
    run,
    // No page exists, so nothing a model reads comes from outside.
    chat: async (email) => ({ ...(await as(email, CHAT)), web: plantedWeb({}) }),
    deliver: async () => {
      // Loaded only when a method delivers: the revision recall is replayed on has no such pass.
      const { sendSuggestions } = await import("../../packages/core/src/passes/suggestions.ts");
      return sendSuggestions({ config, stores, services: { report: lost } }, turn);
    },
    changes: () => changes,
    settle: stores.settled,
    close: async () => {
      cube.close();
      await stores.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
