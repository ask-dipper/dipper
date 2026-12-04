// A command's TypeBox schema as JSON Schema 2020-12, the dialect MCP hosts read and
// command.describe hands out (concept/external-mcp.md).

/** Keywords whose value is a schema, or a list of schemas. */
const SUBSCHEMA = new Set([
  "items",
  "additionalItems",
  "prefixItems",
  "contains",
  "unevaluatedItems",
  "additionalProperties",
  "propertyNames",
  "unevaluatedProperties",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "contentSchema",
]);

/** Keywords whose value maps names to schemas. */
const SUBSCHEMA_MAP = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
  "dependencies",
]);

/**
 * The schema as JSON Schema 2020-12. TypeBox writes a tuple as draft 7 does, with a list under
 * `items`, and 2020-12 names that list `prefixItems` instead. Only schemas change: data such as
 * a `default` or an `enum` value is copied as it is.
 */
export function draft2020(schema: object): Record<string, unknown> {
  const converted = Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [key, draft2020Keyword(key, value)]),
  );
  const { items, additionalItems = true, ...rest } = converted;
  return Array.isArray(items) ? { ...rest, prefixItems: items, items: additionalItems } : converted;
}

function draft2020Keyword(key: string, value: unknown): unknown {
  if (SUBSCHEMA.has(key)) {
    return Array.isArray(value) ? value.map(draft2020Schema) : draft2020Schema(value);
  }
  if (SUBSCHEMA_MAP.has(key) && isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, each]) => [name, draft2020Schema(each)]),
    );
  }
  return value;
}

/** A schema converted, or a boolean schema, or a draft 7 list of required names, as it is. */
function draft2020Schema(value: unknown): unknown {
  return isRecord(value) ? draft2020(value) : value;
}

function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
