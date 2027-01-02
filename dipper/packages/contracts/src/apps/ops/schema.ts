// Edit ops on an app file (concept/apps.md#layout). Each names what it changes by id, so ops made
// at the same time compose. Each schema can become a command's input, with the app's id added.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { AppId } from "../id.ts";
import { Instructions } from "../instructions.ts";
import { At, Component, Dataset, Input, Name } from "../schema.ts";
import { AppCodePath } from "../custom.ts";
import { CodeName, CodePath } from "../kinds/custom.ts";
import { DriverNodeSchema } from "../kinds/driver-tree.ts";
import {
  ElementId,
  Slide,
  SlideElement,
  SlideFrozen,
  SlideId,
  SlideLayoutName,
  SlideTheme,
} from "../slides.ts";
import { SIZE_GUIDE } from "../sizes.ts";

/**
 * Where a new component goes and how large it is. Each part can be left out: the place is then
 * the first free one, and the size the usual one for its kind.
 */
const Request = Type.Partial(At, {
  ...strict,
  description: `Leave out x and y to take the first free place after the last component, so components added one after another fill a row and then start the next. Leave out w and h for the kind's usual size. Give x and y only to arrange components side by side on purpose: what is there moves below. ${SIZE_GUIDE}`,
});
export type Request = Static<typeof Request>;

/**
 * Fields to change, the ones the add op takes. Null removes a field. Re-validation checks the
 * result. Each field's description is on the add op, which command.describe gives on request.
 */
const changes = (add: string) =>
  Type.Record(Type.String(), Type.Unknown(), {
    minProperties: 1,
    description: `The fields to change, by name: the same fields ${add} takes, so describe ${add} for each field. Null removes a field. The result is checked whole.`,
  });

/** An op's options: its first sentence is the line command.describe lists it with. */
const about = (description: string) => ({ ...strict, description });

const AddComponent = Type.Object(
  {
    op: Type.Literal("component.add"),
    component: Component,
    at: Type.Optional(Request),
    fill: Type.Optional(
      Type.Boolean({
        description:
          "Set true on an app with an empty layout so this component fills the page without at.",
      }),
    ),
  },
  about(
    "Adds a component to the page, in the first free place unless at says where (or fills the page when fill is true).",
  ),
);
const UpdateComponent = Type.Object(
  { op: Type.Literal("component.update"), id: Name, set: changes("component.add") },
  about(
    "Changes a component's fields. Describe this op with type and field for the setting to put in set.",
  ),
);
const RemoveComponent = Type.Object(
  { op: Type.Literal("component.remove"), id: Name },
  about("Removes a component from the page."),
);
/** Whole files and small changes to them, by the paths this schema allows. */
const codeEdits = <Path extends typeof CodePath>(path: Path, folder: string) => ({
  files: Type.Optional(
    Type.Record(path, Type.Union([Type.String(), Type.Null()]), {
      ...strict,
      minProperties: 1,
      description: `Each file's whole text by its path in ${folder}. Null removes the file.`,
    }),
  ),
  patches: Type.Optional(
    Type.Array(
      Type.Object(
        {
          path,
          find: Type.String({
            minLength: 1,
            description: "The exact text to replace, found once.",
          }),
          replace: Type.String(),
          all: Type.Optional(Type.Boolean({ description: "Replaces every match." })),
        },
        strict,
      ),
      {
        minItems: 1,
        maxItems: 100,
        description: "Small changes to files already there, made in order after files.",
      },
    ),
  ),
});
export const ComponentCode = Type.Object(
  {
    op: Type.Literal("component.code"),
    name: CodeName,
    ...codeEdits(CodePath, "the folder"),
  },
  about(
    "Writes the code of a custom component, in the app's components/<name>/ folder. Put it before the component.add that names it. Read the guide build-a-custom-component first.",
  ),
);
const AppCode = Type.Object(
  { op: Type.Literal("app.code"), ...codeEdits(AppCodePath, "the app's folder") },
  about(
    "Writes the Python functions and the tables that the app's custom components name in their capabilities. Put it before the component.add or component.update that names them.",
  ),
);
const AppInstructions = Type.Object(
  {
    op: Type.Literal("app.instructions"),
    text: Type.Union([Instructions, Type.Null()], {
      description: "The whole text, replacing what the app had. Null removes it.",
    }),
  },
  about(
    "Saves instructions on the app for how it must be changed, such as how many cards it may hold. Dipper follows them once they are published, and everyone who can open the app can read them.",
  ),
);
const MoveComponent = Type.Object(
  { op: Type.Literal("layout.move"), id: Name, x: At.properties.x, y: At.properties.y },
  about("Moves a component to another place on the grid."),
);
const ResizeComponent = Type.Object(
  {
    op: Type.Literal("layout.resize"),
    id: Name,
    w: Type.Optional(At.properties.w),
    h: Type.Optional(At.properties.h),
  },
  about(`Resizes a component. ${SIZE_GUIDE}`),
);

