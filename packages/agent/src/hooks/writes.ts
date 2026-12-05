// The agent asks the person before a write that takes effect straight away, and before an external
// command, which sends something outside this Dipper (concept/commands.md). The hook only refuses
// and asks: the call runs only through the person's "Allow" answer, never through anything the AI
// model calls. Dipper then runs the call it kept with the question, the same command and the same
// input, once, and the answer reaches the AI model with the result (hooks/allowed.ts, messages.ts).
// The question is Dipper's own words, from the command and its input, in terms the
// person knows: an app by its title, and the rest of the input beside it. A publish says what the
// draft changes, in the words of the commit message it writes, and an issue shows its own text.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolHookCall } from "@earendil-works/pi-durable";
import {
  asksFirst,
  CommandError,
  commandGroup,
  commandsOn,
  DRAFT_KINDS,
  draftPublishApproval,
  removeSummary,
  escapeClosingTag,
  findApp,
  grantMatches,
  grantTargetOf,
  mayRun,
  type Command,
  type Context,
  type Routine,
  type RoutineGrantTarget,
  type Surface,
  unreadPublish,
} from "@dipper/core";

/** What a command does in its group, such as publish for app.publish, or the whole name when it has no dot. */
function actionOf(name: string): string {
  const dot = name.indexOf(".");
  return dot === -1 ? name : name.slice(dot + 1);
}
import { Value } from "typebox/value";
import { QuestionsDoc, type CommandCall, type PendingGrant } from "../conversations/docs.ts";
import type { Answer, Question } from "../browser.ts";
import {
  pendingGrantOf,
  recurringRoutineFor,
  routineGrantOption,
} from "../routines/routine-grants.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { RUN_COMMAND } from "../tools/commands.ts";
import {
  ALLOW,
  ALLOW_ALWAYS_ROUTINE,
  ALLOW_ONCE,
  CREATE_AND_TEST,
  CREATE_ONLY,
  fieldsOf,
  type Wording,
} from "./approval.ts";
import { runsUnasked } from "./auto-allow.ts";
import { wordingOf } from "./wordings.ts";
import { dipperNote } from "../conversations/notes.ts";
import { settingVerb } from "./setting-verb.ts";
import { sourceOf } from "./results.ts";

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
export function chatWrite(call: Pick<ToolHookCall, "name" | "arguments">): Command | undefined {
  const name = sourceOf(call);
  const command = commandsOn(CHAT).find((each) => each.name === name);
  return command === undefined || command.effects === "read" ? undefined : command;
}

/**
 * The command a call runs, with its input, when the call is a write or external command the
 * person may run.
 */
