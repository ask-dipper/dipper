// Business events as durable subjects when stored in the database (concept/business-context.md#events).
import { checkedAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import { canSeeEvent } from "./file.ts";

export async function eventSubjects(context: Context): Promise<SubjectEntry[]> {
  if (context.events === undefined) {
    return [];
  }
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  if (workspaceId === undefined) {
    return [];
  }
  const authority = await context.events.authority(workspaceId, "events");
  if (authority === undefined) {
    return [];
  }
  const records = await context.events.list(workspaceId);
  return records
    .filter((record) => record.body !== null)
    .map((record) => ({
      kind: "event" as const,
      id: record.id,
      name: record.slug,
      visible: record.body !== null && canSeeEvent(context.person, record.body),
      revision: record.revision,
    }));
}
