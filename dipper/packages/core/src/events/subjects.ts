// Business events as durable subjects when stored in the database (concept/business-context.md#events).
import type { Context } from "../command.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import { canSeeEvent, dbEventsFor } from "./file.ts";

export async function eventSubjects(context: Context): Promise<SubjectEntry[]> {
  const db = await dbEventsFor(context);
  return (db?.records ?? []).flatMap(({ id, slug, body, revision }): SubjectEntry[] =>
    body === null
      ? []
      : [{ kind: "event", id, name: slug, visible: canSeeEvent(context.person, body), revision }],
  );
}
