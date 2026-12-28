// Restorable hub files from the client repo's history (concept/apps.md#hubs).
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { fileAt, fileLog, type FileCommit } from "../repo/git.ts";
import { checkHubText, hubFile, readHub, seen } from "./files.ts";
import { readTabsFor, type TabAccess } from "./tabs.ts";
import type { Hub } from "./schema.ts";

interface HubVersion {
  readonly hub: Hub;
  readonly text: string;
  readonly tabs: TabAccess;
}

function missing(id: string): CommandError {
  return new CommandError("not_found", `There is no hub ${id}.`);
}

async function versionAt(
  context: Context,
  id: string,
  commit: string,
): Promise<HubVersion | undefined> {
  const text = await fileAt(context.repoDir, commit, hubFile(id));
  if (text === undefined) {
    return undefined;
  }
  const checked = checkHubText(text, id, context.weekStart);
  if (!checked.ok) {
    return undefined;
  }
  const { hub } = checked;
  const tabs = await readTabsFor(context)(hub.apps);
  return tabs.unseen.length === 0 && tabs.open.size > 0 ? { hub, text, tabs } : undefined;
}

/** Lists the hub versions whose apps the caller can restore, even after the hub was removed. */
export async function hubVersions(context: Context, id: string): Promise<FileCommit[]> {
  const live = await readHub(context.repoDir, id, context.weekStart);
  if (live !== undefined && (!live.ok || !(await seen(context, live.hub)))) {
    throw missing(id);
  }
  const versions: FileCommit[] = [];
  for (const each of await fileLog(context.repoDir, hubFile(id))) {
    if ((await versionAt(context, id, each.commit)) !== undefined) {
      versions.push(each);
    }
  }
  if (live === undefined && versions.length === 0) {
    throw missing(id);
  }
  return versions;
}

/** Reads an eligible version from this hub's history on the client's current branch. */
export async function restorableHub(
  context: Context,
  id: string,
  commit: string,
): Promise<HubVersion> {
  const history = await fileLog(context.repoDir, hubFile(id));
  const known = history.find((each) => each.commit === commit);
  const version = known === undefined ? undefined : await versionAt(context, id, known.commit);
  if (version === undefined) {
    throw new CommandError("not_found", `The hub ${id} has no restorable version at that commit.`);
  }
  return version;
}
