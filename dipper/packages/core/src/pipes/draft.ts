// Dipper Connectors' rules for a pipe's draft (schema.ts) that a schema can't say, and the pipe's files.
import { Document } from "yaml";
import { codeProblems } from "./code.ts";
import { secretsOf, type PipeDraft } from "./schema.ts";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

/** The folder in the client repo that holds the client's own pipes. */
export const PIPES_FOLDER = "pipes";

/** Headers that carry a sign-in, which belongs in client.auth with a setting. */
const SIGN_IN_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

/** Where a value outside the sign-in holds an address or names a setting, or undefined. */
function strayIn(value: unknown, where: string): string | undefined {
  if (typeof value === "string") {
    return value.includes("://") || value.startsWith("//")
      ? `${where} may not hold an address: use a path under base_url.`
      : undefined;
  }
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "setting" && !Array.isArray(value)) {
      return `${where}: only client.auth may name a setting.`;
    }
    const found = strayIn(item, `${where}.${key}`);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

function baseUrlProblem({ client, hosts }: PipeDraft): string | undefined {
  let url: URL;
  try {
    url = new URL(client.base_url);
  } catch (error) {
    if (error instanceof TypeError) {
      return "client.base_url must be an https address.";
    }
    throw error;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") {
    return "client.base_url must be an https address with no user or port.";
  }
  return hosts.includes(url.hostname) ? undefined : "client.base_url must use one of hosts.";
}

function keysProblem(draft: PipeDraft): string | undefined {
  const named = new Set(secretsOf(draft));
  const fields = new Set(draft.keys.map((field) => field.name));
  const missing = [...named].filter((name) => !fields.has(name));
  const extra = [...fields].filter((name) => !named.has(name));
  if (missing.length > 0) {
    return `keys needs a field for ${missing.join(", ")}, which client.auth or python.settings names.`;
  }
  return extra.length > 0
    ? `keys has ${extra.join(", ")}, which neither client.auth nor python.settings names.`
    : undefined;
}

/** Dipper Connectors sends a POST only to these addresses, each at one of the pipe's hosts. */
function readsProblem({ reads = [], hosts }: PipeDraft): string | undefined {
  const stray = reads.find((path) => {
    const url = path.includes("://") ? URL.parse(path) : undefined;
    return url !== undefined && (url?.protocol !== "https:" || !hosts.includes(url.host));
  });
  return stray === undefined
    ? undefined
    : `reads has ${stray}, which isn't an https address at one of hosts.`;
}

function headersProblem({ client }: PipeDraft): string | undefined {
  const signIn = Object.keys(client.headers ?? {}).find((name) =>
    SIGN_IN_HEADERS.has(name.toLowerCase()),
  );
  return signIn === undefined
    ? undefined
    : `client.headers may not set ${signIn}: sign in with client.auth and a setting.`;
}

/** What breaks Dipper Connectors' rules for a pipe, in words, or none. */
export function pipeProblems(draft: PipeDraft): string[] {
  const names = draft.resources.map((resource) => resource.name);
  const twice = names.filter((name, at) => names.indexOf(name) !== at);
  return [
    baseUrlProblem(draft),
    keysProblem(draft),
    readsProblem(draft),
    headersProblem(draft),
    strayIn(draft.client.headers, "client.headers"),
    strayIn(draft.client.paginator, "client.paginator"),
    strayIn(draft.resource_defaults, "resource_defaults"),
    strayIn(draft.resources, "resources"),
    twice.length > 0 ? `Two resources are named ${twice.join(", ")}.` : undefined,
    ...codeProblems(draft),
  ].filter((problem) => problem !== undefined);
}

/** The pipe's file in the client repo. */
export const pipeFile = (pipe: string): string => `${PIPES_FOLDER}/${pipe}.yaml`;

/** The pipe's Python file in the client repo, which it has only when a resource names a function. */
export const pipeCodeFile = (pipe: string): string => `${PIPES_FOLDER}/${pipe}.py`;

/** The pipe's file as Dipper Connectors reads it, with its description as a comment. Its code is apart. */
export function pipeText(draft: PipeDraft): string {
  const { hosts, client, reads, resource_defaults: defaults, resources, python } = draft;
  const document = new Document(
    {
      hosts,
      client,
      ...(reads === undefined ? {} : { reads }),
      ...(python === undefined ? {} : { python }),
      ...(defaults === undefined ? {} : { resource_defaults: defaults }),
      resources,
    },
    // Dipper Connectors reads YAML 1.1, where a bare date or no isn't text: this quotes them.
    { ...WRITTEN_OUT, version: "1.1" },
  );
  document.commentBefore = ` ${draft.description.replaceAll("\n", " ")}`;
  return document.toString({ lineWidth: 0 });
}