async function writeOf(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<
  { readonly command: Command; readonly input: unknown; readonly as: Context } | undefined
> {
  const command = chatWrite(call);
  if (command === undefined) {
    return undefined;
  }
  const input = call.name === RUN_COMMAND ? (call.arguments["input"] ?? {}) : call.arguments;
  // A call that can't run, for who the person is or a wrong input, is refused as it is, unasked.
  if (!Value.Check(command.input, input)) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  return mayRun(as.person, command) ? { command, input, as } : undefined;
}

/** What the commands people know by name do, as a verb, by the command's name or its action. */
const VERBS: Readonly<Record<string, string>> = {
  "pin.add": "Pin",
  "pin.remove": "Unpin",
  restore_version: "Discard the draft's changes and restore an earlier version of",
  discard: "Discard the draft of",
  "draft.discard": "Discard the draft of",
  "access.publish": "Change who sees",
  "join.add": "Add a join from",
  "join.remove": "Remove a join from",
  "view.publish": "Publish",
  "view.remove": "Remove",
  "snapshot.remove": "Remove",
  "seed.remove": "Remove",
  "routine.grant.revoke": "Revoke a permission from",
};

/** What a draft.* question calls the thing a kind of draft is of, such as Cube view. */
const DRAFTED: ReadonlyMap<string, string> = new Map(
  DRAFT_KINDS.map(({ noun, singular }) => [noun, singular]),
);

/** The title of the app the input names, when the person can see one by that id. */
export async function titleOf(as: Context, input: unknown): Promise<string | undefined> {
  const id = [...fieldsOf(input)].find(([key]) => key === "app")?.[1];
  if (typeof id !== "string") {
    return undefined;
  }
  try {
    return (await findApp(as, id)).title;
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** What the command does, as a verb, such as "Publish" for app.publish. */
export function verbOf(name: string): string {
  const action = actionOf(name);
  const words = action.replaceAll(/[._]/g, " ");
  return VERBS[name] ?? VERBS[action] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The thing a write changes and the input key that names it. A pin names an app or a hub by its own
 * key, which the input gives.
 */
export function writeTarget(
  name: string,
  input?: unknown,
): { readonly label: string; readonly key: string } {
  if (name === "routine.create") {
    return { label: "routine", key: "name" };
  }
  if (name.startsWith("routine.")) {
    return { label: "routine", key: "id" };
  }
  if (name.startsWith("pin.")) {
    const noun = [...fieldsOf(input)].some(([key]) => key === "hub") ? "hub" : "app";
    return { label: noun, key: noun };
  }
  if (name.startsWith("draft.")) {
    return { label: "draft", key: "name" };
  }
  if (name === "model.rename") {
    return { label: "model", key: "name" };
  }
  if (name.startsWith("dbt.snapshot.")) {
    return { label: "dbt snapshot", key: "snapshot" };
  }
  if (name.startsWith("dbt.seed.")) {
    return { label: "dbt seed", key: "seed" };
  }
  if (name.startsWith("cube.view.")) {
    return { label: "Cube view", key: "view" };
  }
  const group = commandGroup(name);
  return { label: group, key: group };
}

/**
 * "Publish the Cube view sales?" or "Rename the metric orders.count?", from a draft.* command or
 * model.rename, the kind of thing, and its name.
 */
function kindAsking(name: string, kind: string, target: string): string {
  if (name === "model.rename") {
    return `${verbOf(name)} the ${kind} ${target}?`;
  }
  if (kind === "cube.access") {
    return name === "draft.publish"
      ? `Change who sees the cube ${target}?`
      : `${verbOf(name)} ${DRAFTED.get(kind) ?? kind} ${target}?`;
  }
  return `${verbOf(name)} the ${DRAFTED.get(kind) ?? kind} ${target}?`;
}

/** "Archive Weekly sales?", from the command's name and the thing its input names. */
function asking(name: string, input: unknown, title: string | undefined): string {
  const { label, key } = writeTarget(name, input);
  const verb = name === "app.set" ? settingVerb(input).verb : verbOf(name);
  if (key === "app" && title !== undefined) {
    return `${verb} ${title}?`;
  }
  const fields = fieldsOf(input);
  const target = fields.get(key);
  const kind = fields.get("kind");
  const kinded = name.startsWith("draft.") || name === "model.rename";
  if (kinded && typeof kind === "string" && typeof target === "string") {
    return kindAsking(name, kind, target);
  }
  return typeof target === "string" ? `${verb} the ${label} ${target}?` : `${verb}: ${name}?`;
}

/**
 * Other fields the question leaves out: discard counters, and the kind and the flag the question's
 * own words already state.
 */
const UNSHOWN: Readonly<Record<string, readonly string[]>> = {
  "app.restore_version": ["replace"],
  "draft.discard": ["kind", "version"],
  "draft.publish": ["kind"],
  "model.rename": ["kind"],
};

/** What else the input holds, such as `title "Weekly revenue"`, so the person sees all they allow. */
function details(name: string, input: unknown): string {
  const unshown = [writeTarget(name, input).key, ...(UNSHOWN[name] ?? [])];
  if (draftPublishApproval(name, input) !== undefined) {
    unshown.push("version");
  }
  if (name === "app.set" && settingVerb(input).says) {
    unshown.push("archived", "locked");
  }
  const rest = [...fieldsOf(input)].filter(([key]) => !unshown.includes(key));
  const parts = rest.map(([key, value]) => `${key.replaceAll("_", " ")} ${JSON.stringify(value)}`);
  return parts.length === 0 ? "" : `With ${parts.join(", ")}. `;
}

/**
 * What the draft changes, when the call publishes one at the version it names, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
export async function publishSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  const approval = draftPublishApproval(name, input);
  if (approval === undefined) {
    return removeSummary(as, name, input);
  }
  const fields = fieldsOf(input);
  const version = fields.get("version");
  const named = fields.get(writeTarget(name).key);
  return typeof version === "number" && typeof named === "string"
    ? approval.summary(as, named, version)
    : undefined;
}

/** What the person sees of the thing a write is about: its title, and what it changes or deletes. */
export interface Shown {
  readonly title: string | undefined;
  readonly summary: string | undefined;
}

/** A write: what it does, to what, and with what. */
function writeWording(name: string, input: unknown, { title, summary }: Shown): Wording {
  const changes = summary === undefined ? "" : `${summary} `;
  return {
    question: asking(name, input, title),
    allowing: `${changes}${details(name, input)}Takes effect straight away.`,
  };
}

/** The question Dipper asks before a write or external command. */
export function writeQuestion(name: string, input: unknown, shown: Shown): Question {
  const { question, allowing } = wordingOf(name, input) ?? writeWording(name, input, shown);
  return {
    header: "Permission",
    question,
    options: [
      { label: ALLOW, description: allowing },
      { label: "Don't allow", description: "Don't run it." },
    ],
  };
}

const same = (a: CommandCall) => (b: CommandCall) => a.command === b.command && a.input === b.input;

const ALLOWING_CHOICES: ReadonlySet<string> = new Set([
  ALLOW,
  ALLOW_ONCE,
  ALLOW_ALWAYS_ROUTINE,
  CREATE_AND_TEST,
  CREATE_ONLY,
]);

function isRecurringRoutineCreate(command: string, input: unknown): boolean {
  return command === "routine.create" && typeof fieldsOf(input).get("schedule") === "string";
}

function routineCreateQuestion(name: string, input: unknown): Question {
  return {
    header: "Permission",
    question: asking(name, input, undefined),
    options: [
      {
        label: CREATE_AND_TEST,
        description: `${details(name, input)}Creates the routine, opens its conversation, and runs it now so you can verify it and grant permissions.`,
      },
      {
        label: CREATE_ONLY,
        description: "Creates the routine on its schedule without running it now.",
      },
      { label: "Don't allow", description: "Don't create it." },
    ],
  };
}

function routineWriteQuestion(
  base: Question,
  routine: Routine,
  target: RoutineGrantTarget,
): Question {
  const first = base.options[0];
  const refuse = base.options[1] ?? { label: "Don't allow", description: "Don't run it." };
  return {
    ...base,
    options: [
      { label: ALLOW_ONCE, description: first?.description ?? "Run it once." },
      routineGrantOption(routine, target),
      refuse,
    ],
  };
}

interface WriteOpenSpec {
  readonly question: Question;
  readonly routineGrant?: PendingGrant;
  readonly testRun?: true;
}

function writeOpenSpec(
  key: CommandCall,
  input: unknown,
  shown: Shown,
  routine: Routine | undefined,
): WriteOpenSpec {
  if (isRecurringRoutineCreate(key.command, input)) {
    return { question: routineCreateQuestion(key.command, input), testRun: true };
  }
  const base = writeQuestion(key.command, input, shown);
  const grantable = routine === undefined ? undefined : grantTargetOf(key.command, input);
  if (routine === undefined || grantable === undefined) {
    return { question: base };
  }
  return {
    question: routineWriteQuestion(base, routine, grantable),
    routineGrant: pendingGrantOf(routine, key.command, grantable),
  };
}

/**
 * Refuses a write or external command that takes effect straight away, and asks the person. Their
 * Allow runs the call kept here, so the AI model never runs one itself. A write to a draft runs
 * unasked, and so does one the person's own message asked for, outside a recurring routine
 * (hooks/auto-allow.ts).
 */
export async function checkWrite(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const write = await writeOf(runtime, call, api, context);
  if (write === undefined || !asksFirst(write.command, write.input)) {
    return undefined;
  }
  const unread = unreadPublish(write.command.name, write.input);
  if (unread !== undefined) {
    return { block: unread };
  }
  const routine = await recurringRoutineFor(write.as, api.conversationId);
  const key = { command: write.command.name, input: canonical(write.input) };
  if (
    routine !== undefined &&
    routine.grants.some((g) => grantMatches(g, key.command, write.input))
  ) {
    return undefined;
  }
  const id = `write-${call.id}`;
  const shown = {
    title: await titleOf(write.as, write.input),
    summary: await publishSummary(write.as, key.command, write.input),
  };
  const { question } = writeQuestion(key.command, write.input, shown);
  const judged = { callId: call.id, command: write.command, input: write.input, question };
  if (routine === undefined && (await runsUnasked(runtime, judged, api, context))) {
    return undefined;
  }
  const spec = writeOpenSpec(key, write.input, shown, routine);
  await runtime.harness().commit(async (tx) => {
    const doc = await tx.doc(QuestionsDoc, api.conversationId);
    // One question per call, kept beside any other questions of the same run.
    const asked = doc.open.some(
      (open) => open.id === id || (open.call !== undefined && same(key)(open.call)),
    );
    if (!asked) {
      doc.open.push({
        id,
        kind: "write",
        call: key,
        questions: [spec.question],
        ...(spec.routineGrant === undefined ? {} : { routineGrant: spec.routineGrant }),
        ...(spec.testRun === undefined ? {} : { testRun: true }),
      });
    }
  }, context);
  return {
    block: `Dipper asked the person whether to run ${key.command} with ${key.input}. End your turn now. If they allow it, Dipper runs it itself, and their answer arrives as their next message with the result. Don't run it again.`,
  };
}

/** Whether the person picked Allow (or a routine permission/creation allowing option). */
export function allows(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.some((choice) => ALLOWING_CHOICES.has(choice)));
}

/** Whether the person chose "Allow always for this routine". */
export function allowsAlwaysForRoutine(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.includes(ALLOW_ALWAYS_ROUTINE));
}

/** Whether the person chose "Create & test now" for a new recurring routine. */
export function wantsTestRun(answers: readonly Answer[]): boolean {
  return answers.some(({ picked = [] }) => picked.includes(CREATE_AND_TEST));
}

/**
 * The writes or external commands Dipper asked about in one question, and the question the person
 * saw. A code run's changes are asked about together (concept/sandbox.md).
 */
export interface AskedWrite {
  readonly calls: readonly CommandCall[];
  /** The question, such as "Publish Weekly sales?". */
  readonly question: string;
}

/** A call as the note names it. A closing tag inside the input is broken up, so the note ends where Dipper ends it. */
const whatOf = (call: CommandCall): string =>
  escapeClosingTag(`${call.command} with ${call.input}`, "dipper-note");

/** The person's choice as the chat shows it, then what it means for the AI model, in a note. */
function noted({ question }: AskedWrite, choice: string, note: string) {
  const shown = `${choice}: ${question.replace(/\?$/, "")}`;
  return (typed: readonly string[] = []): string =>
    `${[shown, ...typed].join(". ")}${dipperNote(note)}`;
}

/**
 * The person's refusal of a write or external command: their choice as the chat shows it ("Not
 * allowed: Publish Weekly sales"), with anything they typed, then a note that it is final. A
 * refused batch runs none of its calls.
 */
export function refusedAnswer(asked: AskedWrite, answers: readonly Answer[]): string {
  const typed = answers.flatMap(({ other }) => (other === undefined ? [] : [other]));
  const [only, ...more] = asked.calls;
  const note =
    only !== undefined && more.length === 0
      ? `The person didn't allow ${whatOf(only)}. Don't run it or try another way.`
      : `The person didn't allow these ${String(asked.calls.length)} calls, so none of them ran: ${asked.calls.map(whatOf).join("; ")}. Don't run them or try another way.`;
  return noted(asked, "Not allowed", note)(typed);
}

/** How an allowed call went when Dipper ran it: whether it worked, and what the AI model reads. */
export interface Ran {
  readonly ok: boolean;
  /** The command's result or error, labeled as a tool result is. */
  readonly result: string;
  readonly openedConversation?: string | undefined;
  readonly testRunNote?: string | undefined;
}

function permissionScopeNote(grant: PendingGrant | undefined): string {
  return grant === undefined
    ? "Their permission covered that one call, never a later or changed one."
    : `Dipper also saved standing permission for this routine (${escapeClosingTag(grant.label, "dipper-note")}).`;
}

/**
 * The person's Allow of a write or external command, after Dipper ran it: their choice as the
 * chat shows it ("Allowed: Publish Weekly sales"), then a note with how the call went, so the AI
 * model never runs it itself.
 */
export function allowedAnswer(
  asked: AskedWrite,
  ran: readonly Ran[],
  options?: { readonly grant?: PendingGrant | undefined },
): string {
  const went = ({ ok }: Ran) => (ok ? "it worked" : "it failed");
  // The result is data, and a closing tag inside it is broken up as one inside the input is.
  const data = ({ result }: Ran) => escapeClosingTag(result, "dipper-note");
  const [only, ...more] = asked.calls;
  const [first] = ran;
  if (only !== undefined && first !== undefined && more.length === 0) {
    const extra =
      first.testRunNote === undefined
        ? ""
        : ` ${escapeClosingTag(first.testRunNote, "dipper-note")}`;
    const note = `The person allowed ${whatOf(only)}. Dipper ran that exact call once, and ${went(first)}. Don't run it again: say how it went. ${permissionScopeNote(options?.grant)}${extra} Its result:\n${data(first)}`;
    return noted(asked, "Allowed", note)();
  }
  const each = asked.calls.map((call, index) => {
    const one = ran[index] ?? { ok: false, result: "Not run." };
    return `${String(index + 1)}. ${whatOf(call)}: ${went(one)}. Its result:\n${data(one)}`;
  });
  const note = `The person allowed these ${String(asked.calls.length)} calls. Dipper ran each exact call once, one by one. Don't run them again: say how each went. Their permission covered these calls, never a later or changed one.\n${each.join("\n")}`;
  return noted(asked, "Allowed", note)();
}
