// source.key.set at a terminal: asks for the key's fields one by one, hidden, then says where the
// key goes, as the form in the app does (concept/connectors.md#the-key).
import { readFileSync } from "node:fs";
import { KeyForm, publicHostField } from "@dipper/core/browser";
import { readOf, type Caller, type Fields } from "./caller.ts";
import { CallError } from "./io.ts";
import { ask, confirmSave, type Terminal } from "./prompt.ts";

type Field = KeyForm["fields"][number];

/** A JSON key spans lines, so it is read from the file it was downloaded as. */
function jsonFile(path: string): string {
  let text;
  try {
    text = readFileSync(path.trim(), "utf8");
    JSON.parse(text);
  } catch (error) {
    // A parser's message quotes the key.
    throw new CallError(
      "invalid_input",
      error instanceof SyntaxError
        ? `${path.trim()} isn't a JSON file.`
        : `Couldn't read ${path.trim()}.`,
    );
  }
  return text;
}

async function valueOf(field: Field, terminal: Terminal): Promise<string | undefined> {
  const { label, description, kind, required, secret } = field;
  terminal.show(`\n${label}${required ? "" : " (optional)"}: ${description}\n`);
  const what = kind === "json" ? "Path to its JSON file" : secret ? `${label} (hidden)` : label;
  for (;;) {
    const typed = (await ask(terminal, `${what}: `)).trim();
    // The terminal shows nothing typed, so say what wasn't secret.
    terminal.show(secret && kind !== "json" ? "\n" : `${typed}\n`);
    if (typed !== "") {
      return kind === "json" ? jsonFile(typed) : typed;
    }
    if (!required) {
      return undefined;
    }
    terminal.show(`${label} is required.\n`);
  }
}

/** The hosts as the person confirms them, with what they typed in place of "the store you enter". */
function hostsFor(form: KeyForm, values: Readonly<Record<string, string>>): string[] {
  return form.hosts.map((host) => {
    const match = /^the (\w[\w ]*) you enter((?:\.[a-zA-Z0-9-]+)*)$/u.exec(host);
    const field = publicHostField(form.fields, match?.[1]?.replaceAll(" ", "_"));
    const typed = field === undefined ? undefined : values[field.name];
    return typed === undefined ? host : typed + (match?.[2] ?? "");
  });
}

/** The whole input of source.key.set, with what the person types. */
export async function askSourceKey(
  { source, connection }: Fields,
  caller: Caller,
  terminal: Terminal,
): Promise<unknown> {
  const asked = { source, ...(connection === undefined ? {} : { connection }) };
  const form = await readOf(caller, "source.key.form", asked, KeyForm);
  const values: Record<string, string> = {};
  for (const field of form.fields) {
    const value = await valueOf(field, terminal);
    if (value !== undefined) {
      values[field.name] = value;
    }
  }
  const hosts = hostsFor(form, values);
  await confirmSave(
    terminal,
    `This writes ${form.file}, which ${form.sources.join(", ")} read${form.sources.length === 1 ? "s" : ""}. The key goes to ${hosts.join(", ")}.`,
  );
  return { ...asked, confirmed: { file: form.file, hosts }, values };
}
