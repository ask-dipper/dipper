// What a request through a connection may be (concept/connections.md#what-a-reading-key-can-do). One
// saved for reading refuses anything that could make a change, before it is sent. One saved for
// changes tells such a request apart, so it can wait. Either way the key goes only under the address
// it was saved with.
import type { Person } from "../access/access.ts";
import { mayRun } from "../calls/command.ts";
import { CommandError } from "../errors.ts";
import { fieldsOf } from "../json.ts";
import { addressProblem, takenHeader } from "../web/outside.ts";
import type { Connection, ApiRequest } from "./schema.ts";

const KEY = "{key}";

/** Who saves connections, and may use every one that makes changes. */
export const SAVERS = { role: "developer", orAdmin: true, mcp: false } as const;

/** Whether the person may use the connection now. One that only reads is for everyone. */
export function mayUse(
  { changes, users }: Pick<Connection, "changes" | "users">,
  person: Person,
): boolean {
  return (
    changes !== true ||
    mayRun(person, SAVERS) ||
    users?.people.includes(person.email.toLowerCase()) === true ||
    person.groups.some((group) => users?.groups.includes(group) === true)
  );
}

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

/** Why the request could change something in the tool, or undefined for one that only reads. */
function changeProblem(
  { id, reads }: Connection,
  { method = "GET", json }: ApiRequest,
  under: string,
): string | undefined {
  if (method === "GET") {
    return undefined;
  }
  const listed = reads.some((path) => trimmed(path) === trimmed(under));
  if (method === "POST" && listed) {
    return bodyProblem(json);
  }
  return method === "POST"
    ? `only reads, so it can't POST to ${under}. If a POST there changes nothing, a developer or an admin can save ${id} again with ${under} among the paths where a POST only reads`
    : `only reads, so it can't ${method} ${under}`;
}

/** The first of these headers that Dipper sets itself, or that could make a request do another thing. */
function refusedHeader(header: string, headers: ApiRequest["headers"]): string | undefined {
  const own = headerOf(header).name.toLowerCase();
  return Object.keys(headers ?? {}).find((name) => {
    const each = name.toLowerCase();
    return (
      each === own ||
      each === "authorization" ||
      OVERRIDE_HEADER.test(each) ||
      (each !== "accept" && takenHeader(each)) ||
      !/^[a-z][a-z0-9-]*$/u.test(each)
    );
  });
}

function headerProblem({ header }: Connection, headers: ApiRequest["headers"]): string | undefined {
  const refused = refusedHeader(header, headers);
  return refused === undefined ? undefined : `doesn't take the header ${refused} from a function`;
}

/** What is wrong with a connection as someone saves it, if anything. */
export function savedProblem({
  url,
  header,
  headers,
}: Pick<Connection, "url" | "header" | "headers">): string | undefined {
  const { name } = headerOf(header);
  const refused = refusedHeader(header, headers);
  return (
    addressProblem(url) ??
    (url.includes("?")
      ? "The address can't hold a ?. A function adds what it asks for."
      : undefined) ??
    (takenHeader(name) ? `A key can't go in the ${name} header.` : undefined) ??
    (refused === undefined ? undefined : `${refused} can't be one of the other headers.`)
  );
}

/** What is wrong with how it is written. For changes too, so a request does what it says it does. */
function formProblem(
  connection: Connection,
  { method = "GET", json, headers }: ApiRequest,
  at: URL,
): string | undefined {
  if (method === "GET" && json !== undefined) {
    return "can't send a body with a GET";
  }
  return (
    headerProblem(connection, headers) ??
    (overrides(at.searchParams)
      ? "doesn't take a request that names another method in its parameters"
      : undefined)
  );
}

function withParams(at: URL, params: ApiRequest["params"]): void {
  for (const [name, value] of Object.entries(params ?? {})) {
    for (const each of Array.isArray(value) ? value : [value]) {
      at.searchParams.append(name, String(each));
    }
  }
}

export interface Checked {
  readonly at: URL;
  /** Whether it could change something in the tool. Never true of a connection that only reads. */
  readonly change: boolean;
}

/** The address to ask and what asking does, or a refusal that says what the connection doesn't do. */
export function checkedRequest(connection: Connection, request: ApiRequest): Checked {
  const refuse = (problem: string): CommandError =>
    new CommandError("forbidden", `The connection ${connection.id} ${problem}.`);
  const found = addressOf(connection, request.path);
  if (found === undefined) {
    throw refuse(`reaches only addresses under ${connection.url}`);
  }
  const { at, under } = found;
  withParams(at, request.params);
  const change = changeProblem(connection, request, under);
  const problem =
    (connection.changes === true ? undefined : change) ?? formProblem(connection, request, at);
  if (problem !== undefined) {
    throw refuse(problem);
  }
  return { at, change: change !== undefined };
}
