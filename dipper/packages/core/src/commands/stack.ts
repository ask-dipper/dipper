// stack.get: the Dipper release and, when configured, the Dipper Connectors version running this
// workspace, for Settings -> Stack (concept/settings.md). Visible to developers, admins, and
// Dipper's support account.
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { newerThan, pinnedVersion, readReleases } from "../toolkit/releases.ts";
import { StackInfo, type ConnectorsVersion } from "../toolkit/schema.ts";
import { version as dipperVersion } from "../version.ts";

async function readConnectors(
  repoDir: string,
  toolkitNotes: string | undefined,
): Promise<ConnectorsVersion | undefined> {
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
    "Returns the running Dipper release and, when configured, the pinned version of Dipper Connectors with release notes for newer versions.",
  input: NOTHING,
  output: StackInfo,
  effects: "read",
  role: "developer",
  orAdmin: true,
  orSupport: true,
  mcp: "developer",
  run: async (_input, { repoDir, toolkitNotes }) => {
    const connectors = await readConnectors(repoDir, toolkitNotes);
    return {
      result: {
        dipper: dipperVersion,
        ...(connectors === undefined ? {} : { connectors }),
      },
    };
  },
});
