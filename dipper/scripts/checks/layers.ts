// The folders of packages/core/src import one way. packages/core/layers.ts lists them in layers,
// lowest first, and this finds each import that points up, each loop inside a layer, and what the
// list gets wrong. Type imports count too: they tie folders together as much as code does.
import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import ts from "typescript";
import {
  EXCEPTIONS,
  LAYERS,
  TYPES_FROM_ANYWHERE,
  type Layer,
  type LayerException,
} from "../../packages/core/layers.ts";
import { repoFiles, report, ROOT } from "./files.ts";

const SRC = "packages/core/src/";
const LIST = "packages/core/layers.ts";
const FIX = "Move the shared piece down, or take what the code needs as a parameter.";
const ASK = `Only the user adds an exception to ${LIST}.`;

/** One file's import of another, by their paths in src/. */
export interface Import {
  readonly from: string;
  readonly to: string;
  /** Whether it imports only types, so nothing is loaded when the code runs. */
  readonly typeOnly: boolean;
}

/** What a node imports, for each way TypeScript writes an import. */
function importedBy(node: ts.Node): { name: ts.Node | undefined; typeOnly: boolean } | undefined {
  if (ts.isImportDeclaration(node)) {
    const typeOnly = node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword;
    return { name: node.moduleSpecifier, typeOnly };
  }
  if (ts.isExportDeclaration(node)) {
    return { name: node.moduleSpecifier, typeOnly: node.isTypeOnly };
  }
  // `declare module "./stores.ts"` adds to that file's types.
  if (ts.isModuleDeclaration(node)) {
    return { name: node.name, typeOnly: true };
  }
  if (ts.isImportTypeNode(node)) {
    const { argument } = node;
    return { name: ts.isLiteralTypeNode(argument) ? argument.literal : undefined, typeOnly: true };
  }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return { name: node.arguments[0], typeOnly: false };
  }
  return undefined;
}

