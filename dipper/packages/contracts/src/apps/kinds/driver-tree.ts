// A driver tree (concept/apps.md#driver-trees): a KPI metric decomposed recursively through
// arithmetic or directional drivers (sum, signed_sum, product, quotient, formula, directional). Each node
// reads a scalar field from a dataset, with optional collapsed branches loaded on demand.
import Type, { type Static, type TSchema } from "typebox";
import { strict } from "../../strict.ts";
import type { NumberFormat } from "../format.ts";
import { common, Field, format, LONGEST_TITLE, Name, type KindFacts } from "./parts.ts";

const TYPE = "driver_tree";

export const MAX_TREE_NODES = 80;
export const MAX_TREE_DEPTH = 6;

const LONGEST_FORMULA = 400;

const Relation = Type.Enum(["sum", "signed_sum", "product", "quotient", "formula", "directional"], {
  description:
    "How children combine into this parent node: sum (default), signed_sum (add/subtract), product (A × B), quotient (A / B), formula (the arithmetic in this node's formula, over its children's ids), or directional (related drivers with no arithmetic to the parent, which show their own change and no contribution amount). Prefer an exact relation whenever the children combine to the parent by arithmetic.",
});
export type DriverRelation = Static<typeof Relation>;

const Direction = Type.Enum(["up_is_good", "down_is_good", "neutral"], {
  description:
    "Whether an increase in this metric or contribution is favorable (up_is_good, default), unfavorable (down_is_good), or neutral.",
});
export type DriverDirection = Static<typeof Direction>;

const Sign = Type.Enum(["add", "subtract"], {
  description: "Whether a child adds or subtracts under a signed_sum parent.",
});
type DriverSign = Static<typeof Sign>;

const ImpactUnits = Type.Enum(["root", "parent"], {
  description:
    "Unit for the contribution amount on each card: root (impact in root units, default when the root is currency) or parent (impact in each parent's own units).",
});
export type DriverImpactUnits = Static<typeof ImpactUnits>;

export interface DriverNode {
  readonly id?: string | undefined;
  readonly label?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly dataset: string;
  readonly field: string;
  readonly format?: NumberFormat | undefined;
  readonly direction?: DriverDirection | undefined;
  readonly relation?: DriverRelation | undefined;
  readonly formula?: string | undefined;
  readonly sign?: DriverSign | undefined;
  readonly collapsed?: boolean | undefined;
  readonly sparkline?: boolean | undefined;
  readonly children?: readonly DriverNode[] | undefined;
}

const LEAF_PROPERTIES = {
  id: Type.Optional({ ...Name, description: "Unique node identifier within this tree." }),
  label: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: LONGEST_TITLE,
      description: "Display label on the node card. Falls back to the field title.",
    }),
  ),
  subtitle: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: LONGEST_TITLE,
      description: "Quiet scope caption, such as a filter cut (Channel = paid).",
    }),
  ),
  dataset: Name,
  field: Field,
  format,
  direction: Type.Optional(Direction),
  relation: Type.Optional(Relation),
  formula: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: LONGEST_FORMULA,
      description:
        "Under relation formula, how this node is computed from its children: their ids with numbers, + - * / and parentheses, such as gross_per_unit * (1 - discount_rate - refund_rate). Every child needs an id and appears in it.",
    }),
  ),
  sign: Type.Optional(Sign),
  collapsed: Type.Optional(
    Type.Boolean({
      description:
        "True to start this branch collapsed and defer reading its children until expanded.",
    }),
  ),
  sparkline: Type.Optional(
    Type.Boolean({
      description: "True to lazily fetch a trend sparkline when hovering this node card.",
    }),
  ),
};

const LeafNode = Type.Object(LEAF_PROPERTIES, strict);

const branchNode = <Child extends TSchema>(child: Child) =>
  Type.Object(
    {
      ...LEAF_PROPERTIES,
      children: Type.Optional(Type.Array(child, { minItems: 1 })),
    },
    strict,
  );

