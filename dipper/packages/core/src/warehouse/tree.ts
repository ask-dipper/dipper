// A parsed query as a tree of plain records and lists, whichever parser read it.
import Type from "typebox";
import { Value } from "typebox/value";

const Node = Type.Record(Type.String(), Type.Unknown());

/** Calls visit with every record in the tree, parents before their children. */
export function eachNode(tree: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      eachNode(child, visit);
    }
    return;
  }
  if (!Value.Check(Node, tree)) {
    return;
  }
  visit(tree);
  for (const child of Object.values(tree)) {
    eachNode(child, visit);
  }
}
