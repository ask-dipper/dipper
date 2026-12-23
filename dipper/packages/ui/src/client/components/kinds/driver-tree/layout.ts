// Place leaves from top to bottom and center each parent between its outer children.
import type { ResolvedDriverNode } from "@dipper/core/browser";

const CARD_WIDTH = 256;
const CARD_HEIGHT = 128;
const COLUMN_GAP = 104;
const SIBLING_GAP = 14;
const BRANCH_GAP = 24;
const PADDING = 40;
const TRUNK_OFFSET = 28;
const RIGHT_GUTTER = 28;

interface PositionedNode {
  readonly node: ResolvedDriverNode;
  readonly parent: ResolvedDriverNode | undefined;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PositionedEdge {
  readonly id: string;
  readonly parent: ResolvedDriverNode;
  readonly child: ResolvedDriverNode;
  readonly path: string;
}

export type JunctionOperator = "+" | "-" | "×" | "÷" | "ƒ" | "~";

interface PositionedJunction {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly stemPath: string;
  readonly operator: JunctionOperator;
}

export interface TreeLayout {
  readonly nodes: readonly PositionedNode[];
  readonly edges: readonly PositionedEdge[];
  readonly junctions: readonly PositionedJunction[];
  readonly bounds: { readonly width: number; readonly height: number };
}

const RELATION_OPERATOR: Readonly<
  Record<NonNullable<ResolvedDriverNode["node"]["relation"]>, JunctionOperator>
> = {
  sum: "+",
  signed_sum: "+",
  product: "×",
  quotient: "÷",
  formula: "ƒ",
  directional: "~",
};

function junctionOperator({ node, children }: ResolvedDriverNode): JunctionOperator {
  return node.relation === "signed_sum" && children.some((child) => child.node.sign === "subtract")
    ? "-"
    : RELATION_OPERATOR[node.relation ?? "sum"];
}

interface LayoutCursor {
  nextTop: number;
  right: number;
  readonly nodes: PositionedNode[];
  readonly edges: PositionedEdge[];
  readonly junctions: PositionedJunction[];
}

function connect(
  parent: PositionedNode,
  children: readonly PositionedNode[],
  cursor: LayoutCursor,
): void {
  const fromX = parent.x + parent.width;
  const fromY = parent.y + parent.height / 2;
  const trunkX = fromX + TRUNK_OFFSET;
  cursor.junctions.push({
    id: `junc__${parent.node.id}`,
    x: trunkX,
    y: fromY,
    stemPath: `M ${String(fromX)} ${String(fromY)} L ${String(trunkX)} ${String(fromY)}`,
    operator: junctionOperator(parent.node),
  });
  for (const child of children) {
    const toY = child.y + child.height / 2;
    const ctrlX = (trunkX + child.x) / 2;
    cursor.edges.push({
      id: `edge__${parent.node.id}__${child.node.id}`,
      parent: parent.node,
      child: child.node,
      path: `M ${String(trunkX)} ${String(fromY)} C ${String(ctrlX)} ${String(fromY)}, ${String(ctrlX)} ${String(toY)}, ${String(child.x)} ${String(toY)}`,
    });
  }
}

/** Only leaves take up space. Their parents use the same height and sit in the previous column. */
function placeNode(
  node: ResolvedDriverNode,
  parent: ResolvedDriverNode | undefined,
  x: number,
  cursor: LayoutCursor,
): PositionedNode {
  const children = node.children.map((child, index) => {
    const previous = node.children[index - 1];
    if (previous !== undefined) {
      cursor.nextTop +=
        previous.children.length > 0 || child.children.length > 0 ? BRANCH_GAP : SIBLING_GAP;
    }
    return placeNode(child, node, x + CARD_WIDTH + COLUMN_GAP, cursor);
  });

  const firstY = children[0]?.y ?? cursor.nextTop;
  const lastY = children.at(-1)?.y ?? firstY;
  const placed = {
    node,
    parent,
    x,
    y: (firstY + lastY) / 2,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
  };
  cursor.nodes.push(placed);
  cursor.right = Math.max(cursor.right, x + CARD_WIDTH);
  if (children.length === 0) {
    cursor.nextTop += CARD_HEIGHT;
  } else {
    connect(placed, children, cursor);
  }
  return placed;
}

export function layoutDriverTree(root: ResolvedDriverNode): TreeLayout {
  const cursor: LayoutCursor = { nextTop: PADDING, right: 0, nodes: [], edges: [], junctions: [] };
  placeNode(root, undefined, PADDING, cursor);
  return {
    nodes: cursor.nodes,
    edges: cursor.edges,
    junctions: cursor.junctions,
    bounds: { width: cursor.right + PADDING + RIGHT_GUTTER, height: cursor.nextTop + PADDING },
  };
}
