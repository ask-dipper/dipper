// The agent on pi-ai's faux AI model, for other packages' tests: the web server's chat routes test
// against it without importing Pi. Its replies are plain data, so nothing here names a Pi type.
import { hostedBackend } from "../hosted.ts";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { dipperExtension } from "../extension.ts";
import { sourceOf } from "../content/command-names.ts";
import type { Agent } from "../agent.ts";
import { openWorkspace, testAgent, type TestAgentOptions } from "./fixtures.ts";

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
  | { readonly error: string };

export interface ScriptedAgentOptions extends Pick<
  TestAgentOptions,
  "repoDir" | "apiUrl" | "cube" | "dataDir" | "onCommand" | "routines" | "captureContext"
> {
  /** Deferred calls let a test use an id or preview the preceding command just returned. */
  readonly replies: readonly (ScriptedReply | (() => ScriptedReply))[];
}

function stepOf(reply: ScriptedReply) {
  if (typeof reply === "string") {
    return fauxAssistantMessage(reply);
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

/** The step labels emitted by the installed agent tools, without running the tools. */
export function registeredChatSteps(): string[] {
  const unavailable = (): never => {
    throw new Error("This fixture only reads the registered tool names.");
  };
  const extension = dipperExtension({
    workspace: openWorkspace,
    backend: hostedBackend(unavailable, {}),
    harness: unavailable,
    seesImages: true,
    stopRun: unavailable,
    report: unavailable,
    inBackground: unavailable,
    gaps: { feedback: { reportGap: unavailable }, now: unavailable },
  });
  return (extension.tools ?? []).map(({ name }) => sourceOf({ name, arguments: {} }));
}
