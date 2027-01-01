// What app.check says about a drawn driver tree whose numbers don't add up, and what would fix
// it (concept/apps.md#driver-trees), so the agent reaches for an exact relation.
import type { ResolvedDriverNode } from "./driver-tree-math.ts";
import { combined } from "./driver-tree-relations.ts";

/** How close children must come to the parent, in both periods, to say a relation fits. */
const FITS_WITHIN = 0.01;
const MOST_NOTES = 3;

function fits(node: ResolvedDriverNode, relation: "sum" | "product" | "quotient"): boolean {
  return (["current", "prior"] as const).every((period) => {
    const parent = node[period];
    const modeled = combined({ ...node.node, relation }, node.children, period);
    return (
      parent !== null &&
      modeled !== null &&
      Math.abs(parent) > 1e-12 &&
      Math.abs(modeled - parent) <= FITS_WITHIN * Math.abs(parent)
    );
  });
}

function fittingRelation(node: ResolvedDriverNode): string | undefined {
  const count = node.children.length;
  if (count < 2) {
    return undefined;
  }
  const pairs = count === 2 ? (["product", "quotient"] as const) : [];
  return (["sum", ...pairs] as const).find((relation) => fits(node, relation));
}

function noteFor(node: ResolvedDriverNode): string | undefined {
  if (node.reconciliation === "unreconciled") {
    return `Node ${node.id}'s children don't combine to it under relation ${node.node.relation ?? "sum"}, so its contributions don't add up. Fix the relation or the children's measures.`;
  }
  if (node.children.length === 0 || node.node.relation !== "directional") {
    return undefined;
  }
  const relation = fittingRelation(node);
  return relation === undefined
    ? `Node ${node.id} is directional, so its children show their own change and no contribution amount. If they combine to it by arithmetic, set relation formula with that arithmetic.`
    : `Node ${node.id} is directional, but its children fit relation ${relation}: set relation ${relation} so each child shows its contribution.`;
}

const notesOf = (node: ResolvedDriverNode): string[] => [
  ...[noteFor(node)].filter((note) => note !== undefined),
  ...node.children.flatMap(notesOf),
];

/** What to tell the author about a drawn tree's relations, or nothing when every level adds up. */
export function driverTreeNote(root: ResolvedDriverNode): string | undefined {
  const notes = notesOf(root);
  if (notes.length === 0) {
    return undefined;
  }
  const more = notes.length - MOST_NOTES;
  const shown = notes.slice(0, MOST_NOTES).join(" ");
  return more > 0 ? `${shown} And ${String(more)} more like these.` : shown;
}
