// The web app reaches the server only through api.ts, and only at the addresses in the server's
// table of routes, so nothing on a page can do what no command does.
import ts from "typescript";
import type { Problems } from "./exceptions.ts";
import { namesIn } from "./graph.ts";
import { referredTo, walk, type Tree } from "./tree.ts";

const CLIENT = "packages/ui/src/client/";
const API = `${CLIENT}api.ts`;
/** What may call a route by its address: api.ts, and the chat's part of it. */
const CALLERS = new Set([API, `${CLIENT}chat/chat-api.ts`]);
const ROUTE_CALLS = new Set(["callRoute", "watchRoute"]);
const NETWORK = new Set([
  ...["fetch", "EventSource", "WebSocket", "XMLHttpRequest", "WebTransport", "sendBeacon"],
]);
const GLOBALS = /^(?:window|globalThis|self|navigator|window\.navigator)$/;
const SERVER_PATH = /^\/(?:api|mcp|version|healthz|\.well-known)(?:[/?*]|$)/;

/** Stands for a part of an address that is only known when the page runs. */
const ANY = "*";

type Known = ReadonlyMap<string, string>;

/** An address as text, with what the page fills in as `*`. Undefined for anything but text. */
function textOf(node: ts.Expression, known: Known): string | undefined {
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isIdentifier(node)) {
    return known.get(node.text);
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return (textOf(node.left, known) ?? ANY) + (textOf(node.right, known) ?? ANY);
  }
  if (!ts.isTemplateExpression(node)) {
    return undefined;
  }
  return node.templateSpans.reduce(
    (text, { expression, literal }) => text + (textOf(expression, known) ?? ANY) + literal.text,
    node.head.text,
  );
}

const isServerPath = (text: string | undefined): text is string =>
  text !== undefined && SERVER_PATH.test(text);

interface Helper {
  readonly parameters: readonly ts.ParameterDeclaration[];
  readonly body: ts.Expression;
}

/** A function that only makes an address, such as `(id, rest = "") => `/api/chat/${id}${rest}``. */
function helperIn(node: ts.Node): [string, Helper] | undefined {
  if (
    !ts.isVariableDeclaration(node) ||
    !ts.isIdentifier(node.name) ||
    node.initializer === undefined ||
    !ts.isArrowFunction(node.initializer) ||
    ts.isBlock(node.initializer.body) ||
    !isServerPath(textOf(node.initializer.body, new Map()))
  ) {
    return undefined;
  }
  const { parameters, body } = node.initializer;
  return [node.name.text, { parameters, body }];
}

/** The address a helper makes for one call's arguments. */
function madeBy({ parameters, body }: Helper, call: ts.CallExpression): string | undefined {
  const known = new Map<string, string>();
  for (const [at, { name, initializer }] of parameters.entries()) {
    const given = call.arguments[at] ?? initializer;
    if (ts.isIdentifier(name) && given !== undefined) {
      known.set(name.text, textOf(given, new Map()) ?? ANY);
    }
  }
  return textOf(body, known);
}

interface Call {
  readonly path: string;
  /** The method, where the code names one beside the address. */
  readonly method?: string;
}

function methodOf(node: ts.Expression): string | undefined {
  const call = node.parent;
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) {
    return undefined;
  }
  const [, method] = call.arguments;
  if (call.expression.text === "watchRoute") {
    return "GET";
  }
  return call.expression.text === "callRoute" && method !== undefined
    ? textOf(method, new Map())
    : undefined;
}

/** Every address of the server's the file names. */
function callsIn(source: ts.SourceFile): Call[] {
  const helpers = new Map<string, Helper>();
  walk(source, (node) => {
    const helper = helperIn(node);
    if (helper !== undefined) {
      helpers.set(...helper);
    }
  });
  const pathOf = (node: ts.Node): string | undefined => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const helper = helpers.get(node.expression.text);
      return helper === undefined ? undefined : madeBy(helper, node);
    }
    return ts.isExpression(node) ? textOf(node, new Map()) : undefined;
  };
  const calls: Call[] = [];
  walk(source, (node) => {
    const path = pathOf(node);
    if (!isServerPath(path) || !ts.isExpression(node)) {
      return true;
    }
    const method = methodOf(node);
    calls.push({ path: path.replace(/\?.*$/s, ""), ...(method === undefined ? {} : { method }) });
    // The parts of an address are not addresses of their own.
    return false;
  });
  return calls;
}

function segmentsMatch(route: readonly string[], path: readonly string[]): boolean {
  const [first, ...rest] = route;
  if (first === undefined) {
    return path.length === 0;
  }
  if (first === "{*rest}") {
    return true;
  }
  const [segment, ...others] = path;
  // A part the page fills in goes only where the route takes any value.
  const fits =
    segment !== undefined && (first.startsWith(":") ? segment !== "" : first === segment);
  return fits && segmentsMatch(rest, others);
}

/**
 * Whether a route in the table answers the call. A path that ends in a slash is a prefix the page
 * compares with, and any route under it answers.
 */
export function answers(route: string, { path, method }: Call): boolean {
  const space = route.indexOf(" ");
  const [takes, at] = [route.slice(0, space), route.slice(space + 1).replace("{/*", "/{*")];
  return (
    takes !== "USE" &&
    (method === undefined || takes === "ALL" || takes === method) &&
    (path.endsWith("/") ? at.startsWith(path) : segmentsMatch(at.split("/"), path.split("/")))
  );
}

/** Whether the name is the browser's own, and not a member of the page's. */
function isBrowserGlobal(tree: Tree, name: ts.Identifier): boolean {
  const { parent } = name;
  if (ts.isPropertyAccessExpression(parent) && parent.name === name) {
    return GLOBALS.test(parent.expression.getText());
  }
  return referredTo(tree, name) === undefined;
}

/** Names in the file that only another file may use, and which file that is. */
function outOfPlace(tree: Tree, file: string, source: ts.SourceFile): [string, string][] {
  const names = file === API ? [] : namesIn(source);
  return names.flatMap((name): [string, string][] => {
    if (NETWORK.has(name.text) && isBrowserGlobal(tree, name)) {
      return [[name.text, "Only api.ts calls the network."]];
    }
    return ROUTE_CALLS.has(name.text) && !CALLERS.has(file)
      ? [[name.text, "Only chat-api.ts calls a route by its address. Run a command instead."]]
      : [];
  });
}

/** Where the web app reaches the server around api.ts, or at an address the table doesn't have. */
export function browserProblems(tree: Tree, routes: readonly string[]): Problems {
  const problems = new Map<string, string>();
  for (const [file, source] of tree.files) {
    if (!file.startsWith(CLIENT)) {
      continue;
    }
    for (const [name, why] of outOfPlace(tree, file, source)) {
      problems.set(`${file} ${name}`, `${file} uses ${name}. ${why}`);
    }
    for (const call of callsIn(source)) {
      if (!routes.some((route) => answers(route, call))) {
        const at = `${call.method ?? "ANY"} ${call.path}`;
        problems.set(
          `${file} ${at}`,
          `${file} calls ${at}, which packages/server/src/routes.ts doesn't list.`,
        );
      }
    }
  }
  return problems;
}
