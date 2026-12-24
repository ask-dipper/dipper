// Executes Dipper commands for both tool calls and approved calls.
import { runAs } from "./run-as.ts";
import { failure, replyForModel, type Envelope, type RunAsk, type ScriptCall } from "@dipper/core";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import { failed, said, withText } from "../content/blocks.ts";
import { withScriptCards } from "../conversations/script-cards.ts";
import { lostSteps, scriptBlock } from "../conversations/script-steps.ts";
import { keepStarted, type Ran } from "../follow/follow.ts";
import type { AgentContext, Runtime } from "../runtime.ts";
import { checkAfter } from "./checked.ts";
import { NO_IMAGES, SCREENSHOT, screenshotOutput, withDraftPictures } from "./screenshot.ts";

/** Private to the tool and its afterTool hook. Symbol keys never enter serialized tool results. */
export const CODE_ASKS = Symbol("code asks");
export type CommandResult = ToolExecutionResult & { readonly [CODE_ASKS]?: readonly RunAsk[] };

/** What the AI model gets back: the result as JSON, or the error's code and message. */
export function toolResult(envelope: Envelope, check?: unknown): ToolExecutionResult {
  if (!envelope.ok) {
    const { code, message } = envelope.error;
    return failed(`${code}: ${message}`);
  }
  const { result, asOf } = envelope;
  const picture = screenshotOutput(result, asOf);
  if (picture !== undefined) {
    return picture;
  }
  // `check` is what the app's components show after a change to its draft (checked.ts).
  return said(JSON.stringify({ result, asOf, check }));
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
  const seesImages = async () => runtime.seesImages(as.origin?.conversation);
  if (name === SCREENSHOT && !(await seesImages())) {
    const envelope = failure("not_set_up", NO_IMAGES);
    return { envelope, result: toolResult(envelope) };
  }
  let asks: readonly RunAsk[] | undefined;
  const onCodeAsks = (calls: readonly RunAsk[]) => {
    asks = calls;
  };
  // Before the AI model reads the result, so a run it started is followed from the start.
  const followed = async (ran: Pick<Ran, "name" | "input" | "envelope">): Promise<void> => {
    if (runtime.backend.follow !== undefined) {
      await keepStarted(runtime.harness(), { ...ran, as, answered });
    }
  };
  const scripted: ScriptCall[] = [];
  const onScriptCall = async (call: ScriptCall): Promise<void> => {
    scripted.push(call);
    const { command, result } = call;
    await followed({ name: command, input: call.input, envelope: { ok: true, result } });
  };
  const envelope = await runAs(name, input, { ...as, onCodeAsks, onScriptCall }, answered);
  await followed({ name, input, envelope });
  runtime.onCommand?.({ command: name, input, envelope });
  const check = await checkAfter(name, envelope, as, input);
  const checked = toolResult(replyForModel(name, envelope), check);
  const steps = [scriptBlock(scripted), lostSteps(scripted)].filter((text) => text !== undefined);
  const told = withScriptCards(scripted, withText(checked, ...steps));
  // A failed result can hold no image. Its script runs again, and the next result has the picture.
  const result =
    envelope.ok && (await seesImages())
      ? await withDraftPictures(
          [...scripted, { command: name, input, result: envelope.result }],
          as,
          told,
        )
      : told;
  return { envelope, result: asks === undefined ? result : { ...result, [CODE_ASKS]: asks } };
}