const AddDataset = Type.Object(
  {
    op: Type.Literal("dataset.add"),
    name: Name,
    dataset: Dataset,
    before: Type.Optional({
      ...Name,
      description:
        "A dataset already there to declare it above, since one reads only those above it. Without it, the new one goes last.",
    }),
  },
  about("Adds a dataset, the rows components read."),
);
const UpdateDataset = Type.Object(
  { op: Type.Literal("dataset.update"), name: Name, set: changes("dataset.add") },
  about("Changes a dataset's fields."),
);
const RemoveDataset = Type.Object(
  { op: Type.Literal("dataset.remove"), name: Name },
  about("Removes a dataset."),
);

const AddInput = Type.Object(
  { op: Type.Literal("input.add"), name: Name, input: Input },
  about(
    "Adds an input, a value people pick on the page, such as a date range, that datasets read.",
  ),
);
const UpdateInput = Type.Object(
  { op: Type.Literal("input.update"), name: Name, set: changes("input.add") },
  about("Changes an input's fields."),
);
const RemoveInput = Type.Object(
  { op: Type.Literal("input.remove"), name: Name },
  about("Removes an input."),
);

const DriverTreeComponentId = { ...Name, description: "The driver_tree component's id." };
const DriverNodeId = {
  ...Name,
  description: "A driver tree node's id (or 'root' when the root has no explicit id).",
};
const NodePosition = Type.Optional(
  Type.Integer({
    minimum: 0,
    description: "Zero-based index among the parent's children. Appends when omitted.",
  }),
);

const AddDriverTreeNode = Type.Object(
  {
    op: Type.Literal("driver_tree.node.add"),
    component: DriverTreeComponentId,
    parent: DriverNodeId,
    position: NodePosition,
    node: DriverNodeSchema,
  },
  about(
    "Adds a node (and any children it carries) under a parent node in a driver_tree component.",
  ),
);
const UpdateDriverTreeNode = Type.Object(
  {
    op: Type.Literal("driver_tree.node.update"),
    component: DriverTreeComponentId,
    node: DriverNodeId,
    set: changes("driver_tree.node.add"),
  },
  about(
    "Changes fields on one driver_tree node (label, subtitle, dataset, field, relation, formula, sign, direction, collapsed, sparkline, format). Null removes a field.",
  ),
);
const RemoveDriverTreeNode = Type.Object(
  {
    op: Type.Literal("driver_tree.node.remove"),
    component: DriverTreeComponentId,
    node: DriverNodeId,
  },
  about("Removes a driver_tree node and its subtree."),
);
const MoveDriverTreeNode = Type.Object(
  {
    op: Type.Literal("driver_tree.node.move"),
    component: DriverTreeComponentId,
    node: DriverNodeId,
    parent: Type.Optional(DriverNodeId),
    position: NodePosition,
  },
  about("Moves a driver_tree node to another parent or position among its parent's children."),
);

