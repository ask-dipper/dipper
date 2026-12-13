import {
  CommandError,
  draftPublishApproval,
  draftsIn,
  findApp,
  removeSummary,
  requestSummary,
  type Context,
} from "@dipper/core";
import { fieldsOf, writeTarget } from "./conversations/write-input.ts";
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

/**
 * Who receives a request, what a draft changes at the named version, or what a remove
 * deletes, when its question says so, such as a dbt snapshot's history. A draft that moved past
 * that version has no summary: the publish is refused, so nothing of it goes live.
 */
async function publishSummary(
  as: Context,
  name: string,
  input: unknown,
): Promise<string | undefined> {
  if (name === "request.send") {
    return requestSummary(as, input);
  }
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
  as: Context,
  name: string,
  input: unknown,
  detail: "full" | "names" = "full",
): Promise<WritePreview> {
  return {
    ...(await appNames(as, input)),
    summary: detail === "names" ? undefined : await publishSummary(as, name, input),
  };
}
