// Only the uninterrupted lifetime of the published app at this path. A restore uses the same
// list as history and resolves abbreviations to a full commit before reading any historical files.
import { dirname } from "node:path";
import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { currentViewer } from "../access/file.ts";
import { canSee, mustEdit } from "./permissions.ts";
import { git, revParseAtRoot, type FileCommit } from "../repo/git.ts";
import { appFile } from "./files.ts";

/** Git quotes unusual paths in --name-status, so each change occupies one line. */
function parseVersion(record: string) {
  const [header = "", ...lines] = record.split("\n");
  const [commit = "", at = "", by = "", ...message] = header.split("\t");
  const changes = new Map<string, string>();
  for (const line of lines) {
    const [status, path] = line.split("\t");
    if (status !== undefined && path !== undefined) {
      changes.set(path, status);
    }
  }
  return {
    entry: { commit, at: new Date(at).toISOString(), by, message: message.join("\t") },
    changes,
  };
}

function lifetime(name: string, log: string): FileCommit[] {
  const versions: FileCommit[] = [];
  for (const record of log.split("\0").slice(1)) {
    const { entry, changes } = parseVersion(record);
    const manifest = changes.get(appFile(name));
    if (manifest === "D") {
      break;
    }
    versions.push(entry);
    if (manifest === "A" || manifest === "T") {
      break;
    }
  }
  return versions;
}

/** Called under the repo lock after opening the app. One Git walk, including code-only edits.
 * Compare merges to their first parent: a merged branch may have had another app at this path. */
export async function appVersions(context: Context, app: App): Promise<FileCommit[]> {
  const { repoDir } = context;
  // An untracked app cannot inherit commits for leftover files in the same folder.
  const [head] = (await revParseAtRoot(repoDir, ["HEAD", `HEAD:${appFile(app.id)}`])) ?? [];
  if (head === undefined) {
    return [];
  }
  const log = await git(repoDir, [
    "--no-optional-locks",
    "log",
    "--no-color",
    "--no-notes",
    "--no-show-signature",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-renames",
    "--name-status",
    "--format=%x00%H%x09%aI%x09%ae%x09%s",
    head,
    "--",
    dirname(appFile(app.id)),
  ]);
  return lifetime(app.id, log);
}

export async function restoreCommit(
  context: Context,
  app: App,
  requested: string,
): Promise<string> {
  const viewer = await currentViewer(context);
  if (!canSee(app, viewer.person)) {
    throw new CommandError("not_found", `There is no app ${app.id}.`);
  }
  mustEdit(app, viewer.person);
  const versions = await appVersions(viewer, app);
  const matches = versions.filter(({ commit }) => commit.startsWith(requested));
  const [version] = matches;
  if (matches.length !== 1 || version === undefined) {
    throw new CommandError("not_found", `The app ${app.id} has no version at ${requested}.`);
  }
  return version.commit;
}
