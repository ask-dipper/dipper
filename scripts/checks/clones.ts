// Copied code fails the check. Two places that carry the same logic drift apart: one gets a fix
// and the other doesn't. Names, strings, and numbers are blanked before comparing, so a copy that
// renamed "app" to "hub" still counts. Tests and stories repeat setup on purpose and are skipped,
// as are imports, interfaces and type aliases (lists of signatures look alike), vendored code, and
// Storybook prototypes, whose layouts copy each other on purpose and never ship.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { repoFiles, report, ROOT } from "./files.ts";

/** How many tokens two places must share, in the same order, to count as a copy. */
export const WINDOW = 90;

const CHECKED = /^(packages\/[^/]+\/src|scripts)\/.+\.tsx?$/;
const SKIPPED =
  /\.(test|stories)\.tsx?$|\.d\.ts$|^packages\/ui\/src\/vendor\/|^packages\/ui\/src\/client\/prototypes\//;

interface Token {
  readonly shape: string;
  readonly line: number;
}

function shapeOf(node: ts.Node): string {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
    return "name";
  }
  if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
    return "text";
  }
  if (ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) {
    return "number";
  }
  return String(node.kind);
}

function isSkipped(node: ts.Node): boolean {
  return (
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isImportDeclaration(node) ||
    ts.isImportEqualsDeclaration(node) ||
    (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined)
  );
}

/** The file's tokens in order, with names and literals blanked and imports and types left out. */
export function tokensOf(path: string, text: string): Token[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const tokens: Token[] = [];
  const visit = (node: ts.Node): void => {
    if (isSkipped(node) || node.kind === ts.SyntaxKind.EndOfFileToken) {
      return;
    }
    const children = node.getChildren(source);
    if (children.length === 0) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      tokens.push({ shape: shapeOf(node), line: line + 1 });
      return;
    }
    children.forEach(visit);
  };
  visit(source);
  return tokens;
}

interface Place {
  readonly path: string;
  readonly first: number;
  readonly last: number;
}

function widen(place: Place, first: number, last: number): Place {
  return { ...place, first: Math.min(place.first, first), last: Math.max(place.last, last) };
}

/** Where each run of tokens first appeared, and the pairs of files that share one. */
class Runs {
  private readonly firstSeen = new Map<string, Place>();
  readonly pairs = new Map<string, [Place, Place]>();

  add(key: string, here: Place): void {
    const earlier = this.firstSeen.get(key);
    if (earlier === undefined) {
      this.firstSeen.set(key, here);
    } else if (earlier.path !== here.path) {
      const id = `${earlier.path}\0${here.path}`;
      const [a, b] = this.pairs.get(id) ?? [earlier, here];
      this.pairs.set(id, [widen(a, earlier.first, earlier.last), widen(b, here.first, here.last)]);
    }
  }
}

/**
 * Names each pair of files that share a run of WINDOW tokens, with the lines the shared runs
 * cover in each. A file repeating itself is left out: tables and switch arms look alike.
 */
export function copiesIn(files: ReadonlyMap<string, string>, window = WINDOW): string[] {
  const runs = new Runs();
  for (const [path, text] of files) {
    const tokens = tokensOf(path, text);
    for (let start = 0; start + window <= tokens.length; start++) {
      const run = tokens.slice(start, start + window);
      const first = run[0]?.line ?? 0;
      const last = run.at(-1)?.line ?? first;
      runs.add(run.map((token) => token.shape).join(" "), { path, first, last });
    }
  }
  return [...runs.pairs.values()].map(
    ([a, b]) =>
      `${a.path}:${String(a.first)}-${String(a.last)} and ${b.path}:${String(b.first)}-${String(b.last)} ` +
      "share the same code with different names. Move it into one function both call.",
  );
}

if (import.meta.main) {
  const paths = repoFiles().filter((path) => CHECKED.test(path) && !SKIPPED.test(path));
  const files = new Map(paths.map((path) => [path, readFileSync(resolve(ROOT, path), "utf8")]));
  report("clones", copiesIn(files));
}
