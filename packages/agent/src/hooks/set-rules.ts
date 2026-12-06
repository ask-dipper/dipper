// A command set's rules, on request (concept/agent-runtime.md#command-sets). The prompt holds each
// set's rules in short; Dipper adds the rest after the conversation's first command.describe or
// run of one of the set's commands, and refuses a write in the set before then, with the rules in
// the refusal. A refusal sits outside any <tool-result> block, so it is Dipper's own text too.
// SetRulesDoc keeps which sets the conversation has had, and a compaction clears it.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolExecutionResult, ToolHookCall } from "@earendil-works/pi-durable";
import { mayRun } from "@dipper/core";
import { SetRulesDoc } from "../conversations/docs.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { setOf, setRules } from "../sections/sets.ts";
import { ASK_TOGETHER, RUN_COMMAND } from "../command-runtime/command-names.ts";
import { fieldsOf, isPipeDraft } from "./approval.ts";
import { sourceOf } from "./results.ts";
import { chatWrite } from "./writes.ts";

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

/** The input a call gives its command, whether through run_command or a typed tool. */
const inputOf = (call: Pick<ToolHookCall, "name" | "arguments">): unknown =>
  call.name === RUN_COMMAND ? call.arguments["input"] : call.arguments;

/** The command a call is about: the one it describes, or the one it runs. */
function aboutOf(call: Pick<ToolHookCall, "name" | "arguments">): string {
  const command = sourceOf(call);
  if (command !== DESCRIBE) {
    return command;
  }
  const name = fieldsOf(inputOf(call)).get("name");
  return typeof name === "string" ? name : command;
}

/**
 * The set whose rules are still to come for the call, with the rules, if any. A call that already
 * carried them, run again after a restart, carries them again.
 */
async function owed(
  { set, callId }: { readonly set: string | undefined; readonly callId?: string },
  api: HookApi,
  context: PiContext,
): Promise<{ readonly set: string; readonly rules: string } | undefined> {
  const rules = set === undefined ? undefined : setRules(set);
  if (set === undefined || rules === undefined) {
    return undefined;
  }
  const kept = await api.snapshot(SetRulesDoc, api.conversationId, context);
  const by = kept?.delivered[set];
  return by === undefined || by === callId ? { set, rules } : undefined;
}

/** Keeps that the call carried the set's rules, in its result or its refusal. */
async function delivered(
  runtime: Runtime,
  { set, callId }: { readonly set: string; readonly callId: string },
  api: HookApi,
  context: PiContext,
): Promise<void> {
  await runtime.harness().commit(async (tx) => {
    (await tx.doc(SetRulesDoc, api.conversationId)).delivered[set] = callId;
  }, context);
}

/** Adds the set's rules after the result of the conversation's first call about the set. */
export async function withSetRules(
  runtime: Runtime,
  call: ToolHookCall,
  result: ToolExecutionResult,
  { api, context }: { readonly api: HookApi; readonly context: PiContext },
): Promise<ToolExecutionResult> {
  if (result.isError === true) {
    return result;
  }
  const set = setOfCommand(aboutOf(call), inputOf(call));
  const owing = await owed({ set, callId: call.id }, api, context);
  if (owing === undefined) {
    return result;
  }
  await delivered(runtime, { set: owing.set, callId: call.id }, api, context);
  return {
    ...result,
    output: [...(result.output ?? []), { type: "text", text: block(owing.set, owing.rules) }],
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

/** The commands a call asks about together, with their inputs, when it is ask_together. */
function askedTogether(call: ToolHookCall): { command: string; input: unknown }[] {
  const listed: unknown = call.name === ASK_TOGETHER ? call.arguments["calls"] : undefined;
  return (Array.isArray(listed) ? listed : []).flatMap((each: unknown) => {
    const fields = fieldsOf(each);
    const command = fields.get("command");
    return typeof command === "string" ? [{ command, input: fields.get("input") ?? {} }] : [];
  });
}

/**
 * Refuses changes asked about together while a set of theirs has rules that haven't come yet, with
 * every such set's rules.
 */
async function checkTogether(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const asked = askedTogether(call);
  if (asked.length === 0) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  const sets = asked.flatMap(({ command, input }) => {
    const found = chatWrite({ name: RUN_COMMAND, arguments: { command } });
    const may = found !== undefined && mayRun(as.person, found);
    return may ? (setOfCommand(command, input) ?? []) : [];
  });
  const found = await Promise.all(
    [...new Set(sets)].map(async (set) => owed({ set }, api, context)),
  );
  const owing = found.flatMap((each) => each ?? []);
  if (owing.length === 0) {
    return undefined;
  }
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(SetRulesDoc, api.conversationId);
    for (const { set } of owing) {
      doc.delivered[set] = call.id;
    }
  }, context);
  const names = owing.map(({ set }) => set).join(", ");
  const blocks = owing.map(({ set, rules }) => block(set, rules)).join("\n");
  return {
    block: `These changes are in the ${names} commands, whose rules you haven't read yet. Read them, then ask again if the changes still fit them.\n${blocks}`,
  };
}

/** Refuses a write in a set whose rules haven't come yet, with the rules. */
export async function checkSetRules(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  if (call.name === ASK_TOGETHER) {
    return checkTogether(runtime, call, api, context);
  }
  const set = await writeSet(runtime, call, api, context);
  const owing = await owed({ set }, api, context);
  if (owing === undefined) {
    return undefined;
  }
  await delivered(runtime, { set: owing.set, callId: call.id }, api, context);
  const { rules } = owing;
  return {
    block: `${sourceOf(call)} is in the ${owing.set} commands, whose rules you haven't read yet. Read them, then run the call again if it still fits them.\n${block(owing.set, rules)}`,
  };
}
