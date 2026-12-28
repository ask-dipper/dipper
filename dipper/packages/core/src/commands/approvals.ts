// What a publish or a remove says in the question before it runs (concept/commands.md, "The
// in-app agent asks before a write"): each kind of draft names its own approval, so this reads the
// kinds, and lives beside them, not in the gate every call passes through (asks.ts).
import { Value } from "typebox/value";
import { draftSummary } from "../apps/drafts/summary.ts";
import type { Commands, Context } from "../command.ts";
import { APPLY, ApplyInput, nowWords, proposedNow } from "../connections/apply.ts";
import { snapshotRemoveSummary } from "../dbt/snapshot-history.ts";
import type { DraftPublishApproval } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { callOf, TaskCall } from "../routines/schema.ts";
import { DRAFT_KINDS, KINDS } from "./draft.ts";

/** Approvals require app.publish to name a version and show its changes in place of the counter. */
const APP_PUBLISH_APPROVAL: DraftPublishApproval = {
  guidance:
    "Read the draft with app.draft.get, tell the person what it changes, then run app.publish with that version.",
  summary: async (context, app, version) => {
    const summary = await draftSummary(context, app, version);
    return summary === undefined ? undefined : { summary };
  },
};

/** The same for draft.publish, by the kind of draft its input names. */
const KIND_PUBLISH_APPROVALS: ReadonlyMap<string, DraftPublishApproval> = new Map(
  KINDS.map(({ noun, approval }) => [noun, approval]),
);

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

/** The kinds whose question can leave out what the draft changes, though it is still at its version. */
const DBT_KINDS: ReadonlySet<unknown> = new Set(
  DRAFT_KINDS.flatMap(({ noun, batchable }) => (batchable === "dbt" ? [noun] : [])),
);

/**
 * Whether a publish with nothing to say of its changes means the draft moved past the version the
 * call names, so the agent asks rather than run it unasked.
 */
export function movedWithoutSummary(name: string, input: unknown): boolean {
  const [first] = draftsIn(name, input) ?? [input];
  return (
    draftPublishApproval(name, first) !== undefined && !DBT_KINDS.has(fieldsOf(first).get("kind"))
  );
}

/**
 * Whether the call throws away the changes in an app's draft: a discard, or a restore that
 * replaces them (concept/edit-lifecycle.md, "Discard names the version too").
 */
function discardsAppDraft(name: string, input: unknown): boolean {
  return (
    name === "app.discard" ||
    (name === "app.restore_version" && fieldsOf(input).get("replace") === true)
  );
}

/** The changes a discard of an app's draft throws away, when it names the version that holds them. */
async function discardSummary(as: Context, input: unknown): Promise<string | undefined> {
  const fields = fieldsOf(input);
  const [app, version] = [fields.get("app"), fields.get("version")];
  if (typeof app !== "string" || typeof version !== "number") {
    return undefined;
  }
  const changes = await draftSummary(as, app, version);
  return changes === undefined ? undefined : `Throws away these changes: ${changes}`;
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
  if (discardsAppDraft(name, input)) {
    return discardSummary(as, input);
  }
  const snapshot = name === "dbt.snapshot.remove" ? fieldsOf(input).get("snapshot") : undefined;
  return typeof snapshot === "string" ? snapshotRemoveSummary(as, snapshot) : undefined;
}

/**
 * What a function would change in other tools if it ran now, for the question about changing them
 * and for the one about a routine that will. Dipper runs it, which only holds its changes, so the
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
): Promise<{ readonly summary: string } | { readonly refusal: string } | undefined> {
  const task = name.startsWith("routine.") ? fieldsOf(input).get("task") : undefined;
  const call = Value.Check(TaskCall, task) ? callOf(task) : { command: name, input };
  if (call.command !== APPLY || !Value.Check(ApplyInput, call.input)) {
    return undefined;
  }
  if (!alone) {
    return { refusal: `Run ${name} by itself, so the person sees each change.` };
  }
  try {
    const now = await proposedNow({ run }, as, call.input);
    if (name !== APPLY) {
      return { summary: nowWords(now) };
    }
    return now.requests.length === 0
      ? { refusal: `${call.input.name} would change nothing now.` }
      : { summary: now.requests.join("\n") };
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
 * Why the call can't be asked about, when it throws away an app's draft without naming the version
 * of it the AI model read. As with a publish, only an input that names the version ties the
 * person's Allow to the draft as it was: a change someone made after the question then refuses the
 * discard as a conflict, and the draft is kept.
 */
function unreadDiscard(name: string, input: unknown): string | undefined {
  if (!discardsAppDraft(name, input) || typeof fieldsOf(input).get("version") === "number") {
    return undefined;
  }
  return `Discarding a draft's changes needs the draft's version. Read the draft with app.draft.get, tell the person what would be thrown away, then run ${name} with that version.`;
}

/**
 * Why the call can't be asked about, when it publishes a draft or throws one away without naming
 * the version the AI model read. The in-app agent, a script, and ask_together all refuse it before
 * any question. The CLI and external MCP never come through here, so they may leave the version out.
 */
export function unreadVersion(name: string, input: unknown): string | undefined {
  return unreadPublish(name, input) ?? unreadDiscard(name, input);
}
