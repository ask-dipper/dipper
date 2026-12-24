// toolkit.get: the Dipper Connectors version the client pins, and the release notes of each newer
// one (concept/connectors.md#the-standard-library). For a nightly pin, the newest release and the
// changes nightly has beyond it. It reads toolkit.env in the client repo and Dipper Connectors'
// CHANGELOG.md, and changes nothing.
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { NOTHING } from "../strict.ts";
import { newerThan, pinnedVersion, readReleases } from "../toolkit/releases.ts";
import { ConnectorsVersion } from "../toolkit/schema.ts";

export const toolkitGet = defineCommand({
  name: "toolkit.get",
  description:
    "Returns the Dipper Connectors version this workspace runs, and the release notes of every newer version, oldest first. Use it when someone asks what version of Dipper Connectors or the toolkit they are on, whether an upgrade is available, what a newer version changes, or what an upgrade needs first. A workspace may pin nightly, which follows Dipper Connectors' newest checked changes rather than a release; then it returns the newest release and the unreleased notes nightly carries beyond it. Each note says its upgrade step or that there is none, and a breaking release has a note that starts with Breaking:. A release whose needsSteps is false needs only the new pin and a restart. It changes nothing: Dipper can't upgrade the toolkit yet, so say that whoever hosts the workspace changes the version in toolkit.env and restarts it.",
  input: NOTHING,
  output: ConnectorsVersion,
  effects: "read",
  role: "developer",
  mcp: "developer",
  run: async (_input, { repoDir, toolkitNotes }) => {
    const pinned = await pinnedVersion(repoDir);
    if (pinned === undefined) {
      throw new CommandError(
        "not_set_up",
        "This workspace pins no toolkit version: its repo has no toolkit.env with TOOLKIT_VERSION.",
      );
    }
    if (toolkitNotes === undefined) {
      return { result: { pinned } };
    }
    const changelog = await readReleases(toolkitNotes);
    if (changelog === undefined) {
      throw new CommandError(
        "not_set_up",
        "The toolkit's release notes aren't where DIPPER_CONNECTORS_CHANGELOG says they are.",
      );
    }
    const result = newerThan(pinned, changelog);
    if (result === undefined) {
      throw new CommandError(
        "not_set_up",
        `The toolkit's release notes have no version ${pinned}, the one this workspace pins, so they may be out of date.`,
      );
    }
    return { result };
  },
});
