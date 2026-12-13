// The app file, apps/<id>/app.yaml (concept/apps.md#app-file). Checks beyond the schema, such as
// spans per row and references between parts, are in check.ts.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { filterTree, FilterOperator, Member } from "../cube/schema.ts";
import { Grain } from "../dates/grain.ts";
import { DateRangeValue } from "../dates/expression.ts";
import { Component } from "./kinds/index.ts";
import { Name } from "./kinds/parts.ts";
import { Color, Icon } from "./look.ts";
import { Workbook } from "./workbook.ts";

// Components (concept/apps.md#components) are in kinds/, a file for each kind.
export { Component, type DataComponent } from "./kinds/index.ts";
export { At, Name } from "./kinds/parts.ts";

export const AppId = Type.String({
  pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The app's folder name under apps/, such as weekly-sales.",
});

/** `$range` names an input. `$range.start` and `$range.end` name a date range's bounds. */
const INPUT_REF = /^\$([a-z][a-z0-9_]*)(?:\.(start|end))?$/;

export function parseRef(value: unknown): { name: string; bound?: "start" | "end" } | undefined {
  const match = typeof value === "string" ? INPUT_REF.exec(value) : null;
  const [, name, bound] = match ?? [];
  if (name === undefined) {
    return undefined;
  }
  return bound === "start" || bound === "end" ? { name, bound } : { name };
}

// Datasets (concept/datasets.md): Cube datasets, and derived datasets over them.

const DatasetMemberFilter = Type.Object(
  {
    member: Member,
    operator: FilterOperator,
    values: Type.Optional(
      Type.Array(Type.Union([Type.String(), Type.Number(), Type.Boolean()]), {
        description: "Values, or inputs such as $channel and $range.start.",
      }),
    ),
  },
  strict,
);
export type DatasetMemberFilter = Static<typeof DatasetMemberFilter>;

export const DatasetFilter = filterTree(DatasetMemberFilter);
export type DatasetFilter = Static<typeof DatasetFilter>;

export const CubeDataset = Type.Object(
  {
    source: Type.Optional(Type.Literal("cube")),
    measures: Type.Optional(Type.Array(Member)),
    dimensions: Type.Optional(Type.Array(Member)),
    segments: Type.Optional(
      Type.Array(Member, {
        uniqueItems: true,
        description:
          "Filters saved in the Cube model by name, such as orders.returning_customers, kept beside filters. Each is of a cube the dataset's measures read or join. Prefer one that fits over repeating its filter.",
      }),
    ),
    timeDimension: Type.Optional(
      Type.Object(
        {
          dimension: Member,
          granularity: Type.Optional(Grain),
          dateRange: Type.Optional(
            Type.String({ pattern: "^\\$[a-z][a-z0-9_]*$", description: "A date_range input." }),
          ),
        },
        strict,
      ),
    ),
    filters: Type.Optional(Type.Array(DatasetFilter)),
    order: Type.Optional(
      Type.Array(Type.Tuple([Member, Type.Union([Type.Literal("asc"), Type.Literal("desc")])])),
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50_000 })),
    compare: Type.Optional(
      Type.Boolean({
        description:
          "Also fetches the period in the date input's compare. A chart or KPI shows the comparison only when its dataset has compare: true.",
      }),
    ),
  },
  strict,
);
export type CubeDataset = Static<typeof CubeDataset>;

/** SQL over the datasets declared above it (concept/datasets.md#derived-datasets). */
export const DerivedDataset = Type.Object(
  {
    source: Type.Literal("derived"),
    sql: Type.String({
      minLength: 1,
      maxLength: 20_000,
      description:
        "One SELECT. Each dataset declared above is a table under its name, with member names as columns with dots as underscores, such as sales_net_revenue. Inputs are read as $channel and $range.start.",
    }),
    compare: Type.Optional(
      Type.Boolean({
        description:
          "Also runs the SQL over the period in the date input's compare, which a chart or KPI that reads it needs to show the comparison. The datasets it reads fetch that period for it and need no change.",
      }),
    ),
  },
  strict,
);
export type DerivedDataset = Static<typeof DerivedDataset>;

export const Dataset = Type.Union([CubeDataset, DerivedDataset]);
export type Dataset = Static<typeof Dataset>;

export function isDerived(dataset: Dataset): dataset is DerivedDataset {
  return dataset.source === "derived";
}

// Inputs (concept/datasets.md#inputs).

const label = Type.Optional(Type.String({ minLength: 1 }));

const selectOptions = Type.Union([
  Type.Array(Type.String(), { minItems: 1 }),
  Type.Object({ dimension: Member }, strict),
]);

