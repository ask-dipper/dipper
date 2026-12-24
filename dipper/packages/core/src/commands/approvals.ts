// What a publish or a remove says in the question before it runs (concept/commands.md, "The
// in-app agent asks before a write"): each kind of draft names its own approval, so this reads the
// kinds, and lives beside them, not in the gate every call passes through (asks.ts).
import { draftSummary } from "../apps/drafts/draft.ts";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { snapshotRemoveSummary } from "../dbt/snapshot-history.ts";
import type { DraftPublishApproval } from "../drafts/versioned.ts";
import { fieldsOf } from "../json.ts";
import { CommandError } from "../errors.ts";
import { BatchPublishItem, KINDS } from "./draft.ts";
import { loadItem, planOptionsWithDrafts, type BatchDraftItem } from "./model-batch.ts";

/** Approvals require app.publish to name a version and show its changes in place of the counter. */
const APP_PUBLISH_APPROVAL: DraftPublishApproval = {
  guidance:
    "Read the draft with app.draft.get, tell the person what it changes, then run app.publish with that version.",
  summary: draftSummary,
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

/** Whether publishing the draft shows a member the model has to a group that doesn't see it now. */
async function draftWidens(context: Context, item: BatchDraftItem): Promise<boolean> {
  try {
    const { plan } = await loadItem(context, item);
    return (await plan(planOptionsWithDrafts(context))).widens;
  } catch (error) {
    if (error instanceof CommandError) {
      // Dipper can't tell who would see it, so the person is asked.
      return true;
    }
    throw error;
  }
}

/**
 * Whether a publish shows a metric, segment, or dimension the model already has to more groups.
 * The call names only the draft, so who would see it is read from the draft itself. The chat
 * always asks the person about such a publish (concept/commands.md).
 */
export async function publishWidens(
  context: Context,
  name: string,
  input: unknown,
): Promise<boolean> {
  if (name !== "draft.publish") {
    return false;
  }
  const drafts = (draftsIn(name, input) ?? [input]).filter((draft) =>
    Value.Check(BatchPublishItem, draft),
  );
  const widens = await Promise.all(drafts.map(async (draft) => draftWidens(context, draft)));
  return widens.includes(true);
}
