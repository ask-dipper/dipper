// Finds the lists in a command's input schema that its help shortens: the ops it takes, and the
// kinds of component one of them does. It reads the schema alone, so help for a Dipper on another
// machine reads as this one's does.
import { isRecord } from "@dipper/core";

type Schema = Readonly<Record<string, unknown>>;

/** The schema at these keys, each inside the one before. */
function at(schema: unknown, ...keys: readonly string[]): unknown {
  return keys.reduce<unknown>((part, key) => (isRecord(part) ? part[key] : undefined), schema);
}

/** The schema with the part at these keys replaced. */
function withPart(schema: Schema, [key, ...rest]: readonly string[], part: unknown): Schema {
  if (key === undefined) {
    return schema;
  }
  const inner = schema[key];
  return {
    ...schema,
    [key]: rest.length > 0 && isRecord(inner) ? withPart(inner, rest, part) : part,
  };
}

/** The values a tag takes: its const, or each of a union's. */
function valuesOf(tag: unknown): string[] {
  const value = at(tag, "const");
  if (typeof value === "string") {
    return [value];
  }
  const each = at(tag, "anyOf");
  return Array.isArray(each) ? each.flatMap(valuesOf) : [];
}

/** The names of the ops the input's list takes, or none when it has no such list. */
export function opNames(input: unknown): string[] {
  // Home's list is its changes.
  for (const list of ["ops", "changes"]) {
    const items = at(input, "properties", list, "items");
    const all = at(items, "anyOf");
    const names = (Array.isArray(all) ? all : [items]).flatMap((op: unknown) =>
      valuesOf(at(op, "properties", "op")),
    );
    if (names.length > 0) {
      return names;
    }
  }
  return [];
}

const COMPONENT = ["properties", "ops", "items", "properties", "component"] as const;

/** The input with the component it takes cut to its kinds, or undefined when it takes none. */
export function kindsShown(
  input: unknown,
): { readonly kinds: readonly string[]; readonly input: Schema } | undefined {
  const component = at(input, ...COMPONENT);
  const all = at(component, "anyOf");
  if (!isRecord(input) || !Array.isArray(all)) {
    return undefined;
  }
  const kinds = all.flatMap((kind: unknown) => valuesOf(at(kind, "properties", "type")));
  const brief = {
    type: "object",
    required: ["id", "type"],
    properties: { id: { type: "string" }, type: { enum: kinds } },
    description: "Each kind has its own fields. See the commands above for them.",
  };
  return kinds.length === 0 ? undefined : { kinds, input: withPart(input, COMPONENT, brief) };
}
