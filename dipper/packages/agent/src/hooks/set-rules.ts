// A command set's rules, on request (concept/agent-runtime.md#command-sets). The prompt holds each
// set's rules in short; Dipper adds the rest after the conversation's first command.describe or
// run of one of the set's commands, and refuses a write in the set before then, with the rules in
// the refusal. A refusal sits outside any <tool-result> block, so it is Dipper's own text too.
// SetRulesDoc keeps which sets the conversation has had, and a compaction clears it. The guidance
// people saved for an app comes the same way, before the first change to it (guidance.ts).
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { CodeResult, mayRun, type RunAsk, fieldsOf } from "@dipper/core";
import { fits, resultIn, withText } from "../content/blocks.ts";
import { SetRulesDoc } from "../conversations/docs.ts";
import { senderContext, type Runtime } from "../runtime.ts";
import { scriptSteps } from "../conversations/script-steps.ts";
import { setOf, setRules } from "../sections/sets.ts";
import { ASK_TOGETHER, CODE_RUN, inputOf, sourceOf, type Call } from "../content/command-names.ts";
import { isPipeDraft } from "../conversations/write-input.ts";
import { appsChanged, guidanceBlocks, type GuidanceBlock } from "./guidance.ts";
import { chatWrite, TogetherInput } from "./write-checks.ts";

const DESCRIBE = "command.describe";

/** The block that carries a set's rules. */
function block(set: string, rules: string): string {
  return `<set-rules set="${set}">\n${rules}\n</set-rules>`;
}

/** The set a call's command is in, if any. A pipe's draft is in the loads set, which teaches pipes. */
function setOfCommand(command: string, input: unknown): string | undefined {
  return isPipeDraft(command, input) ? "loads" : setOf(command);
}

/** The sets a call touched: its command's, and those of the commands a script called. */
function setsTouched(call: Call, result: ToolExecutionResult): (string | undefined)[] {
  const set = setOfCommand(aboutOf(call), inputOf(call));
  if (sourceOf(call) !== CODE_RUN) {
    return [set];
  }
  const texts = (result.output ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  const called = resultIn(texts, fits(CodeResult))?.result.calls ?? [];
  return [set, ...called.map(({ command }) => setOf(command))];
}

/** The command a call is about: the one it describes, or the one it runs. */
function aboutOf(call: Call): string {
  const command = sourceOf(call);
  if (command !== DESCRIBE) {
    return command;
  }
  const name = fieldsOf(inputOf(call)).get("name");
  return typeof name === "string" ? name : command;
}

/** Rules or guidance the conversation reads once, until a compaction. */
interface Owed {
  readonly key: string;
  readonly block: string;
  /** The command set the rules are of. None for guidance. */
  readonly set?: string;
}

const rulesOf = (sets: readonly (string | undefined)[]): Owed[] =>
  [...new Set(sets.filter((set) => set !== undefined))].flatMap((set) => {
    const rules = setRules(set);
    return rules === undefined ? [] : [{ key: set, set, block: block(set, rules) }];
  });

interface Delivery {
  readonly candidates: readonly Owed[];
  readonly callId: string;
  readonly on: "result" | "refusal";
}

/**
 * Read the conversation once for the whole call and record the rules it carries together.
 * A result replayed after a restart carries its rules again. A retried write can proceed.
 */
async function deliverRules(
  runtime: Runtime,
  { candidates, callId, on }: Delivery,
  api: HookApi,
  context: PiContext,
): Promise<Owed[]> {
  if (candidates.length === 0) {
    return [];
  }
  const kept = await api.snapshot(SetRulesDoc, api.conversationId, context);
  const owing = candidates.filter(({ key }) => {
    const by = kept?.delivered[key];
    return by === undefined || (on === "result" && by === callId);
  });
  if (owing.length === 0) {
    return [];
  }
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(SetRulesDoc, api.conversationId);
    for (const { key } of owing) {
      doc.delivered[key] = callId;
    }
  }, context);
  return owing;
}

