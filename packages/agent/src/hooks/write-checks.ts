// Checks shared by direct writes, ask_together and the calls a script lists.
import {
  asksFirst,
  batchRefusal,
  commandsOn,
  mayRun,
  unreadVersion,
  type Command,
  type RunAsk,
  type Surface,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { DocumentReader, ConversationId } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import type { AgentContext } from "../runtime.ts";
import { PageDoc } from "../conversations/docs.ts";
import { fieldsOf } from "../conversations/write-input.ts";
import { sourceOf, type Call } from "../command-runtime/command-names.ts";

const CHAT: Surface = { name: "chat" };

/** JSON with object keys sorted, so the same input always gives the same text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, each: unknown) =>
    typeof each === "object" && each !== null && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).toSorted(([a], [b]) => a.localeCompare(b)))
      : each,
  );
}

/** The chat's write or external command a call runs, if it runs one. */
export function chatWrite(call: Call): Command | undefined {
  const name = sourceOf(call);
  const command = commandsOn(CHAT).find((each) => each.name === name);
  return command === undefined || command.effects === "read" ? undefined : command;
}

const ListedCall = Type.Object(
  {
    command: Type.String({ description: "The command's name, such as load.time.set." }),
    input: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), { description: "The command's input." }),
    ),
  },
  { additionalProperties: false },
);
export const TogetherInput = Type.Object(
  { calls: Type.Array(ListedCall, { minItems: 2, maxItems: 50 }) },
  { additionalProperties: false },
);

/** The loads these calls of one command name. */
function loadsOf(asks: readonly RunAsk[], command: string): string[] {
  return asks.flatMap((ask) => {
    const load = ask.command === command ? fieldsOf(ask.input).get("load") : undefined;
    return typeof load === "string" ? [load] : [];
  });
}

/**
 * Why a load's history start can't move back and its backfill start under one yes, if the calls do
 * both: the person confirms the new start date before any days load.
 */
function extendedAndStarted(asks: readonly RunAsk[]): string | undefined {
  const started = loadsOf(asks, "load.history.start");
  const both = loadsOf(asks, "load.history.extend").find((load) => started.includes(load));
  return both === undefined
    ? undefined
    : `Moving the history start of ${both} back and loading those days need separate answers. Ask about load.history.extend first, then load.history.start once it worked.`;
}

export function writeRefusal(as: AgentContext, name: string, input: unknown): string | undefined {
  return as.writeRefusal?.(name, input) ?? unreadVersion(name, input);
}

/** Why the call can't be asked about with the others, if it can't. */
function refusal(
  as: AgentContext,
  { command: name, input }: RunAsk,
  together: boolean,
): string | undefined {
  const command = commandsOn(CHAT).find((each) => each.name === name);
  if (command === undefined) {
    return `Dipper has no command ${name} in chat.`;
  }
  if (command.effects === "read") {
    return `${name} only reads, so it needs no permission. Run it yourself and leave it out.`;
  }
  if (!mayRun(as.person, command)) {
    return `The person can't run ${name}.`;
  }
  if (!Value.Check(command.input, input)) {
    return `The input for ${name} isn't one it takes. Read its schema with command.describe.`;
  }
  if (!together) {
    return asksFirst(command, input)
      ? writeRefusal(as, name, input)
      : `${name} needs no permission.`;
  }
  return batchRefusal(command, input) ?? writeRefusal(as, name, input);
}

export function batchProblem(as: AgentContext, asks: readonly RunAsk[]): string | undefined {
  if (asks.length > 50) {
    return "Ask about at most 50 changes at a time.";
  }
  const problems = asks.flatMap((call) => refusal(as, call, asks.length > 1) ?? []);
  if (problems.length > 0) {
    return [...new Set(problems)].join("\n");
  }
  const keys = asks.map(({ command, input }) => `${command} ${canonical(input)}`);
  return new Set(keys).size !== asks.length
    ? "List each change only once."
    : extendedAndStarted(asks);
}

/** Check every proposed edit against the selection captured with the person's message. */
export async function selectionProblem(
  asks: readonly RunAsk[],
  api: DocumentReader & { readonly conversationId: ConversationId },
  context: PiContext,
): Promise<string | undefined> {
  const edits = asks.filter(
    ({ command }) => command === "app.workbook.edit" || command === "app.workbook.refresh",
  );
  if (edits.length === 0) {
    return undefined;
  }
  const selection = (await api.snapshot(PageDoc, api.conversationId, context))?.workbook;
  if (selection === undefined) {
    return undefined;
  }
  for (const edit of edits) {
    const input = fieldsOf(edit.input);
    if (
      input.get("app") === selection.app &&
      (selection.pending || input.get("revision") !== selection.revision)
    ) {
      return "Check the selection with the person before editing. It was unsaved or its revision differs from this edit. Have them finish saving or reload, then send the selection again.";
    }
  }
  return undefined;
}
