// For this package's tests: the agent on pi-ai's faux AI model, which plays a script.
import {
  contextFor,
  readClientConfig,
  type Capture,
  type Caps,
  type Context,
  type IssueFiler,
} from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  type FauxModelDefinition,
  type FauxProviderHandle,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startAgent, type Agent, type AgentSetup } from "../agent.ts";
import type { Judge } from "../hooks/judge.ts";
import type { CommandRun } from "../types.ts";

export interface TestAgent {
  readonly agent: Agent;
  readonly faux: FauxProviderHandle;
}

export interface TestAgentOptions extends Pick<
  AgentSetup,
  "ledger" | "onError" | "routines" | "router"
> {
  /** The client's monthly amounts, in place of the repo's. */
  readonly caps?: Caps;
  readonly repoDir: string;
  readonly apiUrl: string;
  /** A synthetic stack can use the same Cube connection as the web commands. */
  readonly cube?: Context["cube"];
  /** The SQLite file to keep conversations in. Left out, memory. */
  readonly file?: string | undefined;
  readonly responses?: FauxResponseStep[] | undefined;
  /** What feedback.file files issues with. */
  readonly issues?: IssueFiler;
  /** How fast the faux AI model streams. Left out, at once. */
  readonly tokensPerSecond?: number | undefined;
  /** The folder app drafts are kept in. Left out, the draft commands refuse. */
  readonly dataDir?: string;
  /** The faux AI models, faux-1 first, which conversations start on. Left out, it is the only one. */
  readonly models?: FauxModelDefinition[];
  /** What view.screenshot captures pages with, in place of Chromium, on a made-up web server. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
  /** Told of each command the agent ran. */
  readonly onCommand?: (run: CommandRun) => void;
  /** What says a write was asked for, so it runs unasked. Left out, every write asks. */
  readonly judge?: Judge | undefined;
  /** Gives a person's context, in place of one read from the repo. */
  readonly captureContext?: AgentSetup["contextOf"];
}

/** The agent on the faux AI model, which answers with `responses` in order. */
export async function testAgent({
  repoDir,
  apiUrl,
  cube = { apiUrl, secret: "test" },
  file,
  responses = [],
  issues,
  tokensPerSecond,
  dataDir,
  models: fauxModels,
  capture,
  onCommand,
  judge,
  captureContext,
  caps,
  ...setup
}: TestAgentOptions): Promise<TestAgent> {
  const faux = fauxProvider({
    ...(tokensPerSecond === undefined ? {} : { tokensPerSecond }),
    ...(fauxModels === undefined ? {} : { models: fauxModels }),
  });
  faux.setResponses(responses);
  const models = createModels();
  models.setProvider(faux.provider);
  const config = { repoDir, cube, ...(dataDir === undefined ? {} : { dataDir }) };
  const monthly = caps === undefined ? {} : { caps };
  const agent = await startAgent({
    ...setup,
    storage: file === undefined ? new MemoryStorage() : await openNodeSqliteStorage(file),
    models,
    model: "faux/faux-1",
    summaryModel: "faux/faux-1",
    contextOf:
      captureContext ??
      (async (email) => ({
        ...(await contextFor(config, email, { name: "chat" })),
        ...monthly,
        ...(issues === undefined ? {} : { issues }),
        ...(capture === undefined ? {} : { capture, webUrl: "http://127.0.0.1:5173" }),
      })),
    clientOf: async () => ({ ...(await readClientConfig(repoDir)), ...monthly }),
    // 9 a.m. in New York.
    now: () => new Date("2026-11-18T14:00:00.000Z"),
    onCommand,
    judge,
  });
  return { agent, faux };
}
