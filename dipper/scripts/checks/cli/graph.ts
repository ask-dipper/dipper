// Which of Dipper's top-level functions and constants use which others, so a rule can follow a
// call all the way down.
import ts from "typescript";
import { referredTo, walk, type Tree } from "./tree.ts";

function isTopLevel(node: ts.Node): node is ts.Declaration {
  if (ts.isVariableDeclaration(node)) {
    return ts.isSourceFile(node.parent.parent.parent);
  }
  return (
    (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && ts.isSourceFile(node.parent)
  );
}

/** The name a top-level declaration has in its file. */
export function exportNameOf(declaration: ts.Declaration): string {
  const name = ts.getNameOfDeclaration(declaration);
  return name !== undefined && ts.isIdentifier(name) ? name.text : "default";
}

/** Identifiers in the node that use something, rather than name a part of an object or an import. */
export function namesIn(node: ts.Node): ts.Identifier[] {
  const names: ts.Identifier[] = [];
  walk(node, (at) => {
    if (ts.isImportDeclaration(at) || ts.isExportDeclaration(at)) {
      return false;
    }
    if (ts.isIdentifier(at)) {
      names.push(at);
    }
    return true;
  });
  return names;
}

/** The top-level declarations a node uses, each once. */
function usesOf(tree: Tree, node: ts.Node): ReadonlySet<ts.Declaration> {
  const uses = new Set<ts.Declaration>();
  for (const name of namesIn(node)) {
    const used = referredTo(tree, name);
    if (used !== undefined && used !== node && isTopLevel(used)) {
      uses.add(used);
    }
  }
  return uses;
}

export interface Graph {
  /** The top-level declarations a declaration, or a whole file, uses directly. */
  readonly uses: (node: ts.Declaration | ts.SourceFile) => ReadonlySet<ts.Declaration>;
}

export function graphOf(tree: Tree): Graph {
  const kept = new Map<ts.Node, ReadonlySet<ts.Declaration>>();
  return {
    uses: (node) => {
      const uses = kept.get(node) ?? usesOf(tree, node);
      kept.set(node, uses);
      return uses;
    },
  };
}

/** The declarations reached from these, themselves included, following each use. */
export function reachedFrom(
  graph: Graph,
  from: Iterable<ts.Declaration>,
): ReadonlySet<ts.Declaration> {
  const reached = new Set(from);
  // A Set visits what is added while it is read.
  for (const each of reached) {
    for (const used of graph.uses(each)) {
      reached.add(used);
    }
  }
  return reached;
}

/** What a package file exports, by the name others import, leaving out types. */
export function exportsOf(tree: Tree, file: string): Map<string, ts.Declaration> {
  const source = tree.files.get(file);
  const module = source === undefined ? undefined : tree.checker.getSymbolAtLocation(source);
  const found = new Map<string, ts.Declaration>();
  for (const symbol of module === undefined ? [] : tree.checker.getExportsOfModule(module)) {
    const aliased =
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : tree.checker.getAliasedSymbol(symbol);
    if (aliased.valueDeclaration !== undefined) {
      found.set(symbol.name, aliased.valueDeclaration);
    }
  }
  return found;
}
