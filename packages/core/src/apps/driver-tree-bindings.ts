// Structural and dataset binding validation for driver_tree components, kept outside apps/kinds/
// to keep apps/kinds/ free of imports back into apps/reads.ts and apps/schema.ts.
import {
  MAX_TREE_NODES,
  walkDriverNodes,
  type DriverTreeComponent,
  type WalkedDriverNode,
} from "./kinds/driver-tree.ts";
import { groupedOf } from "./reads.ts";
import { isDerived, type Dataset } from "./schema.ts";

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

export function driverTreeProblems(
  component: DriverTreeComponent,
  datasets: Readonly<Record<string, Dataset>>,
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
  return problems;
}
