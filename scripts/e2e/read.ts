// Reads values out of a command's result, which arrives as JSON of no known type. Each reader
// answers undefined, or an empty list, where the result holds something else, so a step says what
// it expected instead of failing on a missing field.

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at a path of keys, such as at(result, "check", "run", "status"). */
export function at(value: unknown, ...path: readonly string[]): unknown {
  let found = value;
  for (const key of path) {
    if (!isRecord(found)) {
      return undefined;
    }
    found = found[key];
  }
  return found;
}

/** The list at a path, or an empty one. */
export function listAt(value: unknown, ...path: readonly string[]): readonly unknown[] {
  const found: unknown = at(value, ...path);
  return Array.isArray(found) ? found : [];
}

/** The text at a path, or undefined. */
export function textAt(value: unknown, ...path: readonly string[]): string | undefined {
  const found = at(value, ...path);
  return typeof found === "string" ? found : undefined;
}

/** The number at a path, or undefined. Cube returns some numbers as text. */
export function numberAt(value: unknown, ...path: readonly string[]): number | undefined {
  const found = at(value, ...path);
  if (typeof found === "number") {
    return found;
  }
  return typeof found === "string" && found !== "" && Number.isFinite(Number(found))
    ? Number(found)
    : undefined;
}

/** The entry of a list whose field holds the value, such as the load named pipe_x_load. */
export function entryWith(list: readonly unknown[], key: string, value: string): unknown {
  return list.find((each) => at(each, key) === value);
}
