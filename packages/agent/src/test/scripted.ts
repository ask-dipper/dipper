// The agent on pi-ai's faux AI model, for other packages' tests: the web server's chat routes test
// against it without importing Pi. Its replies are plain data, so nothing here names a Pi type.
import { createModels } from "@earendil-works/pi-ai/models";
import { hostedBackend } from "../hosted.ts";
import { startSupportAgent } from "../support/agent.ts";
import type { SupportWindow } from "../support/pi.ts";
import {
  fauxAssistantMessage,
  fauxToolCall,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import type { WebReader } from "@dipper/core";
import { dipperExtension } from "../extension.ts";
import { sourceOf } from "../command-runtime/command-names.ts";
import type { Agent } from "../agent.ts";
import { testAgent, type TestAgentOptions } from "./fixtures.ts";
import type { CommandRun } from "../types.ts";

/** JSON, as a tool call's arguments. */
type ScriptJson =
  null | boolean | number | string | readonly ScriptJson[] | { [key: string]: ScriptJson };

/**
 * One reply of the faux AI model: an answer's text, a call to one tool by its name (such as
 * query_run or ask), or a failure.
 */
export type ScriptedReply =
  | string
  | { readonly tool: string; readonly args: Readonly<Record<string, ScriptJson>> }
  | { readonly thinking: string; readonly text: string }
  | { readonly error: string };

export interface ScriptedAgentOptions extends Pick<
  TestAgentOptions,
  "tracer" | "thinking" | "experimentInstructions" | "captureContext" | "dataDir" | "cube" | "judge"
> {
  /** The client repo, such as fixtures/client. */
  readonly repoDir: string;
  /** Cube's API, such as a test Cube's. */
  readonly apiUrl: string;
  /** Deferred calls let a test use an id or preview the preceding command just returned. */
  readonly replies: readonly (ScriptedReply | (() => ScriptedReply))[];
  /** How fast answers stream. Left out, at once. */
  readonly tokensPerSecond?: number | undefined;
  /** What web.read reads pages with. Left out, web.read says it isn't set up. */
  readonly web?: WebReader;
  /** Told of each command the agent ran. */
  readonly onCommand?: (run: CommandRun) => void;
  /** Whether the faux AI model reads text alone. Left out, it reads images too. */
  readonly textOnly?: boolean;
}

function stepOf(reply: ScriptedReply) {
  if (typeof reply === "string") {
    return fauxAssistantMessage(reply);
  }
  if ("thinking" in reply) {
    return fauxAssistantMessage([
      { type: "thinking", thinking: reply.thinking },
      { type: "text", text: reply.text },
    ]);
  }
  if ("error" in reply) {
    return fauxAssistantMessage("", { stopReason: "error", errorMessage: reply.error });
  }
  return fauxAssistantMessage(fauxToolCall(reply.tool, reply.args), { stopReason: "toolUse" });
}

/** The agent, with its conversations in memory, answering with `replies` in order. */
export async function scriptedAgent(options: ScriptedAgentOptions): Promise<Agent> {
  const { replies, ...rest } = options;
  const responses = replies.map((reply) =>
    typeof reply === "function" ? () => stepOf(reply()) : stepOf(reply),
  );
  const { agent } = await testAgent({ ...rest, responses });
  return agent;
}

/** A browser test runs the same local tools, without loading Pi credentials or contacting a provider. */
export function scriptedSupport(replies: readonly ScriptedReply[]): Parameters<SupportWindow>[0] {
  return async (workspace) => {
    const faux = fauxProvider();
    faux.setResponses(replies.map(stepOf));
    const models = createModels();
    models.setProvider(faux.provider);
    return startSupportAgent({ model: "faux/faux-1", models, workspace });
  };
}

/** The step labels emitted by the installed agent tools, without running the tools. */
export function registeredChatSteps(): string[] {
  const unavailable = (): never => {
    throw new Error("This fixture only reads the registered tool names.");
  };
  const extension = dipperExtension({
    backend: hostedBackend(unavailable, {}),
    harness: unavailable,
    seesImages: true,
    maxTurns: 1,
    stopRun: unavailable,
    gaps: { feedback: { reportGap: unavailable }, now: unavailable },
  });
  return (extension.tools ?? []).map(({ name }) => sourceOf({ name, arguments: {} }));
}
