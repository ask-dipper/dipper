// Both hosted and local agents ask about the same change. Only the signed-in workspace reads
// the app and the draft, and the question renderer only receives what this person can see.
import {
  CommandError,
  draftPublishApproval,
  draftsIn,
  findApp,
  mayRun,
  removeSummary,
  type Context,
} from "@dipper/core";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { fieldsOf, writeTarget } from "../conversations/write-input.ts";
import { offered, type Workspace } from "./commands.ts";
import type { AgentContext } from "./context.ts";

/** What the person sees of the thing a write is about: its title, and what it changes or deletes. */
export interface WritePreview {
  readonly title: string | undefined;
  readonly summary: string | undefined;
  readonly sheets?: ReadonlyMap<string, string>;
}

/** Use app and sheet names only when the person can see them. */
async function appNames(
  as: Context,
  input: unknown,
): Promise<Pick<WritePreview, "title" | "sheets">> {
  const id = fieldsOf(input).get("app");
  if (typeof id !== "string") {
    return { title: undefined };
  }
  try {
    const { title, workbook } = await findApp(as, id);
    return workbook === undefined
      ? { title }
      : { title, sheets: new Map(workbook.sheets.map((sheet) => [sheet.id, sheet.name])) };
  } catch (error) {
    if (error instanceof CommandError) {
      return { title: undefined };
    }
    throw error;
  }
}

/**
 * What the draft changes, when the call publishes one at the version it names, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
async function publishSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  const together = draftsIn(name, input);
  if (together !== undefined) {
    const lines = await Promise.all(together.map(async (one) => publishSummary(as, name, one)));
    const read = lines.filter((line) => line !== undefined);
    return read.length === lines.length ? read.map((line) => `- ${line}`).join("\n") : undefined;
  }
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

/** A code run with several changes shows only their names. The other questions include details. */
export async function writePreview(
  as: AgentContext,
  name: string,
  input: unknown,
  detail: "full" | "names" = "full",
): Promise<WritePreview> {
  if ("workspace" in as) {
    const preview = await remotePreview(as.workspace, name, input);
    return detail === "names" ? { ...preview, summary: undefined } : preview;
  }
  return {
    ...(await appNames(as, input)),
    summary: detail === "names" ? undefined : await publishSummary(as, name, input),
  };
}

const Change = Type.Object({ name: Type.String(), input: Type.Object({}) });
const PreviewReply = Type.Object(
  {
    title: Type.Optional(Type.String()),
    summary: Type.Optional(Type.String()),
    sheets: Type.Optional(Type.Array(Type.Tuple([Type.String(), Type.String()]))),
  },
  { additionalProperties: false },
);

async function remotePreview(
  workspace: Workspace,
  name: string,
  input: unknown,
): Promise<WritePreview> {
  const value = await workspace.post("__shown", { name, input });
  if (!Value.Check(PreviewReply, value)) {
    throw new Error("Could not review this change.");
  }
  return {
    title: value.title,
    summary: value.summary,
    ...(value.sheets === undefined ? {} : { sheets: new Map(value.sheets) }),
  };
}

/** Check the call against the current person's chat commands before revealing any names. */
export async function previewForWorkspace(
  as: Context,
  input: unknown,
): Promise<Static<typeof PreviewReply> | null> {
  if (!Value.Check(Change, input)) {
    return null;
  }
  const command = offered(input.name, input.input);
  if (!command || !mayRun(as.person, command) || !Value.Check(command.input, input.input)) {
    return null;
  }
  const { title, sheets, summary } = await writePreview(as, input.name, input.input);
  return {
    ...(title === undefined ? {} : { title }),
    ...(summary === undefined ? {} : { summary }),
    ...(sheets === undefined ? {} : { sheets: [...sheets] }),
  };
}
