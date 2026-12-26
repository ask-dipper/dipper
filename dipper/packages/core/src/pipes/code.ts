// A pipe's Python resources (concept/connectors.md#the-draft): where dlt's REST API settings can't
// describe a resource, it names a function in the draft's code, which publishing writes to
// pipes/<pipe>.py. Dipper Connectors runs that code in a process of its own that holds no key (its ADR
// 0051) and refuses code that breaks its rules; these are the rules a draft can break before any
// code is read.

/** The most code a draft holds, as Dipper Connectors reads at most this much. */
export const MAX_CODE = 100_000;

/** What a resource that names a function may set. Its endpoint is the function's business. */
const CODED_KEYS = new Set(["name", "python", "primary_key", "write_disposition", "incremental"]);

/** The part of a pipe's draft these rules read. */
interface Coded {
  readonly resources: readonly { readonly name: string; readonly python?: string }[];
  readonly python?: { readonly settings: readonly string[] };
  readonly code?: string;
}

/** Whether the code defines the function at its top level, with the arguments a load gives it. */
const defines = (code: string, name: string): boolean =>
  new RegExp(String.raw`^def ${name}\s*\(\s*http\s*,\s*since\s*,\s*until\s*,?\s*\)`, "m").test(
    code,
  );

function resourceProblem(
  resource: Coded["resources"][number],
  code: string | undefined,
): string | undefined {
  const { name, python } = resource;
  if (python === undefined) {
    return undefined;
  }
  const extra = Object.keys(resource).filter((key) => !CODED_KEYS.has(key));
  if (extra.length > 0) {
    return `${name} names a Python function, so it may set only ${[...CODED_KEYS].join(", ")}, not ${extra.join(", ")}.`;
  }
  if (code !== undefined && !defines(code, python)) {
    return `code must define ${python} as def ${python}(http, since, until), which ${name} names.`;
  }
  return undefined;
}

/** What breaks the rules for a pipe's Python, in words, or none. */
export function codeProblems(draft: Coded): string[] {
  const coded = draft.resources.filter((resource) => resource.python !== undefined);
  if (coded.length === 0) {
    return [
      draft.code === undefined
        ? undefined
        : "code is given, but no resource names a function with python. Leave code out.",
      draft.python === undefined
        ? undefined
        : "python.settings needs a resource that names a function.",
    ].filter((problem) => problem !== undefined);
  }
  return [
    draft.code === undefined
      ? `${coded.map((resource) => resource.name).join(", ")} names a Python function, so give its code.`
      : undefined,
    ...coded.map((resource) => resourceProblem(resource, draft.code)),
  ].filter((problem) => problem !== undefined);
}
