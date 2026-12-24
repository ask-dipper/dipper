// Why a value fails a schema, in words. Kept apart from parse.ts, which reads YAML, so the web app
// can word a problem without loading a YAML parser.
import { IsObject, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { taggedProblems } from "./union-errors.ts";

function propertyDescription(schema: TSchema, instancePath: string): string | undefined {
  if (!IsObject(schema) || !instancePath.startsWith("/")) {
    return undefined;
  }
  const key = instancePath.slice(1);
  if (key.includes("/")) {
    return undefined;
  }
  const prop: unknown = schema.properties[key];
  if (
    typeof prop === "object" &&
    prop !== null &&
    "description" in prop &&
    typeof prop.description === "string"
  ) {
    return prop.description;
  }
  return undefined;
}

/**
 * Lists why a value fails a schema, such as "/measures/0 must match pattern ...". Of a union, only
 * the members the value's tag picks speak (union-errors.ts).
 */
export function describeErrors(schema: TSchema, value: unknown): string {
  return taggedProblems(schema, value)
    .slice(0, 5)
    .map((error) => {
      const target = error.instancePath === "" ? "input" : error.instancePath;
      const hint = error.message.includes("must match pattern")
        ? propertyDescription(schema, error.instancePath)
        : undefined;
      // JSON Schema says "schema is false" of a key the object doesn't take.
      const said = error.message === "schema is false" ? "isn't a name it takes" : error.message;
      return hint === undefined ? `${target} ${said}` : `${target} ${said} (${hint})`;
    })
    .join("; ");
}

/**
 * The keys an object schema takes, such as "name (required), limit", or "no keys" when it takes
 * none, for a value that leaves out one of its keys or has a key it doesn't take. Undefined for
 * any other problem, and for a schema that isn't an object's.
 */
export function describeKeys(schema: TSchema, value: unknown): string | undefined {
  const wrongKeys = Value.Errors(schema, value).some(
    ({ instancePath, keyword }) =>
      instancePath === "" && (keyword === "required" || keyword === "additionalProperties"),
  );
  if (!wrongKeys || !IsObject(schema)) {
    return undefined;
  }
  const required = new Set(schema.required);
  const keys = Object.keys(schema.properties).map((key) =>
    required.has(key) ? `${key} (required)` : key,
  );
  return keys.length === 0 ? "no keys" : keys.join(", ");
}
