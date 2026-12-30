// What a publish or a remove says in the question before it runs (concept/commands.md, "The
// in-app agent asks before a write"): each kind of draft names its own approval, so this reads the
// kinds, and lives beside them, not in the gate every call passes through (asks.ts).
import { Value } from "typebox/value";
import { discardOfDraft, recordsInDraft } from "../apps/draft-records.ts";
import { draftSummary } from "../apps/drafts/summary.ts";
import { restoresOverDraft } from "../asks.ts";
import type { Commands, Context } from "../command.ts";
import {
  APPLY,
  ApplyInput,
  changesNothing,
  limitOf,
  nowWords,
  overLimit,
  runOf,
} from "../connections/apply.ts";
import { snapshotRemoveSummary } from "../dbt/snapshot-history.ts";
import type { DraftPublishApproval } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { resultOf } from "../calls/command.ts";
import { FunctionResult, StartedFunction, type Proposed } from "../functions/schema.ts";
import { fieldsOf } from "../json.ts";
import { metricDraftSummary } from "../metrics/summary.ts";
import { callOf, TaskCall } from "../routines/schema.ts";
import { KINDS } from "./draft.ts";

/** What the draft changes, and what becomes of the records entered in it. */
async function appPublishSummary(as: Context, id: string, version: number) {
  const told = await draftSummary(as, id, version);
  const records = told === undefined ? undefined : await recordsInDraft(as, id);
  return told === undefined || records === undefined
    ? told
    : { ...told, summary: `${told.summary}. ${records.says}` };
}

/** Approvals require app.publish to name a version and show its changes in place of the counter. */
const APP_PUBLISH_APPROVAL: DraftPublishApproval = {
  guidance:
    "Read the draft with app.draft.get, tell the person what it changes, then run app.publish with that version.",
  summary: appPublishSummary,
};

/** The same for draft.publish, by the kind of draft its input names. A set may hold an app's too. */
const KIND_PUBLISH_APPROVALS: ReadonlyMap<string, DraftPublishApproval> = new Map<
  string,
  DraftPublishApproval
>([...KINDS.map(({ noun, approval }) => [noun, approval] as const), ["app", APP_PUBLISH_APPROVAL]]);

/**
 * The drafts a draft.publish publishes together in one commit, when its input lists them under
 * drafts. Undefined for any other call.
 */
export function draftsIn(name: string, input: unknown): readonly unknown[] | undefined {
  if (name !== "draft.publish") {
    return undefined;
  }
  const drafts = fieldsOf(input).get("drafts");
  return Array.isArray(drafts) ? drafts : undefined;
}

/** The approval rules for a publish whose input must name the draft's version. */
export function draftPublishApproval(
  name: string,
  input: unknown,
): DraftPublishApproval | undefined {
  if (name !== "draft.publish") {
    return name === "app.publish" ? APP_PUBLISH_APPROVAL : undefined;
  }
  const kind = fieldsOf(input).get("kind");
  return typeof kind === "string" ? KIND_PUBLISH_APPROVALS.get(kind) : undefined;
}

/**
 * Whether the call throws away the changes in an app's or a metric's draft: a discard, or a restore
 * that replaces them (concept/edit-lifecycle.md, "Discard names the version too").
 */
const discardsChanges = (name: string, input: unknown): boolean =>
  name === "app.discard" || restoresOverDraft(name, input);

/**
 * The changes a discard of an app's or a metric's draft throws away, when it names the version that holds them,
 * and what becomes of the records entered in it. A restore leaves those in the draft.
 */
async function discardSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  const fields = fieldsOf(input);
  const [app, metric, version] = ["app", "metric", "version"].map((key) => fields.get(key));
  if (typeof metric === "string" && typeof version === "number") {
    const { summary } = (await metricDraftSummary(as, metric, version)) ?? {};
    return summary === undefined
      ? undefined
      : `Throws away the metric's draft, which says: ${summary}`;
  }
  if (typeof app !== "string" || typeof version !== "number") {
    return undefined;
  }
  const changes = await draftSummary(as, app, version);
  if (changes === undefined) {
    return undefined;
  }
  const lost = `Throws away these changes: ${changes.summary}`;
  const records = name === "app.discard" ? await discardOfDraft(as, app) : undefined;
  return records === undefined ? lost : `${lost}. ${records.says}`;
}

/**
 * What the call deletes, in Dipper's own words, for a remove whose question says so, such as a
 * dbt snapshot's history or the changes in an app's draft. Undefined for any other call.
 */
export async function removeSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  if (discardsChanges(name, input)) {
    return discardSummary(as, name, input);
  }
  const snapshot = name === "dbt.snapshot.remove" ? fieldsOf(input).get("snapshot") : undefined;
  return typeof snapshot === "string" ? snapshotRemoveSummary(as, snapshot) : undefined;
}

