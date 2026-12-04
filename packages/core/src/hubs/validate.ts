// The hub checks in `dipper validate` and in publish: each hub file's own checks, then that its
// apps exist, that each filter replaces an input of its own type, and that a filter's dimension is
// in the Cube model (concept/apps.md#hubs).
import { membersFor, reportEach, type Repo } from "../apps/validate.ts";
import { loadMembers, type Members } from "../cube/client.ts";
import type { FileReport } from "../repo/files.ts";
import { appOf } from "./check.ts";
import { hubFile, listHubIds, readHub } from "./files.ts";
import type { Hub } from "./schema.ts";
import { bindTab, readTabApps } from "./tabs.ts";

/** Checks every hub in the repo. Hubs with their own problems skip the other checks. */
export async function validateHubs(repo: Repo): Promise<FileReport[]> {
  const loaded = membersFor(repo.cube);
  const members = async (): Promise<Members> => loaded(repo.groups);
  return reportEach(await listHubIds(repo.repoDir), hubFile, async (id) => {
    const checked = await readHub(repo.repoDir, id, repo.weekStart);
    return checked?.ok === true ? crossProblems(checked.hub, repo, members) : checked?.problems;
  });
}

/** One hub's checks beyond its own file, for a hub about to publish. */
export async function hubProblems(hub: Hub, repo: Repo): Promise<string[]> {
  return crossProblems(hub, repo, async () => loadMembers(repo.cube, repo.groups));
}

async function crossProblems(
  hub: Hub,
  repo: Repo,
  members: () => Promise<Members>,
): Promise<string[]> {
  return [...(await tabProblems(hub, repo)), ...(await dimensionProblems(hub, members))];
}

/** Each tab's app exists, and the hub's filters fit its inputs. An app's own problems are its file's. */
async function tabProblems(hub: Hub, repo: Pick<Repo, "repoDir" | "weekStart">): Promise<string[]> {
  const apps = await readTabApps(repo, hub);
  return hub.apps.flatMap((entry, i) => {
    const checked = apps[i];
    if (checked === undefined) {
      return [`There is no app ${appOf(entry)}.`];
    }
    return checked.ok ? bindTab(hub, entry, checked.app).problems : [];
  });
}

/** A select filter over a dimension needs the dimension in the model. Asks Cube only then. */
async function dimensionProblems(hub: Hub, members: () => Promise<Members>): Promise<string[]> {
  const dimensions = Object.values(hub.filters ?? {}).flatMap((filter) =>
    filter.type === "select" && !Array.isArray(filter.options) ? [filter.options.dimension] : [],
  );
  if (dimensions.length === 0) {
    return [];
  }
  const model = await members();
  return [...new Set(dimensions)]
    .filter((dimension) => !model.has(dimension))
    .map((dimension) => `${dimension} isn't in the Cube model.`);
}
