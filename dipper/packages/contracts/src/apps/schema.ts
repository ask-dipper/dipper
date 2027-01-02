// The app file, apps/<id>/app.yaml (concept/apps.md#app-file). Checks beyond the schema, such as
// spans per row and references between parts, are in check.ts.
import { strict } from "../strict.ts";
import Type, { type Static } from "typebox";
import { Member } from "../cube/schema.ts";
import { CubeDataset } from "./dataset.ts";
import { DateRangeValue } from "../dates/expression.ts";
import { Component } from "./kinds/index.ts";
import { Name, Title } from "./kinds/parts.ts";
import { Color, Icon } from "./look.ts";
import { AppId } from "./id.ts";
import { Instructions } from "./instructions.ts";
import { Workbook, OutputInfo } from "./workbook.ts";
import { CustomApp } from "./custom.ts";
import { Slides } from "./slides.ts";

// Components (concept/apps.md#components) are in kinds/, a file for each kind.
export { Component, type DataComponent } from "./kinds/index.ts";
export { At, ComponentId, Name } from "./kinds/parts.ts";

export { AppId } from "./id.ts";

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

export { CubeDataset, DatasetFilter, type DatasetMemberFilter } from "./dataset.ts";

/** On any step of a notebook but a metrics one, whose columns the Cube model describes. */
const Shared = Type.Optional(
  Type.Array(Type.String({ minLength: 1 }), {
    uniqueItems: true,
    maxItems: 200,
    description:
      "Only in a notebook: the names of the columns people see once it is published. Any other column shows them [hidden]. Leave out personal data, such as names, emails and addresses.",
  }),
);

/** What a card's Custom calculation label opens to (concept/datasets.md#function-datasets). */
export const How = Type.String({
  minLength: 1,
  maxLength: 200,
  description:
    "How the numbers are worked out, in one plain sentence for someone who doesn't write code, such as: Divides the prints sold by the prints made, and calls a set slow when it is over 5 years old and under 10% sold. Say the math and any cutoffs, not the function's or the columns' names.",
});

/** SQL over the datasets declared above it (concept/datasets.md#derived-datasets). */
export const SqlDataset = Type.Object(
  {
    source: Type.Literal("derived"),
    sources: Type.Optional(
      Type.Record(Type.String(), Name, {
        description: "SQL table aliases redirected to earlier datasets when card filters differ.",
      }),
    ),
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
    how: Type.Optional(How),
    shared: Shared,
  },
  {
    ...strict,
    description: "DuckDB SQL SELECT over earlier datasets in the same app.",
  },
);
export type SqlDataset = Static<typeof SqlDataset>;

const PART = "[a-z][a-z0-9_]{0,63}";

/** A Python function's rows, given the datasets declared above it (concept/datasets.md#function-datasets). */
export const FunctionDataset = Type.Object(
  {
    source: Type.Literal("function"),
    function: Type.String({
      pattern: `^(?:builtins\\.${PART}\\.${PART}|workspace\\.${PART})$`,
      description:
        "A function everyone here shares: builtins.stats.trend for one Dipper ships, or workspace.forecast. It can't be one that reads for itself with dipper.query, dipper.http, dipper.mcp or dipper.call.",
    }),
    tables: Type.Record(Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" }), Name, {
      minProperties: 1,
      description:
        "The dataset each table argument gets, by argument name, such as { data: weekly }. Each is declared above. The function gets every row, without unfinished periods. Its columns are the dataset's: orders.net_revenue, and orders.ordered_at.week for a week.",
    }),
    params: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description:
          "Its other arguments, by name. A whole value may be an input: $horizon, $range.start or $range.end. An input without a value is left out, so the function's own default holds.",
      }),
    ),
    table: Type.Optional(
      Type.String({
        minLength: 1,
        description: "Which table to show, by name, when the function returns several.",
      }),
    ),
    includeIncomplete: Type.Optional(
      Type.Boolean({
        description:
          "Keep unfinished periods, and allow gaps between them. By default unfinished ones are left out, and a series with a missing period is refused.",
      }),
    ),
    compare: Type.Optional(
      Type.Boolean({
        description:
          "Also runs the function over the period in the date input's compare. The datasets it reads fetch that period for it and need no change.",
      }),
    ),
    how: Type.Optional(How),
    shared: Shared,
  },
  {
    ...strict,
    description:
      "A saved Python function's rows given earlier datasets in the same app. They aren't governed, so set how. Needs the code sandbox, publishes once the function is published, and an app has at most 8.",
  },
);
export type FunctionDataset = Static<typeof FunctionDataset>;

