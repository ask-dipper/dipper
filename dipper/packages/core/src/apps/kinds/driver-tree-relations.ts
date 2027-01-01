// The arithmetic behind each driver tree relation (concept/apps.md#driver-trees): what the children
// make of their parent in one period, and how the parent's change divides among them.
import type { DriverNode } from "@dipper/contracts";
import { evaluateFormula, parseFormula, shapleyImpacts } from "./driver-tree-formula.ts";

/** A child's values in both periods. */
export interface Part {
  readonly id: string;
  readonly current: number | null;
  readonly prior: number | null;
  readonly delta: number | null;
}

/** What a child did to its parent's change, and what a unit of its own change is worth there. */
export interface Impact {
  readonly delta: number | null;
  readonly multiplier: number | null;
}

type Period = "current" | "prior";

/** Whether each child adds to or takes from a sum. */
export const signsOf = ({ relation, children = [] }: DriverNode): number[] =>
  children.map(({ sign }) => (relation === "signed_sum" && sign === "subtract" ? -1 : 1));

function quotient([num, den]: readonly number[]): number | null {
  if (num === undefined || den === undefined || Math.abs(den) <= 1e-12) {
    return null;
  }
  const value = num / den;
  return Number.isFinite(value) ? value : null;
}

/**
 * What the relation says the parent is in one period, or null when a child has no value or the
 * arithmetic has no answer, such as a division by zero.
 */
export function combined(
  node: DriverNode,
  children: readonly Part[],
  period: Period,
): number | null {
  const values: number[] = [];
  for (const child of children) {
    const value = child[period];
    if (value === null) {
      return null;
    }
    values.push(value);
  }
  if (node.relation === "formula") {
    const parsed = parseFormula(node.formula ?? "");
    const named = new Map(children.map(({ id }, index) => [id, values[index] ?? Number.NaN]));
    return "problem" in parsed ? null : evaluateFormula(parsed.ast, named);
  }
  if (node.relation === "quotient") {
    return quotient(values);
  }
  if (node.relation === "product") {
    return values.reduce((product, value) => product * value, 1);
  }
  const signs = signsOf(node);
  return values.reduce((sum, value, index) => sum + (signs[index] ?? 1) * value, 0);
}

function logMean(a: number, b: number): number {
  if (a === b) {
    return a;
  }
  const difference = a - b;
  const logRatio =
    Math.abs(difference) < b / 2 ? Math.log1p(difference / b) : Math.log(a) - Math.log(b);
  return difference / logRatio;
}

/** What a unit of each factor's change is worth to a product or a quotient of two. */
function factorWeights(relation: "product" | "quotient", children: readonly Part[]): number[] {
  const known = children.flatMap(({ current, prior }) =>
    current === null || prior === null ? [] : [{ current, prior }],
  );
  const [a, b] = known;
  if (a === undefined || b === undefined) {
    return [];
  }
  const midB = (b.prior + b.current) / 2;
  return relation === "product" ? [midB, (a.prior + a.current) / 2] : quotientWeights(a, b, midB);
}

interface Factor {
  readonly current: number;
  readonly prior: number;
}

function quotientWeights(a: Factor, b: Factor, midB: number): number[] {
  // Other already accounts for the gap between the reported value and this ratio.
  const current = quotient([a.current, b.current]);
  const prior = quotient([a.prior, b.prior]);
  if (current === null || prior === null) {
    return [];
  }
  if ([current, prior, a.current, a.prior, b.current, b.prior].every((value) => value > 0)) {
    const mean = logMean(current, prior);
    return [mean / logMean(a.current, a.prior), -mean / logMean(b.current, b.prior)];
  }
  return Math.abs(midB) <= 1e-9 ? [] : [1 / midB, -(prior + current) / 2 / midB];
}

function formulaImpacts(formula: string, children: readonly Part[]): Impact[] {
  const parsed = parseFormula(formula);
  if ("problem" in parsed) {
    return [];
  }
  const valuesIn = (period: Period) =>
    new Map(children.map((child) => [child.id, child[period] ?? Number.NaN]));
  const deltas = shapleyImpacts(
    parsed.ast,
    children.map(({ id }) => id),
    { prior: valuesIn("prior"), current: valuesIn("current") },
  );
  return children.map((child, index) => {
    const delta = deltas[index] ?? null;
    const moved = child.delta !== null && Math.abs(child.delta) > 1e-12;
    return { delta, multiplier: delta === null || !moved ? null : delta / child.delta };
  });
}

/** What each child did to the parent's change, in the children's order. */
export function impactsOf(node: DriverNode, children: readonly Part[]): Impact[] {
  const { relation = "sum", formula = "" } = node;
  if (relation === "formula") {
    return formulaImpacts(formula, children);
  }
  const weights =
    relation === "product" || relation === "quotient"
      ? factorWeights(relation, children)
      : signsOf(node);
  return children.map(({ delta }, index) => {
    const multiplier = weights[index] ?? null;
    return { delta: delta === null || multiplier === null ? null : delta * multiplier, multiplier };
  });
}
