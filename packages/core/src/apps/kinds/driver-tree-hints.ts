// What app.check says about a drawn driver tree whose numbers don't add up, and what would fix
// it (concept/apps.md#driver-trees), so the agent reaches for an exact relation.
import type { ResolvedDriverNode } from "./driver-tree-reconcile.ts";

/** How close children must come to the parent, in both periods, to say a relation fits. */
const FITS_WITHIN = 0.01;
const MOST_NOTES = 3;

type Period = "current" | "prior";

const CANDIDATES: readonly {
  readonly relation: string;
  readonly combine: (values: readonly number[]) => number | undefined;
}[] = [
  { relation: "sum", combine: (values) => values.reduce((sum, value) => sum + value, 0) },
  { relation: "product", combine: (values) => values.reduce((acc, value) => acc * value, 1) },
  {
    relation: "quotient",
    combine: ([num, den, ...rest]) =>
      num === undefined || den === undefined || rest.length > 0 || den === 0
        ? undefined
        : num / den,
  },
];

function periodValues(node: ResolvedDriverNode, period: Period): number[] | undefined {
  const values: number[] = [];
  for (const child of node.children) {
    const value = child[period];
    if (value === null) {
      return undefined;
    }
    values.push(value);
  }
  return values;
}

function fitsPeriod(
  node: ResolvedDriverNode,
  period: Period,
  combine: (values: readonly number[]) => number | undefined,
): boolean {
  const parent = node[period];
  const values = periodValues(node, period);
  const combined = values === undefined ? undefined : combine(values);
  if (parent === null || combined === undefined || Math.abs(parent) <= 1e-12) {
    return false;
  }
  return Math.abs(combined - parent) <= FITS_WITHIN * Math.abs(parent);
}

function fittingRelation(node: ResolvedDriverNode): string | undefined {
  if (node.children.length < 2) {
    return undefined;
  }
  return CANDIDATES.find(
    ({ combine }) => fitsPeriod(node, "current", combine) && fitsPeriod(node, "prior", combine),
  )?.relation;
}

function directionalNote(node: ResolvedDriverNode): string {
  const fits = fittingRelation(node);
  if (fits !== undefined) {
    return `Node ${node.id} is directional, but its children fit relation ${fits}: set relation ${fits} so each child shows its contribution.`;
  }
  return `Node ${node.id} is directional, so its children show their own change and no contribution amount. If they combine to it by arithmetic, set relation formula with that arithmetic.`;
}

function noteFor(node: ResolvedDriverNode): string | undefined {
  if (node.children.length === 0) {
    return undefined;
  }
  if (node.reconciliation?.status === "unreconciled") {
    return `Node ${node.id}'s children don't combine to it under relation ${node.node.relation ?? "sum"}, so its contributions don't add up. Fix the relation or the children's measures.`;
  }
  return node.node.relation === "directional" ? directionalNote(node) : undefined;
}

function collectNotes(node: ResolvedDriverNode, out: string[]): void {
  const note = noteFor(node);
  if (note !== undefined) {
    out.push(note);
  }
  for (const child of node.children) {
    collectNotes(child, out);
  }
}

/** What to tell the author about a drawn tree's relations, or nothing when every level adds up. */
export function driverTreeNote(root: ResolvedDriverNode): string | undefined {
  const notes: string[] = [];
  collectNotes(root, notes);
  if (notes.length === 0) {
    return undefined;
  }
  const more = notes.length - MOST_NOTES;
  const shown = notes.slice(0, MOST_NOTES).join(" ");
  return more > 0 ? `${shown} And ${String(more)} more like these.` : shown;
}
