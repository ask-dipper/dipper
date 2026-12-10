// Reconciles children against their parent under an exact relation, with a bounded synthetic
// residual, for driver trees.
import type { Column } from "../../cube/schema.ts";
import type {
  NumberFormat,
  DriverDirection,
  DriverNode,
  DriverRelation,
  DatasetResult,
} from "@dipper/contracts";

export type DriverDatasetState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string; readonly code?: string | undefined }
  | { readonly status: "ready"; readonly result: DatasetResult };

export interface EdgeAttribution {
  readonly delta: number | null;
  readonly rootDelta?: number | null | undefined;
  readonly rootImpactShare?: number | null | undefined;
  readonly rootSentiment?: "good" | "bad" | "neutral" | undefined;
  readonly shareOfParent: number | null;
  readonly impactShare: number | null;
  readonly pp: number | null;
  readonly childPctChange: number | null;
  readonly sentiment: "good" | "bad" | "neutral";
  readonly operator: "+" | "-" | "×" | "÷" | "ƒ" | "~";
  readonly mode: "variance" | "share" | "directional" | "pp";
}

export interface ReconciliationInfo {
  readonly status:
    "reconciled" | "adjusted" | "unreconciled" | "incomplete" | "directional" | "no_compare";
  readonly residualCurrent: number | null;
  readonly residualDelta: number | null;
  readonly message?: string | undefined;
}

export interface ResolvedDriverNode {
  readonly id: string;
  readonly node: DriverNode;
  readonly depth: number;
  readonly isSynthetic?: boolean | undefined;
  readonly status: "ready" | "loading" | "error";
  readonly errorMessage?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly current: number | null;
  readonly prior: number | null;
  readonly delta: number | null;
  readonly pctChange: number | null;
  readonly column?: Column | undefined;
  readonly format?: NumberFormat | undefined;
  readonly direction: DriverDirection;
  readonly sentiment: "good" | "bad" | "neutral";
  readonly attribution?: EdgeAttribution | undefined;
  readonly reconciliation?: ReconciliationInfo | undefined;
  readonly isPrimaryDriver: boolean;
  readonly children: readonly ResolvedDriverNode[];
}

const ZERO_EPS = 1e-6;
const MAX_AUTO_OTHER_SHARE = 0.05;

export interface ParentSummary {
  readonly relation: DriverRelation;
  readonly field: string;
  readonly formula?: string | undefined;
  readonly column?: Column | undefined;
  readonly format?: NumberFormat | undefined;
  readonly current: number | null;
  readonly prior: number | null;
  readonly delta: number | null;
  readonly direction: DriverDirection;
}

/**
 * What a relation says the parent is, from its children's values in one period, in the children's
 * order. Null when the arithmetic has no answer, such as a division by zero.
 */
export type ParentModel = (values: readonly number[]) => number | null;

export function childSign(child: DriverNode, relation: DriverRelation): 1 | -1 {
  return relation === "signed_sum" && child.sign === "subtract" ? -1 : 1;
}

interface ResidualReport {
  readonly complete: boolean;
  readonly residualCurrent: number | null;
  readonly residualPrior: number | null;
  readonly residualDelta: number | null;
}

const NO_RESIDUAL: ResidualReport = {
  complete: false,
  residualCurrent: null,
  residualPrior: null,
  residualDelta: null,
};

function modeledResidual(
  parent: ParentSummary,
  children: readonly ResolvedDriverNode[],
  model: ParentModel,
): ResidualReport {
  const allReady = children.every((c) => c.status === "ready" && c.current !== null);
  if (!allReady || parent.current === null) {
    return NO_RESIDUAL;
  }
  const modeledCur = model(children.map((child) => child.current ?? 0));
  if (modeledCur === null) {
    return NO_RESIDUAL;
  }
  const residualCurrent = parent.current - modeledCur;
  const noPrior = { complete: true, residualCurrent, residualPrior: null, residualDelta: null };
  if (parent.prior === null || !children.every((c) => c.prior !== null)) {
    return noPrior;
  }
  const modeledPrior = model(children.map((child) => child.prior ?? 0));
  if (modeledPrior === null) {
    return noPrior;
  }
  const residualPrior = parent.prior - modeledPrior;
  return {
    complete: true,
    residualCurrent,
    residualPrior,
    residualDelta: residualCurrent - residualPrior,
  };
}

interface SyntheticOtherInput {
  readonly parentId: string;
  readonly depth: number;
  readonly residualCurrent: number;
  readonly residualPrior: number | null;
  readonly residualDelta: number | null;
  readonly treeFormat: NumberFormat | undefined;
  readonly parentColumn?: Column | undefined;
  readonly parentFormat?: NumberFormat | undefined;
}

