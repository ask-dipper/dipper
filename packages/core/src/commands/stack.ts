// stack.get: the Dipper release and, when configured, the Pipelines toolkit version running this
// workspace, for Settings -> Stack (concept/settings.md). Visible to developers, admins, and
// Dipper's support account.
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { NOTHING } from "../strict.ts";
import { byVersion, NIGHTLY, pinnedVersion, readReleases } from "../toolkit/releases.ts";
import { StackInfo, type PipelinesVersion } from "../toolkit/schema.ts";
import { version as dipperVersion } from "../version.ts";

async function readOptionalReleases(path: string) {
  try {
    return await readReleases(path);
  } catch (error) {
    if (error instanceof CommandError && error.code === "not_set_up") {
      return undefined;
    }
    throw error;
  }
}

function summarizePipelines(
  pinned: string,
  changelog: Awaited<ReturnType<typeof readReleases>>,
): PipelinesVersion {
  const { releases, unreleased } = changelog;
  if (pinned === NIGHTLY) {
    const latest = releases.at(-1)?.version;
    return { pinned, ...(latest === undefined ? {} : { latest }), newer: [], unreleased };
  }
  if (!releases.some(({ version }) => version === pinned)) {
    return { pinned };
  }
  const newer = releases.filter(({ version }) => byVersion(version, pinned) > 0);
  return { pinned, latest: newer.at(-1)?.version ?? pinned, newer };
}

async function readPipelines(
  repoDir: string,
  toolkitNotes: string | undefined,
): Promise<PipelinesVersion | undefined> {
  const pinned = await pinnedVersion(repoDir);
  if (pinned === undefined) {
    return undefined;
  }
  if (toolkitNotes === undefined) {
    return { pinned };
  }
  const changelog = await readOptionalReleases(toolkitNotes);
  return changelog === undefined ? { pinned } : summarizePipelines(pinned, changelog);
}

export const stackGet = defineCommand({
  name: "stack.get",
  description:
    "Returns the running Dipper release and, when configured, the pinned Pipelines toolkit version for this workspace, with newer Pipelines releases and their notes.",
  input: NOTHING,
  output: StackInfo,
  effects: "read",
  role: "developer",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async (_input, { repoDir, toolkitNotes }) => {
    const pipelines = await readPipelines(repoDir, toolkitNotes);
    return {
      result: {
        dipper: dipperVersion,
        ...(pipelines === undefined ? {} : { pipelines }),
      },
    };
  },
});
