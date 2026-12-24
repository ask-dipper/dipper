// The web server's addresses, as its code mounts them, against the table that says which command
// each one runs (packages/server/src/routes.ts).
import ts from "typescript";
import type { Route } from "@dipper/server/routes";
import type { Problems } from "./exceptions.ts";
import { inPackages, valueOf, walk, type Tree } from "./tree.ts";

const METHODS = new Set(["get", "head", "post", "put", "patch", "delete", "options", "all", "use"]);
/** What the code calls an Express app or router. Tests of the running server cover any other. */
const ROUTER = /^(?:app|router)$/;

/** The paths an argument names: a string, a pattern, a constant that holds one, or a list. */
function pathsOf(tree: Tree, given: ts.Expression): string[] {
  const argument = valueOf(tree, given);
  if (ts.isArrayLiteralExpression(argument)) {
    return argument.elements.flatMap((each) => pathsOf(tree, each));
  }
  if (ts.isStringLiteralLike(argument)) {
    return argument.text.startsWith("/") ? [argument.text] : [];
  }
  if (ts.isRegularExpressionLiteral(argument)) {
    return argument.text.startsWith("/^\\/") ? [argument.text] : [];
  }
  return [];
}

interface Mounted {
  /** The method and path, such as GET /version. */
  readonly at: string;
  readonly file: string;
}

/** Whether a router is given a path this check can't read, such as a joined one. */
const unreadable = (receiver: ts.Expression, method: string, path: ts.Expression): boolean =>
  ts.isIdentifier(receiver) &&
  ROUTER.test(receiver.text) &&
  !ts.isStringLiteralLike(path) &&
  // What `use` takes first is often a handler, so only text put together counts as a path there.
  (method !== "use" || ts.isTemplateExpression(path) || ts.isBinaryExpression(path));

function mountsAt(tree: Tree, node: ts.Node, file: string): Mounted[] {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return [];
  }
  const [first] = node.arguments;
  const { name, expression } = node.expression;
  if (first === undefined || !METHODS.has(name.text)) {
    return [];
  }
  const method = name.text.toUpperCase();
  const paths = pathsOf(tree, first);
  if (paths.length === 0 && unreadable(expression, name.text, first)) {
    return [{ at: `${method} ${first.getText()}`, file }];
  }
  return paths.map((path) => ({ at: `${method} ${path}`, file }));
}

/** Every address the server, the agent, and the MCP server mount. */
export function mountedRoutes(tree: Tree): Mounted[] {
  const mounted: Mounted[] = [];
  for (const [file, source] of tree.files) {
    if (inPackages(file, ["server", "agent", "mcp-server"])) {
      walk(source, (node) => {
        mounted.push(...mountsAt(tree, node, file));
      });
    }
  }
  return mounted;
}

type Table = Readonly<Partial<Record<string, Route>>>;

const missingCommands = (route: Route, commands: ReadonlySet<string>): string[] =>
  "runs" in route && route.runs !== "any" ? route.runs.filter((name) => !commands.has(name)) : [];

/** Addresses missing from the table, ones it needn't list, and commands it names that aren't there. */
export function routeProblems(
  mounted: readonly Mounted[],
  table: Table,
  commands: ReadonlySet<string>,
): Problems {
  const problems = new Map<string, string>();
  for (const { at, file } of mounted) {
    if (table[at] === undefined) {
      problems.set(
        at,
        `${file} answers ${at}, which packages/server/src/routes.ts doesn't list. Make it a command, and list the route as carrying it.`,
      );
    }
  }
  const served = new Set(mounted.map(({ at }) => at));
  for (const [at, route] of Object.entries(table)) {
    if (!served.has(at)) {
      problems.set(at, `packages/server/src/routes.ts lists ${at}, which the server doesn't have.`);
      continue;
    }
    const missing = route === undefined ? [] : missingCommands(route, commands);
    if (route !== undefined && "runs" in route && route.runs.length === 0) {
      problems.set(at, `${at} is listed as running a command, but names none.`);
    }
    if (missing.length > 0) {
      problems.set(at, `${at} is listed as running ${missing.join(", ")}, which isn't a command.`);
    }
  }
  return problems;
}
