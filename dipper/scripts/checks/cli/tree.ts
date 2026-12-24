// The code the CLI check reads, as one TypeScript program: Dipper's own source with every symbol
// resolved. Third-party modules stay unresolved, which keeps this to seconds and a few hundred
// megabytes, and no rule here depends on them.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { repoFiles, ROOT } from "../files.ts";

const SOURCE = /^packages\/[^/]+\/src\/.+\.tsx?$/;
const TESTS =
  /\.(?:test|stories)\.tsx?$|\/(?:prototypes|vendor|test)\/|\/(?:client-repo|fake|mcp-harness)\.ts$/;

/** Every source file of the packages that ships, with its text, by its path from the root. */
export function shippedSources(): Map<string, string> {
  return new Map(
    repoFiles()
      .filter((file) => SOURCE.test(file) && !TESTS.test(file))
      .map((file) => [file, readFileSync(resolve(ROOT, file), "utf8")]),
  );
}

/** Whether the file is in one of these packages. */
export const inPackages = (file: string, names: readonly string[]): boolean =>
  names.some((name) => file.startsWith(`packages/${name}/`));

/** A tree of source files, and what each name in them stands for. */
export interface Tree {
  readonly checker: ts.TypeChecker;
  /** The parsed files, by path from the root. */
  readonly files: ReadonlyMap<string, ts.SourceFile>;
  /** The path from the root of the file a node is in. */
  readonly pathOf: (node: ts.Node) => string;
}

/** @dipper/core is packages/core/src/index.ts, and @dipper/core/browser its browser.ts. */
function packageEntry(name: string): string | undefined {
  const [, folder, entry = "index"] = /^@dipper\/([\w-]+)(?:\/([\w-]+))?$/.exec(name) ?? [];
  return folder === undefined ? undefined : `packages/${folder}/src/${entry}.ts`;
}

function moduleFile(name: string, from: string, has: (path: string) => boolean) {
  const path = name.startsWith(".") ? join(dirname(from), name) : packageEntry(name);
  return path !== undefined && has(path) ? path : undefined;
}

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2024,
  lib: ["lib.es2024.d.ts"],
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  jsx: ts.JsxEmit.Preserve,
  types: [],
  strict: true,
  noEmit: true,
  allowImportingTsExtensions: true,
};

/** Parses the files and connects them. The files may be made up: nothing else is read. */
export function treeOf(sources: ReadonlyMap<string, string>): Tree {
  const host = ts.createCompilerHost(OPTIONS);
  const pathIn = (path: string): string => relative(ROOT, path);
  const read = host.getSourceFile.bind(host);
  host.fileExists = (path) => sources.has(pathIn(path)) || existsSync(path);
  host.getSourceFile = (path, options) => {
    const text = sources.get(pathIn(path));
    return text === undefined
      ? read(path, options)
      : ts.createSourceFile(path, text, options, true);
  };
  host.resolveModuleNameLiterals = (names, from) =>
    names.map(({ text }) => {
      const file = moduleFile(text, pathIn(from), (path) => sources.has(path));
      return {
        resolvedModule:
          file === undefined
            ? undefined
            : {
                resolvedFileName: resolve(ROOT, file),
                extension: file.endsWith("x") ? ts.Extension.Tsx : ts.Extension.Ts,
              },
      };
    });
  const roots = [...sources.keys()].map((file) => resolve(ROOT, file));
  const program = ts.createProgram({ rootNames: roots, options: OPTIONS, host });
  const files = new Map<string, ts.SourceFile>();
  for (const file of sources.keys()) {
    const source = program.getSourceFile(resolve(ROOT, file));
    if (source !== undefined) {
      files.set(file, source);
    }
  }
  return {
    checker: program.getTypeChecker(),
    files,
    pathOf: (node) => pathIn(node.getSourceFile().fileName),
  };
}

/** Calls `visit` with the node and everything in it, outside types, until `visit` returns false. */
export function walk(node: ts.Node, visit: (node: ts.Node) => unknown): void {
  if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) {
    return;
  }
  if (visit(node) !== false) {
    ts.forEachChild(node, (child) => {
      walk(child, visit);
    });
  }
}

/** The declaration a symbol stands for, wherever it was imported from. */
function declarationOf(
  { checker }: Tree,
  symbol: ts.Symbol | undefined,
): ts.Declaration | undefined {
  const aliased =
    symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  return aliased?.valueDeclaration ?? aliased?.declarations?.[0];
}

/** What a name in the code refers to. In `{ list }` it is the variable, not the property. */
export function referredTo(tree: Tree, name: ts.Node): ts.Declaration | undefined {
  const symbol = ts.isShorthandPropertyAssignment(name.parent)
    ? tree.checker.getShorthandAssignmentValueSymbol(name.parent)
    : tree.checker.getSymbolAtLocation(name);
  return declarationOf(tree, symbol);
}

/** What a constant holds, or the expression itself. */
export function valueOf(tree: Tree, node: ts.Expression): ts.Expression {
  const declaration = ts.isIdentifier(node) ? referredTo(tree, node) : undefined;
  return declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined
    ? valueOf(tree, declaration.initializer)
    : node;
}
