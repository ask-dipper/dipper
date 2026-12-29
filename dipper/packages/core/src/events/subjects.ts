// Business events as durable subjects in the database (concept/business-context.md#events).
import type { Context } from "../command.ts";
import type { SubjectEntry } from "../repo/subject.ts";
import { canSeeEvent } from "./file.ts";

export async function eventSubjects(context: Context): Promise<SubjectEntry[]> {
  const records = (await context.events?.list()) ?? [];
  return records.flatMap(({ id, slug, body, revision }): SubjectEntry[] =>
    body === null
      ? []
      : [{ kind: "event", id, name: slug, visible: canSeeEvent(context.person, body), revision }],
  );
}
