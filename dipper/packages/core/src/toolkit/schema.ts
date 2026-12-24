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

export const StackInfo = Type.Object({
  dipper: Type.String({
    description: "The Dipper release running this workspace.",
  }),
  connectors: Type.Optional(ConnectorsVersion),
});
export type StackInfo = Static<typeof StackInfo>;
