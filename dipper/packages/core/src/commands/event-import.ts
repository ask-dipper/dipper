// event.import and event.export: single-authority migration between events.yaml and Postgres
// (concept/business-context.md#events).
import Type from "typebox";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { CommandError } from "../errors.ts";
import { putEvent } from "../events/edit.ts";
import { checkEvents, EVENTS_FILE, eventProblems, unknownGroups } from "../events/file.ts";
import { eventViewOf } from "../events/store.ts";
import { strict } from "../strict.ts";
import { defineExportCommand, defineImportCommand } from "./content-migration.ts";

async function validatedEvents(repoDir: string, text: string | undefined) {
  if (text === undefined) {
    return [];
  }
  const checked = checkEvents(text);
  if ("problems" in checked) {
    throw new CommandError("invalid_file", checked.problems.join(" "));
  }
  const groups = listGroups(await readAccessFile(repoDir));
  const problems = [
    ...checked.value.flatMap(eventProblems),
    ...unknownGroups(checked.value, groups),
  ];
  if (problems.length > 0) {
    throw new CommandError("invalid_file", problems.join(" "));
  }
  return checked.value;
}

export const eventImport = defineImportCommand({
  name: "event.import",
  description:
    "Imports events.yaml into the database as the single authority, then removes events.yaml. Omit confirm to preview; pass confirm: true to import.",
  confirmDescription: "Set to true to import into the database and remove events.yaml.",
  output: Type.Object(
    {
      imported: Type.Integer(),
      alreadyImported: Type.Boolean(),
      fileRemoved: Type.Boolean(),
      preview: Type.Boolean(),
    },
    strict,
  ),
  kind: "events",
  file: EVENTS_FILE,
  what: "events",
  message: "Move business events to database",
  parse: async (context, text) => validatedEvents(context.repoDir, text),
  persist: async (
    context,
    { events: store, workspace, actor },
    events,
    { sourceCommit, fileHash },
  ) => {
    await store.importAll(workspace, {
      sourceCommit,
      fileHash,
      actor,
      operation: context.auditOperation?.() ?? null,
      events,
    });
    return (fileRemoved) => ({
      imported: events.length,
      alreadyImported: false,
      fileRemoved,
      preview: false,
    });
  },
  format: (state, events) => ({ imported: events?.length ?? 0, ...state }),
});

export const eventExport = defineExportCommand({
  name: "event.export",
  description:
    "Exports active database events back to events.yaml, commits the file, and returns authority to events.yaml.",
  confirmDescription: "Set to true to export database events back to events.yaml.",
  output: Type.Object({ exported: Type.Integer() }, strict),
  kind: "events",
  file: EVENTS_FILE,
  message: "Export business events to events.yaml",
  what: "events",
  build: async (_context, { events: store, workspace }) => {
    const records = await store.list(workspace);
    let text: string | undefined;
    for (const record of records) {
      const { subjectId: _s, revision: _r, updated: _u, ...fileEvent } = eventViewOf(record);
      text = putEvent(text, fileEvent);
    }
    return { text: text ?? "[]\n", result: { exported: records.length } };
  },
});
