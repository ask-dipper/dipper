// A source's key in Pipelines' settings folder (concept/connectors.md#the-key): saved there
// from the form and never read back. Beside it, under .dipper/, Dipper records only who set it,
// when, and the hosts they confirmed, which is all it ever shows.
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import type { Placement } from "./placement.ts";
import { publicHostField, type KeyField, type KeyForm, type KeyStatus } from "./schemas.ts";

const Note = Type.Object({
  setBy: Type.String(),
  setAt: Type.String(),
  hosts: Type.Array(Type.String()),
});

/** The folder of notes on who set each file. Pipelines reads only <file> itself. */
const NOTES = ".dipper";

async function exists(path: string): Promise<boolean> {
  return stat(path).then((entry) => entry.isFile(), ifMissing(false));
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

/** Only a public text field may become part of a hostname, including in a saved note. */
export function hostsOf(
  form: Pick<KeyForm, "hosts" | "fields">,
  values?: Readonly<Record<string, unknown>>,
): string[] {
  return form.hosts.map((host) => {
    if (/^[a-zA-Z0-9.-]+$/u.test(host)) {
      return host;
    }
    const match = /^\{(\w+)\}((?:\.[a-zA-Z0-9-]+)*)$/u.exec(host);
    const name = match?.[1];
    const field = publicHostField(form.fields, name);
    if (field === undefined) {
      throw new CommandError(
        "upstream",
        "The key form must name only public text fields in its hosts.",
      );
    }
    const value = values?.[field.name];
    const label =
      typeof value === "string" ? value : `the ${field.name.replaceAll("_", " ")} you enter`;
    return label + (match?.[2] ?? "");
  });
}

/** A changed draft or library entry needs fresh confirmation on a new form. */
function checkDestination(
  confirmed: Writer["confirmed"],
  file: string,
  hosts: readonly string[],
): void {
  if (
    file !== confirmed.file ||
    hosts.length !== confirmed.hosts.length ||
    hosts.some((host, index) => host !== confirmed.hosts[index])
  ) {
    throw new CommandError(
      "conflict",
      "The destination for this key changed. Open a new key form and check the hosts before saving.",
    );
  }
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

/** Who writes a key, when, and the destination they saw in the form. */
export interface Writer {
  readonly email: string;
  readonly at: Date;
  readonly confirmed: Pick<KeyForm, "file" | "hosts">;
}

/** A setgid directory opts into sharing with its Dagster group instead of only the file owner. */
async function sharingGroup(settingsDir: string): Promise<number | undefined> {
  const folder = await stat(settingsDir);
  if ((folder.mode & 0o2000) === 0) {
    return undefined;
  }
  if ((folder.mode & 0o7777) !== 0o2750) {
    throw new CommandError(
      "invalid_file",
      "The source credentials folder must have mode 2750 to share keys with Dagster’s group.",
    );
  }
  return folder.gid;
}

/** Publish a complete key, with its final permissions, in one rename. */
async function saveSettings(settingsDir: string, file: string, text: string): Promise<void> {
  const group = await sharingGroup(settingsDir);
  const path = join(settingsDir, file);
  const before = await lstat(path).catch(ifMissing(undefined));
  if (before !== undefined && !before.isFile()) {
    throw new CommandError("invalid_file", `${file} must be a regular file to replace its key.`);
  }
  if (group === undefined && before !== undefined && (before.mode & 0o077) !== 0) {
    throw new CommandError(
      "invalid_file",
      `Set up the folder for Dagster group access before replacing the shared key in ${file}.`,
    );
  }
  const staging = await mkdtemp(join(settingsDir, ".pending-key-"));
  try {
    const staged = join(staging, file);
    const mode = group === undefined ? 0o600 : 0o640;
    await writeFile(staged, text, { mode: 0o600, flag: "wx" });
    await chmod(staged, mode);
    const saved = await stat(staged);
    if ((saved.mode & 0o777) !== mode || (group !== undefined && saved.gid !== group)) {
      throw new CommandError("invalid_file", `Could not safely set the permissions for ${file}.`);
    }
    await rename(staged, path);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Writes the form's settings and the note on who set them. Returns only the public status. */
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
  const hosts = hostsOf(form, settings);
  checkDestination(writer.confirmed, file, hosts);
  const note = {
    setBy: writer.email,
    setAt: writer.at.toISOString(),
    hosts,
  };
  await mkdir(join(settingsDir, NOTES), { recursive: true, mode: 0o700 });
  await saveSettings(settingsDir, file, `${JSON.stringify(settings, null, 2)}\n`);
  await writeFile(join(settingsDir, NOTES, file), `${JSON.stringify(note, null, 2)}\n`);
  return { set: true, ...note };
}

/** Deletes the settings file and its note. A file that isn't there is already removed. */
export async function removeKey(settingsDir: string, file: string): Promise<void> {
  await rm(join(settingsDir, file), { force: true });
  await rm(join(settingsDir, NOTES, file), { force: true });
}