// Finite 6-level nesting (root + 5 child levels) avoids recursive TypeBox schemas that tools reject.
const Level5 = branchNode(LeafNode);
const Level4 = branchNode(Level5);
const Level3 = branchNode(Level4);
const Level2 = branchNode(Level3);
const RootNode = branchNode(Level2);
export const DriverNodeSchema = RootNode;

const schema = Type.Object(
  {
    ...common,
    type: Type.Literal(TYPE),
    root: RootNode,
    format,
    impactUnits: Type.Optional(ImpactUnits),
  },
  {
    ...strict,
    description:
      "Use one total per period per node. Keep the dateRange and compare, without dimensions or granularity. KPI decomposed into driver nodes whose contributions add up to their parent (sum, signed_sum, product, quotient, formula), or related directional ones that show no amount (up to 6 levels).",
  },
);
export type DriverTreeComponent = Static<typeof schema>;

const types: Readonly<Record<DriverTreeComponent["type"], KindFacts>> = {
  driver_tree: { smallest: { w: 6, h: 16 }, usual: { w: 12, h: 24 } },
};

export const driverTree = {
  schema,
  types,
  is: (component: { readonly type: string }): component is DriverTreeComponent =>
    component.type === TYPE,
};

export interface WalkedDriverNode {
  readonly id: string;
  readonly node: DriverNode;
  readonly depth: number;
  readonly parentId?: string | undefined;
  readonly parentRelation?: DriverRelation | undefined;
  readonly path: readonly number[];
}

export function driverNodeId(node: DriverNode, path: readonly number[]): string {
  return node.id ?? (path.length === 0 ? "root" : `node_${path.join("_")}`);
}

type WalkCursor = Omit<WalkedDriverNode, "id">;

function collectWalked(cursor: WalkCursor, out: WalkedDriverNode[]): void {
  const { node, depth, path } = cursor;
  const id = driverNodeId(node, path);
  out.push({ id, ...cursor });
  for (const [index, child] of (node.children ?? []).entries()) {
    collectWalked(
      {
        node: child,
        depth: depth + 1,
        path: [...path, index],
        parentId: id,
        parentRelation: node.relation ?? "sum",
      },
      out,
    );
  }
}

export function walkDriverNodes(root: DriverNode): WalkedDriverNode[] {
  const out: WalkedDriverNode[] = [];
  collectWalked({ node: root, depth: 0, path: [] }, out);
  return out;
}

/** The nodes with children that `include` keeps. */
function expandableIds(
  root: DriverNode,
  include: (node: DriverNode) => boolean,
): ReadonlySet<string> {
  return new Set(
    walkDriverNodes(root)
      .filter(({ node }) => (node.children?.length ?? 0) > 0 && include(node))
      .map(({ id }) => id),
  );
}

export const defaultDriverExpandedIds = (root: DriverNode): ReadonlySet<string> =>
  expandableIds(root, (node) => node.collapsed !== true);

export const allDriverExpandableIds = (root: DriverNode): ReadonlySet<string> =>
  expandableIds(root, () => true);

function collectDatasets(
  node: DriverNode,
  path: readonly number[],
  expandedIds: ReadonlySet<string> | undefined,
  seen: Set<string>,
): void {
  seen.add(node.dataset);
  if (expandedIds !== undefined && !expandedIds.has(driverNodeId(node, path))) {
    return;
  }
  for (const [index, child] of (node.children ?? []).entries()) {
    collectDatasets(child, [...path, index], expandedIds, seen);
  }
}

export function driverTreeDatasets(
  component: DriverTreeComponent,
  expandedIds?: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  collectDatasets(component.root, [], expandedIds, seen);
  return [...seen];
}

export interface DriverTreeDepth {
  readonly depth: number;
  readonly maxDepth: number;
  readonly levelsRemaining: number;
}

export function driverTreeDepth(component: DriverTreeComponent): DriverTreeDepth {
  const walked = walkDriverNodes(component.root);
  const depth = walked.reduce((max, item) => Math.max(max, item.depth + 1), 1);
  return {
    depth,
    maxDepth: MAX_TREE_DEPTH,
    levelsRemaining: Math.max(0, MAX_TREE_DEPTH - depth),
  };
}
