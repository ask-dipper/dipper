// For this package's tests: the agent on pi-ai's faux AI model, which plays a script.
import {
  contextFor,
  readClientConfig,
  type Capture,
  type Caps,
  type Context,
  type FeedbackStore,
  type IssueFiler,
  type RoutineStore,
  type Sandbox,
  type SourceSetup,
  type UsageLedger,
  type WebReader,
} from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  type FauxProviderHandle,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startAgent, type Agent, type AgentSetup } from "../agent.ts";
import type { Judge } from "../hooks/judge.ts";
import type { CommandRun, StepTracer, UsageAlert } from "../types.ts";

export interface TestAgent {
  readonly agent: Agent;
  readonly faux: FauxProviderHandle;
}

export interface TestAgentOptions extends Pick<AgentSetup, "experimentInstructions" | "thinking"> {
  readonly captureContext?: AgentSetup["contextOf"];
  readonly alerts?: Context["alerts"];
  readonly repoDir: string;
  readonly apiUrl: string;
  /** A synthetic stack can use the same Cube connection as the web commands. */
  readonly cube?: Context["cube"];
  /** The SQLite file to keep conversations in. Left out, memory. */
  readonly file?: string;
  readonly maxTurns?: number;
  readonly responses?: FauxResponseStep[] | undefined;
  /** What web.read reads pages with. */
  readonly web?: WebReader;
  /** What feedback.file files issues with. */
  readonly issues?: IssueFiler;
  /** Where code.run runs scripts. Left out, code runs aren't set up. */
  readonly sandbox?: Sandbox;
  /** How fast the faux AI model streams. Left out, at once. */
  readonly tokensPerSecond?: number | undefined;
  readonly ledger?: UsageLedger;
  /** Where the agent reports gaps. Left out, it has no tool to. */
  readonly feedback?: Pick<FeedbackStore, "reportGap">;
  /** The client's monthly amounts, in place of the repo's. */
  readonly caps?: Caps;
  readonly onAlert?: (alert: UsageAlert) => void;
  /** Where a failure in the background goes. Left out, it is thrown. */
  readonly onError?: (error: unknown) => void;
  /** The folder app drafts are kept in. Left out, the draft commands refuse. */
  readonly dataDir?: string;
  /** The fixture contract and source settings for testing key forms. */
  readonly sources?: SourceSetup;
  /** The time, as an ISO string. Left out, 9 a.m. in New York on Nov 18, 2026. */
  readonly now?: string;
  /** The time as a clock that can move, in place of `now`. */
  readonly clock?: () => Date;
  /** Where each run's steps go. Left out, nowhere. */
  readonly tracer?: StepTracer;
  /** Told of each command the agent ran. */
  readonly onCommand?: (run: CommandRun) => void;
  /** Whether the faux AI model reads text alone. Left out, it reads images too. */
  readonly textOnly?: boolean;
  /** What view.screenshot captures pages with, in place of Chromium, on a made-up web server. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
  /** Made-up loads, in place of Dagster's. */
  readonly loads?: Context["loads"];
  /** How Dipper follows the runs the agent starts, such as a made-up reading of each run. */
  readonly follow?: AgentSetup["follow"];
  /** Each person's routines. */
  readonly routines?: RoutineStore;
  /** What says a write was asked for, so it runs unasked. Left out, every write asks. */
  readonly judge?: Judge;
}

/** What commands reach outside Dipper with, in place of the real ones. */
function outsideOf({
  web,
  issues,
  sandbox,
  capture,
  loads,
}: { readonly [K in "web" | "issues" | "sandbox" | "capture" | "loads"]: TestAgentOptions[K] }) {
  return {
    web,
    ...(issues === undefined ? {} : { issues }),
    ...(sandbox === undefined ? {} : { sandbox }),
    ...(loads === undefined ? {} : { loads }),
    ...(capture === undefined ? {} : { capture, webUrl: "http://127.0.0.1:5173" }),
  };
}

function testConnection(apiUrl: string, cube: Context["cube"] | undefined) {
  return cube ?? { apiUrl, secret: "test" };
}

/** The agent on the faux AI model, which answers with `responses` in order. */
export async function testAgent(options: TestAgentOptions): Promise<TestAgent> {
  // What is left over goes to the agent as it is.
  const {
    repoDir,
    apiUrl,
    cube,
    file,
    responses,
    tokensPerSecond,
    caps,
    alerts,
    dataDir,
    sources,
    now,
    ...rest
  } = options;
  const { web, issues, sandbox, textOnly, clock, capture, loads, captureContext, ...setup } = rest;
  const outside = outsideOf({ web, issues, sandbox, capture, loads });
  const faux = fauxProvider({
    ...(tokensPerSecond === undefined ? {} : { tokensPerSecond }),
    ...(textOnly === true ? { models: [{ id: "faux-1", input: ["text"] }] } : {}),
  });
  faux.setResponses(responses ?? []);
  const models = createModels();
  models.setProvider(faux.provider);
  const config = {
    repoDir,
    cube: testConnection(apiUrl, cube),
    ...(dataDir === undefined ? {} : { dataDir }),
    ...(sources === undefined ? {} : { sources }),
  };
  const storage: Storage =
    file === undefined ? new MemoryStorage() : await openNodeSqliteStorage(file);
  const nowFn = clock ?? (() => new Date(now ?? "2026-11-18T14:00:00.000Z"));
  const customNow = clock !== undefined || now !== undefined;
  const agent = await startAgent({
    ...setup,
    storage,
    models,
    model: "faux/faux-1",
    summaryModel: "faux/faux-1",
    contextOf:
      captureContext ??
      (async (email): Promise<Context> => ({
        ...(await contextFor(config, email, { name: "chat" })),
        ...(caps === undefined ? {} : { caps }),
        ...(setup.routines === undefined ? {} : { routines: setup.routines }),
        ...(alerts === undefined ? {} : { alerts }),
        ...(customNow ? { now: nowFn } : {}),
        ...outside,
      })),
    clientOf: async () => ({
      ...(await readClientConfig(repoDir)),
      ...(caps === undefined ? {} : { caps }),
    }),
    now: nowFn,
  });
  return { agent, faux };
}
