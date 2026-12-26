// A JSON Schema as a short type, such as { field: string, row?: integer }, for a list of fields
// where each one's whole schema would bury the rest (describe-input.ts).
import { isRecord } from "../json.ts";

/** How many objects deep a type is written. Any deeper one shows as object. */
const DEPTH = 2;

/** The names a schema's object must have. */
export function requiredNames(schema: Record<string, unknown>): ReadonlySet<unknown> {
  return new Set(Array.isArray(schema["required"]) ? schema["required"] : []);
}

function objectType(schema: Record<string, unknown>, depth: number): string {
  const { properties, patternProperties } = schema;
  if (depth === 0) {
    return "object";
  }
  if (isRecord(properties)) {
    const required = requiredNames(schema);
    const fields = Object.entries(properties).map(
      ([name, each]) => `${name}${required.has(name) ? "" : "?"}: ${typeAt(each, depth - 1)}`,
    );
    return `{ ${fields.join(", ")} }`;
  }
  const values = isRecord(patternProperties) ? Object.values(patternProperties) : [];
  return values.length === 0 ? "object" : `{ [name]: ${union(values, depth)} }`;
}

/** The types any of the schemas allows, each once. */
function union(schemas: readonly unknown[], depth: number): string {
  return [...new Set(schemas.map((each) => typeAt(each, depth)))].join(" | ");
}

function arrayType(items: unknown, depth: number): string {
  const each = typeAt(items, depth);
  const several =
    isRecord(items) && (Array.isArray(items["anyOf"]) || Array.isArray(items["enum"]));
  return several ? `(${each})[]` : `${each}[]`;
}

/** One value a field may hold. Single quotes need no escaping inside a JSON result. */
function choice(value: unknown): string {
  return typeof value === "string" ? `'${value}'` : JSON.stringify(value);
}

function typeAt(schema: unknown, depth: number): string {
  if (!isRecord(schema)) {
    return "any";
  }
  if (schema["const"] !== undefined) {
    return choice(schema["const"]);
  }
  if (Array.isArray(schema["enum"])) {
    return schema["enum"].map(choice).join(" | ");
  }
  if (Array.isArray(schema["anyOf"])) {
    return union(schema["anyOf"], depth);
  }
  if (schema["type"] === "array") {
    return arrayType(schema["items"], depth);
  }
  if (schema["type"] === "object") {
    return objectType(schema, depth);
  }
  return typeof schema["type"] === "string" ? schema["type"] : "any";
}

/** The schema as a short type: its choices, and an object's fields, with ? on an optional one. */
export function typeText(schema: unknown): string {
  return typeAt(schema, DEPTH);
}
