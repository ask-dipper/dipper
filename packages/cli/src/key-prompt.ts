// source.key.set at a terminal: asks for the key's fields one by one, hidden, after showing where
// the key goes, as the form in the app does (concept/connectors.md#the-key). In a script the input
// comes from --input-file or stdin. The key never belongs in an argument, which the shell's history
// keeps.
import { readFileSync } from "node:fs";
import { fits, KeyForm, publicHostField } from "@dipper/core/browser";
import type { Caller } from "./caller.ts";
import { CallError, complain, type Output } from "./io.ts";
import { ask, isTerminal, type Terminal } from "./prompt.ts";

export const KEY_COMMAND = "source.key.set";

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

async function promptedInput(
  asked: { readonly source: string; readonly connection?: string },
  caller: Caller,
  terminal: Terminal,
): Promise<unknown> {
  const answer = await caller.call("source.key.form", asked);
  if (!answer.ok) {
    throw new CallError(answer.error.code, answer.error.message);
  }
  const form = answer.result;
  if (!fits(KeyForm, form)) {
    throw new CallError("upstream", "source.key.form answered in a form this CLI can't read.");
  }
  const values: Record<string, string> = {};
  for (const field of form.fields) {
    const value = await valueOf(field, terminal);
    if (value !== undefined) {
      values[field.name] = value;
    }
  }
  const hosts = hostsFor(form, values);
  terminal.show(
    `\nThis writes ${form.file}, which ${form.sources.join(", ")} read${form.sources.length === 1 ? "s" : ""}. The key goes to ${hosts.join(", ")}.\n`,
  );
  const yes = (await ask(terminal, "Save it? Type yes: ")).trim().toLowerCase();
  terminal.show(`${yes}\n`);
  if (yes !== "yes" && yes !== "y") {
    throw new CallError("invalid_input", "Stopped. Nothing was saved.");
  }
  return { ...asked, confirmed: { file: form.file, hosts }, values };
}

const isFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/** Where the key is asked for. A script has no terminal to type it at. */
function terminalOf({ streams, prompt, err }: Output): Terminal {
  const input = streams?.input;
  if (input === undefined || !isTerminal(input)) {
    throw new CallError(
      "invalid_input",
      `Run ${KEY_COMMAND} in a terminal to type the key, or give the whole input with --input-file.`,
    );
  }
  return { input, show: prompt ?? err };
}

/** The input to send: as given when it holds the key, and otherwise with what the person types. */
export async function keyInput(
  { input, inArgument }: { readonly input: unknown; readonly inArgument: boolean },
  caller: Caller,
  io: Output,
): Promise<unknown> {
  if (!isFields(input)) {
    return input;
  }
  if ("values" in input) {
    if (inArgument) {
      complain(
        io,
        "the key is in this command line, so your shell's history has it. Leave out values to type it hidden, or use --input-file.",
      );
    }
    return input;
  }
  const { source, connection } = input;
  if (typeof source !== "string") {
    return input;
  }
  const asked = { source, ...(typeof connection === "string" ? { connection } : {}) };
  return promptedInput(asked, caller, terminalOf(io));
}
