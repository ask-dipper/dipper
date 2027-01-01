// JSON in and out as text, and reading a value whose shape isn't known. Browser code imports this too.

/** JSON with object keys sorted, so the same input always gives the same text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, each: unknown) =>
    isRecord(each)
      ? Object.fromEntries(Object.entries(each).toSorted(([a], [b]) => a.localeCompare(b)))
      : each,
  );
}

/** The JSON value in the text, or undefined when the text isn't JSON. */
export function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** Whether the value is an object with named fields, not null or a list. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A value's fields by name, such as a call's input the AI model wrote. None when it isn't an object. */
export const fieldsOf = (input: unknown): ReadonlyMap<string, unknown> =>
  new Map(typeof input === "object" && input !== null ? Object.entries(input) : []);

/** The app a command's input names: under app, or by name where it takes other kinds of thing too. */
export function appNamed(input: unknown): string | undefined {
  const fields = fieldsOf(input);
  const app = fields.get("kind") === "app" ? fields.get("name") : fields.get("app");
  return typeof app === "string" ? app : undefined;
}