/** Python written in a notebook's step, over the steps above it (concept/notebooks.md#steps). */
export const PythonDataset = Type.Object(
  {
    source: Type.Literal("python"),
    tables: FunctionDataset.properties.tables,
    code: Type.String({
      minLength: 1,
      maxLength: 20_000,
      description:
        "Python with one function, run, which takes each table as a pandas DataFrame argument and returns a DataFrame, as a saved function does. Only in a notebook.",
    }),
    how: Type.Optional(How),
    shared: Shared,
  },
  strict,
);
export type PythonDataset = Static<typeof PythonDataset>;

/** A SELECT over the warehouse's own tables, in a notebook (concept/notebooks.md#steps). */
export const WarehouseDataset = Type.Object(
  {
    source: Type.Literal("warehouse"),
    sql: Type.String({
      minLength: 1,
      maxLength: 20_000,
      description:
        "One SELECT in the warehouse's own SQL, as warehouse.query takes it, with each table named in full. Up to 10,000 rows. Only in a notebook.",
    }),
    how: Type.Optional(How),
    shared: Shared,
  },
  strict,
);
export type WarehouseDataset = Static<typeof WarehouseDataset>;

/** What a value reads as to people who may not see it. */
export const HIDDEN = "[hidden]";

/** What a step's code reads as to people who may only see what a notebook returned. */
export const HIDDEN_CODE = "-- Only people who can query the warehouse see this step's code.";

/** A dataset Cube doesn't answer: SQL or Python over the datasets declared above it, or a notebook's own SELECT, which reads none of them. */
export type DerivedDataset = SqlDataset | FunctionDataset | PythonDataset | WarehouseDataset;

export const Dataset = Type.Union([
  CubeDataset,
  SqlDataset,
  FunctionDataset,
  PythonDataset,
  WarehouseDataset,
]);
export type Dataset = Static<typeof Dataset>;

export function isDerived(dataset: Dataset): dataset is DerivedDataset {
  return dataset.source !== undefined && dataset.source !== "cube";
}

/** Whether Python works the dataset out: a saved function's, or a notebook step's own. */
export function isPython(dataset: Dataset): dataset is FunctionDataset | PythonDataset {
  return dataset.source === "function" || dataset.source === "python";
}

// Inputs (concept/datasets.md#inputs).

const label = Type.Optional(Type.String({ minLength: 1 }));

const selectOptions = Type.Union([
  Type.Array(Type.String(), { minItems: 1 }),
  Type.Object({ dimension: Member }, strict),
]);

export const FilterChoice = Type.Object(
  {
    op: Type.Enum([
      "equals",
      "notEquals",
      "contains",
      "notContains",
      "startsWith",
      "endsWith",
      "set",
      "notSet",
      "gt",
      "gte",
      "lt",
      "lte",
      "between",
    ]),
    args: Type.Array(Type.Union([Type.String(), Type.Number()]), { uniqueItems: true }),
  },
  strict,
);
export type FilterChoice = Static<typeof FilterChoice>;
const settings = {
  label,
  required: Type.Optional(Type.Boolean()),
  locked: Type.Optional(Type.Boolean()),
  rule: Type.Optional(FilterChoice),
};
export const Input = Type.Union([
  Type.Object(
    { type: Type.Literal("date_range"), ...settings, default: Type.Optional(DateRangeValue) },
    strict,
  ),
  Type.Object(
    {
      type: Type.Literal("select"),
      ...settings,
      options: selectOptions,
      multiple: Type.Optional(Type.Literal(false)),
      default: Type.Optional(Type.String()),
    },
    strict,
  ),
  Type.Object(
    {
      type: Type.Literal("select"),
      ...settings,
      options: selectOptions,
      segments: Type.Optional(
        Type.Literal(true, {
          description:
            "Offer named segments from one cube as static options. Connect with dataset.segmentInputs. All selected segments must match.",
        }),
      ),
      multiple: Type.Literal(true, { description: "Choose several values for a Cube filter." }),
      default: Type.Optional(Type.Array(Type.String(), { minItems: 1, uniqueItems: true })),
    },
    strict,
  ),
  Type.Object(
    { type: Type.Literal("number"), ...settings, default: Type.Optional(Type.Number()) },
    {
      ...strict,
      description:
        "Numeric parameter referenced as $name in filters, derived SQL, or a function's params.",
    },
  ),
]);
export type Input = Static<typeof Input>;

/** Segment choices are always an explicit allowlist, never values read from a dimension. */
export function segmentOptions(input: Input | undefined): string[] | undefined {
  if (input?.type !== "select" || input.multiple !== true || input.segments !== true) {
    return undefined;
  }
  return Array.isArray(input.options) ? input.options : [];
}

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

