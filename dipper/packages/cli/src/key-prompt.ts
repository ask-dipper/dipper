// source.key.set at a terminal: asks for the key's fields one by one, hidden, then says where the
// key goes, as the form in the app does (concept/connectors.md#the-key).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { KeyForm, displayedHosts } from "@dipper/core/browser";
import { readOf, type Caller, type Fields } from "./caller.ts";
import { CallError } from "./io.ts";
import { ask, confirmSave, type Terminal } from "./prompt.ts";

type Field = KeyForm["fields"][number];

/** Accept a pasted or dragged filename without ever running it through a shell. */
function keyPath(typed: string, home = homedir()): string {
  const path = typed.replace(/^(['"])(.*)\1$/u, "$2").replaceAll("\\ ", " ");
  return path.startsWith("~/") ? join(home, path.slice(2)) : path;
}

/** A JSON key spans lines, so it is read from the file it was downloaded as. */
function jsonFile(path: string): string {
  let text;
  try {
    text = readFileSync(path, "utf8");
    JSON.parse(text);
  } catch (error) {
    // Even the filename may be a key the person pasted by mistake.
    throw new CallError(
      "invalid_input",
      error instanceof SyntaxError
        ? "The key file isn't valid JSON."
        : "Couldn't read the key file. Give the path to the JSON file, not its contents.",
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
    terminal.show(secret || kind === "json" ? "\n" : `${typed}\n`);
    if (typed !== "") {
      return kind === "json" ? jsonFile(keyPath(typed, terminal.home)) : typed;
    }
    if (!required) {
      return undefined;
    }
    terminal.show(`${label} is required.\n`);
  }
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
  const hosts = displayedHosts(form, values);
  await confirmSave(
    terminal,
    `This writes ${form.file}, which ${form.sources.join(", ")} read${form.sources.length === 1 ? "s" : ""}. The key goes to ${hosts.join(", ")}.`,
  );
  return { ...asked, confirmed: { file: form.file, hosts }, values };
}
