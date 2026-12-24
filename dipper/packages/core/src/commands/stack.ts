// stack.get: the Dipper release and, when configured, the Pipelines toolkit version running this
// workspace, for Settings -> Stack (concept/settings.md). Visible to developers, admins, and
// Dipper's support account.
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { newerThan, pinnedVersion, readReleases } from "../toolkit/releases.ts";
import { StackInfo, type PipelinesVersion } from "../toolkit/schema.ts";
import { version as dipperVersion } from "../version.ts";

async function readPipelines(
  repoDir: string,
  toolkitNotes: string | undefined,
): Promise<PipelinesVersion | undefined> {
  const pinned = await pinnedVersion(repoDir);
  if (pinned === undefined) {
    return undefined;
  }
  const changelog = toolkitNotes === undefined ? undefined : await readReleases(toolkitNotes);
  return (changelog && newerThan(pinned, changelog)) ?? { pinned };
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