/** The guidance for the apps a script changed, which only its result names. */
async function scriptGuidance(
  runtime: Runtime,
  result: ToolExecutionResult,
  { api, context }: { readonly api: HookApi; readonly context: PiContext },
): Promise<Owed[]> {
  const texts = (result.output ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  const edited = scriptSteps(texts)?.edited ?? [];
  return edited.length === 0
    ? []
    : guidanceBlocks(
        await senderContext(runtime, api, api.conversationId, context),
        new Set(edited),
      );
}

/**
 * Adds each set's rules after the result of the conversation's first call that touched the set,
 * and after a script the guidance for the apps it changed.
 */
export async function withSetRules(
  runtime: Runtime,
  call: ToolHookCall,
  result: ToolExecutionResult,
  { api, context }: { readonly api: HookApi; readonly context: PiContext },
): Promise<ToolExecutionResult> {
  if (result.isError === true) {
    return result;
  }
  const owing = await deliverRules(
    runtime,
    {
      candidates: [
        ...rulesOf(setsTouched(call, result)),
        ...(sourceOf(call) === CODE_RUN
          ? await scriptGuidance(runtime, result, { api, context })
          : []),
      ],
      callId: call.id,
      on: "result",
    },
    api,
    context,
  );
  return owing.length === 0 ? result : withText(result, ...owing.map((each) => each.block));
}

/** Forgets every set's rules once a compaction summarizes the context that held them. */
export async function forgetSetRules(
  runtime: Runtime,
  api: HookApi,
  context: PiContext,
): Promise<void> {
  await runtime.harness().commit(async (tx) => {
    (await tx.doc(SetRulesDoc, api.conversationId)).delivered = {};
  }, context);
}

interface Written {
  readonly rules: readonly Owed[];
  readonly guidance: readonly GuidanceBlock[];
}

const NOTHING_WRITTEN: Written = { rules: [], guidance: [] };

/** What goes with the writes the person may make with these calls, in the order the agent asked. */
async function written(
  runtime: Runtime,
  asks: readonly RunAsk[],
  api: HookApi,
  context: PiContext,
): Promise<Written> {
  const writes = asks.flatMap((ask) => {
    const command = chatWrite(ask.command);
    return command === undefined
      ? []
      : [{ command, ask, set: setOfCommand(ask.command, ask.input) }];
  });
  // This runs before every tool call, so a read never loads the person.
  if (writes.length === 0) {
    return NOTHING_WRITTEN;
  }
  const as = await senderContext(runtime, api, api.conversationId, context);
  const allowed = writes.filter(({ command }) => mayRun(as.person, command));
  return {
    rules: rulesOf(allowed.map(({ set }) => set)),
    guidance: await guidanceBlocks(as, appsChanged(allowed.map(({ ask }) => ask))),
  };
}

/** Why the write waits, in the words before what it waits for. */
function whyWait(owing: readonly Owed[], call: ToolHookCall, together: boolean): string {
  const sets = owing.flatMap(({ set }) => (set === undefined ? [] : [set])).join(", ");
  const again = together
    ? "ask again if the changes still fit"
    : "run the call again if it still fits";
  return sets === ""
    ? `People here saved guidance for this change. Read it, then ${again} it.`
    : `${together ? "These changes are" : `${sourceOf(call)} is`} in the ${sets} commands, whose rules you haven't read yet. Read them, then ${again} them.`;
}

/** Refuses a write or batch with every set's rules, and any guidance, that haven't come yet. */
export async function checkSetRules(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
  listed?: readonly RunAsk[],
): Promise<{ readonly block: string } | undefined> {
  const asked =
    listed ??
    (call.name === ASK_TOGETHER && Value.Check(TogetherInput, call.arguments)
      ? call.arguments.calls.map(({ command, input = {} }) => ({ command, input }))
      : undefined);
  const asks = asked ?? [{ command: sourceOf(call), input: inputOf(call) }];
  const { rules, guidance } = await written(runtime, asks, api, context);
  const stopped = guidance.find(({ stop }) => stop);
  if (stopped !== undefined) {
    return { block: `The change wasn't made.\n${stopped.block}` };
  }
  const owing = await deliverRules(
    runtime,
    { candidates: [...rules, ...guidance], callId: call.id, on: "refusal" },
    api,
    context,
  );
  if (owing.length === 0) {
    return undefined;
  }
  const blocks = owing.map((each) => each.block).join("\n");
  return { block: `${whyWait(owing, call, asked !== undefined)}\n${blocks}` };
}
