// What command.describe shows of a command's input (concept/agent-runtime.md#how-the-agent-sees-
// commands): the JSON Schema, made short where it would repeat. A command whose input is a list of
// ops lists them by name until one op is asked for, and a part another command describes points
// there. Only what is shown changes: the command still checks its input against its whole schema.
import Value from "typebox/value";
import type { TSchema } from "typebox";
import { Component, KINDS } from "@dipper/contracts";
import { draft2020 } from "./json-schema.ts";
import { CommandError } from "../errors.ts";
import { SAME_AS } from "../strict.ts";
import { isRecord } from "../json.ts";

type Schema = Record<string, unknown>;

/** The first sentence of a description. */
export function firstSentence(text: string): string {
  const end = text.indexOf(". ");
  return end < 0 ? text : text.slice(0, end + 1);
}

/** The op a schema is for: its const op, or undefined when it names none. */
function opName(schema: unknown): string | undefined {
  if (!isRecord(schema) || !isRecord(schema["properties"])) {
    return undefined;
  }
  const op = schema["properties"]["op"];
  return isRecord(op) && typeof op["const"] === "string" ? op["const"] : undefined;
}

interface Ops {
  /** The input that holds the list: ops, or changes for Home. */
  readonly key: string;
  readonly ops: Schema;
  readonly each: Map<string, Schema>;
}

/** The input's list of ops, and each op it takes by name, or undefined when it takes none. */
function opsOf(input: Schema): Ops | undefined {
  return opsIn(input, "ops") ?? opsIn(input, "changes");
}

function opsIn(input: Schema, key: string): Ops | undefined {
  const properties = input["properties"];
  const ops = isRecord(properties) ? properties[key] : undefined;
  const items = isRecord(ops) ? ops["items"] : undefined;
  const anyOf = isRecord(items) ? items["anyOf"] : undefined;
  if (!isRecord(ops) || !Array.isArray(anyOf)) {
    return undefined;
  }
  const each = new Map<string, Schema>();
  for (const schema of anyOf) {
    const name = opName(schema);
    if (name === undefined || !isRecord(schema)) {
      return undefined;
    }
    each.set(name, schema);
  }
  return { key, ops, each };
}

/** One op by name, with the first sentence about it. */
function listed(name: string, schema: Schema): Schema {
  const about = schema["description"];
  return {
    type: "object",
    required: ["op"],
    properties: { op: { const: name } },
    ...(typeof about === "string" ? { description: firstSentence(about) } : {}),
  };
}

const LISTED =
  "Each op is listed by name with a line about it. Run command.describe with op, such as";

/** The input with its list of ops' items in place of the ones it had. */
function withItems(input: Schema, { key, ops }: Ops, items: Schema, description: unknown): Schema {
  const properties = isRecord(input["properties"]) ? input["properties"] : {};
  const about = typeof description === "string" ? { description } : {};
  return { ...input, properties: { ...properties, [key]: { ...ops, items, ...about } } };
}

/**
 * The input of a command that takes a list of ops, each listed by name, or with `op` that op's
 * whole schema. Refuses an op the command doesn't take.
 */
export function opsShown(name: string, input: Schema, op: string | undefined): Schema {
  const found = opsOf(input);
  if (found === undefined) {
    if (op !== undefined) {
      throw new CommandError("invalid_input", `${name} takes no ops.`);
    }
    return input;
  }
  const { ops, each } = found;
  const names = [...each.keys()];
  if (op === undefined) {
    const items = { anyOf: names.map((one) => listed(one, each.get(one) ?? {})) };
    const about = typeof ops["description"] === "string" ? `${ops["description"]} ` : "";
    return withItems(
      input,
      found,
      items,
      `${about}${LISTED} {"name": "${name}", "op": "${names[0] ?? ""}"}, for an op's fields.`,
    );
  }
  const schema = each.get(op);
  if (schema === undefined) {
    throw new CommandError("not_found", `${name} has no op ${op}. Its ops: ${names.join(", ")}.`);
  }
  return withItems(input, found, schema, ops["description"]);
}

/** The real component and its sketch can share a type. List both sets of fields, preferring the real component's description where they overlap. */
function componentFields(type: string): Map<string, TSchema> {
  const fields = new Map<string, TSchema>();
  for (const variant of Component.anyOf
    .filter((each) => Value.Check(each.properties.type, type))
    .toReversed()) {
    const properties: Readonly<Record<string, TSchema>> = variant.properties;
    for (const [key, schema] of Object.entries(properties)) {
      fields.set(key, schema);
    }
  }
  return fields;
}

/** Focused, read-only reference for a component op. */
export function componentHelp(
  name: string,
  op: string | undefined,
  type: string | undefined,
  field: string | undefined,
): Schema {
  if (name !== "app.edit" || (op !== "component.add" && op !== "component.update")) {
    throw new CommandError(
      "invalid_input",
      "Use type and field with app.edit and op component.add or component.update.",
    );
  }
  if (type === undefined || !Object.hasOwn(KINDS, type)) {
    throw new CommandError(
      "invalid_input",
      `Choose a component type: ${Object.keys(KINDS).join(", ")}.`,
    );
  }
  const fields = componentFields(type);
  const location = op === "component.update" ? "set" : "component";
  if (field === undefined) {
    return { type, location, fields: [...fields.keys()] };
  }
  const schema = fields.get(field);
  if (schema === undefined) {
    throw new CommandError(
      "not_found",
      `${type} has no field ${field}. Its fields: ${[...fields.keys()].join(", ")}.`,
    );
  }
  return { type, location, field, schema: draft2020(schema) };
}

/** The fields of a schema that another command's input lacks. */
function ownFields(schema: Schema, other: Schema | undefined): Schema {
  const properties = isRecord(schema["properties"]) ? schema["properties"] : {};
  const theirs = isRecord(other?.["properties"]) ? other["properties"] : {};
  return Object.fromEntries(
    Object.entries(properties).filter(([key]) => !Object.hasOwn(theirs, key)),
  );
}

/** A pointer to the command whose input describes the schema, with the fields it adds. */
function pointer(schema: Schema, command: string, other: Schema | undefined): Schema {
  const about = typeof schema["description"] === "string" ? `${schema["description"]} ` : "";
  const own = ownFields(schema, other);
  return {
    type: "object",
    description: `${about}For ${command}'s fields, see its tool, or command.describe ${command}.`,
    ...(Object.keys(own).length === 0 ? {} : { properties: own }),
  };
}

type InputOf = (command: string) => Schema | undefined;

/** The value with each schema another command's input describes shown as a pointer to it. */
function pointed(value: unknown, inputOf: InputOf): unknown {
  if (Array.isArray(value)) {
    return value.map((each) => pointed(each, inputOf));
  }
  if (!isRecord(value)) {
    return value;
  }
  const command = value[SAME_AS];
  return typeof command === "string"
    ? pointer(value, command, inputOf(command))
    : pointersShown(value, inputOf);
}

/** The schema with each part another command's input describes shown as a pointer to it. */
export function pointersShown(schema: Schema, inputOf: InputOf): Schema {
  return Object.fromEntries(
    Object.entries(schema).map(([key, each]) => [key, pointed(each, inputOf)]),
  );
}
