// Edit ops on an app file (concept/apps.md#layout). Each names what it changes by id, so ops made
// at the same time compose. Each schema can become a command's input, with the app's id added.
import { strict } from "../../strict.ts";
import Type, { type Static } from "typebox";
import { AppDocument, DocumentBlock, MAX_DOCUMENT_BLOCKS } from "../document.ts";
import { At, Callout, Component, Dataset, Input, Name } from "../schema.ts";
import { CodeName, CodePath } from "../kinds/custom.ts";
import { DriverNodeSchema } from "../kinds/driver-tree.ts";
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
const PatchCode = Type.Object(
  {
    path: CodePath,
    find: Type.String({ minLength: 1, description: "The exact text to replace, found once." }),
    replace: Type.String(),
    all: Type.Optional(Type.Boolean({ description: "Replaces every match." })),
  },
  strict,
);
export const ComponentCode = Type.Object(
  {
    op: Type.Literal("component.code"),
    name: CodeName,
    files: Type.Optional(
      Type.Record(CodePath, Type.Union([Type.String(), Type.Null()]), {
        ...strict,
        minProperties: 1,
        description: "Each file's whole text by its path in the folder. Null removes the file.",
      }),
    ),
    patches: Type.Optional(
      Type.Array(PatchCode, {
        minItems: 1,
        maxItems: 100,
        description: "Small changes to files already there, made in order after files.",
      }),
    ),
  },
  about(
    "Writes the code of a custom component, in the app's components/<name>/ folder. Put it before the component.add that names it. Read the guide build-a-custom-component first.",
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
  { op: Type.Literal("dataset.add"), name: Name, dataset: Dataset },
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

const CalloutId = { ...Name, description: "The callout's id." };

const AddCallout = Type.Object(
  { op: Type.Literal("callout.add"), callout: Callout },
  about(
    "Pins a note to a sketch's component, or with no on to its page. It says who wrote it: the person, or Dipper when by is Dipper.",
  ),
);
const UpdateCallout = Type.Object(
  { op: Type.Literal("callout.update"), callout: CalloutId, set: changes("callout.add") },
  about("Changes a callout's fields."),
);
const RemoveCallout = Type.Object(
  { op: Type.Literal("callout.remove"), callout: CalloutId },
  about("Removes a callout."),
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

const BlockPosition = Type.Optional(
  Type.Integer({
    minimum: 0,
    description: "Zero-based index in document.blocks. Appends when omitted.",
  }),
);

const ReplaceDocumentBlocks = Type.Object(
  {
    op: Type.Literal("document.block.replace"),
    expected: Type.Array(Name, { maxItems: MAX_DOCUMENT_BLOCKS }),
    blocks: AppDocument.properties.blocks,
  },
  about("Replaces the document's blocks only if their IDs still match expected in order."),
);

const AddDocumentBlock = Type.Object(
  {
    op: Type.Literal("document.block.add"),
    block: DocumentBlock,
    position: BlockPosition,
  },
  about("Adds a block to a document app at the given index, or appends it."),
);

const UpdateDocumentBlock = Type.Object(
  {
    op: Type.Literal("document.block.update"),
    id: Name,
    set: changes("document.block.add"),
  },
  about(
    "Changes a document block's fields (such as text or aside). Null removes an optional field.",
  ),
);

const MoveDocumentBlock = Type.Object(
  {
    op: Type.Literal("document.block.move"),
    id: Name,
    position: Type.Integer({
      minimum: 0,
      description: "Zero-based destination index in document.blocks.",
    }),
  },
  about("Moves a document block to another index."),
);

const RemoveDocumentBlock = Type.Object(
  {
    op: Type.Literal("document.block.remove"),
    id: Name,
  },
  about("Removes a block from a document app."),
);

export const MAX_APP_EDIT_OPS = 100;

export const AppOp = Type.Union([
  AddComponent,
  UpdateComponent,
  RemoveComponent,
  ComponentCode,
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
  AddCallout,
  UpdateCallout,
  RemoveCallout,
  AddDriverTreeNode,
  UpdateDriverTreeNode,
  RemoveDriverTreeNode,
  MoveDriverTreeNode,
  ReplaceDocumentBlocks,
  AddDocumentBlock,
  UpdateDocumentBlock,
  MoveDocumentBlock,
  RemoveDocumentBlock,
]);
export type AppOp = Static<typeof AppOp>;
