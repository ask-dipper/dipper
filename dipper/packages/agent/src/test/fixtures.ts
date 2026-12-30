// For this package's tests: the agent on pi-ai's faux AI model, which plays a script.
import {
  contextFor,
  memoryAudit,
  readClientConfig,
  type Capture,
  type Caps,
  type Context,
  type IssueFiler,
} from "@dipper/core";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  type FauxProviderHandle,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { startAgent, type Agent, type AgentSetup } from "../agent.ts";
import type { Workspace } from "../conversations/access.ts";
import { fixedSettings, type LiveSettings } from "../models/live-settings.ts";
import type { Judge } from "../hooks/judge.ts";
import type { CommandRun } from "../types.ts";

/** A workspace that allows shared chats, with everyone in it and nobody named. */
export const openWorkspace: Workspace = {
  sharing: async () => Promise.resolve(true),
  lists: async () => Promise.resolve(true),
  managed: async () => Promise.resolve([]),
  lacks: async () => Promise.resolve([]),
  nameOf: async () => Promise.resolve(undefined),
};

export interface TestAgent {
  readonly agent: Agent;
  readonly faux: FauxProviderHandle;
}

export interface TestAgentOptions extends Pick<AgentSetup, "ledger" | "onError" | "routines"> {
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
  /** Whether the faux AI model reads text alone. Left out, it reads images too. */
  readonly textOnly?: boolean;
  /** What view.screenshot captures pages with, in place of Chromium, on a made-up web server. */
  readonly capture?: (capture: Capture) => Promise<Buffer>;
  /** Told of each command the agent ran. */
  readonly onCommand?: (run: CommandRun) => void;
  /** What says a write was asked for, so it runs unasked. Left out, every write asks. */
  readonly judge?: Judge | undefined;
  /** Whether the workspace allows shared chats. Left out, it does. */
  readonly sharing?: () => boolean;
  /** Whether any AI model can answer now. Left out, one always can. */
  readonly modelReady?: () => boolean;
  /** Whether access.yaml lists the person. Left out, everyone is. */
  readonly lists?: (email: string) => boolean;
  /** The name a person goes by. Left out, nobody has one. */
  readonly nameOf?: (email: string) => Promise<string | undefined>;
  /** The routines the workspace owns that the person looks after. None when left out. */
  readonly managed?: (email: string) => Promise<string[]>;
  /** The clock conversations and the prompt's date go by. Left out, 9 a.m. in New York on one day. */
  readonly now?: () => Date;
  /** Gives a person's context, in place of one read from the repo. */
  readonly captureContext?: AgentSetup["contextOf"];
}

/** The fixed settings, on a model that can answer only while `modelReady` says so. */
const liveWhile = (modelReady: () => boolean, judge: Judge | undefined): LiveSettings => ({
  ...fixedSettings({ model: "faux/faux-1", summaryModel: "faux/faux-1", judge }),
  ready: async () => Promise.resolve(modelReady()),
});

/** The open workspace, but for what the test says. */
const workspaceOf = ({
  sharing = () => true,
  lists = () => true,
  managed = openWorkspace.managed,
  nameOf = openWorkspace.nameOf,
}: {
  readonly [Key in "sharing" | "lists" | "managed" | "nameOf"]: TestAgentOptions[Key] | undefined;
}): Workspace => ({
  sharing: async () => Promise.resolve(sharing()),
  lists: async (email) => Promise.resolve(lists(email)),
  lacks: async (emails) => Promise.resolve(emails.filter((email) => !lists(email))),
  nameOf,
  managed,
});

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
  textOnly,
  capture,
  onCommand,
  judge,
  captureContext,
  caps,
  sharing,
  lists,
  managed,
  nameOf,
  modelReady,
  // 9 a.m. in New York.
  now = () => new Date("2026-11-18T14:00:00.000Z"),
  ...setup
}: TestAgentOptions): Promise<TestAgent> {
  const faux = fauxProvider({
    ...(tokensPerSecond === undefined ? {} : { tokensPerSecond }),
    ...(textOnly === true ? { models: [{ id: "faux-1", input: ["text"] }] } : {}),
  });
  faux.setResponses(responses);
  const models = createModels();
  models.setProvider(faux.provider);
  const config = { repoDir, cube, ...(dataDir === undefined ? {} : { dataDir }) };
  const monthly = caps === undefined ? {} : { caps };
  const audit = memoryAudit();
  const agent = await startAgent({
    ...setup,
    storage: file === undefined ? new MemoryStorage() : await openNodeSqliteStorage(file),
    models,
    model: "faux/faux-1",
    summaryModel: "faux/faux-1",
    contextOf: async (email) =>
      captureContext === undefined
        ? {
            audit,
            ...(await contextFor(config, email, { name: "chat" })),
            ...monthly,
            ...(issues === undefined ? {} : { issues }),
            ...(capture === undefined ? {} : { capture, webUrl: "http://127.0.0.1:5173" }),
          }
        : { audit, ...(await captureContext(email)) },
    workspace: workspaceOf({ sharing, lists, managed, nameOf }),
    clientOf: async () => ({ ...(await readClientConfig(repoDir)), ...monthly }),
    now,
    onCommand,
    judge,
    live: modelReady && liveWhile(modelReady, judge),
  });
  return { agent, faux };
}
