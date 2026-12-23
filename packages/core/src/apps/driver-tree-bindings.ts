// Structural and dataset binding validation for driver_tree components, kept outside apps/kinds/
// to keep apps/kinds/ free of imports back into apps/reads.ts and apps/schema.ts.
import {
  MAX_TREE_NODES,
  compares,
  datasetsRead,
  driverTreeDatasets,
  walkDriverNodes,
  type DriverTreeComponent,
  type WalkedDriverNode,
  isDateInputRef,
  isDerived,
  type Dataset,
  type Input,
  groupedOf,
} from "@dipper/contracts";
import { MAX_FORMULA_CHILDREN, parseFormula } from "./kinds/driver-tree-formula.ts";

function relationProblem(componentId: string, item: WalkedDriverNode): string[] {
  const { id, node } = item;
  const childCount = node.children?.length ?? 0;
  if (childCount === 0 && node.relation !== undefined) {
    return [
      `${componentId}'s node ${id} sets relation ${node.relation}, which only branch nodes with children take.`,
    ];
  }
  const needsTwo = node.relation === "product" || node.relation === "quotient";
  if (needsTwo && childCount !== 2) {
    return [
      `${componentId}'s node ${id} has relation ${node.relation}, which requires 2 children (found ${String(childCount)}).`,
    ];
  }
  return [];
}

function formulaRefProblems(
  where: string,
  refs: readonly string[],
  children: readonly { readonly id?: string | undefined }[],
): string[] {
  const ids = children.map((child) => child.id);
  if (ids.includes(undefined)) {
    return [`${where} has a formula, so each of its children needs an id for the formula to name.`];
  }
  const unknown = refs.filter((ref) => !ids.includes(ref));
  if (unknown.length > 0) {
    return [`${where}'s formula names ${unknown.join(", ")}, which isn't one of its children.`];
  }
  const unused = ids.filter((id) => id !== undefined && !refs.includes(id));
  if (unused.length > 0) {
    return [
      `${where}'s formula leaves out its child ${unused.join(", ")}. Name every child in the formula, or move that child.`,
    ];
  }
  return [];
}

function formulaProblem(componentId: string, item: WalkedDriverNode): string[] {
  const { id, node } = item;
  const where = `${componentId}'s node ${id}`;
  const children = node.children ?? [];
  if (node.relation !== "formula") {
    return node.formula === undefined
      ? []
      : [`${where} sets formula, which only a node with relation formula takes.`];
  }
  if (node.formula === undefined) {
    return [
      `${where} has relation formula but no formula. Set formula to arithmetic over its children's ids, such as price * (1 - discount_rate).`,
    ];
  }
  if (children.length > MAX_FORMULA_CHILDREN) {
    return [
      `${where} has ${String(children.length)} children under a formula, which takes at most ${String(MAX_FORMULA_CHILDREN)}.`,
    ];
  }
  const parsed = parseFormula(node.formula);
  if ("problem" in parsed) {
    return [`${where}'s formula can't be read: ${parsed.problem}.`];
  }
  return formulaRefProblems(where, parsed.refs, children);
}

function signProblem(componentId: string, item: WalkedDriverNode): string[] {
  const { id, node, parentId, parentRelation } = item;
  if (node.sign === undefined) {
    return [];
  }
  if (parentId !== undefined && parentRelation === "signed_sum") {
    return [];
  }
  return [
    `${componentId}'s node ${id} sets sign, which is only allowed directly under a signed_sum branch.`,
  ];
}

function bindingProblem(
  componentId: string,
  item: WalkedDriverNode,
  datasets: Readonly<Record<string, Dataset>>,
): string[] {
  const { id, node } = item;
  const dataset = Object.hasOwn(datasets, node.dataset) ? datasets[node.dataset] : undefined;
  if (dataset === undefined) {
    return [
      `${componentId}'s node ${id} reads dataset ${node.dataset}, which the app doesn't declare.`,
    ];
  }
  if (isDerived(dataset)) {
    return [];
  }
  const grouped = groupedOf(dataset);
  if (grouped.measures.includes(node.field)) {
    return [];
  }
  if (grouped.grouping.includes(node.field)) {
    return [
      `${componentId}'s node ${id} shows ${node.field}, which is a dimension in dataset ${node.dataset}; driver tree nodes need a measure.`,
    ];
  }
  return [
    `${componentId}'s node ${id} shows ${node.field}, which dataset ${node.dataset} doesn't have.`,
  ];
}

function isComparingDateInput(input: Input | undefined): boolean {
  return input?.type === "date_range" && input.default?.compare !== undefined;
}

function dateInputOf(dataset: Dataset | undefined): string | undefined {
  if (dataset === undefined || isDerived(dataset)) {
    return undefined;
  }
  const range = dataset.timeDimension?.dateRange;
  return range !== undefined && isDateInputRef(range) ? range.slice(1) : undefined;
}

function comparingDateInput(
  name: string,
  datasets: Readonly<Record<string, Dataset>>,
  inputs: Readonly<Record<string, Input>>,
): string | undefined {
  for (const dsName of [name, ...datasetsRead(datasets, name)]) {
    const dataset = Object.hasOwn(datasets, dsName) ? datasets[dsName] : undefined;
    const inputName = dateInputOf(dataset);
    if (
      inputName !== undefined &&
      Object.hasOwn(inputs, inputName) &&
      isComparingDateInput(inputs[inputName])
    ) {
      return inputName;
    }
  }
  return undefined;
}

function driverTreeCompareProblems(
  component: DriverTreeComponent,
  datasets: Readonly<Record<string, Dataset>>,
  inputs: Readonly<Record<string, Input>>,
): string[] {
  const problems: string[] = [];
  for (const name of driverTreeDatasets(component)) {
    if (!Object.hasOwn(datasets, name) || compares(datasets, name)) {
      continue;
    }
    const inputName = comparingDateInput(name, datasets, inputs);
    if (inputName !== undefined) {
      problems.push(
        `${component.id} reads dataset ${name} under date input ${inputName}, which compares periods, but dataset ${name} lacks compare: true. Add compare: true to ${name}, or remove compare from ${inputName}.`,
      );
    }
  }
  return problems;
}

export function driverTreeProblems(
  component: DriverTreeComponent,
  datasets: Readonly<Record<string, Dataset>>,
  inputs: Readonly<Record<string, Input>> = {},
): string[] {
  const walked = walkDriverNodes(component.root);
  const problems: string[] = [];
  if (walked.length > MAX_TREE_NODES) {
    problems.push(
      `${component.id} has ${String(walked.length)} nodes, and supports at most ${String(MAX_TREE_NODES)}.`,
    );
  }
  const seenIds = new Set<string>();
  for (const item of walked) {
    if (seenIds.has(item.id)) {
      problems.push(`${component.id} has duplicate node id ${item.id}.`);
    }
    seenIds.add(item.id);
    problems.push(...relationProblem(component.id, item));
    problems.push(...formulaProblem(component.id, item));
    problems.push(...signProblem(component.id, item));
    problems.push(...bindingProblem(component.id, item, datasets));
  }
  problems.push(...driverTreeCompareProblems(component, datasets, inputs));
  return problems;
}
