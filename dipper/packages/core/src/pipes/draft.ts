// Dipper Connectors' rules for a pipe's draft (schema.ts) that a schema can't say, and the pipe's files.
import { Document } from "yaml";
import { isRecord } from "../json.ts";
import { codeProblems } from "./code.ts";
import { secretsOf, type PipeDraft } from "./schema.ts";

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

function headersProblem(headers: unknown, where: string): string | undefined {
  const signIn = Object.keys(isRecord(headers) ? headers : {}).find((name) =>
    SIGN_IN_HEADERS.has(name.toLowerCase()),
  );
  return signIn === undefined
    ? undefined
    : `${where} may not set ${signIn}: sign in with client.auth and a setting.`;
}

/** Where an endpoint signs in by itself, as dlt allows and a pipe doesn't, or undefined. */
function endpointProblem(endpoint: unknown, where: string): string | undefined {
  if (!isRecord(endpoint)) {
    return undefined;
  }
  return "auth" in endpoint
    ? `${where}.endpoint may not set auth: sign in with client.auth and a setting.`
    : headersProblem(endpoint["headers"], `${where}.endpoint.headers`);
}

/** Whether the resource names a key. An empty one names none. */
const hasKey = (resource: Record<string, unknown>, field: string): boolean => {
  const key = resource[field];
  return Array.isArray(key) ? key.length > 0 : key !== undefined && key !== null && key !== "";
};

/**
 * A merge with no key to match rows on, which appends them all again at every load. dlt's scd2
 * strategy compares whole rows, so it needs none. A key given only as a hint under `columns` would
 * merge, but Dipper Connectors refuses it.
 */
function mergeProblem({ resources, resource_defaults: defaults }: PipeDraft): string | undefined {
  const keyless = resources.find((resource) => {
    // A resource that names a function takes nothing from the defaults.
    const all = resource.python === undefined ? { ...defaults, ...resource } : { ...resource };
    const written = all.write_disposition;
    const how = isRecord(written) ? written : { disposition: written };
    return (
      how["disposition"] === "merge" &&
      how["strategy"] !== "scd2" &&
      !hasKey(all, "primary_key") &&
      !hasKey(all, "merge_key")
    );
  });
  return keyless === undefined
    ? undefined
    : `${keyless.name} merges, so it needs a primary_key to match rows on. If its key is under columns, move it to the resource under the same name.`;
}

/** What breaks Dipper Connectors' rules for a pipe, in words, or none. */
export function pipeProblems(draft: PipeDraft): string[] {
  const names = draft.resources.map((resource) => resource.name);
  const twice = names.filter((name, at) => names.indexOf(name) !== at);
  return [
    baseUrlProblem(draft),
    keysProblem(draft),
    headersProblem(draft.client.headers, "client.headers"),
    endpointProblem(draft.resource_defaults?.["endpoint"], "resource_defaults"),
    ...draft.resources.map(({ name, endpoint }) => endpointProblem(endpoint, name)),
    strayIn(draft.client.headers, "client.headers"),
    strayIn(draft.client.paginator, "client.paginator"),
    strayIn(draft.resource_defaults, "resource_defaults"),
    strayIn(draft.resources, "resources"),
    mergeProblem(draft),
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
  const { hosts, client, resource_defaults: defaults, resources, python } = draft;
  const document = new Document({
    hosts,
    client,
    ...(python === undefined ? {} : { python }),
    ...(defaults === undefined ? {} : { resource_defaults: defaults }),
    resources,
  });
  document.commentBefore = ` ${draft.description.replaceAll("\n", " ")}`;
  return document.toString({ lineWidth: 0 });
}
