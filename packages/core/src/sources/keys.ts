// A source's key in Pipelines' settings folder (concept/connectors.md#the-key): written from the
// form straight to <file>, never kept anywhere else, and never read back. Beside it, under .dipper/,
// Dipper keeps only who set it, when, and the hosts they confirmed, which is all it ever shows.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import type { Placement } from "./placement.ts";
import type { KeyField, KeyStatus } from "./schemas.ts";

const Note = Type.Object({
  setBy: Type.String(),
  setAt: Type.String(),
  hosts: Type.Array(Type.String()),
});

/** The folder of notes on who set each file. Pipelines reads only <file> itself. */
const NOTES = ".dipper";

async function exists(path: string): Promise<boolean> {
  return readFile(path).then(() => true, ifMissing(false));
}

/** Whether the file is set, and what Dipper noted when it was. */
export async function keyStatus(settingsDir: string, file: string): Promise<KeyStatus> {
  if (!(await exists(join(settingsDir, file)))) {
    return { set: false };
  }
  const text = await readFile(join(settingsDir, NOTES, file), "utf8").catch(ifMissing(undefined));
  const note = text === undefined ? undefined : jsonOrUndefined(text);
  return Value.Check(Note, note) ? { set: true, ...note } : { set: true };
}

/** The text's JSON, or undefined when it isn't JSON, as a note someone edited may not be. */
function jsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/** The hosts a form's values go to: a host in braces names the field that holds it. */
export function hostsOf(
  hosts: readonly string[],
  values?: Readonly<Record<string, unknown>>,
): string[] {
  return hosts.map((host) => {
    const field = /^\{(\w+)\}$/.exec(host)?.[1];
    if (field === undefined) {
      return host;
    }
    const value = values?.[field];
    return typeof value === "string" ? value : `the ${field.replaceAll("_", " ")} you enter`;
  });
}

/** A JSON field's object. Errors name the field and never echo the value. */
function jsonObject(field: KeyField, value: string): object {
  let object: unknown;
  try {
    object = JSON.parse(value);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }
  if (typeof object !== "object" || object === null || Array.isArray(object)) {
    throw new CommandError("invalid_input", `The ${field.label} must be a JSON object.`);
  }
  return object;
}

/** A text field's value, trimmed and matched against its pattern. */
function textValue(field: KeyField, value: string): string {
  const text = value.trim();
  if (field.pattern !== undefined && !new RegExp(`^(?:${field.pattern})$`, "u").test(text)) {
    throw new CommandError(
      "invalid_input",
      `The ${field.label} must be ${field.rule ?? "in the form the tool gives it"}.`,
    );
  }
  return text;
}

/** One field's value, checked, or undefined for an optional one left empty. */
function parsed(field: KeyField, value: string | undefined): string | object | undefined {
  if (value === undefined || value.trim() === "") {
    if (field.required) {
      throw new CommandError("invalid_input", `Enter the ${field.label}.`);
    }
    return undefined;
  }
  return field.kind === "json" ? jsonObject(field, value) : textValue(field, value);
}

/** The settings file's object, from the form's values, or invalid_input naming what is wrong. */
function settingsFrom(
  fields: readonly KeyField[],
  values: Readonly<Record<string, string>>,
): Record<string, string | object> {
  const known = new Set(fields.map((field) => field.name));
  const unknown = Object.keys(values).filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new CommandError("invalid_input", `The form has no field named ${unknown.join(", ")}.`);
  }
  const settings: Record<string, string | object> = {};
  for (const field of fields) {
    const value = parsed(field, values[field.name]);
    if (value !== undefined) {
      settings[field.name] = value;
    }
  }
  return settings;
}

/** Who writes a key, and when. */
export interface Writer {
  readonly email: string;
  readonly at: Date;
}

/**
 * Writes the preset's settings file from the form's values, readable by its owner alone, and the
 * note on who set it. Returns the status Dipper shows from then on.
 */
export async function writeKey(
  settingsDir: string,
  placement: Placement,
  values: Readonly<Record<string, string>>,
  writer: Writer,
): Promise<KeyStatus> {
  const { form } = placement.preset;
  const { file } = placement;
  if (form === undefined) {
    throw new CommandError(
      "invalid_input",
      `${file} has no form. An operator writes it in Pipelines' settings folder by hand.`,
    );
  }
  const settings = settingsFrom(form.fields, values);
  const note = {
    setBy: writer.email,
    setAt: writer.at.toISOString(),
    hosts: hostsOf(form.hosts, settings),
  };
  await mkdir(join(settingsDir, NOTES), { recursive: true });
  await writeFile(join(settingsDir, file), `${JSON.stringify(settings, null, 2)}\n`, {
    mode: 0o600,
  });
  await writeFile(join(settingsDir, NOTES, file), `${JSON.stringify(note, null, 2)}\n`);
  return { set: true, ...note };
}

/** Deletes the settings file and its note. A file that isn't there is already removed. */
export async function removeKey(settingsDir: string, file: string): Promise<void> {
  await rm(join(settingsDir, file), { force: true });
  await rm(join(settingsDir, NOTES, file), { force: true });
}
