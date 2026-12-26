// The same relation must explain the parent in each period and divide its change among the children.
import {
  evaluateFormula,
  parseFormula,
  shapleyImpacts,
  type FormulaAst,
} from "./driver-tree-formula.ts";
import {
  childSign,
  type EdgeAttribution,
  type ParentModel,
  type ParentSummary,
  type ResolvedDriverNode,
} from "./driver-tree-reconcile.ts";

export type DriverImpact = Pick<EdgeAttribution, "delta" | "multiplier">;

interface RelationMath {
  readonly model: ParentModel;
  readonly impacts: () => readonly DriverImpact[];
}

type Children = readonly ResolvedDriverNode[];

function weightedImpacts(children: Children, weights: readonly number[]): DriverImpact[] {
  return children.map((child, index) => {
    const multiplier = weights[index] ?? null;
    const delta = child.delta === null || multiplier === null ? null : child.delta * multiplier;
    return { delta, multiplier };
  });
}

function bothPeriods(node: ResolvedDriverNode | undefined) {
  if (node === undefined || node.current === null || node.prior === null) {
    return undefined;
  }
  return { current: node.current, prior: node.prior };
}

function productWeights(children: Children): number[] {
  const [a, b] = children.map(bothPeriods);
  if (a === undefined || b === undefined) {
    return [];
  }
  return [(b.prior + b.current) / 2, (a.prior + a.current) / 2];
}

function quotient([num, den]: readonly number[]): number | null {
  if (num === undefined || den === undefined || Math.abs(den) <= 1e-12) {
    return null;
  }
  const value = num / den;
  return Number.isFinite(value) ? value : null;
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

function quotientWeights(children: Children): number[] {
  const [num, den] = children.map(bothPeriods);
  if (num === undefined || den === undefined) {
    return [];
  }
  // Other already accounts for the gap between the reported value and this ratio.
  const current = quotient([num.current, den.current]);
  const prior = quotient([num.prior, den.prior]);
  if (current === null || prior === null) {
    return [];
  }
  if (
    [current, prior, num.current, num.prior, den.current, den.prior].every((value) => value > 0)
  ) {
    const mean = logMean(current, prior);
    return [mean / logMean(num.current, num.prior), -mean / logMean(den.current, den.prior)];
  }
  const midDen = (den.prior + den.current) / 2;
  const midRatio = (prior + current) / 2;
  return Math.abs(midDen) <= 1e-9 ? [] : [1 / midDen, -midRatio / midDen];
}

function periodValues(children: Children, period: "current" | "prior"): Map<string, number> {
  const values = new Map<string, number>();
  for (const child of children) {
    const value = child[period];
    if (value !== null) {
      values.set(child.id, value);
    }
  }
  return values;
}

function formulaImpacts(ast: FormulaAst, children: Children): DriverImpact[] {
  const impacts = shapleyImpacts(
    ast,
    children.map((child) => child.id),
    {
      prior: periodValues(children, "prior"),
      current: periodValues(children, "current"),
    },
  );
  return impacts.map((delta, index) => {
    const change = children[index]?.delta ?? null;
    const multiplier =
      delta === null || change === null || Math.abs(change) <= 1e-12 ? null : delta / change;
    return { delta, multiplier };
  });
}

function formulaMath(formula: string | undefined, children: Children): RelationMath {
  const parsed = parseFormula(formula ?? "");
  if ("problem" in parsed) {
    return { model: () => null, impacts: () => [] };
  }
  return {
    model: (values) =>
      evaluateFormula(
        parsed.ast,
        new Map(children.map(({ id }, index) => [id, values[index] ?? Number.NaN])),
      ),
    impacts: () => formulaImpacts(parsed.ast, children),
  };
}

export function relationMath(parent: ParentSummary, children: Children): RelationMath {
  if (parent.relation === "product") {
    return {
      model: (values) => values.reduce((product, value) => product * value, 1),
      impacts: () => weightedImpacts(children, productWeights(children)),
    };
  }
  if (parent.relation === "quotient") {
    return { model: quotient, impacts: () => weightedImpacts(children, quotientWeights(children)) };
  }
  if (parent.relation === "formula") {
    return formulaMath(parent.formula, children);
  }
  const signs = children.map((child) => childSign(child.node, parent.relation));
  return {
    model: (values) => values.reduce((sum, value, index) => sum + (signs[index] ?? 1) * value, 0),
    impacts: () => weightedImpacts(children, signs),
  };
}
