// A missing parameter takes the input's default, and an empty one clears the input.
// Hub filters take the place of their apps' inputs in a link.
import type { App, Input, Weekday } from "@dipper/contracts";
import { isChoice } from "./filter-rule.ts";
import { parseInput } from "./inputs.ts";

/** Writes the values of the app's inputs. Values for names the app doesn't have are left out. */
export function inputsToSearch(
  app: Pick<App, "inputs">,
  values: Readonly<Record<string, unknown>>,
): URLSearchParams {
  const search = new URLSearchParams();
  for (const name of Object.keys(app.inputs ?? {})) {
    const value = values[name];
    if (!Object.hasOwn(values, name) || value === undefined) {
      continue;
    }
    search.set(name, written(value));
    const kind = marker(value);
    if (kind !== undefined) {
      search.set(`${name}.kind`, kind);
    }
  }
  return search;
}

// Input names can't contain dots. Keep metadata out of the value: every prefix,
// including JSON and rule syntax, can be literal text in existing links.
function marker(value: unknown): string | undefined {
  if (isChoice(value)) {
    return "rule";
  }
  if (Array.isArray(value)) {
    return "list";
  }
  if (typeof value === "string" && (value === "" || value.startsWith("["))) {
    return "text";
  }
  return undefined;
}

function written(value: unknown): string {
  if (value === null) {
    return "";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Skip incompatible overrides individually so the page can show its stale-choice notice. */
export function inputsFromSearch(
  app: Pick<App, "inputs" | "datasets">,
  search: URLSearchParams,
  weekStart: Weekday = "monday",
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(app.inputs ?? {})) {
    const text = search.get(name);
    if (text !== null) {
      const value = read(input, text, search.get(`${name}.kind`));
      const parsed = parseInput(app, name, input, value, weekStart);
      if (parsed.ok) {
        values[name] = parsed.value;
      }
    }
  }
  return values;
}

function read(input: Input, text: string, kind: string | null): unknown {
  switch (kind) {
    case "rule": {
      const rule = parsedJson(text);
      return isChoice(rule) ? rule : undefined;
    }
    case "text":
      return text;
    case "list":
      return readList(text);
    case null:
      return text === "" ? null : legacyValue(input, text);
    default:
      return undefined;
  }
}

function legacyValue(input: Input, text: string): unknown {
  switch (input.type) {
    case "select":
      return input.multiple === true ? readList(text) : text;
    case "number":
      return text.trim() === "" ? undefined : Number(text);
    case "date_range":
      return parsedJson(text) ?? undefined;
  }
}

function readList(text: string): unknown {
  const list = parsedJson(text);
  return Array.isArray(list) ? list : undefined;
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}
