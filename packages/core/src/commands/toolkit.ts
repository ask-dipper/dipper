// toolkit.get: the Pipelines toolkit version the client pins, and the release notes of each newer
// one (concept/connectors.md#the-standard-library). For a nightly pin, the newest release and the
// changes nightly has beyond it. It reads toolkit.env in the client repo and Pipelines'
// CHANGELOG.md, and changes nothing.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { NOTHING } from "../strict.ts";
import { byVersion, NIGHTLY, pinnedVersion, readReleases } from "../toolkit/releases.ts";

const Release = Type.Object({
  version: Type.String(),
  breaking: Type.Boolean({
    description: "Whether a note starts with Breaking:, a change to act on before upgrading.",
  }),
  notes: Type.String({
    description: "The release's notes as Pipelines wrote them, each with its upgrade step.",
  }),
});

export const toolkitGet = defineCommand({
  name: "toolkit.get",
  description:
    "Returns the Pipelines toolkit version this workspace runs, and the release notes of every newer version, oldest first. Use it when someone asks what version of Pipelines or the toolkit they are on, whether an upgrade is available, what a newer version changes, or what an upgrade needs first. A workspace may pin nightly, which follows Pipelines' newest checked changes rather than a release; then it returns the newest release and the unreleased notes nightly carries beyond it. Each note says its upgrade step or that there is none, and a breaking release has a note that starts with Breaking:. It changes nothing: Dipper can't upgrade the toolkit yet, so say that whoever hosts the workspace changes the version in toolkit.env and restarts it.",
  input: NOTHING,
  output: Type.Object({
    pinned: Type.String({
      description: "The version the client repo's toolkit.env pins, or nightly.",
    }),
    latest: Type.Optional(
      Type.String({
        description:
          "The newest released version. Left out, with newer, where this stack has no release notes.",
      }),
    ),
    newer: Type.Optional(
      Type.Array(Release, {
        description: "Each release after the pinned one. Empty when on the newest, or on nightly.",
      }),
    ),
    unreleased: Type.Optional(
      Type.String({
        description:
          "For a nightly pin, the changes it has beyond the latest release, each with its upgrade step.",
      }),
    ),
  }),
  effects: "read",
  role: "developer",
  mcp: false,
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
    const { releases, unreleased } = await readReleases(toolkitNotes);
    if (pinned === NIGHTLY) {
      const latest = releases.at(-1)?.version;
      return {
        result: { pinned, ...(latest === undefined ? {} : { latest }), newer: [], unreleased },
      };
    }
    if (!releases.some(({ version }) => version === pinned)) {
      throw new CommandError(
        "not_set_up",
        `The toolkit's release notes have no version ${pinned}, the one this workspace pins, so they may be out of date.`,
      );
    }
    const newer = releases.filter(({ version }) => byVersion(version, pinned) > 0);
    return { result: { pinned, latest: newer.at(-1)?.version ?? pinned, newer } };
  },
});