/** The files in src/ that one of them imports by a relative path, each once. */
export function importsOf(from: string, text: string): Import[] {
  const found = new Map<string, Import>();
  const visit = (node: ts.Node): void => {
    const { name, typeOnly = true } = importedBy(node) ?? {};
    if (name !== undefined && ts.isStringLiteralLike(name) && name.text.startsWith(".")) {
      const to = posix.join(posix.dirname(from), name.text);
      if (!to.startsWith("../")) {
        found.set(to, { from, to, typeOnly: typeOnly && found.get(to)?.typeOnly !== false });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(from, text, ts.ScriptTarget.ESNext));
  return [...found.values()];
}

/** A file's area: its top folder in src/, or the file itself at the root. */
function areaOf(file: string): string {
  const slash = file.indexOf("/");
  return slash === -1 ? file : file.slice(0, slash + 1);
}

/** Where the list and the areas on disk differ. */
function listProblems(onDisk: ReadonlySet<string>, layers: readonly Layer[]): string[] {
  const listed = layers.flatMap(({ areas }) => areas);
  const unlisted = [...onDisk].filter((area) => !listed.includes(area)).sort();
  const twice = listed.filter((area, index) => listed.indexOf(area) !== index);
  return [
    ...unlisted.map((area) => `${SRC}${area} is in no layer. Add it to one in ${LIST}.`),
    ...listed
      .filter((area) => !onDisk.has(area))
      .map((area) => `${LIST} lists ${area}, which isn't in ${SRC}. Remove it from the list.`),
    ...twice.map((area) => `${LIST} lists ${area} twice. Keep it in one layer.`),
  ];
}

/** The shortest way from an area back to itself, as the areas it passes, or undefined. */
function loopFrom(
  start: string,
  steps: ReadonlyMap<string, ReadonlySet<string>>,
): string[] | undefined {
  const paths = new Map([[start, [start]]]);
  // A Map visits what is added while it is read, so nearer areas come first.
  for (const [area, path] of paths) {
    for (const next of steps.get(area) ?? []) {
      if (next === start) {
        return path;
      }
      if (!paths.has(next)) {
        paths.set(next, [...path, next]);
      }
    }
  }
  return undefined;
}

/** The shortest loop among these imports between areas. */
function shortestLoop(imports: readonly Import[]): string[] | undefined {
  const steps = new Map<string, Set<string>>();
  for (const { from, to } of imports) {
    steps.set(areaOf(from), (steps.get(areaOf(from)) ?? new Set()).add(areaOf(to)));
  }
  return [...steps.keys()]
    .sort()
    .map((area) => loopFrom(area, steps))
    .filter((loop) => loop !== undefined)
    .sort((a, b) => a.length - b.length)[0];
}

/** The imports behind the step of a loop that has the fewest, so the easiest to cut. */
function closingImports(loop: readonly string[], imports: readonly Import[]): Import[] {
  const [closing = []] = loop
    .map((area, index) => {
      const next = loop[(index + 1) % loop.length];
      return imports.filter(({ from, to }) => areaOf(from) === area && areaOf(to) === next);
    })
    .sort((a, b) => a.length - b.length);
  return closing;
}

/** Each loop among the areas of one layer, with the imports to cut until none is left. */
function loopProblems(layer: string, imports: readonly Import[]): string[] {
  const loop = shortestLoop(imports);
  if (loop === undefined) {
    return [];
  }
  const closing = closingImports(loop, imports);
  const problem =
    `${[...loop, ...loop.slice(0, 1)].join(" -> ")} is a loop in the ${layer} layer. The fewest ` +
    `imports that close it: ${closing.map(({ from, to }) => `${from} -> ${to}`).join(", ")}. ${FIX}`;
  const rest = imports.filter((each) => !closing.includes(each));
  return [problem, ...loopProblems(layer, rest)];
}

/** Finds the names command.ts passes on from another file, which any layer could then import. */
function passedOn(text: string): string[] {
  const { statements } = ts.createSourceFile(TYPES_FROM_ANYWHERE, text, ts.ScriptTarget.ESNext);
  return statements
    .filter(ts.isExportDeclaration)
    .map(({ moduleSpecifier: name }) => name)
    .filter((name) => name !== undefined && ts.isStringLiteralLike(name))
    .map(
      ({ text: file }) =>
        `${TYPES_FROM_ANYWHERE} exports what ${file} holds, which lets any layer reach it. ` +
        "Import it from that file instead.",
    );
}

/** Describes an import of a higher layer. */
function upward({ from, to, typeOnly }: Import, below: string, above: string): string {
  if (to === TYPES_FROM_ANYWHERE) {
    return (
      `${from} runs code from ${to}, but the layers below ${above} may import only its types. ` +
      `Import the command machinery from kernel/, or take what the code needs as a parameter. ${ASK}`
    );
  }
  return (
    `${from} imports ${typeOnly ? "types from " : ""}${to}, which points up from the ${below} ` +
    `layer to the ${above} layer. ${FIX} ${ASK}`
  );
}

/** Describes every place where the files, by path in src/, break the layers or the list is wrong. */
export function layerProblems(
  sources: ReadonlyMap<string, string>,
  layers: readonly Layer[],
  exceptions: readonly LayerException[],
): string[] {
  const rankOf = new Map(layers.flatMap(({ areas }, rank) => areas.map((area) => [area, rank])));
  const between = [...sources]
    .flatMap(([file, text]) => importsOf(file, text))
    .filter(({ from, to }) => areaOf(from) !== areaOf(to))
    .filter(({ to, typeOnly }) => !(typeOnly && to === TYPES_FROM_ANYWHERE))
    .flatMap((each) => {
      const below = rankOf.get(areaOf(each.from));
      const above = rankOf.get(areaOf(each.to));
      return below === undefined || above === undefined ? [] : [{ each, below, above }];
    });
  const up = between.filter(({ below, above }) => below < above);
  const covers = ({ from, to }: LayerException, { each }: (typeof up)[number]): boolean =>
    from === each.from && to === each.to;
  return [
    ...listProblems(new Set([...sources.keys()].map(areaOf)), layers),
    ...up
      .filter((found) => !exceptions.some((exception) => covers(exception, found)))
      .map(({ each, below, above }) =>
        upward(each, layers[below]?.name ?? "", layers[above]?.name ?? ""),
      ),
    ...passedOn(sources.get(TYPES_FROM_ANYWHERE) ?? ""),
    ...layers.flatMap(({ name }, rank) =>
      loopProblems(
        name,
        between
          .filter(({ below, above }) => below === rank && above === rank)
          .map(({ each }) => each),
      ),
    ),
    ...exceptions
      .filter((exception) => !up.some((found) => covers(exception, found)))
      .map(
        ({ from, to }) => `${LIST} no longer needs its exception for ${from} -> ${to}. Remove it.`,
      ),
  ];
}

if (import.meta.main) {
  const sources = repoFiles()
    .filter((file) => file.startsWith(SRC) && /(?<!\.test)\.tsx?$/.test(file))
    .sort()
    .map((file) => [file.slice(SRC.length), readFileSync(resolve(ROOT, file), "utf8")] as const);
  report("layers", layerProblems(new Map(sources), LAYERS, EXCEPTIONS));
}
