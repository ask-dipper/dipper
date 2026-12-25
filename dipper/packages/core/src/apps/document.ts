// Checks on a document app's blocks (concept/documents.md). Component bindings and scales are
// checked alongside grid components through placedComponents (tree.ts).
import {
  custom,
  documentMetricRefs,
  isAnalysis,
  isDerived,
  type App,
  type DocumentBlock,
} from "@dipper/contracts";

function componentBlockProblems(block: Extract<DocumentBlock, { type: "component" }>): string[] {
  const problems: string[] = [];
  if (block.component.at !== undefined) {
    problems.push(
      `Component ${block.component.id} in document block ${block.id} takes no grid at.`,
    );
  }
  if (block.component.type === "driver_tree") {
    problems.push(
      `Driver trees aren't supported inside documents (component ${block.component.id} in block ${block.id}). Use a standalone driver tree app instead.`,
    );
  }
  if (custom.is(block.component) && custom.sharedOf(block.component) === undefined) {
    problems.push(
      `A document draws only a component everyone here shares, and ${block.component.id} in block ${block.id} is drawn by the app's own code. Share it with app.component.share, then name it as source.`,
    );
  }
  return problems;
}

function inlineMetricProblems(app: App, blocks: readonly DocumentBlock[]): string[] {
  const datasets = app.datasets ?? {};
  const problems: string[] = [];
  for (const { blockId, ref } of documentMetricRefs(blocks)) {
    const dataset = Object.hasOwn(datasets, ref.dataset) ? datasets[ref.dataset] : undefined;
    if (dataset === undefined) {
      problems.push(
        `Inline metric ${ref.token} in document block ${blockId} reads dataset ${ref.dataset}, which isn't declared in datasets.`,
      );
      continue;
    }
    if (isAnalysis(datasets, ref.dataset)) {
      problems.push(
        `Inline metric ${ref.token} in document block ${blockId} reads dataset ${ref.dataset}, which a Python function works out, and a number in text has no room to say it is Analysis. Show it in a component instead.`,
      );
    }
    if (!isDerived(dataset) && !(dataset.measures ?? []).includes(ref.measure)) {
      problems.push(
        `Inline metric ${ref.token} in document block ${blockId} reads ${ref.measure}, which dataset ${ref.dataset} doesn't include.`,
      );
    }
  }
  return problems;
}

function blockProblems(app: App, blocks: readonly DocumentBlock[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    if (seen.has(block.id)) {
      problems.push(`More than one document block has the id ${block.id}.`);
    }
    seen.add(block.id);
    if (block.type === "component") {
      problems.push(...componentBlockProblems(block));
    }
  }
  problems.push(...inlineMetricProblems(app, blocks));
  return problems;
}

function hasGridConflict(app: App): boolean {
  return (
    !Array.isArray(app.layout) ||
    app.layout.length !== 0 ||
    app.sketch !== undefined ||
    app.callouts !== undefined
  );
}

/** Checks that a document app has no conflicting modes, duplicate block ids, or grid placements. */
export function documentProblems(app: App): string[] {
  if (app.document === undefined) {
    return [];
  }
  if (app.workbook !== undefined) {
    return ["A document cannot also be a spreadsheet."];
  }
  if (app.custom !== undefined) {
    return ["A document cannot also be a custom app."];
  }
  if (hasGridConflict(app)) {
    return ["A document needs an empty layout and no sketches or callouts."];
  }
  return blockProblems(app, app.document.blocks);
}