export const Input = Type.Union([
  Type.Object(
    { type: Type.Literal("date_range"), label, default: Type.Optional(DateRangeValue) },
    strict,
  ),
  Type.Object(
    {
      type: Type.Literal("select"),
      label,
      options: selectOptions,
      multiple: Type.Optional(Type.Literal(false)),
      default: Type.Optional(Type.String()),
    },
    strict,
  ),
  Type.Object(
    {
      type: Type.Literal("select"),
      label,
      options: selectOptions,
      multiple: Type.Literal(true, { description: "Choose several values for a Cube filter." }),
      default: Type.Optional(Type.Array(Type.String(), { minItems: 1, uniqueItems: true })),
    },
    strict,
  ),
  Type.Object(
    { type: Type.Literal("number"), label, default: Type.Optional(Type.Number()) },
    strict,
  ),
]);
export type Input = Static<typeof Input>;

/** A reference to an input, such as $range.start. Only start and end are bounds an input has. */
interface InputRef {
  readonly name: string;
  readonly bound?: string | undefined;
}

/** The reference as an app writes it: $channel, or $range.start. */
export const writeRef = ({ name, bound }: InputRef): string =>
  bound === undefined ? `$${name}` : `$${name}.${bound}`;

/** What is wrong with a reference to an input, as the end of a sentence about it. */
export function inputRefProblem(
  { name, bound }: InputRef,
  inputs: Readonly<Record<string, Input>>,
): string | undefined {
  const type = Object.hasOwn(inputs, name) ? inputs[name]?.type : undefined;
  if (type === undefined) {
    return "doesn't name an input";
  }
  if (type !== "date_range") {
    return bound === undefined ? undefined : `takes no .${bound}, since ${name} isn't a date range`;
  }
  return bound === "start" || bound === "end"
    ? undefined
    : `needs .start or .end, since ${name} is a date range`;
}

/** A note pinned to a sketch's component, or to its page (concept/apps.md#sketches). */
export const Callout = Type.Object(
  {
    id: Name,
    on: Type.Optional({
      ...Name,
      description: "The component it is pinned to. Left out, it is pinned to the page.",
    }),
    text: Type.String({ minLength: 1, maxLength: 280, description: "What the note says." }),
    by: Type.Optional(
      Type.String({ minLength: 1, description: "Who wrote it: an email, or Dipper." }),
    ),
  },
  strict,
);
export type Callout = Static<typeof Callout>;

// Layout (concept/apps.md#layout): components on a grid, or one that fills the page.

const Layout = Type.Union([
  Type.Array(Component),
  Type.Object({ fill: Component }, { ...strict, description: "One component fills the page." }),
]);

export const Visibility = Type.Enum(["restricted", "workspace"], {
  description:
    "restricted: only the app's groups, its owner, and admins see it. workspace: everyone who can sign in sees it.",
});
export type Visibility = Static<typeof Visibility>;

const Owner = Type.String({
  minLength: 3,
  description: "The email of the person who created the app. They always see it.",
});

const Archived = Type.Object(
  {
    by: Type.String({ minLength: 3, description: "The email of the person who archived it." }),
    at: Type.String({
      pattern: "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z)?$",
      description: "The calendar day or UTC instant when the app was archived.",
    }),
  },
  {
    ...strict,
    description: "Set while the app is archived: hidden from everyone, but not deleted.",
  },
);

/** The settings an app file and a hub file both hold, besides who sees it. */
const Settings = {
  title: Type.String({ minLength: 1 }),
  description: Type.Optional(Type.String()),
  icon: Type.Optional(Icon),
  color: Type.Optional(Color),
  owner: Type.Optional(Owner),
  locked: Type.Optional(
    Type.Boolean({ description: "When true, only the owner and admins edit and publish." }),
  ),
  archived: Type.Optional(Archived),
};

export const App = Type.Object(
  {
    id: AppId,
    ...Settings,
    access: Type.Optional(
      Type.Object(
        {
          visibility: Visibility,
          groups: Type.Optional(
            Type.Array(Type.String({ minLength: 1 }), {
              description: "The groups that see a restricted app.",
            }),
          ),
        },
        {
          ...strict,
          description:
            "Who sees the app. Without it, the app is restricted and names no groups, so only its owner and admins see it.",
        },
      ),
    ),
    sketch: Type.Optional(
      Type.Boolean({
        description:
          "True while the app is a sketch: it shows a page's shape without its data, with placeholders in place of datasets (concept/apps.md#sketches).",
      }),
    ),
    callouts: Type.Optional(
      Type.Array(Callout, {
        maxItems: 40,
        description:
          "Notes pinned to a sketch's components or to its page, shown only while the app is a sketch (concept/apps.md#sketches).",
      }),
    ),
    inputs: Type.Optional(Type.Record(Type.String(), Input)),
    datasets: Type.Optional(Type.Record(Type.String(), Dataset)),
    workbook: Type.Optional(Workbook),
    layout: Layout,
  },
  strict,
);
export type App = Static<typeof App>;

