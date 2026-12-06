// Commands as tools (concept/agent-runtime.md): a few typed tools loaded up front, and one generic
// runner for everything else, which works like the CLI. The tool list never changes, so the AI
// model provider's prompt cache stays warm. Every call runs as the conversation's owner, through the
// registry, so role checks, groups, masking, and usage events apply as on any surface.
import { commands, failure, runCommand, type Context, type Envelope } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { chartResultIn } from "../conversations/chart-result.ts";
import { keepStarted } from "../follow/follow.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { checkAfter } from "./checked.ts";
import { NO_IMAGES, SCREENSHOT, screenshotOutput } from "./screenshot.ts";
import { RUN_COMMAND, TYPED_COMMANDS, toolName } from "./command-names.ts";

export { RUN_COMMAND, TYPED_COMMANDS, toolName } from "./command-names.ts";

/** Every command by name, built once for the lookups below that run once per typed tool. */
const COMMAND_BY_NAME = new Map(commands.map((command) => [command.name, command]));

/**
 * One line for each typed tool whose command says when to reach for it, such as "query_run: Use
 * it for…". The commands hold the text, so it changes only when Dipper is upgraded.
 */
export function toolGuidance(): string {
  return TYPED_COMMANDS.flatMap((name) => {
    const guidance = COMMAND_BY_NAME.get(name)?.guidance;
    return guidance === undefined ? [] : [`${toolName(name)}: ${guidance}`];
  }).join("\n");
}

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
interface Call {
  readonly name: string;
  readonly input: unknown;
  readonly as: Context;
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
): Promise<{ readonly envelope: Envelope; readonly result: ToolExecutionResult }> {
  if (name === SCREENSHOT && !runtime.seesImages) {
    const envelope = failure("not_set_up", NO_IMAGES);
    return { envelope, result: toolResult(envelope) };
  }
  const envelope = await runCommand(name, input, as);
  // Before the AI model reads the result, so a run it started is followed from the start.
  await keepStarted(runtime.harness(), { name, input, as, envelope, answered });
  runtime.onCommand?.({ command: name, input, envelope });
  return { envelope, result: toolResult(envelope, await checkAfter(name, envelope, as, input)) };
}

/**
 * Runs the command as the call, and names the call's step in the run's trace by the command, with
 * whether it worked. A name that isn't a command's is the AI model's own text, so it isn't kept.
 */
async function traced(
  runtime: Runtime,
  call: Call,
  context: PiContext,
): Promise<ToolExecutionResult> {
  const known = commands.some((command) => command.name === call.name);
  context.telemetry.setAttributes({ "dipper.command": known ? call.name : "unknown command" });
  const { envelope, result } = await ranCommand(runtime, call);
  context.telemetry.setAttributes({
    "dipper.ok": envelope.ok,
    ...(envelope.ok ? {} : { "dipper.error_code": envelope.error.code }),
  });
  return result;
}

/** The typed tools. Each is a read command, so it is safe to run again after a crash. */
export function typedTools(runtime: Runtime): ToolRegistration[] {
  return TYPED_COMMANDS.map((name) => {
    const command = COMMAND_BY_NAME.get(name);
    if (command?.effects !== "read") {
      throw new Error(`${name} isn't a read command, so it can't be a typed tool.`);
    }
    return defineTool({
      name: toolName(name),
      description: command.description,
      parameters: command.toolInput ?? command.input,
      replay: "safe",
      execute: async (args, api, context) => {
        const as = await callContext(runtime, api, context);
        return traced(runtime, { name, input: args, as }, context);
      },
    });
  });
}

const RunInput = Type.Object(
  {
    command: Type.String({ description: "The command's name, such as app.set." }),
    input: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "The command's input. command.describe gives its schema.",
      }),
    ),
  },
  { additionalProperties: false },
);

/**
 * Runs any command by name. It may write, so it never runs again after a crash: the AI model is
 * told the call was interrupted instead.
 */
export function runCommandTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: RUN_COMMAND,
    description:
      "Runs a Dipper command by name with its input, as the person. The commands section of your instructions lists them, and command.describe gives a command's input schema. A wrong input comes back with what is wrong.",
    parameters: RunInput,
    replay: "unsafe",
    execute: async ({ command, input = {} }, api, context) => {
      const as = await callContext(runtime, api, context);
      const chartResult = async (ref: string) => {
        const conversation = await runtime.harness().conversation(api.conversationId, context);
        return conversation === undefined ? undefined : chartResultIn(conversation, ref, context);
      };
      return traced(
        runtime,
        {
          name: command,
          input,
          as: command === "answer.chart" ? { ...as, chartResult } : as,
        },
        context,
      );
    },
  });
}