interface ChangesShown {
  readonly summary: string;
  /** For a function run now, the tools it uses and whether the list stops early. */
  readonly changes?: Pick<Proposed, "passes" | "tools" | "waits">;
}

/** Why it isn't asked about now, with the run that works out what to ask, if it still goes on. */
interface NotYet {
  readonly refusal: string;
  readonly started?: StartedFunction;
}

type Asked = ChangesShown | NotYet;

/** The changes a run in chat would make now, or why there is nothing to ask. */
function toMakeNow(now: Proposed, input: ApplyInput): Asked {
  if (now.requests.length === 0) {
    return { refusal: `${input.name} would change nothing now.` };
  }
  const over = overLimit(now, limitOf(input));
  return over === undefined
    ? { summary: now.requests.join("\n"), changes: now }
    : { refusal: `${over} Give a higher limit, up to 50, or have it do less.` };
}

/** What a run of exactly this code would change now, or that Dipper is still working that out. */
async function proposedNow(
  run: Commands["run"],
  context: Context,
  input: ApplyInput,
): Promise<Proposed | NotYet> {
  const { name } = input;
  const as = { ...context, recentRun: true };
  const result = resultOf(await run("function.run", runOf(input), as));
  if (Value.Check(StartedFunction, result)) {
    const refusal = `The person can't be asked yet: Dipper is still working out what ${name} would change, as run ${result.run.id}. Say so and end your turn. Once it ends, run this again with the same input, and Dipper asks them.`;
    return { refusal, started: result };
  }
  if (!Value.Check(FunctionResult, result) || result.changes === undefined) {
    throw changesNothing(name);
  }
  return result.changes;
}

/**
 * What a function would change in other tools if it ran now, for the question about changing them
 * and for the one about a routine that will. Dipper runs it, which sends nothing, so the
 * list is never the AI model's word for it. Undefined for any other call.
 */
export async function changesShown(
  run: Commands["run"],
  as: Context,
  {
    name,
    input,
    alone,
  }: { readonly name: string; readonly input: unknown; readonly alone: boolean },
): Promise<Asked | undefined> {
  const task = name.startsWith("routine.") ? fieldsOf(input).get("task") : undefined;
  const call = Value.Check(TaskCall, task) ? callOf(task) : { command: name, input };
  if (call.command !== APPLY || !Value.Check(ApplyInput, call.input)) {
    return undefined;
  }
  if (!alone) {
    return { refusal: `Run ${name} by itself, so the person sees each change.` };
  }
  try {
    const now = await proposedNow(run, as, call.input);
    if ("refusal" in now) {
      return now;
    }
    return name === APPLY
      ? toMakeNow(now, call.input)
      : { summary: nowWords(now, limitOf(call.input)) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { refusal: error.message };
    }
    throw error;
  }
}

/**
 * Why the call can't be asked about, when it publishes a draft without naming the version of it
 * the AI model read. The person's Allow covers one call with the same input, so only an input that
 * names the version ties the Allow to the draft as it was: a change made after it then refuses
 * the publish (concept/commands.md, "The in-app agent asks before a write").
 */
function unreadPublish(name: string, input: unknown): string | undefined {
  const together = draftsIn(name, input);
  if (together !== undefined) {
    return together
      .map((draft) => unreadPublish(name, draft))
      .find((unread) => unread !== undefined);
  }
  const approval = draftPublishApproval(name, input);
  if (approval === undefined || typeof fieldsOf(input).get("version") === "number") {
    return undefined;
  }
  const named = fieldsOf(input).get("name");
  const which = name === "draft.publish" && typeof named === "string" ? ` of ${named}` : "";
  return `Publish needs the draft's version${which}. ${approval.guidance}`;
}

/**
 * Why the call can't be asked about, when it throws away an app's or a metric's draft without naming the version
 * of it the AI model read. As with a publish, only an input that names the version ties the
 * person's Allow to the draft as it was: a change someone made after the question then refuses the
 * discard as a conflict, and the draft is kept.
 */
function unreadDiscard(name: string, input: unknown): string | undefined {
  if (!discardsChanges(name, input) || typeof fieldsOf(input).get("version") === "number") {
    return undefined;
  }
  const read = name === "metric.restore_version" ? "draft.get" : "app.draft.get";
  return `Discarding a draft's changes needs the draft's version. Read the draft with ${read}, tell the person what would be thrown away, then run ${name} with that version.`;
}

/**
 * Why the call can't be asked about, when it publishes a draft or throws one away without naming
 * the version the AI model read. The in-app agent, a script, and a run_command batch all refuse it before
 * any question. The CLI and external MCP never come through here, so they may leave the version out.
 */
export function unreadVersion(name: string, input: unknown): string | undefined {
  return unreadPublish(name, input) ?? unreadDiscard(name, input);
}
