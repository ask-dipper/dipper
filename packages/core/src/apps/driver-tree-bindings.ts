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
  isDerived,
  type Dataset,
  type Input,
  groupedOf,
} from "@dipper/contracts";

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
  return dataset.timeDimension?.dateRange?.slice(1);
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
    problems.push(...signProblem(component.id, item));
    problems.push(...bindingProblem(component.id, item, datasets));
  }
  problems.push(...driverTreeCompareProblems(component, datasets, inputs));
  return problems;
}
