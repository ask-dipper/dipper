// Input values in a page's URL, one search parameter per input, so a link reproduces the view.
// A missing parameter takes the input's default, and an empty one clears the input. A hub's
// filters are written the same way, so they take the place of its apps' inputs in a link.
import type { App, Input } from "@dipper/contracts";

/** Writes the values of the app's inputs. Values for names the app doesn't have are left out. */
export function inputsToSearch(
  app: Pick<App, "inputs">,
  values: Readonly<Record<string, unknown>>,
): URLSearchParams {
  const search = new URLSearchParams();
  for (const [name, input] of Object.entries(app.inputs ?? {})) {
    if (Object.hasOwn(values, name)) {
      search.set(name, written(input, values[name]));
    }
  }
  return search;
}

/** Reads the values of the app's inputs. Other parameters are ignored. */
export function inputsFromSearch(
  app: Pick<App, "inputs">,
  search: URLSearchParams,
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(app.inputs ?? {})) {
    const text = search.get(name);
    if (text !== null) {
      values[name] = text === "" ? null : read(input, text);
    }
  }
  return values;
}

function written(input: Input, value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return input.type === "select" && typeof value === "string" ? value : JSON.stringify(value);
}

/** Text that doesn't parse stays text, so the command that checks it can name the problem. */
function read(input: Input, text: string): unknown {
  switch (input.type) {
    case "select":
      return input.multiple === true ? parsedJson(text) : text;
    case "number": {
      const number = Number(text);
      return Number.isFinite(number) ? number : text;
    }
    case "date_range":
      return parsedJson(text);
  }
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return text;
    }
    throw error;
  }
}
