// What a page works out from data has a command that works it out too. This finds the functions and
// constants core and contracts offer the browser that nothing behind a command or another surface
// uses, so only a page can reach them. What only draws, such as a grid's row height, is listed as
// an exception.
import ts from "typescript";
import type { Problems } from "./exceptions.ts";
import { exportsOf, graphOf, reachedFrom } from "./graph.ts";
import { inPackages, type Tree } from "./tree.ts";

const FOR_BROWSERS = ["packages/core/src/browser.ts", "packages/contracts/src/index.ts"] as const;

/** Whether it only says the shape of a command's reply, such as `Type.Object({ ... })`. */
const isSchema = (node: ts.Declaration): boolean =>
  ts.isVariableDeclaration(node) &&
  node.initializer !== undefined &&
  /^Type\.\w+\(/.test(node.initializer.getText());

/** What only packages/ui can use, of what core and contracts export to it. */
export function drawingProblems(tree: Tree): Problems {
  const graph = graphOf(tree);
  const roots: ts.Declaration[] = [];
  for (const [file, source] of tree.files) {
    if (inPackages(file, ["cli", "server", "agent", "mcp-server"])) {
      roots.push(...graph.uses(source));
    }
  }
  const reached = reachedFrom(graph, roots);
  const problems = new Map<string, string>();
  for (const file of FOR_BROWSERS) {
    for (const [name, declaration] of exportsOf(tree, file)) {
      if (!reached.has(declaration) && !isSchema(declaration)) {
        problems.set(
          name,
          `Only the browser can use ${name} (${tree.pathOf(declaration)}). Give what it works out to a command, or have the user list it as drawing only.`,
        );
      }
    }
  }
  return problems;
}
