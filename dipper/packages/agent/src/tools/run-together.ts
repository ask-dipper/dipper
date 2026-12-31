// Runs several changes one question would cover, without the question, when the person's own
// messages already asked for each (hooks/auto-allow.ts, concept/commands.md). Each runs as the
// person through its own command and checks, in the order given, as it would after their Allow.
import type { Context as PiContext } from "@earendil-works/chord/context";
import { buildsOn, workUuid, type Envelope, type RunAsk, type ScriptCall } from "@dipper/core";
import type { ConversationId, ToolExecutionResult } from "@earendil-works/pi-durable";
import { ranCommand } from "../command-runtime/run.ts";
import { said, textBlocks, withText } from "../content/blocks.ts";
import { scriptBlock } from "../conversations/script-steps.ts";
import { runTogetherUnasked, type Shown } from "../hooks/auto-allow.ts";
import { chatWrite } from "../hooks/write-checks.ts";
import { keepsQuestions } from "../routines/routine-grants.ts";
import type { AgentContext, Runtime } from "../runtime.ts";

/** The tool call that lists the changes. */
interface ToolCall {
  readonly conversationId: ConversationId;
  readonly callId: string;
  readonly taskId: unknown;
}

/** One change, with its own question and what the preview for it says. */
type JudgedAsk = RunAsk & { readonly question: string; readonly shown?: Shown | undefined };

interface Together {
  readonly as: AgentContext;
  /** The question for all of them, such as "Make these 4 changes?". */
  readonly question: string;
  /** What the judge reads: each change with its own question. */
  readonly changes: readonly JudgedAsk[];
  /** The exact calls to run. One can publish several of the changes. */
  readonly asks: readonly RunAsk[];
}

/** How one call went, and whether the next may run: not after one that may have taken effect. */
interface Went {
  readonly text: string;
  readonly unsure: boolean;
  readonly envelope?: Envelope;
}

async function wentOne(
  runtime: Runtime,
  call: Parameters<typeof ranCommand>[1],
  context: PiContext,
): Promise<Went> {
  try {
    const { envelope, result } = await ranCommand(runtime, call);
    return {
      text: textBlocks(result.output ?? []).join("\n"),
      unsure: !envelope.ok && envelope.error.code === "unsure",
      envelope,
    };
  } catch (error) {
    if (context.abortSignal?.aborted === true) {
      throw error;
    }
    runtime.report(error);
    return {
      text: "Dipper broke while running this, so it may or may not have taken effect. Check what changed before running it again.",
      unsure: true,
    };
  }
}

/**
 * Runs the calls in order. After one that may have taken effect, the rest don't run, nor do they
 * from one that builds on a change that failed.
 */
async function ranEach(
  runtime: Runtime,
  { as, asks }: Together,
  api: ToolCall,
  context: PiContext,
): Promise<ToolExecutionResult> {
  const lines: string[] = [];
  const worked: ScriptCall[] = [];
  const failed: RunAsk[] = [];
  let stopped = false;
  for (const [index, { command, input }] of asks.entries()) {
    const at = `${String(index + 1)}. ${command}`;
    stopped ||= failed.some((earlier) => buildsOn({ command, input }, earlier));
    if (stopped) {
      lines.push(`${at}: Not run.`);
      continue;
    }
    context.abortSignal?.throwIfAborted();
    const operationId = workUuid(
      "tool",
      String(api.conversationId),
      String(api.taskId),
      String(index),
    );
    const went = await wentOne(runtime, { name: command, input, as, operationId }, context);
    stopped = went.unsure;
    lines.push(`${at}: ${went.text}`);
    if (went.envelope?.ok === true) {
      worked.push({ command, input, result: went.envelope.result });
    } else {
      failed.push({ command, input });
    }
  }
  const told = said(
    `The person had already asked for these changes, so Dipper ran them without asking. Don't run them again: say how each went.\n${lines.join("\n")}`,
  );
  const steps = scriptBlock(worked);
  return steps === undefined ? told : withText(told, steps);
}

/** What came of the changes when they may run unasked, or undefined when the person is to be asked. */
export async function ranTogether(
  runtime: Runtime,
  together: Together,
  api: ToolCall,
  context: PiContext,
): Promise<ToolExecutionResult | undefined> {
  const changes = together.changes.flatMap(({ command: name, ...change }) => {
    const command = chatWrite(name);
    return command === undefined ? [] : [{ ...change, command }];
  });
  if (
    changes.length !== together.changes.length ||
    (await keepsQuestions(together.as, api.conversationId))
  ) {
    return undefined;
  }
  const asking = { callId: api.callId, question: together.question, changes };
  return (await runTogetherUnasked(runtime, asking, api, context))
    ? ranEach(runtime, together, api, context)
    : undefined;
}
