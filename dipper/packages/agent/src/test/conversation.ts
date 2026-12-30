import {
  contextFor,
  managedBy,
  memoryStores,
  runCommand,
  type Context,
  type WebReader,
} from "@dipper/core";
import { onTestFinished } from "bun:test";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { HistoryItem, OpenQuestions } from "../browser.ts";
import { testAgent, type TestAgentOptions } from "./fixtures.ts";

export const MAYA = "maya@acme.com";
export const SAM = "sam@acme.com";
export const CONFIG = {
  repoDir: "fixtures/client",
  cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
};

export const Started = Type.Object({ id: Type.String() });
export const Sent = Type.Object({ message: Type.String(), cursor: Type.Integer() });
export const Waited = Type.Object({
  working: Type.Boolean(),
  problem: Type.Optional(Type.String()),
  messages: Type.Array(HistoryItem),
  questions: Type.Array(OpenQuestions),
  cursor: Type.Integer(),
});

interface Options extends Pick<
  TestAgentOptions,
  | "responses"
  | "tokensPerSecond"
  | "judge"
  | "sharing"
  | "lists"
  | "nameOf"
  | "onCommand"
  | "file"
  | "onError"
  | "ledger"
  | "modelReady"
> {
  readonly web?: WebReader;
  readonly ports?: Pick<
    Context,
    | "attachedFiles"
    | "loads"
    | "histories"
    | "inboxMail"
    | "pagesUrl"
    | "work"
    | "caps"
    | "connections"
    | "sandbox"
  >;
  /** A client repo of the test's own, in place of the shared one. */
  readonly repoDir?: string;
  /** Holds a pin back until it resolves. */
  readonly pinning?: () => Promise<void>;
}

interface Session {
  readonly agent: Awaited<ReturnType<typeof testAgent>>["agent"];
  readonly stores: ReturnType<typeof memoryStores>;
  readonly as: (email: string) => Promise<Context>;
  readonly run: <T extends TSchema>(name: string, input: object, schema: T) => Promise<Static<T>>;
  readonly codeOf: (name: string, input: object, by?: Context) => Promise<string>;
  readonly context: Context;
}

export async function open({
  web,
  pinning,
  ports,
  repoDir = CONFIG.repoDir,
  ...options
}: Options): Promise<Session> {
  const config = { ...CONFIG, repoDir };
  const stores = memoryStores(
    (error) => {
      throw error;
    },
    { testAudit: true },
  );
  const { agent } = await testAgent({
    ...options,
    repoDir,
    managed: async (email) => managedBy(repoDir, email),
    apiUrl: CONFIG.cube.apiUrl,
    routines: stores.routines,
    captureContext: async (email) => ({
      ...(await contextFor(config, email, { name: "chat" }, { stores, web })),
      ...ports,
      homeDesks: {
        ...stores.homeDesks,
        save: async (...change) => {
          await pinning?.();
          return stores.homeDesks.save(...change);
        },
      },
    }),
  });
  onTestFinished(async () => agent.close());
  const as = async (email: string): Promise<Context> => ({
    ...(await contextFor(
      config,
      email,
      { name: "cli", via: "operator", scope: "write" },
      {
        stores,
        conversations: agent,
        routineRunner: agent.routineRunner,
        feedback: stores.feedback,
      },
    )),
    ...ports,
  });
  const context = await as(MAYA);
  const run: Session["run"] = async (name, input, schema) => {
    const answer = await runCommand(name, input, context);
    return Value.Parse(schema, answer.ok ? answer.result : answer);
  };
  const codeOf = async (name: string, input: object, by = context): Promise<string> => {
    const answer = await runCommand(name, input, by);
    return answer.ok ? "ok" : answer.error.code;
  };
  return { agent, as, run, codeOf, context, stores };
}
