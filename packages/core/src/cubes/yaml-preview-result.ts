// What cube.yaml.draft, draft.preview, and draft.publish of a cube YAML draft return, as schemas
// with no Node modules so the UI and chat can render previews too.
import Type, { type Static } from "typebox";
import { QueryResult } from "../cube/schema.ts";
import { numbersOf } from "../metrics/preview-result.ts";

export const CubeYamlMemberDiff = Type.Object({
  added: Type.Array(Type.String()),
  changed: Type.Array(Type.String()),
  removed: Type.Array(Type.String()),
  reordered: Type.Boolean(),
});
export type CubeYamlMemberDiff = Static<typeof CubeYamlMemberDiff>;

export const CubeYamlAudienceMember = Type.Object({
  name: Type.String(),
  title: Type.String(),
  before: Type.Array(Type.String()),
  after: Type.Array(Type.String()),
});
export type CubeYamlAudienceMember = Static<typeof CubeYamlAudienceMember>;

export const CubeYamlAudienceChange = Type.Object({
  changed: Type.Boolean(),
  groups: Type.Array(Type.String()),
  gains: Type.Array(Type.String()),
  loses: Type.Array(Type.String()),
  members: Type.Array(CubeYamlAudienceMember),
});
export type CubeYamlAudienceChange = Static<typeof CubeYamlAudienceChange>;

export const CubeYamlSummary = Type.Object({
  measures: CubeYamlMemberDiff,
  dimensions: CubeYamlMemberDiff,
  segments: CubeYamlMemberDiff,
  joins: CubeYamlMemberDiff,
  cubeFields: Type.Array(Type.String()),
  unflaggedPii: Type.Array(Type.String()),
});
export type CubeYamlSummary = Static<typeof CubeYamlSummary>;

export const CubeYamlPlanned = {
  name: Type.String({ description: "The cube's name in queries, such as orders." }),
  title: Type.String({ description: "The name people see." }),
  file: Type.String({ description: "The file in the client repo that holds it." }),
  changes: Type.Boolean({
    description: "True when changing an existing cube; false when adding a new cube.",
  }),
  drifted: Type.Boolean({
    description: "True when the published cube file changed since this draft was started.",
  }),
  definition: Type.String({ description: "The cube's YAML file as publishing will write it." }),
  summary: CubeYamlSummary,
  audience: CubeYamlAudienceChange,
  uses: Type.Array(Type.String(), {
    description: "What uses the changed members or the cube when a group loses access.",
  }),
  retires: Type.Array(Type.Object({ id: Type.String(), title: Type.String() }), {
    description: "Terms replaced by members in this draft, removed in the same commit.",
  }),
  warnings: Type.Array(Type.String()),
  key: Type.Optional(
    Type.Object({
      column: Type.String(),
      tested: Type.Boolean(),
    }),
  ),
};

export const CubeYamlPreviewResult = Type.Object({
  kind: Type.Literal("cube.yaml"),
  ...CubeYamlPlanned,
  before: Type.Optional(
    Type.String({ description: "The published file before this change, when editing one." }),
  ),
  keyCount: Type.Optional(Type.Object({ rows: Type.Number(), keys: Type.Number() })),
  metrics: Type.Array(
    Type.Object({
      name: Type.String(),
      title: Type.String(),
      visibleTo: Type.Array(Type.String()),
    }),
  ),
  hidden: Type.Optional(
    Type.String({
      description:
        "Why there are no numbers: the caller's groups see none of the previewed metrics.",
    }),
  ),
  ...numbersOf({
    total:
      "One row: each added or calculation-changed metric the person sees, over the last 30 completed days or all time. Null when none or hidden.",
    byMonth:
      "One row per month: each added or calculation-changed metric over the last 12 completed months. Null when none, hidden, or undated.",
  }),
  beforeNumbers: Type.Optional(
    Type.Object({
      total: Type.Union([QueryResult, Type.Null()]),
      byMonth: Type.Union([QueryResult, Type.Null()]),
    }),
  ),
  version: Type.Integer({ description: "The version of the draft this preview is for." }),
});
export type CubeYamlPreviewResult = Static<typeof CubeYamlPreviewResult>;
