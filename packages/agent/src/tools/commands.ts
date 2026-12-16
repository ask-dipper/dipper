// Commands as tools (concept/agent-runtime.md): a few typed tools loaded up front, and one generic
// runner for everything else, which works like the CLI. The tool list never changes, so the AI
// model provider's prompt cache stays warm. Every call runs as the conversation's owner, through the
// registry, so role checks, groups, masking, and usage events apply as on any surface.
import { commandDefinition, failure, QueryInput } from "@dipper/core";
import { Value } from "typebox/value";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { chartResultIn } from "../conversations/chart-result.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { ranCommand, toolResult, type Call } from "../command-runtime/run.ts";
import { QUERY, RUN_COMMAND, TYPED_COMMANDS, toolName } from "../command-runtime/command-names.ts";

/**
 * One line for each typed tool whose command says when to reach for it, such as "query_run: Use
 * it for…". The commands hold the text, so it changes only when Dipper is upgraded.
 */
export function toolGuidance(): string {
  return TYPED_COMMANDS.flatMap((name) => {
    const guidance = commandDefinition(name)?.guidance;
    return guidance === undefined ? [] : [`${toolName(name)}: ${guidance}`];
  }).join("\n");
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
  const known = commandDefinition(call.name) !== undefined;
  context.telemetry.setAttributes({ "dipper.command": known ? call.name : "unknown command" });
  const { envelope, result } = await ranCommand(runtime, call);
  context.telemetry.setAttributes({
    "dipper.ok": envelope.ok,
    ...(envelope.ok ? {} : { "dipper.error_code": envelope.error.code }),
  });
  return result;
}

/** Only skip errors shared by the query itself, not a bad range, timeout or row limit. */
function sharedQueryFailure(result: ToolExecutionResult): boolean {
  const block = result.output?.[0];
  return (
    result.isError === true &&
    block?.type === "text" &&
    /^invalid_input: (?:Binder Error: Referenced column|Can't (?:filter|group|find join path)|[\w.]+ (?:isn't in the Cube model|not found for path)|'[^']+' not found for path)/i.test(
      block.text,
    )
  );
}

/** Parallel single-period calls can repeat the same bad member, join or SQL across dates.
 * Wait for the first such read in this conversation, never reuse its data or cache a failure. */
function periodReads() {
  const pending = new Map<string, Promise<ToolExecutionResult>>();
  return async (conversation: string, input: unknown, run: () => Promise<ToolExecutionResult>) => {
    if (!Value.Check(QueryInput, input) || input.timeDimensions?.length !== 1) {
      return run();
    }
    const [time] = input.timeDimensions;
    if (time?.dateRange === undefined) {
      return run();
    }
    const key = JSON.stringify([
      conversation,
      { ...input, timeDimensions: [{ ...time, dateRange: undefined }] },
    ]);
    const first = pending.get(key);
    if (first !== undefined) {
      if (sharedQueryFailure(await first)) {
        return toolResult(
          failure(
            "invalid_input",
            "Skipped this period because the first query failed. Fix it, then use timeDimensions[].compareDateRange for all periods.",
          ),
        );
      }
      return run();
    }
    const read = run();
    pending.set(key, read);
    try {
      return await read;
    } finally {
      pending.delete(key);
    }
  };
}

/** The typed tools. Each is a read command, so it is safe to run again after a crash. */
export function typedTools(runtime: Runtime): ToolRegistration[] {
  const query = periodReads();
  return TYPED_COMMANDS.map((name) => {
    const command = commandDefinition(name);
    if (command?.effects !== "read") {
      throw new Error(`${name} isn't a read command, so it can't be a typed tool.`);
    }
    return defineTool({
      name: toolName(name),
      description: command.description,
      parameters: command.toolInput ?? command.input,
      replay: "safe",
      execute: async (args, api, context) => {
        const run = async () => {
          const as = await callContext(runtime, api, context);
          return traced(runtime, { name, input: args, as }, context);
        };
        return name === QUERY ? query(String(api.conversationId), args, run) : run();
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