/** What discover says about each app it finds. */
export const FoundApp = Type.Object({
  id: AppId,
  title: Type.String({ description: "The app's name, as people see it." }),
  description: Type.Optional(Type.String({ description: "What the app shows." })),
});
export type FoundApp = Static<typeof FoundApp>;

/**
 * What the person may do with an app, worked out in the command layer so no surface repeats the
 * role rules (concept/edit-lifecycle.md#who-can-edit-and-publish).
 */
export const AppCan = Type.Object(
  {
    edit: Type.Boolean({ description: "Rename it, and edit and publish its draft." }),
    setVisibility: Type.Boolean(),
    setOwner: Type.Boolean({ description: "Admins only." }),
    lock: Type.Boolean({ description: "Lock or unlock it: its owner and admins only." }),
    archive: Type.Boolean(),
    restore: Type.Boolean({ description: "Bring it back from the archive." }),
  },
  strict,
);
export type AppCan = Static<typeof AppCan>;

/**
 * What app.list and app.get tell an editor about an app's shared draft
 * (concept/edit-lifecycle.md#app-drafts). Viewers never see drafts.
 */
export const DraftInfo = Type.Object(
  {
    version: Type.Integer({ description: "The draft's version, which app.edit takes." }),
    changes: Type.Integer({ description: "How many changes the draft holds." }),
    updatedAt: Type.String({ description: "When the draft last changed." }),
    published: Type.Boolean({ description: "False for an app that was never published." }),
  },
  strict,
);
export type DraftInfo = Static<typeof DraftInfo>;

/** What app.list says about each app, and what a change to an app's settings returns. */
export const AppSummary = Type.Object(
  {
    ...FoundApp.properties,
    workbookRevision: Type.Optional(Workbook.properties.revision),
    icon: Type.Optional(Icon),
    color: Type.Optional(Color),
    visibility: Visibility,
    groups: Type.Array(Type.String(), { description: "The groups that see a restricted app." }),
    owner: Type.Optional(Owner),
    locked: Type.Boolean({ description: "Whether only the owner and admins edit and publish." }),
    archived: Type.Optional(Archived),
    components: Type.Array(Type.String(), {
      description:
        "The titles of the app's components that have one, in reading order, so search finds the app by them without opening it.",
    }),
    createdAt: Type.String({
      description:
        "When the app was made, such as 2026-11-18T14:00:00.000Z: its file's first commit, or the file's own time where the client repo has no history. For one never published, when its draft began.",
    }),
    updatedAt: Type.String({
      description:
        "When the app file last changed, such as 2026-11-18T14:00:00.000Z: its last commit, or the file's own time where the client repo has no history.",
    }),
    updatedBy: Type.Optional(
      Type.String({ description: "Who made the last commit. Unset where there is no history." }),
    ),
    can: AppCan,
    draft: Type.Optional(DraftInfo),
  },
  strict,
);
export type AppSummary = Static<typeof AppSummary>;

const Restricted = Type.Array(Type.String(), {
  description:
    'With visibility, one line for each group whose people see "Restricted" in place of some of the app\'s metrics and dimensions unless they hold a scope. Empty when everyone the app is shared with sees all of it.',
});

/** Sharing an app also reports which of its metrics some groups cannot see. */
export const AppSettingsResult = Type.Object(
  { ...AppSummary.properties, restricted: Type.Optional(Restricted) },
  strict,
);

const { archived: _archived, ...liveProperties } = App.properties;

/** An app as app.get returns it: its definition, and what the person may do with it. */
export const LiveApp = Type.Object(
  { ...liveProperties, can: AppCan, draft: Type.Optional(DraftInfo) },
  strict,
);
export type LiveApp = Static<typeof LiveApp>;

/** What app.get returns for an archived app: who archived it and when, with no definition. */
export const ArchivedApp = Type.Object(
  { id: AppId, title: Type.String(), archived: Archived, can: AppCan },
  strict,
);
export type ArchivedApp = Static<typeof ArchivedApp>;

/** What app.get returns. Only an app that isn't archived has a layout. */
export const OpenedApp = Type.Union([LiveApp, ArchivedApp]);
export type OpenedApp = Static<typeof OpenedApp>;
