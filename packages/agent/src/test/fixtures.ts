// For this package's tests: Acme's client repo in a temporary folder, a Cube on this machine that
// answers every query the same way, and the agent on pi-ai's faux AI model, which plays a script.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contextFor,
  fixtureRepo,
  readClientConfig,
  startFakeCube,
  type Capture,
  type Caps,
  type Context,
  type FeedbackStore,
  type IssueFiler,
  type RoutineStart,
  type RoutineStore,
  type RoutineTurnResult,
  type Sandbox,
  type SourceSetup,
  type UsageLedger,
  type WebReader,
} from "@dipper/core";
import type { AssistantMessage, JsonObject, Message } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxProviderHandle,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startAgent, type Agent, type AgentSetup } from "../agent.ts";
import type { ApprovalMode } from "../browser.ts";
import { messageText } from "../content/blocks.ts";
import type { Judge } from "../hooks/judge.ts";
import { rulesFirst } from "./rules-first.ts";
import type { AgentEvent, CommandRun, StepTracer, UsageAlert } from "../types.ts";

/** Waits for a routine the test expects to have started. */
export async function routineTurn(start: RoutineStart): Promise<RoutineTurnResult> {
  if ("outcome" in start) {
    const reason = start.outcome === "skipped" ? start.reason : start.error;
    throw new Error(`Expected a routine turn, but it ${start.outcome}: ${reason}`);
  }
  return start.settled;
}

/** Acme's repo with a context.md, and contact details in an app's description for masking. */
export async function testRepo(): Promise<string> {
  const repoDir = await fixtureRepo({ contactDetails: true });
  await writeFile(
    join(repoDir, "context.md"),
    'Acme sells outdoor apparel online. "The drop" is the monthly limited release.\n',
  );
  return repoDir;
}

export interface TestCube {
  readonly apiUrl: string;
  /** The /load queries Cube received. */
  readonly queries: unknown[];
  /** How many held /load requests the caller gave up on. */
  readonly cancelled: { count: number };
  close(): void;
}

/** A /load reply with one row of 41200 net revenue. */
function revenueReply(): string {
  const column = { title: "Net revenue", type: "number" };
  const annotation = {
    measures: { "sales.net_revenue": column },
    dimensions: {},
    timeDimensions: {},
  };
  return JSON.stringify({ annotation, data: [{ "sales.net_revenue": "41200" }] });
}

/**
 * A Cube that knows net revenue and answers every query with one row of 41200. With `hold`, it
 * never answers a /load and counts the ones the caller gives up on.
 */
export async function testCube({ hold = false } = {}): Promise<TestCube> {
  const cancelled = { count: 0 };
  const fake = await startFakeCube({
    load: (_query, response) => {
      if (hold) {
        response.on("close", () => (cancelled.count += 1));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(revenueReply());
    },
  });
  // Everyone sees the sales cube and nothing else, Dipper's coverage cubes included.
  fake.members.clear();
  fake.members.set("everyone", [
    { name: "sales.net_revenue", kind: "measure", aggType: "sum", title: "Net revenue" },
    { name: "sales.sales_channel", kind: "dimension" },
    { name: "sales.happened_at", kind: "dimension", type: "time" },
  ]);
  // The sales cube counts its metrics by when the sale happened.
  fake.cubeMeta.set("sales", { date: "happened_at" });
  return {
    apiUrl: fake.cube.apiUrl,
    queries: fake.queries,
    cancelled,
    close: () => {
      fake.close();
    },
  };
}

/** A turn that calls one tool, with this call ID if given. */
export function calls(name: string, args: JsonObject, id?: string): AssistantMessage {
  return fauxAssistantMessage(fauxToolCall(name, args, id === undefined ? {} : { id }), {
    stopReason: "toolUse",
  });
}

/** A final answer that keeps what the AI model was sent in `seen`. */
export function answerAfter(seen: Message[][], text = "Done."): FauxResponseStep {
  return (context) => {
    seen.push(context.messages);
    return fauxAssistantMessage(text);
  };
}

/** The tool results the AI model was sent, as text. */
export function toolTexts(messages: readonly Message[]): string[] {
  return messages.flatMap((message) =>
    message.role === "toolResult" ? [messageText(message.content)] : [],
  );
}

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

/** The AI model calling one command. */
export const runs = (command: string, input: JsonObject, id: string): AssistantMessage =>
  calls("run_command", { command, input }, id);

/** The questions among a chat's events, which Dipper asks the person in its own words. */
export const questionsIn = (
  events: readonly AgentEvent[],
): Extract<AgentEvent, { type: "questions" }>[] =>
  events.flatMap((each) => (each.type === "questions" ? [each] : []));

export interface WatchedChat {
  readonly agent: Agent;
  readonly id: string;
  readonly events: AgentEvent[];
  readonly repoDir: string;
  readonly dataDir: string;
  readonly close: () => Promise<void>;
}

/**
 * A chat the person has open, playing the script and collecting its events. A test may provide
 * a shared client repo when it expects no writes. The script reads each command set's rules
 * before it first uses the set.
 */
export async function watchedChat(
  cube: Pick<TestCube, "apiUrl">,
  email: string,
  responses: FauxResponseStep[],
  {
    repoDir: sharedRepo,
    approval,
    ...options
  }: Pick<
    TestAgentOptions,
    | "follow"
    | "issues"
    | "judge"
    | "loads"
    | "now"
    | "onCommand"
    | "routines"
    | "sandbox"
    | "captureContext"
  > & {
    readonly repoDir?: string;
    /** The conversation's approval mode. Left out, the default: Auto with a judge, else Manual. */
    readonly approval?: ApprovalMode;
  } = {},
): Promise<WatchedChat> {
  const repoDir = sharedRepo ?? (await testRepo());
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-agent-data-"));
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    responses: rulesFirst(responses),
    dataDir,
    ...options,
  });
  const { id } = await agent.create(email, approval === undefined ? {} : { approval });
  const events: AgentEvent[] = [];
  const stop = await agent.watch(email, id, (event) => events.push(event));
  const close = async () => {
    await stop();
    await agent.close();
  };
  return { agent, id, events, repoDir, dataDir, close };
}
