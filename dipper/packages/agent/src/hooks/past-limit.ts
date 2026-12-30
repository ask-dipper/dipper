// A call with pastLimit goes past a usual limit, such as a script that needs more than a minute, so
// Dipper asks the person first (concept/commands.md#past-a-usual-limit). Unlike a write, which Dipper
// runs from the answer, the agent makes the same call again once it is allowed: its rows, card and
// listed changes then go where any call's do. The hook only refuses, and the answer alone allows.
import { createHash } from "node:crypto";
import {
  canonical,
  commandsOn,
  duration,
  fieldsOf,
  grantMatches,
  mayCall,
  pastLimitMs,
  personKey,
  type Command,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolHookCall } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import type { Question } from "../browser.ts";
import { CODE_RUN, inputOf, sourceOf } from "../content/command-names.ts";
import { ALLOW_CONVERSATION, ALLOW_ONCE } from "../conversations/permission-choices.ts";
import { openQuestions, takeLonger } from "../conversations/questions-state.ts";
import { grantOffer, recurringRoutineFor, withGrantOption } from "../routines/routine-grants.ts";
import { senderContext, type AgentContext, type Runtime } from "../runtime.ts";
import { runsUnasked } from "./auto-allow.ts";

/** What runs, as the question names it. */
function namedIn(command: string, input: unknown): string {
  const fields = fieldsOf(input);
  const text = (key: string): string => String(fields.get(key));
  switch (command) {
    case CODE_RUN:
      return "this script";
    case "function.run":
      return `the function ${text("name")}`;
    case "dataset.run":
      return `the dataset ${text("dataset")} of ${text("app")}`;
    default:
      return "this query";
  }
}

const ONCE = "Runs it this one time.";

function limitQuestion(command: string, input: unknown, ms: number): Question {
  const most = duration(ms);
  return {
    header: "Longer run",
    question: `Let ${namedIn(command, input)} run for up to ${most}?`,
    effect:
      "That is longer than Dipper usually allows. Meanwhile, Dipper may be slower for others, and their long jobs may have to wait. You can stop it at any time.",
    options: [
      { label: ALLOW_ONCE, description: ONCE },
      {
        label: ALLOW_CONVERSATION,
        description: "Also lets later queries, scripts and functions here take longer.",
      },
      { label: "Don't allow", description: "Keeps the usual limit." },
    ],
  };
}

/** One call by its exact input, which can hold a whole script. */
const nameOf = (command: string, input: unknown): string =>
  createHash("sha256")
    .update(`${command} ${canonical(input)}`)
    .digest("hex");

interface Longer {
  readonly command: Command;
  readonly input: unknown;
  readonly ms: number;
  readonly as: AgentContext;
}

/** The call, when it asks for longer and the person could run it. Any other is left to run or fail. */
async function longerOf(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<Longer | undefined> {
  const name = sourceOf(call);
  const input = inputOf(call) ?? {};
  const ms = pastLimitMs(name, input);
  const command =
    ms === undefined ? undefined : commandsOn({ name: "chat" }).find((each) => each.name === name);
  if (ms === undefined || command === undefined || !Value.Check(command.input, input)) {
    return undefined;
  }
  const as = await senderContext(runtime, api, api.conversationId, context);
  return mayCall(as.person, command) ? { command, input, ms, as } : undefined;
}

/** Refuses a call that goes past a usual limit until the person allows it, and asks them. */
export async function checkPastLimit(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const longer = await longerOf(runtime, call, api, context);
  if (longer === undefined) {
    return undefined;
  }
  const { command, input, ms, as } = longer;
  const { name } = command;
  const conversation = api.conversationId;
  const by = personKey(as.person.email);
  const asked = { by, call: nameOf(name, input) };
  const allowed = async (): Promise<boolean> =>
    runtime.harness().commit(async (tx) => takeLonger(tx, conversation, asked), context);
  // Someone else's message started the turn, so neither a grant nor the approval mode answers.
  const theirs = as.origin?.fromMessage === true;
  const routine = theirs ? undefined : await recurringRoutineFor(as, conversation);
  const granted = routine?.grants.some((grant) => grantMatches(grant, name, input)) === true;
  if (granted || (await allowed())) {
    return undefined;
  }
  const base = limitQuestion(name, input, ms);
  const { question } = base;
  const judged = { callId: call.id, command, input, question };
  if (!theirs && routine === undefined && (await runsUnasked(runtime, judged, api, context))) {
    return undefined;
  }
  const offer = grantOffer(routine, name, input);
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, conversation, {
      id: `limit-${call.id}`,
      by,
      kind: "limit",
      longer: asked.call,
      questions: [offer === undefined ? base : withGrantOption(forRoutine(base), offer, ONCE)],
      ...(offer === undefined ? {} : { routineGrant: offer.grant }),
    });
  }, context);
  return {
    block: `Dipper asked the person: ${question} End your turn now; their answer arrives as their next message. If they allow it, make exactly the same call again. If not, find a way within the usual limit.`,
  };
}

/** A routine's later runs share its conversation, so its lasting choice is the grant. */
const forRoutine = (question: Question): Question => ({
  ...question,
  options: question.options.filter(({ label }) => label !== ALLOW_CONVERSATION),
});
