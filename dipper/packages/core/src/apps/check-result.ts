// The app.check result as seen in the browser and by the agent.
import Type, { type Static } from "typebox";
import {
  Ungoverned,
  Change,
  ComponentId,
  DatasetResult,
  Name,
  SlideCheckIssue,
  COMPONENT_TYPES,
  THEME_COLORS,
} from "@dipper/contracts";
import { Member } from "../cube/schema.ts";
import { InputValues } from "./inputs.ts";
import { CubeDraftsRead } from "./drafts/schema.ts";

export const Expected = Type.Object(
  {
    component: ComponentId,
    node: Type.Optional({
      ...Name,
      description: "A visible driver node id. Omit for the root or a KPI.",
    }),
    current: Type.Number(),
    comparison: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);
export type Expected = Static<typeof Expected>;

const dates = DatasetResult.properties.current.properties.dates;
const Actual = Type.Object({
  node: Type.Optional(Name),
  dataset: Name,
  field: Type.String(),
  current: Type.Number(),
  dates,
  comparison: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  compare: Type.Optional(Type.String()),
  comparisonDates: Type.Optional(dates),
});
export type Actual = Static<typeof Actual>;

const Verification = Type.Object({
  timezone: Type.String(),
  inputs: Type.Optional(InputValues),
  problem: Type.Optional(
    Type.String({ description: "Why the filter values couldn't be resolved." }),
  ),
  checks: Type.Array(
    Type.Object({
      expected: Expected,
      actual: Type.Optional(Actual),
      status: Type.Enum(["match", "mismatch", "unverified"], {
        description:
          "Unrounded numbers only. Check that the periods, filters and comparison also agree before reporting a match.",
      }),
      problem: Type.Optional(Type.String()),
    }),
  ),
});

export type Verification = Static<typeof Verification>;

/** A driver tree's node to split by a dimension, as Split by does on the page. */
export const TreeSplit = Type.Object(
  {
    component: { ...Name, description: "The driver tree's id." },
    node: Type.String({
      minLength: 1,
      maxLength: 500,
      description:
        "The id of a node it shows. A slice an earlier split made can be split too, by the id detail gives it.",
    }),
    dimension: {
      ...Member,
      description: "A dimension dataset.dimensions lists for the node's dataset.",
    },
  },
  { additionalProperties: false },
);
export type TreeSplit = Static<typeof TreeSplit>;

const Verdict = Type.Enum(["good", "bad", "neutral"]);
const Share = (description: string) => Type.Optional(Type.Number({ description }));

const TreeNode = Type.Object(
  {
    id: Type.String(),
    label: Type.String(),
    parent: Type.Optional(Type.String({ description: "Its parent's id. The root has none." })),
    value: Type.Union([Type.Number(), Type.Null()]),
    previous: Type.Optional(Type.Number()),
    change: Type.Optional(Type.Number({ description: "Its own change." })),
    percentChange: Type.Optional(Type.Number({ description: "As a fraction, such as 0.12." })),
    contribution: Share(
      "What it added to or took from its parent's change, in the parent's units.",
    ),
    shareOfChange: Share(
      "Its contribution's size over that of all its siblings' together, as a fraction.",
    ),
    rootContribution: Share(
      "What it added to or took from the root's change, in the root's units.",
    ),
    shareOfParent: Share("Its value over its parent's, for a sum, as a fraction."),
    verdict: { ...Verdict, description: "Whether its own change is good, by its direction." },
    effect: Type.Optional({
      ...Verdict,
      description: "Whether what it contributed is good for the root, or for its parent.",
    }),
    main: Type.Optional(
      Type.Literal(true, { description: "It is on the path of the largest drivers." }),
    ),
    leftOver: Type.Optional(
      Type.Literal(true, {
        description: "What its siblings leave of the parent, which the page works out itself.",
      }),
    ),
  },
  { additionalProperties: false },
);

const DrawnTree = Type.Object(
  {
    nodes: Type.Array(TreeNode, { description: "Every open node, unrounded, parents first." }),
    waterfall: Type.Optional(
      Type.Array(
        Type.Object(
          {
            label: Type.String(),
            value: Type.Number(),
            start: Type.Number(),
            end: Type.Number(),
            kind: Type.Enum(["driver", "rest", "unattributed", "total"], {
              description:
                "driver: one node. rest: the smallest drivers together. unattributed: what the drivers leave unexplained. total: the root's net change.",
            }),
            node: Type.Optional(Type.String({ description: "The driver's node id." })),
          },
          { additionalProperties: false },
        ),
        {
          description:
            "The waterfall's bars over the open nodes, largest increase first and the net change last, each from start to end as a running total. Left out with no comparison or fewer than two drivers.",
        },
      ),
    ),
    collapsed: Type.Optional(
      Type.Array(Type.String(), {
        description: "The nodes whose branches are closed. Set expand to open them.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type DrawnTree = Static<typeof DrawnTree>;

const Drawn = Type.Object(
  {
    id: ComponentId,
    type: Type.Enum(COMPONENT_TYPES),
    state: Type.Enum(["drawn", "empty", "failed"], {
      description:
        "drawn: it shows data. empty: its dataset has no rows, so it says there is no data, or it is a note with no text. failed: it shows an error instead, and problem says why.",
    }),
    warnings: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "Presentation and layout issues to review before sharing, such as a raw label, charts stacked where two would pair, or a heading with no card under it. They do not stop the component drawing.",
      }),
    ),
    problem: Type.Optional(Type.String({ description: "Why it failed, and what would fix it." })),
    ungoverned: Type.Optional(Ungoverned),
    note: Type.Optional(
      Type.String({
        description:
          "A status note the chart draws under the plot when it falls back from what was asked, such as drawing unstacked bars or falling back from 100% stacked, why a scatter plot has no trendline or logarithmic axis, or which line, axis end or highlight has no value in the data it reads. For a driver tree, which nodes' children don't add up to them or show no contribution amounts, and the relation that would fix it.",
      }),
    ),
    rows: Type.Optional(Type.Integer({ description: "How many rows its dataset returned." })),
    shows: Type.Optional(
      Type.Array(Type.Array(Type.String()), {
        description:
          "The labels of the columns it shows, then its first rows written as the page writes them, such as $1,204.00 for a currency column, or $1,204 where the component's format sets no decimals.",
      }),
    ),
    totals: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "A table's totals row as the page writes it, a cell for each column in shows, empty where the row has none.",
      }),
    ),
    change: Type.Optional({
      ...Change,
      description: "A KPI's change against its comparison, as its pill shows it.",
    }),
    lines: Type.Optional(
      Type.Array(
        Type.Object(
          {
            axis: Type.Optional(
              Type.Enum(["x", "y"], { description: "The scatter plot's axis it is a level of." }),
            ),
            text: Type.String({ description: "What the line says, such as Target $50,000." }),
            value: Type.Number(),
            hint: Type.Optional(
              Type.String({ description: "What the line is, in full, such as Average of Web." }),
            ),
          },
          { additionalProperties: false },
        ),
        {
          description:
            "With detail, the level of each reference line it draws. An average or a median is left out when rows are missing past the row limit.",
        },
      ),
    ),
    sections: Type.Optional(
      Type.Array(
        Type.Object(
          { label: Type.String(), points: Type.Optional(Type.Integer()) },
          { additionalProperties: false },
        ),
        {
          description:
            "With detail, each section a scatter plot names, and how many points it holds. The count is left out when rows are missing past the row limit.",
        },
      ),
    ),
    layers: Type.Optional(
      Type.Array(
        Type.Object(
          {
            label: Type.String(),
            source: Type.Enum(["governed", "not_governed"], {
              description: "not_governed when a Python function worked it out.",
            }),
            points: Type.Optional(
              Type.Integer({ description: "How many of the chart's x its line or band has." }),
            ),
            markers: Type.Optional(Type.Integer({ description: "How many rows it marks." })),
          },
          { additionalProperties: false },
        ),
        { description: "Each layer the chart draws. note says why one is left out." },
      ),
    ),
    trend: Type.Optional(
      Type.Object(
        {
          name: Type.String({ description: "Such as Linear trend." }),
          points: Type.Array(Type.Object({ x: Type.Number(), y: Type.Number() }), {
            description: "Up to 9 of the places the line passes, from one end to the other.",
          }),
        },
        {
          additionalProperties: false,
          description: "With detail, a scatter plot's trendline. note says why it has none.",
        },
      ),
    ),
    highlighted: Type.Optional(
      Type.Integer({
        description: "With detail, how many of a table's rows its highlights color.",
      }),
    ),
    highlights: Type.Optional(
      Type.Array(
        Type.Object(
          {
            row: Type.Integer({ description: "The row's place in the dataset, from 1." }),
            label: Type.Optional(Type.String({ description: "The row's first cell, as written." })),
            color: Type.Optional(
              Type.Enum(THEME_COLORS, { description: "The color of the whole row." }),
            ),
            cells: Type.Optional(
              Type.Record(Type.String(), Type.Enum(THEME_COLORS), {
                description: "The color of each cell of its own, by field.",
              }),
            ),
          },
          { additionalProperties: false },
        ),
        { description: "The first 50 of those rows, and the colors their rules give them." },
      ),
    ),
    tree: Type.Optional({
      ...DrawnTree,
      description: "With detail, a driver tree's nodes with their part in the change.",
    }),
    treeDepth: Type.Optional(
      Type.Object(
        {
          depth: Type.Integer({
            description: "Current depth of this driver tree (1 = root only).",
          }),
          maxDepth: Type.Integer({ description: "Maximum allowed depth for a driver tree." }),
          levelsRemaining: Type.Integer({
            description: "How many more levels can be added under the deepest node.",
          }),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type Drawn = Static<typeof Drawn>;

export const AppCheck = Type.Object(
  {
    components: Type.Array(Drawn),
    slides: Type.Optional(
      Type.Array(SlideCheckIssue, {
        description:
          "On a slide deck, what is wrong with its slides: text that overflows or is hard to read, elements that overlap or leave the slide, and numbers or pictures that aren't there. Empty when nothing is.",
      }),
    ),
    cubeDrafts: Type.Optional(CubeDraftsRead),
    inputs: Type.Optional({
      ...InputValues,
      description: "With hub, the values the hub gives the app's inputs.",
    }),
    verification: Type.Optional(Verification),
  },
  { additionalProperties: false },
);
export type AppCheck = Static<typeof AppCheck>;
