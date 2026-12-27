// event.import and event.export: single-authority migration between events.yaml and Postgres
// (concept/business-context.md#events).
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { checkedAccess, listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { currentViewer } from "../access/subjects.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, ifMissing, required } from "../errors.ts";
import { putEvent } from "../events/edit.ts";
import { checkEvents, EVENTS_FILE, eventProblems, unknownGroups } from "../events/file.ts";
import { eventViewOf } from "../events/store.ts";
import { commitFiles, git, headCommit, isGitRoot } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { strict } from "../strict.ts";
import { signedIn } from "../surface.ts";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

async function adminActor(context: Context) {
  if (!signedIn(context.surface)) {
    throw new CommandError(
      "forbidden",
      "Importing or exporting events requires the CLI or a signed-in web session.",
    );
  }
  const store = required(
    context.events,
    "Database events require the sign-in database. Run stack.migrate first.",
  );
  const { person, principalId } = await currentViewer(context);
  const { workspaceId } = checkedAccess(await readAccessFile(context.repoDir)).file;
  return {
    store,
    workspace: required(workspaceId, "Run subject.initialize before migrating events."),
    actor: {
      person: required(principalId, "Run subject.initialize before migrating events."),
      email: person.email.toLowerCase(),
    },
  };
}

async function readEventsText(repoDir: string): Promise<string | undefined> {
  return readFile(join(repoDir, EVENTS_FILE), "utf8").catch(ifMissing(undefined));
}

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

async function isClean(repoDir: string): Promise<boolean> {
  return (await git(repoDir, ["status", "--porcelain"])).trim() === "";
}

async function removeEventsFile(context: Context): Promise<boolean> {
  const path = join(context.repoDir, EVENTS_FILE);
  const existed = (await readEventsText(context.repoDir)) !== undefined;
  if (!existed) {
    return false;
  }
  await rm(path);
  if (await isGitRoot(context.repoDir)) {
    await commitFiles(context.repoDir, [EVENTS_FILE], {
      message: "Move business events to database",
      author: context.person.email,
    });
  }
  return true;
}

async function finishImported(
  context: Context,
  existingHash: string,
  text: string | undefined,
  fileHash: string,
  confirm: boolean,
) {
  if (text !== undefined && existingHash !== fileHash) {
    throw new CommandError(
      "conflict",
      "events.yaml changed after events were imported into the database. Resolve the difference before removing it.",
    );
  }
  const fileRemoved = confirm && text !== undefined ? await removeEventsFile(context) : false;
  return { result: { imported: 0, alreadyImported: true, fileRemoved, preview: !confirm } };
}

export const eventImport = defineCommand({
  name: "event.import",
  description:
    "Imports events.yaml into the database as the single authority, then removes events.yaml. Omit confirm to preview; pass confirm: true to import.",
  input: Type.Object(
    {
      confirm: Type.Optional(
        Type.Boolean({
          description: "Set to true to import into the database and remove events.yaml.",
        }),
      ),
    },
    strict,
  ),
  output: Type.Object(
    {
      imported: Type.Integer(),
      alreadyImported: Type.Boolean(),
      fileRemoved: Type.Boolean(),
      preview: Type.Boolean(),
    },
    strict,
  ),
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: false,
  agent: false,
  webSession: true,
  run: async ({ confirm = false }, context) => {
    const { store, workspace, actor } = await adminActor(context);
    return withWriteLock(context.repoDir, async () => {
      const existing = await store.authority(workspace, "events");
      const text = await readEventsText(context.repoDir);
      const fileHash = sha256(text ?? "");
      if (existing !== undefined) {
        return finishImported(context, existing.fileHash, text, fileHash, confirm);
      }
      const events = await validatedEvents(context.repoDir, text);
      if (!confirm) {
        return {
          result: {
            imported: events.length,
            alreadyImported: false,
            fileRemoved: false,
            preview: true,
          },
        };
      }
      const inGit = await isGitRoot(context.repoDir);
      if (inGit && !(await isClean(context.repoDir))) {
        throw new CommandError(
          "conflict",
          "Commit or stash uncommitted changes in the workspace repo before importing events.",
        );
      }
      const sourceCommit = inGit ? ((await headCommit(context.repoDir)) ?? null) : null;
      await store.importAll(workspace, {
        sourceCommit,
        fileHash,
        actor,
        operation: context.auditOperation?.() ?? null,
        events,
      });
      const fileRemoved = await removeEventsFile(context);
      return {
        result: { imported: events.length, alreadyImported: false, fileRemoved, preview: false },
      };
    });
  },
});

export const eventExport = defineCommand({
  name: "event.export",
  description:
    "Exports active database events back to events.yaml, commits the file, and returns authority to events.yaml.",
  input: Type.Object(
    {
      confirm: Type.Literal(true, {
        description: "Set to true to export database events back to events.yaml.",
      }),
    },
    strict,
  ),
  output: Type.Object({ exported: Type.Integer() }, strict),
  effects: "write",
  role: "viewer",
  admin: true,
  mcp: false,
  agent: false,
  webSession: true,
  run: async (_input, context) => {
    const { store, workspace } = await adminActor(context);
    return withWriteLock(context.repoDir, async () => {
      const records = await store.list(workspace);
      let text: string | undefined;
      for (const record of records) {
        const { subjectId: _s, revision: _r, updated: _u, ...fileEvent } = eventViewOf(record);
        text = putEvent(text, fileEvent);
      }
      await writeFile(join(context.repoDir, EVENTS_FILE), text ?? "[]\n", "utf8");
      if (await isGitRoot(context.repoDir)) {
        await commitFiles(context.repoDir, [EVENTS_FILE], {
          message: "Export business events to events.yaml",
          author: context.person.email,
        });
      }
      await store.clearAuthority(workspace, "events");
      return { result: { exported: records.length } };
    });
  },
});
