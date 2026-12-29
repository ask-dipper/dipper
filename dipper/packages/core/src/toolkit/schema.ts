// Schemas for toolkit.get and stack.get, kept Node-free so browser code can import them.
import Type, { type Static } from "typebox";

export const ToolkitRelease = Type.Object({
  version: Type.String(),
  breaking: Type.Boolean({
    description: "Whether a note starts with Breaking:, a change to act on before upgrading.",
  }),
  needsSteps: Type.Boolean({
    description:
      "Whether any note asks for more than moving the pin and restarting: a breaking change, a named upgrade step, or a note that names none.",
  }),
  notes: Type.String({
    description: "The release's notes as Dipper Connectors wrote them, each with its upgrade step.",
  }),
});
export type ToolkitRelease = Static<typeof ToolkitRelease>;

export const ConnectorsVersion = Type.Object({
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
    Type.Array(ToolkitRelease, {
      description: "Each release after the pinned one. Empty when on the newest, or on nightly.",
    }),
  ),
  unreleased: Type.Optional(
    Type.String({
      description:
        "For a nightly pin, the changes it has beyond the latest release, each with its upgrade step.",
    }),
  ),
});
export type ConnectorsVersion = Static<typeof ConnectorsVersion>;

export const ReleaseSource = Type.Union([Type.Literal("github"), Type.Literal("local")], {
  description: "Where newer release notes came from: GitHub Releases or local changelog files.",
});
export type ReleaseSource = Static<typeof ReleaseSource>;

export const DipperVersion = Type.Object({
  running: Type.String({
    description: "The Dipper release running this workspace (e.g. 0.14.0 or nightly-abc123def456).",
  }),
  pinned: Type.Optional(
    Type.String({
      description:
        "The version pinned in the client repo's dipper.env, when present. Differs from running when a restart is pending.",
    }),
  ),
  latest: Type.Optional(
    Type.String({
      description:
        "The newest released Dipper version. Omitted, with newer, when no release notes are available.",
    }),
  ),
  newer: Type.Optional(
    Type.Array(ToolkitRelease, {
      description:
        "Each release after the running one, oldest first. Empty when up to date or on nightly.",
    }),
  ),
  unreleased: Type.Optional(
    Type.String({
      description: "For a nightly build, the unreleased changes beyond the latest stable release.",
    }),
  ),
});
export type DipperVersion = Static<typeof DipperVersion>;

export const StackInfo = Type.Object({
  dipper: DipperVersion,
  connectors: Type.Optional(ConnectorsVersion),
  source: Type.Optional(ReleaseSource),
  checkedAt: Type.Optional(
    Type.String({
      description: "ISO timestamp when release info was last fetched from GitHub.",
    }),
  ),
});
export type StackInfo = Static<typeof StackInfo>;
