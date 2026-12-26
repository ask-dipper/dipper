import {
  changesShown,
  CommandError,
  connectionRefusal,
  draftPublishApproval,
  draftsIn,
  findApp,
  workbookEditState,
  removeSummary,
  runCommand,
  type Context,
  fieldsOf,
} from "@dipper/core";
import { CalendarPreview, WorkbookOps } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import { workbookSummary } from "./hooks/workbook-wording.ts";
import { mcpPreview } from "./mcp-servers.ts";
import { compactEdit } from "./hooks/workbook-impact.ts";
import { writeTarget } from "./conversations/write-input.ts";
import { detailsOf } from "./hooks/approval.ts";
import type { WritePreview } from "./runtime.ts";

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

const Named = Type.Object({ name: Type.String({ minLength: 1 }) });

/** What the person calls an alert or a routine that the input names by its ID. */
async function nameById(as: Context, name: string, input: unknown): Promise<string | undefined> {
  const id = fieldsOf(input).get("id");
  const group = ["alert", "routine"].find((each) => name.startsWith(`${each}.`));
  if (group === undefined || typeof id !== "string") {
    return undefined;
  }
  const reply = await runCommand(`${group}.get`, { id }, as);
  return reply.ok && Value.Check(Named, reply.result) ? reply.result.name : undefined;
}

/** Rebuild the proposal for the person. Never rely on the model to quote the preview. */
async function scheduleSummary(as: Context, input: unknown): Promise<string | undefined> {
  const { version, ...request } = Object.fromEntries(fieldsOf(input));
  const reply = await runCommand("load.schedule.preview", request, as);
  if (
    !reply.ok ||
    !Value.Check(CalendarPreview, reply.result) ||
    reply.result.version !== version
  ) {
    return undefined;
  }
  return reply.result.changes
    .map(({ title, before, after, zone, next, warnings }) =>
      [
        title,
        `Before: ${before}`,
        `After: ${after}`,
        ...(next.length ? [`Next in ${zone}: ${next.join("; ")}.`] : []),
        ...warnings,
      ].join("\n"),
    )
    .join("\n\n");
}

/**
 * Who receives a request, what a draft changes at the named version, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
async function publishSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<Pick<WritePreview, "summary" | "details">> {
  if (name === "load.schedule.apply") {
    return { summary: await scheduleSummary(as, input) };
  }
  if (name === "ai.models.set") {
    // The model the server was started with, which answers whatever is chosen.
    return { summary: as.aiCatalog?.pinnedModel };
  }
  const together = draftsIn(name, input);
  if (together !== undefined) {
    const told = await Promise.all(together.map(async (one) => publishSummary(as, name, one)));
    const read = told.flatMap(({ summary }) => summary ?? []);
    return {
      summary: read.length === told.length ? read.map((line) => `- ${line}`).join("\n") : undefined,
      details: detailsOf(...told.map(({ details }) => details)),
    };
  }
  const approval = draftPublishApproval(name, input);
  if (approval === undefined) {
    return { summary: await removeSummary(as, name, input) };
  }
  const fields = fieldsOf(input);
  const version = fields.get("version");
  const named = fields.get(writeTarget(name).key);
  const told =
    typeof version === "number" && typeof named === "string"
      ? await approval.summary(as, named, version)
      : undefined;
  return told ?? { summary: undefined };
}

async function spreadsheetPreview(as: Context, input: unknown): Promise<WritePreview | undefined> {
  const fields = fieldsOf(input);
  const id = fields.get("app");
  const ops = fields.get("ops");
  if (
    typeof id !== "string" ||
    !Value.Check(WorkbookOps, ops) ||
    !compactEdit(ops, fields.get("purpose"))
  ) {
    return undefined;
  }
  try {
    const { app, working } = await workbookEditState(as, id);
    const sheets = new Map(working.sheets.map((s) => [s.id, s.name]));
    const current = working.revision === fields.get("revision") ? working : undefined;
    return { title: app.title, sheets, summary: workbookSummary(ops, new Map(sheets), current) };
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

/** A code run with several changes shows only their names. The other questions include details. */
export async function writePreview(
  as: Context,
  name: string,
  input: unknown,
  detail: "full" | "names" = "full",
): Promise<WritePreview> {
  if (name === "app.workbook.edit" && detail === "full") {
    const preview = await spreadsheetPreview(as, input);
    if (preview) {
      return preview;
    }
  }
  const changes = await changesShown(runCommand, as, { name, input, alone: detail === "full" });
  if (changes !== undefined) {
    return { title: undefined, summary: undefined, ...changes };
  }
  if (name.startsWith("mcp.")) {
    return mcpPreview(as, name, input);
  }
  const refusal = await connectionRefusal(as, name, Object.fromEntries(fieldsOf(input)));
  const named = await nameById(as, name, input);
  return {
    ...(named === undefined ? await appNames(as, input) : { title: named }),
    ...(refusal === undefined ? {} : { refusal }),
    ...(detail === "names" ? { summary: undefined } : await publishSummary(as, name, input)),
  };
}
