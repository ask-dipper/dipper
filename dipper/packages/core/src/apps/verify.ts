// app.check compares the actual card values, before formatting. Never re-query or
// infer a number from a rounded label, a sparkline, or the sum of a tree's branches.
import { comparedValue, type DataComponent, type DatasetResult } from "@dipper/contracts";
import type { Actual, Drawn, Expected, Verification } from "./check-result.ts";
import type { DriverNodeOrigin } from "./kinds/driver-tree-split.ts";
import type { DriverDatasetState, ResolvedDriverNode } from "./kinds/driver-tree-math.ts";

export interface Comparison {
  readonly problem?: string;
  readonly value?: number | null;
  readonly dates?: DatasetResult["current"]["dates"];
}

function periodComparison(result: DatasetResult, prior: number | null) {
  if (result.comparison === null) {
    // Leave the field out only when nobody asked for a comparison.
    return result.note === null ? {} : { comparison: null };
  }
  return {
    compare: result.comparison.compare,
    comparison: prior,
    comparisonDates: result.comparison.dates,
  };
}

export function kpiValues(
  component: Extract<DataComponent, { type: "kpi" }>,
  result: DatasetResult,
  other: Comparison,
): Actual[] {
  const { dataset, field, compare } = component;
  const source = { dataset, field, row: 0 };
  const current = comparedValue(source, result.current.rows);
  if (
    current === null ||
    !result.columns.some((column) => column.name === field && column.type === "number")
  ) {
    return [];
  }
  const comparison =
    compare === undefined
      ? periodComparison(result, comparedValue(source, result.comparison?.rows ?? []))
      : {
          compare: compare.label,
          comparison: other.value ?? null,
          comparisonDates: other.dates ?? null,
        };
  return [{ dataset, field, current, dates: result.current.dates, ...comparison }];
}

export function treeValues(
  visible: readonly ResolvedDriverNode[],
  states: ReadonlyMap<string, DriverDatasetState>,
  origins: ReadonlyMap<string, Pick<DriverNodeOrigin, "dataset">>,
): Actual[] {
  return visible.flatMap(({ id, node, current, prior, isSynthetic }) => {
    const { dataset, field } = node;
    const state = states.get(dataset);
    if (isSynthetic === true || current === null || state?.status !== "ready") {
      return [];
    }
    const { result } = state;
    return [
      {
        node: id,
        // A slice of a split node is read from the node's own dataset.
        dataset: origins.get(id)?.dataset ?? dataset,
        field,
        current,
        dates: result.current.dates,
        ...periodComparison(result, prior),
      },
    ];
  });
}

export function verifyValues(
  expected: readonly Expected[],
  components: readonly Drawn[],
  values: ReadonlyMap<string, Actual[]>,
): Verification["checks"] {
  return expected.map((target) => {
    const card = components.find(({ id }) => id === target.component);
    const entries = values.get(target.component);
    const actual =
      target.node === undefined ? entries?.[0] : entries?.find(({ node }) => node === target.node);
    if (card?.state !== "drawn" || actual === undefined) {
      const problem = card?.problem ?? "No numeric value was visible for this card or node.";
      return { expected: target, status: "unverified" as const, problem };
    }
    return { expected: target, actual, ...verdict(target, actual, card) };
  });
}

// A warehouse can round a quotient to six decimal places. Never certify a
// nonzero gap, or let the size of a total turn a real difference into rounding.
function compareNumber(expected: number | undefined, actual: number | null | undefined) {
  if (actual === expected) {
    return "exact";
  }
  if (typeof actual !== "number" || expected === undefined) {
    return "missing";
  }
  return Math.abs(expected - actual) <= 0.0000005 ? "close" : "different";
}

function verdict(expected: Expected, actual: Actual, card: Drawn) {
  const current = compareNumber(expected.current, actual.current);
  const prior = compareNumber(expected.comparison, actual.comparison);
  if (current === "different" && card.type === "kpi" && (card.rows ?? 0) > 1) {
    return {
      status: "mismatch" as const,
      problem: "This KPI reads the first row. Check whether you wanted that row or a period total.",
    };
  }
  if (current === "different" || prior === "different") {
    return { status: "mismatch" as const };
  }
  if (prior === "missing") {
    return {
      status: "unverified" as const,
      problem: "The comparison needs both a displayed and an independent value.",
    };
  }
  if (current === "close" || prior === "close") {
    return {
      status: "unverified" as const,
      problem: "The values differ slightly. Check calculation precision before changing the draft.",
    };
  }
  return { status: "match" as const };
}