/** The folder it is listed in on the Apps page (concept/apps.md#folders). A folder is only this name. */
const Folder = Type.String({
  ...Title,
  description:
    "The folder it is listed in on the Apps page. A folder is only this name: apps with the same one are listed together, and it decides nothing about who sees them.",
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

/** One person an app is shared with by name, and what they may do there (concept/access.md#sharing-with-one-person). */
export const SharedPerson = Type.Object(
  {
    email: Type.String({ minLength: 3, maxLength: 254 }),
    can: Type.Enum(["view", "comment", "edit"], {
      description:
        "What they may do: view it; comment too, where the app takes comments; or edit and publish it too, whatever their role.",
    }),
  },
  strict,
);
export type SharedPerson = Static<typeof SharedPerson>;

export const SharedPeople = Type.Array(SharedPerson, {
  maxItems: 200,
  description:
    "People the app is shared with by name, beside its groups, its owner, and admins. Their own groups and scopes still decide what data they see.",
});

export const App = Type.Object(
  {
    id: AppId,
    ...Settings,
    folder: Type.Optional(Folder),
    instructions: Type.Optional(Instructions),
    access: Type.Optional(
      Type.Object(
        {
          visibility: Visibility,
          groups: Type.Optional(
            Type.Array(Type.String({ minLength: 1 }), {
              description: "The groups that see a restricted app.",
            }),
          ),
          people: Type.Optional(SharedPeople),
        },
        {
          ...strict,
          description:
            "Who sees the app. Without it, the app is restricted and names no groups, so only its owner and admins see it.",
        },
      ),
    ),
    inputs: Type.Optional(Type.Record(Type.String(), Input)),
    datasets: Type.Optional(Type.Record(Type.String(), Dataset)),
    workbook: Type.Optional(Workbook),
    custom: Type.Optional(CustomApp),
    slides: Type.Optional(Slides),
    analysis: Type.Optional(
      Type.Literal(true, {
        description:
          "Makes the app a notebook: its datasets are steps that run when someone runs them, and only it may read the warehouse's own tables or hold Python.",
      }),
    ),
    layout: Layout,
  },
  strict,
);
export type App = Static<typeof App>;

/** The kinds of app. Each holds its own part of the file, and a dashboard none. */
export const AppKind = Type.Enum(["dashboard", "slides", "notebook", "spreadsheet", "custom"]);
export type AppKind = Static<typeof AppKind>;

/** Which kind an app is, from the part its file holds. */
export function kindOf({
  workbook,
  custom,
  slides,
  analysis,
}: Partial<Pick<App, "workbook" | "custom" | "slides" | "analysis">>): AppKind {
  if (workbook !== undefined) {
    return "spreadsheet";
  }
  if (custom !== undefined) {
    return "custom";
  }
  if (slides !== undefined) {
    return "slides";
  }
  return analysis === true ? "notebook" : "dashboard";
}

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
    edit: Type.Boolean({ description: "Edit and publish its draft." }),
    comment: Type.Boolean({ description: "Comment on it, where the app takes comments." }),
    settings: Type.Boolean({ description: "Rename it, describe it, and move it to a folder." }),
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
    kind: AppKind,
    workbookRevision: Type.Optional(Workbook.properties.revision),
    icon: Type.Optional(Icon),
    color: Type.Optional(Color),
    folder: Type.Optional(Folder),
    visibility: Visibility,
    groups: Type.Array(Type.String(), { description: "The groups that see a restricted app." }),
    people: Type.Optional(SharedPeople),
    owner: Type.Optional(Owner),
    locked: Type.Boolean({ description: "Whether only the owner and admins edit and publish." }),
    archived: Type.Optional(Archived),
    components: Type.Array(Type.String(), {
      description:
        "The titles of the app's components that have one, in reading order, so search finds the app by them without opening it.",
    }),
    datasets: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "The names of the app's datasets that dataset.run takes, in alphabetical order.",
      }),
    ),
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
  {
    ...liveProperties,
    can: AppCan,
    draft: Type.Optional(DraftInfo),
    outputs: Type.Optional(Type.Array(OutputInfo)),
  },
  strict,
);
export type LiveApp = Static<typeof LiveApp>;

/** The saved deck as an open page shows it, and the revision that says whether it has changed. */
export const SeenDeck = Type.Object({ revision: Type.String(), app: LiveApp }, strict);
export type SeenDeck = Static<typeof SeenDeck>;

/** What app.get returns for an archived app: who archived it and when, with no definition. */
export const ArchivedApp = Type.Object(
  { id: AppId, title: Type.String(), archived: Archived, can: AppCan },
  strict,
);
export type ArchivedApp = Static<typeof ArchivedApp>;

/** What app.get returns. Only an app that isn't archived has a layout. */
export const OpenedApp = Type.Union([LiveApp, ArchivedApp]);
export type OpenedApp = Static<typeof OpenedApp>;
