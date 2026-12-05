// Asks the person once about several like changes one request means, such as four schedule times
// or five discarded drafts (concept/commands.md, "The in-app agent asks before a write"). It takes
// only what Dipper may merge: a command that would ask first and that auto-allow.ts in core judges
// safe, so nothing that deletes warehouse data, changes who gets in, or sends something outside
// Dipper hides in a list. Each allowed call still runs as the person, through its own command.
import {
  asksFirst,
  commandsOn,
  mayAutoAllow,
  mayRun,
  unreadPublish,
  type Command,
  type Context,
  type Surface,
} from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { fieldsOf } from "../hooks/approval.ts";
import { togetherQuestion } from "../hooks/wordings.ts";
import { canonical, keepBatch } from "../hooks/writes.ts";
import { callContext, type Runtime } from "../runtime.ts";
import { ASK_TOGETHER } from "./command-names.ts";

const CHAT: Surface = { name: "chat" };

/** The publishes and joins publish_cube_drafts asks about, with each draft's version checked. */
const VERSIONED = new Set(["draft.publish", "cube.join.add"]);

const Call = Type.Object(
  {
    command: Type.String({ description: "The command's name, such as load.time.set." }),
    input: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), { description: "The command's input." }),
    ),
  },
  { additionalProperties: false },
);
type Call = Static<typeof Call>;

const Input = Type.Object(
  { calls: Type.Array(Call, { minItems: 2, maxItems: 50 }) },
  { additionalProperties: false },
);

interface Ask {
  readonly command: string;
  readonly input: unknown;
}

/**
 * Publishes that can change who sees the thing: an event's or a skill's groups come with its text,
 * and leaving them out opens it to everyone.
 */
const SHARES = new Set(["event.publish", "skill.publish"]);

/** The loads these calls of one command name. */
function loadsOf(asks: readonly Ask[], command: string): string[] {
  return asks.flatMap((ask) => {
    const load = ask.command === command ? fieldsOf(ask.input).get("load") : undefined;
    return typeof load === "string" ? [load] : [];
  });
}

/**
 * Why a load's history start can't move back and its backfill start under one yes, if the calls do
 * both: the person confirms the new start date before any days load.
 */
function extendedAndStarted(asks: readonly Ask[]): string | undefined {
  const started = loadsOf(asks, "load.history.start");
  const both = loadsOf(asks, "load.history.extend").find((load) => started.includes(load));
  return both === undefined
    ? undefined
    : `Moving the history start of ${both} back and loading those days need separate answers. Ask about load.history.extend first, then load.history.start once it worked.`;
}

/** Why the write can't share a question, if it can't. */
function whyAlone(command: Command, input: unknown): string | undefined {
  const { name } = command;
  if (!asksFirst(command, input)) {
    return `${name} needs no permission, so run it yourself and leave it out.`;
  }
  if (VERSIONED.has(name)) {
    return `${name} doesn't go through ${ASK_TOGETHER}. Ask about several model drafts or joins with publish_cube_drafts, which checks each version, and about one on its own.`;
  }
  if (SHARES.has(name)) {
    return `${name} can change who sees it, so the person is asked about it on its own. Run it by itself.`;
  }
  if (!mayAutoAllow(command, input)) {
    return `${name} deletes data, changes who gets in, or reaches outside Dipper, so the person is asked about it on its own. Run it by itself, and ask about the rest together.`;
  }
  return unreadPublish(name, input);
}

/** Why the call can't be asked about with the others, if it can't. */
function refusal(as: Context, { command: name, input = {} }: Call): string | undefined {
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
  return whyAlone(command, input);
}

const failed = (text: string) => ({ isError: true, output: [{ type: "text" as const, text }] });

const DESCRIPTION =
  "Asks the person once about 2 to 50 changes that one request means, such as several schedule times, discarded drafts, removed metrics, renames, or history loads. Give each exact call: the command and its input, in the order to make them. Use it whenever two or more changes that ask first come from the same request, in place of one question each. On Allow, Dipper makes each itself, one by one in that order, and reports each result. It refuses a change that deletes warehouse data, changes who gets in or who sees an event or a skill, or reaches outside Dipper: run that one by itself. It also refuses load.history.extend with load.history.start for the same load, which need separate answers. Publish several model drafts or joins with publish_cube_drafts.";

export function askTogetherTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: ASK_TOGETHER,
    description: DESCRIPTION,
    parameters: Input,
    replay: "unsafe",
    execute: async ({ calls }, api, context) => {
      const as = await callContext(runtime, api, context);
      const problems = calls.flatMap((call) => refusal(as, call) ?? []);
      if (problems.length > 0) {
        return failed([...new Set(problems)].join("\n"));
      }
      const asks: Ask[] = calls.map(({ command, input = {} }) => ({ command, input }));
      const keys = asks.map(({ command, input }) => `${command} ${canonical(input)}`);
      if (new Set(keys).size !== asks.length) {
        return failed("List each change only once.");
      }
      const pair = extendedAndStarted(asks);
      if (pair !== undefined) {
        return failed(pair);
      }
      const question = await togetherQuestion(as, asks);
      await keepBatch(runtime, api, { asks, question }, context);
      return {
        output: [
          {
            type: "text",
            text: `Dipper asked the person once about these ${String(asks.length)} changes. End your turn now. If they allow it, Dipper makes each itself, one by one, and their answer arrives as their next message with each result. Don't run them yourself.`,
          },
        ],
      };
    },
  });
}
