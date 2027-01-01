// stack.get: the Dipper release and, when configured, the Dipper Connectors version running this
// workspace, with update status and newer release notes, for Settings -> Stack (concept/settings.md).
// Checks cached GitHub Releases first and falls back to local CHANGELOG.md files when offline.
import { fileURLToPath } from "node:url";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { fetchGithubReleases, type FetchedReleases } from "../github/releases.ts";
import { strict } from "../strict.ts";
import {
  connectorsNewerThan,
  dipperNewerThan,
  newerThan,
  pinnedDipperVersion,
  pinnedVersion,
  readReleases,
} from "../toolkit/releases.ts";
import {
  StackInfo,
  type ConnectorsVersion,
  type DipperVersion,
  type ReleaseSource,
} from "../toolkit/schema.ts";
import { version as dipperVersion } from "../version.ts";

// Only the server has a checkout. The downloadable CLI bundles the version alone.
const changelogPath = fileURLToPath(new URL("../../../../CHANGELOG.md", import.meta.url));

const StackGetInput = Type.Object(
  {
    refresh: Type.Optional(
      Type.Boolean({
        description: "Bypass the cache and re-check GitHub Releases now.",
      }),
    ),
  },
  strict,
);

async function resolveDipper(
  repoDir: string,
  fetched: FetchedReleases | undefined,
  localNotesPath: string,
): Promise<{ readonly dipper: DipperVersion; readonly usedLocal: boolean }> {
  const pinned = await pinnedDipperVersion(repoDir);
  if (fetched !== undefined) {
    const fromGithub = dipperNewerThan(dipperVersion, pinned, fetched.dipper, true);
    if (fromGithub !== undefined) {
      return { dipper: fromGithub, usedLocal: false };
    }
  }
  const local = await readReleases(localNotesPath);
  const fromLocal = local ? dipperNewerThan(dipperVersion, pinned, local) : undefined;
  const fallback: DipperVersion =
    pinned === undefined ? { running: dipperVersion } : { running: dipperVersion, pinned };
  return { dipper: fromLocal ?? fallback, usedLocal: fromLocal !== undefined };
}

async function resolveConnectors(
  repoDir: string,
  fetched: FetchedReleases | undefined,
  toolkitNotes: string | undefined,
): Promise<{ readonly connectors: ConnectorsVersion | undefined; readonly usedLocal: boolean }> {
  const pinned = await pinnedVersion(repoDir);
  if (pinned === undefined) {
    return { connectors: undefined, usedLocal: false };
  }
  if (fetched !== undefined) {
    return { connectors: connectorsNewerThan(pinned, fetched.connectors), usedLocal: false };
  }
  const local = toolkitNotes === undefined ? undefined : await readReleases(toolkitNotes);
  const fromLocal = local ? newerThan(pinned, local) : undefined;
  return { connectors: fromLocal ?? { pinned }, usedLocal: fromLocal !== undefined };
}

export const stackGet = defineCommand({
  name: "stack.get",
  description:
    "Returns the running Dipper release and, when configured, the pinned version of Dipper Connectors, with update status and release notes for newer versions from GitHub Releases (falling back to local notes when offline). Use it when someone asks what version of Dipper, Dipper Connectors or the toolkit they are on, or what a newer one changes or needs first. A note that starts with Breaking: needs action before the upgrade, and a release whose needsSteps is false needs only the new version and a restart. Dipper can't upgrade itself or the toolkit, so say that whoever hosts the workspace does.",
  input: StackGetInput,
  output: StackInfo,
  effects: "read",
  role: "developer",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async (input, { repoDir, toolkitNotes, dipperNotes, fetchReleases, signal }) => {
    const fetcher = fetchReleases ?? fetchGithubReleases;
    const fetched = await fetcher(input.refresh === true, signal);
    const { dipper, usedLocal: dipperLocal } = await resolveDipper(
      repoDir,
      fetched,
      dipperNotes ?? changelogPath,
    );
    const { connectors, usedLocal: connectorsLocal } = await resolveConnectors(
      repoDir,
      fetched,
      toolkitNotes,
    );
    const source: ReleaseSource | undefined =
      fetched !== undefined ? "github" : dipperLocal || connectorsLocal ? "local" : undefined;
    return {
      result: {
        dipper,
        ...(connectors === undefined ? {} : { connectors }),
        ...(source === undefined ? {} : { source }),
        ...(fetched === undefined ? {} : { checkedAt: fetched.checkedAt }),
      },
    };
  },
});