const AddSlide = Type.Object(
  {
    op: Type.Literal("slide.add"),
    slide: Slide,
    at: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  about("Adds a slide to a slide deck, at the given index or at the end."),
);
const UpdateSlide = Type.Object(
  {
    op: Type.Literal("slide.update"),
    id: SlideId,
    set: changes("slide.add"),
  },
  about("Updates a slide's title, layout, notes, hidden flag, or background."),
);
const RemoveSlide = Type.Object(
  { op: Type.Literal("slide.remove"), id: SlideId },
  about("Removes a slide from a slide deck."),
);
const ReorderSlides = Type.Object(
  {
    op: Type.Literal("slide.reorder"),
    order: Type.Array(SlideId, { minItems: 1 }),
  },
  about("Reorders the slides in a slide deck to match the given list of slide IDs."),
);
const ApplySlideLayout = Type.Object(
  {
    op: Type.Literal("slide.apply_layout"),
    id: SlideId,
    layout: {
      ...SlideId,
      description:
        "A layout's id from app.slides.layouts, or the name of one of Dipper's: title, section, executive_summary, big_number, chart_takeaway, two_column, metric_grid, table_commentary, callout or blank. A name takes the deck's theme's version, then the company's, then Dipper's.",
    },
    from: Type.Optional(
      Type.Enum(["theme", "company", "dipper"], {
        description:
          "Whose layout it is, as app.slides.layouts says, for when two have the same id.",
      }),
    ),
  },
  about(
    "Applies a layout of the deck's theme, the company or Dipper to a slide, replacing its elements with the layout's. They are the slide's own from then on, so a later change to the layout leaves it alone. A chart whose dataset the deck doesn't have becomes an empty card.",
  ),
);
export type ApplySlideLayout = Static<typeof ApplySlideLayout>;
/** As drafts kept it while only Dipper's own layouts had names. */
const ApplyBuiltInLayout = Type.Object(
  { op: Type.Literal("slide.apply_layout"), id: SlideId, layout: SlideLayoutName },
  strict,
);
/** What slide.apply_layout turns into, holding the elements it placed. */
const SetSlideLayout = Type.Object(
  {
    op: Type.Literal("slide.layout.set"),
    id: SlideId,
    layout: Type.Optional(SlideLayoutName),
    background: Slide.properties.background,
    elements: Slide.properties.elements,
  },
  strict,
);
const SetSlideTheme = Type.Object(
  {
    op: Type.Literal("slide.theme.set"),
    theme: SlideTheme,
    themeId: Type.Optional(
      Type.Union([SlideId, Type.Null()], {
        description:
          "The company theme this look is, by its id in app.slides.brand.get, so the deck lists that theme's layouts. Left out, the deck keeps the one it records. Null records none.",
      }),
    ),
  },
  about(
    "Sets the deck's look: colors, fonts, logo, footer and slide numbers. To apply a company theme, pass its theme and its id as themeId. Slides keep their elements and the styles set on them.",
  ),
);
const AddSlideElement = Type.Object(
  {
    op: Type.Literal("slide.element.add"),
    slide: SlideId,
    element: SlideElement,
  },
  about(
    "Adds an element to a slide: text, a shape, an image, or a component, which is a chart, table or KPI over one of the deck's datasets.",
  ),
);
const UpdateSlideElement = Type.Object(
  {
    op: Type.Literal("slide.element.update"),
    slide: SlideId,
    id: ElementId,
    set: changes("slide.element.add"),
  },
  about("Updates fields or canvas coordinates (at) on one element in a slide."),
);
const RemoveSlideElement = Type.Object(
  {
    op: Type.Literal("slide.element.remove"),
    slide: SlideId,
    id: ElementId,
  },
  about("Removes an element from a slide."),
);
const KeepFrozenSlides = Type.Object(
  {
    op: Type.Literal("slide.frozen.set"),
    frozen: SlideFrozen,
  },
  about("Shows a slide deck's numbers from a snapshot Dipper kept. slide.freeze makes this op."),
);
const UnfreezeSlides = Type.Object(
  { op: Type.Literal("slide.unfreeze") },
  about("Unfreezes a slide deck so its charts, numbers, and metric tokens read live data again."),
);

export const MAX_APP_EDIT_OPS = 100;

/** The ops a person sends and a draft keeps alike. */
const PlainOp = Type.Union([
  AddComponent,
  UpdateComponent,
  RemoveComponent,
  ComponentCode,
  AppCode,
  AppInstructions,
  MoveComponent,
  ResizeComponent,
  AddDataset,
  UpdateDataset,
  RemoveDataset,
  AddInput,
  UpdateInput,
  Type.Object(
    {
      op: Type.Literal("input.configure"),
      name: Name,
      set: Type.Optional(changes("input.add")),
      connections: Type.Array(
        Type.Object(
          { card: Name, source: Name, field: Type.Union([Type.String(), Type.Null()]) },
          strict,
        ),
      ),
    },
    about(
      "Saves filter settings and card mappings together. Use app.filters for source and field ids. Null disconnects a source.",
    ),
  ),
  RemoveInput,
  AddDriverTreeNode,
  UpdateDriverTreeNode,
  RemoveDriverTreeNode,
  MoveDriverTreeNode,
  AddSlide,
  UpdateSlide,
  RemoveSlide,
  ReorderSlides,
  SetSlideTheme,
  AddSlideElement,
  UpdateSlideElement,
  RemoveSlideElement,
  UnfreezeSlides,
]);

/** What a draft keeps: the ops as sent, and what slide.freeze and slide.apply_layout turned into. */
export const AppOp = Type.Union([
  ...PlainOp.anyOf,
  KeepFrozenSlides,
  SetSlideLayout,
  ApplyBuiltInLayout,
]);
export type AppOp = Static<typeof AppOp>;
/** An op both app.edit and a draft take as it is, which is every one a page sends but a freeze. */
export type PlainOp = Static<typeof PlainOp>;

const CopyComponent = Type.Object(
  {
    op: Type.Literal("component.copy"),
    from: { ...AppId, description: "The app to copy from. The person must be able to see it." },
    component: { ...Name, description: "The component's id in that app." },
    id: Type.Optional({
      ...Name,
      description:
        "The copy's id. Left out, the component keeps its id, with a number added when it is taken.",
    }),
    at: Type.Optional(Request),
  },
  about(
    "Copies a chart, table, map or KPI from another published app, with the datasets, inputs and segments it reads. Names already taken here get a number, and an identical dataset or input is reused. The copy is independent: later changes to either app leave the other alone. It goes where at says, or in the first free place at its own size.",
  ),
);
export type CopyComponent = Static<typeof CopyComponent>;

const FreezeSlides = Type.Object(
  {
    op: Type.Literal("slide.freeze"),
    label: Type.Optional(
      Type.String({ maxLength: 120, description: "What to call the edition, such as Q3 board." }),
    ),
    inputs: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "The deck's input values to read with, such as its dates. Defaults otherwise.",
      }),
    ),
  },
  about(
    "Freezes a slide deck's numbers. Dipper reads every dataset as the person sending this and keeps the rows in its database, so the deck shows the same numbers until slide.unfreeze. Each viewer still sees only what their access allows.",
  ),
);
export type FreezeSlides = Static<typeof FreezeSlides>;

/**
 * What app.edit takes: every op a person sends, and three Dipper works out into ops a draft keeps
 * before it saves: a copy, a freeze and a layout. A draft never holds one as it was sent.
 */
export const AppEditOp = Type.Union([
  ...PlainOp.anyOf,
  ApplySlideLayout,
  CopyComponent,
  FreezeSlides,
]);
export type AppEditOp = Static<typeof AppEditOp>;
