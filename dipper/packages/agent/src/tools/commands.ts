// Commands as tools (concept/agent-runtime.md): a few typed tools loaded up front, and one generic
// runner for everything else, which works like the CLI. The tool list never changes, so the AI
// model provider's prompt cache stays warm. Every call runs as the person whose turn it is, through the
// registry, so role checks, groups, masking, and usage events apply as on any surface.
import {
  brokeReply,
  commandDefinition,
  draft2020,
  failure,
  QueryRunInput,
  workUuid,
} from "@dipper/core";
import { Value } from "typebox/value";
import type { Context as PiContext } from "@earendil-works/chord/context";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { chartResultIn } from "../conversations/chart-result.ts";
import { failed } from "../content/blocks.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { ranCommand, toolResult, type Call } from "../command-runtime/run.ts";
import { QUERY, RUN_COMMAND, TYPED_COMMANDS, toolName } from "../content/command-names.ts";
import { runBatch } from "./run-batch.ts";

/**
 * Runs the command, and answers for one that broke instead of refusing (brokeReply). The host logs
 * the error. A stopped run still throws.
 */
async function ranOrBroke(
  runtime: Runtime,
  call: Call,
  context: PiContext,
): ReturnType<typeof ranCommand> {
  try {
    return await ranCommand(runtime, call);
  } catch (error) {
    if (context.abortSignal?.aborted === true) {
      throw error;
    }
    runtime.report(error);
    const envelope = brokeReply(call.name, error, call.as.person);
    return { envelope, result: toolResult(envelope) };
  }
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
  const { envelope, result } = await ranOrBroke(runtime, call, context);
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
    if (!Value.Check(QueryRunInput, input) || input.timeDimensions?.length !== 1) {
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

/** The typed tools: read commands and unasked non-mutating commands like code.run. */
export function typedTools(runtime: Runtime): ToolRegistration[] {
  const query = periodReads();
  return TYPED_COMMANDS.map((name) => {
    const command = commandDefinition(name);
    if (command === undefined || (command.effects !== "read" && command.unasked !== true)) {
      throw new Error(`${name} asks before running, so it can't be a typed tool.`);
    }
    return defineTool({
      name: toolName(name),
      description: command.description,
      // Anthropic checks every tool before the first turn. TypeBox emits draft 7 tuples
      // for query order and date ranges; the provider expects 2020-12 prefixItems.
      parameters: draft2020(command.toolInput ?? command.input),
      replay: command.effects === "read" ? "safe" : "unsafe",
      execute: async (args, api, context) => {
        const run = async () => {
          const as = await callContext(runtime, api, context);
          return traced(
            runtime,
            {
              name,
              input: args,
              as,
              operationId: workUuid("tool", String(api.conversationId), String(api.taskId)),
            },
            context,
          );
        };
        return name === QUERY ? query(String(api.conversationId), args, run) : run();
      },
    });
  });
}

const ListedCall = Type.Object(
  {
    command: Type.String({
      description: "The command's name, such as load.schedule or draft.publish.",
    }),
    input: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "Input per command.describe.",
      }),
    ),
  },
  { additionalProperties: false },
);

const RunInput = Type.Object(
  {
    command: Type.Optional(
      Type.String({
        description: "Single command name, such as app.set. Omit when passing calls.",
      }),
    ),
    input: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "Input per command.describe for a single command.",
      }),
    ),
    calls: Type.Optional(
      Type.Array(ListedCall, {
        minItems: 2,
        maxItems: 50,
        description:
          "Batch of 2 to 50 related write commands to request under one approval, in order (including draft.publish and cube.join.add batches). Omit command when passing calls.",
      }),
    ),
  },
  { additionalProperties: false },
);

/**
 * Runs any command by name, or requests one approval for a batch of related write commands.
 * It may write, so it never runs again after a crash: the AI model is told the call was
 * interrupted instead.
 */
export function runCommandTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: RUN_COMMAND,
    description:
      "Run a listed command as the person, or pass calls (2–50 related write commands in order) to request one shared approval (including model draft.publish and cube.join.add batches). Returns validation errors for incorrect input.",
    parameters: RunInput,
    replay: "unsafe",
    execute: async ({ command, input = {}, calls }, api, context) => {
      if ((command === undefined) === (calls === undefined)) {
        return failed("Give either command or calls, not both.");
      }
      if (calls !== undefined) {
        const asks = calls.map(({ command: name, input: args = {} }) => ({
          command: name,
          input: args,
        }));
        return runBatch(runtime, asks, api, context);
      }
      const as = await callContext(runtime, api, context);
      const chartResult = async (ref: string) => {
        const conversation = await runtime.harness().conversation(api.conversationId, context);
        return conversation === undefined ? undefined : chartResultIn(conversation, ref, context);
      };
      return traced(
        runtime,
        {
          name: command ?? "",
          operationId: workUuid("tool", String(api.conversationId), String(api.taskId)),
          input,
          as: { ...as, chartResult },
        },
        context,
      );
    },
  });
}