function syntheticOtherNode(input: SyntheticOtherInput): ResolvedDriverNode {
  const {
    parentId,
    depth,
    residualCurrent,
    residualPrior,
    residualDelta,
    treeFormat,
    parentColumn,
    parentFormat,
  } = input;
  const hasPrior =
    residualDelta !== null && residualPrior !== null && Math.abs(residualPrior) > 1e-9;
  const pctChange = hasPrior ? residualDelta / Math.abs(residualPrior) : null;
  return {
    id: `${parentId}__other`,
    node: {
      id: `${parentId}__other`,
      label: "Other (unattributed)",
      subtitle: "Unmodeled residual",
      dataset: "",
      field: "",
      direction: "neutral",
    },
    depth: depth + 1,
    isSynthetic: true,
    status: "ready",
    current: residualCurrent,
    prior: residualPrior,
    delta: residualDelta,
    pctChange,
    ...(parentColumn === undefined ? {} : { column: parentColumn }),
    format: parentFormat ?? treeFormat,
    direction: "neutral",
    sentiment: "neutral",
    isPrimaryDriver: false,
    children: [],
  };
}

function withinZeroTolerance(parent: ParentSummary, residual: ResidualReport): boolean {
  const scale = Math.max(Math.abs(parent.current ?? 0), Math.abs(parent.prior ?? 0), 1);
  const smallCur = Math.abs(residual.residualCurrent ?? 0) <= ZERO_EPS * scale;
  const smallDelta =
    residual.residualDelta === null || Math.abs(residual.residualDelta) <= ZERO_EPS * scale;
  return smallCur && smallDelta;
}

/**
 * Whether the gap is small beside the parent itself. The parent's own size is the only measure: a
 * rate or a ratio is far below 1, so a floor of 1 would pass a gap several times its size.
 */
function withinAutoOtherTolerance(parent: ParentSummary, residual: ResidualReport): boolean {
  const scale = Math.max(Math.abs(parent.current ?? 0), Math.abs(parent.prior ?? 0));
  const curOk = Math.abs(residual.residualCurrent ?? 0) <= MAX_AUTO_OTHER_SHARE * scale;
  const priorOk =
    residual.residualPrior === null ||
    Math.abs(residual.residualPrior) <= MAX_AUTO_OTHER_SHARE * scale;
  return curOk && priorOk;
}

export interface ReconcileInput {
  readonly nodeId: string;
  readonly depth: number;
  readonly parent: ParentSummary;
  readonly children: readonly ResolvedDriverNode[];
  readonly model: ParentModel;
  readonly treeFormat: NumberFormat | undefined;
  readonly parentColumn?: Column | undefined;
  readonly parentFormat?: NumberFormat | undefined;
}

const UNRECONCILED: Readonly<Record<"additive" | "other", string>> = {
  additive: "Child measures do not sum to the parent; showing unadjusted values.",
  other: "Child measures do not combine to the parent; showing unadjusted values.",
};

/** Checks the children against what the relation says the parent is, adding Other for a small gap. */
export function reconcileChildren(input: ReconcileInput): {
  readonly children: readonly ResolvedDriverNode[];
  readonly info: ReconciliationInfo;
} {
  const { nodeId, depth, parent, children, treeFormat, parentColumn, parentFormat } = input;
  const residual = modeledResidual(parent, children, input.model);
  if (!residual.complete || residual.residualCurrent === null) {
    return { children, info: { status: "incomplete", residualCurrent: null, residualDelta: null } };
  }
  if (withinZeroTolerance(parent, residual)) {
    return {
      children,
      info: {
        status: parent.prior === null ? "no_compare" : "reconciled",
        residualCurrent: residual.residualCurrent,
        residualDelta: residual.residualDelta,
      },
    };
  }
  if (withinAutoOtherTolerance(parent, residual)) {
    const other = syntheticOtherNode({
      parentId: nodeId,
      depth,
      residualCurrent: residual.residualCurrent,
      residualPrior: residual.residualPrior,
      residualDelta: residual.residualDelta,
      treeFormat,
      parentColumn,
      parentFormat,
    });
    return {
      children: [...children, other],
      info: {
        status: "adjusted",
        residualCurrent: residual.residualCurrent,
        residualDelta: residual.residualDelta,
        message: "Residual attributed to Other (unattributed).",
      },
    };
  }
  return {
    children,
    info: {
      status: "unreconciled",
      residualCurrent: residual.residualCurrent,
      residualDelta: residual.residualDelta,
      message:
        parent.relation === "sum" || parent.relation === "signed_sum"
          ? UNRECONCILED.additive
          : UNRECONCILED.other,
    },
  };
}
