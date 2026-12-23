// A command set's rules, on request (concept/agent-runtime.md#command-sets). The prompt holds each
// set's rules in short; Dipper adds the rest after the conversation's first command.describe or
// run of one of the set's commands, and refuses a write in the set before then, with the rules in
// the refusal. A refusal sits outside any <tool-result> block, so it is Dipper's own text too.
// SetRulesDoc keeps which sets the conversation has had, and a compaction clears it.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { CodeResult, mayRun, type RunAsk } from "@dipper/core";
import { resultIn } from "../content/blocks.ts";
import { SetRulesDoc } from "../conversations/docs.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { setOf, setRules } from "../sections/sets.ts";
import {
  ASK_TOGETHER,
  CODE_RUN,
  RUN_COMMAND,
  inputOf,
  sourceOf,
  type Call,
} from "../command-runtime/command-names.ts";
import { fieldsOf, isPipeDraft } from "../conversations/write-input.ts";
import { chatWrite, TogetherInput } from "./write-checks.ts";

const DESCRIBE = "command.describe";

/** The block that carries a set's rules. */
function block(set: string, rules: string): string {
  return `<set-rules set="${set}">\n${rules}\n</set-rules>`;
}

/** The set a call's command is in, if any. A pipe's draft is in the loads set, which teaches pipes. */
function setOfCommand(command: string | undefined, input: unknown): string | undefined {
  if (command === undefined) {
    return undefined;
  }
  return isPipeDraft(command, input) ? "loads" : setOf(command);
}

const isCode = (value: unknown): value is CodeResult => Value.Check(CodeResult, value);

/** The sets a call touched: its command's, and those of the commands a script called. */
function setsTouched(call: Call, result: ToolExecutionResult): (string | undefined)[] {
  const set = setOfCommand(aboutOf(call), inputOf(call));
  if (sourceOf(call) !== CODE_RUN) {
    return [set];
  }
  const texts = (result.output ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []));
  const called = resultIn(texts, isCode)?.result.calls ?? [];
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

interface Delivery {
  readonly sets: readonly (string | undefined)[];
  readonly callId: string;
  readonly on: "result" | "refusal";
}

/**
 * Read the conversation once for the whole call and record the rules it carries together.
 * A result replayed after a restart carries its rules again. A retried write can proceed.
 */
async function deliverRules(
  runtime: Runtime,
  { sets, callId, on }: Delivery,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly set: string; readonly rules: string }[]> {
  const names = new Set(sets.filter((set) => set !== undefined));
  const candidates = [...names].flatMap((set) => {
    const rules = setRules(set);
    return rules === undefined ? [] : [{ set, rules }];
  });
  if (candidates.length === 0) {
    return [];
  }
  const kept = await api.snapshot(SetRulesDoc, api.conversationId, context);
  const owing = candidates.filter(({ set }) => {
    const by = kept?.delivered[set];
    return by === undefined || (on === "result" && by === callId);
  });
  if (owing.length === 0) {
    return [];
  }
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(SetRulesDoc, api.conversationId);
    for (const { set } of owing) {
      doc.delivered[set] = callId;
    }
  }, context);
  return owing;
}

/** Adds each set's rules after the result of the conversation's first call that touched the set. */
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
    { sets: setsTouched(call, result), callId: call.id, on: "result" },
    api,
    context,
  );
  if (owing.length === 0) {
    return result;
  }
  return {
    ...result,
    output: [
      ...(result.output ?? []),
      ...owing.map(({ set, rules }) => ({ type: "text" as const, text: block(set, rules) })),
    ],
  };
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

/** The set of a write the person may run, if it is in one. */
async function writeSet(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<string | undefined> {
  const command = chatWrite(call);
  const set = setOfCommand(command?.name, inputOf(call));
  if (set === undefined || command === undefined) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  return mayRun(as.person, command) ? set : undefined;
}

/** The sets the person may write to in this batch, in the order the agent asked. */
async function setsAskedTogether(
  runtime: Runtime,
  asked: readonly RunAsk[],
  api: HookApi,
  context: PiContext,
): Promise<(string | undefined)[]> {
  if (asked.length === 0) {
    return [];
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  return asked.map(({ command, input }) => {
    const found = chatWrite({ name: RUN_COMMAND, arguments: { command } });
    const may = found !== undefined && mayRun(as.person, found);
    return may ? setOfCommand(command, input) : undefined;
  });
}

/** Refuses a write or batch with every set's rules that haven't come yet. */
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
  const sets =
    asked !== undefined
      ? await setsAskedTogether(runtime, asked, api, context)
      : [await writeSet(runtime, call, api, context)];
  const owing = await deliverRules(runtime, { sets, callId: call.id, on: "refusal" }, api, context);
  if (owing.length === 0) {
    return undefined;
  }
  const names = owing.map(({ set }) => set).join(", ");
  const blocks = owing.map(({ set, rules }) => block(set, rules)).join("\n");
  const message =
    asked !== undefined
      ? `These changes are in the ${names} commands, whose rules you haven't read yet. Read them, then ask again if the changes still fit them.`
      : `${sourceOf(call)} is in the ${names} commands, whose rules you haven't read yet. Read them, then run the call again if it still fits them.`;
  return { block: `${message}\n${blocks}` };
}
