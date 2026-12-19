// Checks on a document app's blocks (concept/documents.md). Component bindings and scales are
// checked alongside grid components through placedComponents (tree.ts).
import type { App, DocumentBlock } from "@dipper/contracts";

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
  return problems;
}

function blockProblems(blocks: readonly DocumentBlock[]): string[] {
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
  return blockProblems(app.document.blocks);
}
