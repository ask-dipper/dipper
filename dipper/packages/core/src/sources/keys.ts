// A source's key in Dipper Connectors' settings folder (concept/connectors.md#the-key): saved there
// from the form and never read back. Beside it, under .dipper/, Dipper records only who set it,
// when, and the hosts they confirmed, which is all it ever shows.
import Type from "typebox";
import { readField } from "../toolkit/setup-guide.ts";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { isRecord, parsedJson } from "../json.ts";
import { credentialNote, saveCredential } from "./credential-files.ts";
export { removeKey } from "./credential-files.ts";
import type { Placement } from "../toolkit/placement.ts";
import { publicHostField, type KeyForm, type KeyStatus } from "./schemas.ts";
import type { KeyField } from "../toolkit/key-field.ts";

const Note = Type.Object({
  setBy: Type.String(),
  setAt: Type.String(),
  hosts: Type.Array(Type.String()),
});

/** Without a form the command cannot verify the fields or where the key will go. */
export const noKeyForm = (file: string): string =>
  `${file} has no form. source.key.set only supports keys with a form that lists the fields and destination hosts.`;

/** Whether the file is set, and only the information the form displays. */
export async function keyStatus(settingsDir: string, file: string): Promise<KeyStatus> {
  const { set, text } = await credentialNote(settingsDir, file);
  // Someone may have edited the note, so it may not be JSON.
  const note = text === undefined ? undefined : parsedJson(text);
  if (!Value.Check(Note, note)) {
    return { set };
  }
  return { set, setBy: note.setBy, setAt: note.setAt, hosts: note.hosts };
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
  const object = parsedJson(value);
  if (!isRecord(object)) {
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
  readonly target: "library" | "pipe";
  readonly email: string;
  readonly at: Date;
  readonly confirmed: Pick<KeyForm, "file" | "hosts">;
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
    throw new CommandError("invalid_input", noKeyForm(file));
  }
  // A pasted web address counts as the value it stands for, wherever the key is entered.
  const read = Object.fromEntries(
    Object.entries(values).map(([name, text]) => [name, readField(form.setup, name, text)]),
  );
  const settings = settingsFrom(form.fields, read);
  const hosts = hostsOf(form, settings);
  checkDestination(writer.confirmed, file, hosts);
  const note = {
    setBy: writer.email,
    setAt: writer.at.toISOString(),
    hosts,
  };
  const pipeHosts = writer.target === "pipe" ? hosts : undefined;
  await saveCredential(
    settingsDir,
    file,
    settings,
    `${JSON.stringify(note, null, 2)}\n`,
    pipeHosts,
  );
  return { set: true, ...note };
}
