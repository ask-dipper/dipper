// What draft.preview returns for a dbt model, snapshot, or seed (concept/data-stack.md#changing-dbt-models),
// as schemas with no Node modules, so the app can parse a preview too.
import Type, { type Static } from "typebox";
import { Version } from "../drafts/schemas.ts";
import { ModelColumn } from "../marts/results.ts";
import { DbtCheck } from "../loads/dbt-checks.ts";

const Readers = Type.Object(
  {
    models: Type.Array(Type.String(), { description: "Models whose SQL reads it with ref()." }),
    cubes: Type.Array(Type.String(), { description: "Cubes whose table it is." }),
  },
  { description: "What reads it now." },
);

/** The latest check, with whether it built the draft's version now. */
const LatestCheck = Type.Object({
  ...DbtCheck.properties,
  current: Type.Boolean({ description: "True when the check built the draft's version now." }),
});

/** What every dbt preview shows: each file before and after, what reads it, and its check. */
export const Previewed = Type.Object({
  version: Version,
  files: Type.Array(
    Type.Object({
      file: Type.String({ description: "The file's path in the client repo." }),
      before: Type.Optional(Type.String({ description: "Its text now. Unset for a new file." })),
      text: Type.String({ description: "Its text as publishing would write it." }),
    }),
  ),
  readers: Readers,
  check: Type.Optional(LatestCheck),
});

/** The open drafts a model's draft goes with, in the order they are written. */
export const WithBelow = Type.Array(
  Type.Object({
    model: Type.String(),
    kind: Type.Optional(Type.Enum(["dbt", "dbt.seed", "dbt.snapshot"])),
    version: Version,
  }),
  {
    description:
      "The open drafts of the models, seeds, and snapshots it reads with ref(), and theirs in turn, which are checked, previewed, and published with it: the lowest first.",
  },
);

/** What draft.preview returns for a dbt model. */
export const DbtModelPreview = Type.Object({
  model: Type.String(),
  changes: Type.Boolean({ description: "True when the project has the model already." }),
  with: WithBelow,
  ...Previewed.properties,
  unflagged: Type.Array(Type.String(), {
    description:
      "Columns the project flags as personal data that the draft says aren't, as model.column for a draft below it. Name them to the person before publishing.",
  }),
  columns: Type.Optional(
    Type.Array(ModelColumn, {
      description: "The model's columns as the draft defines them.",
    }),
  ),
});
export type DbtModelPreview = Static<typeof DbtModelPreview>;
