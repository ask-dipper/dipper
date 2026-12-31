import {
  changesShown,
  CommandError,
  connectionRefusal,
  draftPublishApproval,
  draftsIn,
  findApp,
  listed,
  workbookEditState,
  removeSummary,
  runCommand,
  type Context,
  fieldsOf,
} from "@dipper/core";
import { CalendarPreview, LoadList, RefreshPreview, WorkbookOps } from "@dipper/core/browser";
import Type from "typebox";
import { Value } from "typebox/value";
import { workbookSummary } from "./hooks/workbook-wording.ts";
import { noteShown, replacementShown, withdrawalShown } from "./hooks/note-preview.ts";
import { eventRemovalShown, eventShown } from "./hooks/event-preview.ts";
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

/** What the person calls a routine or a load that the input names. */
async function nameOf(as: Context, name: string, input: unknown): Promise<string | undefined> {
  return name.startsWith("load.") ? loadNamed(as, name, input) : nameById(as, name, input);
}

/** What the person calls a routine that the input names by its ID. */
async function nameById(as: Context, name: string, input: unknown): Promise<string | undefined> {
  const id = fieldsOf(input).get("id");
  if (!name.startsWith("routine.") || typeof id !== "string") {
    return undefined;
  }
  const reply = await runCommand("routine.get", { id }, as);
  return reply.ok && Value.Check(Named, reply.result) ? reply.result.name : undefined;
}

/** What the person calls the load a call names, with its schedule when the call switches one. */
async function loadNamed(as: Context, name: string, input: unknown): Promise<string | undefined> {
  const fields = fieldsOf(input);
  if (!fields.has("load")) {
    return undefined;
  }
  const reply = await runCommand("load.list", {}, as);
  if (!reply.ok || !Value.Check(LoadList, reply.result)) {
    return undefined;
  }
  const load = reply.result.loads.find((each) => each.name === fields.get("load"));
  if (load === undefined || name !== "load.schedule") {
    return load?.title;
  }
  const schedule = load.schedules.find((each) => each.name === fields.get("schedule"));
  return schedule === undefined ? undefined : `${load.title} · ${schedule.title}`;
}

/** Rebuild the proposal for the person. Never rely on the model to quote the preview. */
async function schedulesShown(
  as: Context,
  input: unknown,
): Promise<Pick<WritePreview, "summary"> & Partial<Pick<WritePreview, "title">>> {
  const { version, ...request } = Object.fromEntries(fieldsOf(input));
  const reply = await runCommand("load.schedule.preview", request, as);
  if (
    !reply.ok ||
    !Value.Check(CalendarPreview, reply.result) ||
    reply.result.version !== version
  ) {
    return { summary: undefined };
  }
  const { changes } = reply.result;
  // The question names the schedules. Only several need telling apart below it.
  const summary = changes
    .map(({ title, before, after, zone, next, warnings }) =>
      [
        ...(changes.length === 1 ? [] : [title]),
        `Before: ${before}`,
        `After: ${after}`,
        ...(next.length ? [`Next in ${zone}: ${next.join("; ")}.`] : []),
        ...warnings,
      ].join("\n"),
    )
    .join("\n\n");
  return { title: listed(changes.map(({ title }) => title)), summary };
}

/** What a refresh rule would change, worked out again for the person. */
async function refreshShown(
  as: Context,
  input: unknown,
): Promise<Pick<WritePreview, "summary"> & Partial<Pick<WritePreview, "title">>> {
  const { version, ...request } = Object.fromEntries(fieldsOf(input));
  const reply = await runCommand("lineage.refresh.preview", request, as);
  if (!reply.ok || !Value.Check(RefreshPreview, reply.result)) {
    return { summary: undefined };
  }
  const { name, before, after, findings, effects, ok, activation, ...found } = reply.result;
  if (found.version !== version || !ok || !activation.available) {
    return { summary: undefined };
  }
  const mixed = effects.filter(({ change }) => change === "mixed").map(({ title }) => title);
  const summary = [
    `Before: ${before}`,
    `After: ${after}`,
    ...(effects.length === 0
      ? []
      : [`Changes how fresh ${listed(effects.map(({ title }) => title))} can be.`]),
    ...(mixed.length === 0 ? [] : [`Can show two ages of the same data: ${listed(mixed)}.`]),
    ...findings.map(({ text }) => text),
  ].join("\n");
  return { title: name, summary };
}

/** The questions whose whole summary is read again for the person. */
const REBUILT = new Map<
  string,
  (as: Context, input: unknown) => Promise<Partial<WritePreview> & Pick<WritePreview, "summary">>
>([
  ["load.schedule.apply", schedulesShown],
  ["lineage.refresh.apply", refreshShown],
  ["event.publish", eventShown],
  ["event.remove", eventRemovalShown],
  ["note.publish", noteShown],
  ["note.supersede", replacementShown],
  ["note.withdraw", withdrawalShown],
]);

/**
 * Who receives a request, what a draft changes at the named version, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
async function publishSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<
  Pick<WritePreview, "summary" | "details" | "described" | "othersEdit" | "refusal" | "asks"> &
    Partial<Pick<WritePreview, "title">>
> {
  const rebuilt = REBUILT.get(name);
  if (rebuilt !== undefined) {
    return rebuilt(as, input);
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
  const named = await nameOf(as, name, input);
  return {
    ...(named === undefined ? await appNames(as, input) : { title: named }),
    ...(refusal === undefined ? {} : { refusal }),
    ...(detail === "names" ? { summary: undefined } : await publishSummary(as, name, input)),
  };
}
