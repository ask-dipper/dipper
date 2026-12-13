// Executes Dipper commands for both tool calls and approved calls.
import { runAs } from "./run-as.ts";
import { Value } from "typebox/value";
import { WorkingNote, failure, type Envelope, type RunAsk } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import { keepStarted } from "../follow/follow.ts";
import type { AgentContext, Runtime } from "../runtime.ts";
import { checkAfter } from "./checked.ts";
import { NO_IMAGES, SCREENSHOT, screenshotOutput } from "./screenshot.ts";

/** Private to the tool and its afterTool hook. Symbol keys never enter serialized tool results. */
export const CODE_ASKS = Symbol("code asks");
export type CommandResult = ToolExecutionResult & { readonly [CODE_ASKS]?: readonly RunAsk[] };

/** What the AI model gets back: the result as JSON, or the error's code and message. */
function toolResult(envelope: Envelope, check?: unknown): ToolExecutionResult {
  if (!envelope.ok) {
    const { code, message } = envelope.error;
    return { output: [{ type: "text", text: `${code}: ${message}` }], isError: true };
  }
  const { result, asOf } = envelope;
  const picture = screenshotOutput(result, asOf);
  if (picture !== undefined) {
    return picture;
  }
  // `check` is what the app's components show after a change to its draft (checked.ts).
  const body = { result, asOf, check };
  return { output: [{ type: "text", text: JSON.stringify(body) }] };
}

/** A command to run as a person, by its name, with its input. */
export interface Call {
  readonly name: string;
  readonly input: unknown;
  readonly as: AgentContext;
  /** Whether the person allowed it on a card, so their last word is that answer. */
  readonly answered?: boolean;
}

/**
 * Runs the command as the call and tells whoever watches the agent's commands. Returns what came
 * back, and what the AI model reads of it.
 */
export async function ranCommand(
  runtime: Runtime,
  { name, input, as, answered }: Call,
): Promise<{ readonly envelope: Envelope; readonly result: CommandResult }> {
  if (name === SCREENSHOT && !runtime.seesImages) {
    const envelope = failure("not_set_up", NO_IMAGES);
    return { envelope, result: toolResult(envelope) };
  }
  let asks: readonly RunAsk[] | undefined;
  const onCodeAsks = (calls: readonly RunAsk[]) => {
    asks = calls;
  };
  const caller = { ...as, onCodeAsks };
  const envelope = await runAs(name, input, caller, answered);
  // Before the AI model reads the result, so a run it started is followed from the start.
  if (runtime.backend.follow !== undefined) {
    await keepStarted(runtime.harness(), { name, input, as, envelope, answered });
  }
  runtime.onCommand?.({ command: name, input, envelope });
  if (name === "working.resume" && envelope.ok && Value.Check(WorkingNote, envelope.result)) {
    const { id, version } = envelope.result;
    const selection = { ...envelope, result: { id, version } };
    return { envelope: selection, result: toolResult(selection) };
  }
  const result = toolResult(envelope, await checkAfter(name, envelope, as, input));
  return { envelope, result: asks === undefined ? result : { ...result, [CODE_ASKS]: asks } };
}
