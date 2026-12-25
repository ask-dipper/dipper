// What a request through a connection may be (concept/connections.md#what-a-reading-key-can-do). Every
// connection only reads for now, so anything that could make a change is refused before it is sent,
// and the key goes only under the address it was saved with.
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { addressProblem, takenHeader } from "../web/outside.ts";
import type { Connection, ReadRequest } from "./schema.ts";

const KEY = "{key}";

/** The header's name, and what comes before the key in it. */
function headerOf(header: string): { readonly name: string; readonly before: string } {
  const at = header.indexOf(":");
  return {
    name: header.slice(0, at),
    before: header
      .slice(at + 1)
      .trimStart()
      .replace(KEY, ""),
  };
}

export function keyHeader(header: string, key: string): readonly [name: string, value: string] {
  const { name, before } = headerOf(header);
  return [name, `${before}${key}`];
}

/** What is wrong with a connection as someone saves it, if anything. */
export function savedProblem({
  url,
  header,
}: Pick<Connection, "url" | "header">): string | undefined {
  const { name } = headerOf(header);
  return (
    addressProblem(url) ??
    (url.includes("?")
      ? "The address can't hold a ?. A function adds what it asks for."
      : undefined) ??
    (takenHeader(name) ? `A key can't go in the ${name} header.` : undefined)
  );
}

/** A path with no slash at its end, so /reports and /reports/ are one. */
const trimmed = (path: string): string => path.replace(/\/+$/u, "");

/**
 * The address a request goes to, or undefined for one outside the connection's. A URL settles any
 * `..` in the path first, so it can't climb out.
 */
function addressOf({ url }: Connection, path: string): { at: URL; under: string } | undefined {
  const base = new URL(url);
  const root = trimmed(base.pathname);
  const at = /^[a-z][a-z0-9+.-]*:/iu.test(path)
    ? URL.parse(path)
    : URL.parse(`${base.origin}${root}/${path.replace(/^\/+/u, "")}`);
  if (at === null || at.origin !== base.origin || at.username !== "" || at.password !== "") {
    return undefined;
  }
  return at.pathname === root || at.pathname.startsWith(`${root}/`)
    ? { at, under: at.pathname.slice(root.length) }
    : undefined;
}

/** Fields some APIs, such as Meta's, read another method from, so a GET could still make a change. */
const OVERRIDE = /^(?:_?method|_?http_?method)$/iu;
const CHANGES = /^(?:post|put|patch|delete)$/iu;
const OVERRIDE_HEADER = /method/iu;

const overrides = (fields: Iterable<readonly [string, unknown]>): boolean =>
  [...fields].some(
    ([name, value]) => OVERRIDE.test(name) && typeof value === "string" && CHANGES.test(value),
  );

/** Whether a body asks a GraphQL API for a change. */
function mutates(json: unknown): boolean {
  if (Array.isArray(json)) {
    return json.some(mutates);
  }
  const query = fieldsOf(json).get("query");
  return typeof query === "string" && /\bmutation\b/u.test(query);
}

/** Why the body could make a change, at a path where a POST reads. */
function bodyProblem(json: unknown): string | undefined {
  if (mutates(json)) {
    return "only reads, so it can't send a GraphQL mutation";
  }
  const each = Array.isArray(json) ? json : [json];
  return each.some((item) => overrides(fieldsOf(item)))
    ? "only reads, so a request can't name another method in its body"
    : undefined;
}

function methodProblem(
  { id, reads }: Connection,
  { method = "GET", json }: ReadRequest,
  under: string,
): string | undefined {
  if (method === "GET") {
    return json === undefined ? undefined : "can't send a body with a GET";
  }
  const listed = reads.some((path) => trimmed(path) === trimmed(under));
  return listed
    ? bodyProblem(json)
    : `only reads, so it can't POST to ${under}. If a POST there changes nothing, a developer or an admin can save ${id} again with ${under} among the paths where a POST only reads`;
}

function headerProblem(
  { header }: Connection,
  headers: ReadRequest["headers"],
): string | undefined {
  const own = headerOf(header).name.toLowerCase();
  const refused = Object.keys(headers ?? {}).find((name) => {
    const each = name.toLowerCase();
    return (
      each === own ||
      each === "authorization" ||
      OVERRIDE_HEADER.test(each) ||
      (each !== "accept" && takenHeader(each)) ||
      !/^[a-z][a-z0-9-]*$/u.test(each)
    );
  });
  return refused === undefined ? undefined : `doesn't take the header ${refused} from a function`;
}

function withParams(at: URL, params: ReadRequest["params"]): void {
  for (const [name, value] of Object.entries(params ?? {})) {
    for (const each of Array.isArray(value) ? value : [value]) {
      at.searchParams.append(name, String(each));
    }
  }
}

/** The address to ask, or a refusal that says what the connection doesn't do. */
export function checkedAddress(connection: Connection, request: ReadRequest): URL {
  const refuse = (problem: string): CommandError =>
    new CommandError("forbidden", `The connection ${connection.id} ${problem}.`);
  const found = addressOf(connection, request.path);
  if (found === undefined) {
    throw refuse(`reaches only addresses under ${connection.url}`);
  }
  const { at, under } = found;
  withParams(at, request.params);
  const problem =
    methodProblem(connection, request, under) ??
    headerProblem(connection, request.headers) ??
    (overrides(at.searchParams)
      ? "only reads, so a request can't name another method in its parameters"
      : undefined);
  if (problem !== undefined) {
    throw refuse(problem);
  }
  return at;
}
