// Checks on a document app's blocks (concept/documents.md). Component bindings and scales are
// checked alongside grid components through placedComponents (tree.ts).
import type { App, DocumentBlock } from "@dipper/contracts";

function blockProblems(blocks: readonly DocumentBlock[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    if (seen.has(block.id)) {
      problems.push(`More than one document block has the id ${block.id}.`);
    }
    seen.add(block.id);
    if (block.type === "component" && block.component.at !== undefined) {
      problems.push(
        `Component ${block.component.id} in document block ${block.id} takes no grid at.`,
      );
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
  if (hasGridConflict(app)) {
    return ["A document needs an empty layout and no sketches or callouts."];
  }
  return blockProblems(app.document.blocks);
}
