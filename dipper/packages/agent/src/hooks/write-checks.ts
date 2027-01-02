// Checks shared by direct writes, run_command batches and the calls a script lists.
import {
  chatAsksFirst,
  canonical,
  batchRefusal,
  buildsOn,
  commandsOn,
  mayRun,
  unreadVersion,
  type Command,
  type RunAsk,
  type Surface,
  fieldsOf,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { DocumentReader, ConversationId } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import type { AgentContext } from "../runtime.ts";
import { PageDoc } from "../conversations/docs.ts";

const CHAT: Surface = { name: "chat" };

/** The chat's write or external command of this name, if it is one. */
export function chatWrite(name: string): Command | undefined {
  const command = commandsOn(CHAT).find((each) => each.name === name);
  return command === undefined || command.effects === "read" ? undefined : command;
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

/** What run_command takes as a batch. */
export const ListedCalls = Type.Array(ListedCall, {
  minItems: 2,
  maxItems: 50,
  description:
    "Batch of 2 to 50 related write commands to request under one approval, in order (including draft.publish and cube.join.add batches). Omit command when passing calls.",
});
export const TogetherInput = Type.Object({ calls: ListedCalls }, { additionalProperties: false });

const cantRun = (name: string): string => `The person can't run ${name}.`;

/** Why the person can't make these calls, whatever their input, if they can't. */
export function notTheirs(
  as: Pick<AgentContext, "person">,
  asks: readonly RunAsk[],
): string | undefined {
  const barred = asks.find(({ command: name }) => {
    const command = chatWrite(name);
    return command === undefined || !mayRun(as.person, command);
  });
  return barred === undefined ? undefined : cantRun(barred.command);
}

/** Why calls are in the wrong order, if they are: one builds on another that comes after it. */
function outOfOrder(asks: readonly RunAsk[]): string | undefined {
  const early = asks.find((ask, index) =>
    asks.slice(index + 1).some((later) => buildsOn(ask, later)),
  );
  return early === undefined
    ? undefined
    : "List load.history.extend before load.history.start for the same load, so the days load only once the new date is saved.";
}

/** Why the call can't be asked about with the others, if it can't. */
function refusal(
  as: Pick<AgentContext, "person">,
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
    return cantRun(name);
  }
  if (!Value.Check(command.input, input)) {
    return `The input for ${name} isn't one it takes. Read its schema with command.describe.`;
  }
  if (!together) {
    return chatAsksFirst(command, input)
      ? unreadVersion(name, input)
      : `${name} needs no permission.`;
  }
  return batchRefusal(command, input) ?? unreadVersion(name, input);
}

export function batchProblem(
  as: Pick<AgentContext, "person">,
  asks: readonly RunAsk[],
): string | undefined {
  if (asks.length > 50) {
    return "Ask about at most 50 changes at a time.";
  }
  const problems = asks.flatMap((call) => refusal(as, call, asks.length > 1) ?? []);
  if (problems.length > 0) {
    return [...new Set(problems)].join("\n");
  }
  const keys = asks.map(({ command, input }) => `${command} ${canonical(input)}`);
  return new Set(keys).size !== asks.length ? "List each change only once." : outOfOrder(asks);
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
