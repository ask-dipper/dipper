// A source's key from the terminal (concept/connectors.md#the-key). source.key.set asks for each
// field its form has, showing nothing of a secret one as it is typed, then for the hosts the key
// goes to. A script passes the whole input with --input-file, or on standard input. A key never
// comes from the command line, which shells keep and other programs can read.
import { readFile } from "node:fs/promises";
import {
  displayedHosts,
  failure,
  keyRequestOf,
  parseKeyForm,
  type Envelope,
  type KeyForm,
} from "@dipper/core";

/** Asks the person. Each answers undefined when they cancel. */
export interface Prompter {
  readonly text: (question: string) => Promise<string | undefined>;
  /** Asks for a secret, and shows nothing of what is typed. */
  readonly hidden: (question: string) => Promise<string | undefined>;
}

interface KeyEntry {
  /** Runs a command as the person, wherever this CLI runs its commands. */
  readonly run: (name: string, input: unknown) => Promise<Envelope>;
  readonly prompt: Prompter | undefined;
  readonly say: (text: string) => void;
}

type Failure = Extract<Envelope, { ok: false }>;
type Field = KeyForm["fields"][number];

const CANCELLED = failure("invalid_input", "Canceled. No key was saved.");

/** Whether a command line holds a key, whatever else is wrong with its JSON. */
export function keyInArgument(name: string, text: string | undefined): boolean {
  return name === "source.key.set" && text?.includes('"values"') === true;
}

function questionFor({ label, description, kind, required }: Field): string {
  const about = `${label}: ${description}${required ? "" : " Press Enter to leave it out."}\n`;
  return `${about}${kind === "json" ? "Path to the JSON file" : label}: `;
}

/** The text of the JSON file at this path. A terminal can't take a pasted file of many lines. */
async function fileAt(path: string): Promise<string | Failure> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      return failure("invalid_input", `Couldn't read ${path}: ${String(error.code)}.`);
    }
    throw error;
  }
}

async function valueOf(field: Field, prompt: Prompter): Promise<string | Failure> {
  const question = questionFor(field);
  if (field.kind === "json") {
    const path = (await prompt.text(question))?.trim();
    return path === undefined ? CANCELLED : path === "" ? "" : fileAt(path);
  }
  const typed = await (field.secret ? prompt.hidden(question) : prompt.text(question));
  return typed ?? CANCELLED;
}

/** The person's yes to where the key goes, as the form on the web shows it before they save. */
async function agreed(prompt: Prompter, file: string, hosts: readonly string[]): Promise<boolean> {
  const answer = await prompt.text(
    `Save this key to ${file}, which sends it only to ${hosts.join(", ")}? Type yes to save: `,
  );
  return answer?.trim().toLowerCase() === "yes";
}

async function askFor(
  form: KeyForm,
  prompt: Prompter,
): Promise<{ values: Record<string, string>; hosts: string[] } | Failure> {
  const values: Record<string, string> = {};
  for (const field of form.fields) {
    const value = await valueOf(field, prompt);
    if (typeof value !== "string") {
      return value;
    }
    if (value !== "") {
      values[field.name] = value;
    }
  }
  const hosts = displayedHosts(form, values);
  return (await agreed(prompt, form.file, hosts)) ? { values, hosts } : CANCELLED;
}

/** source.key.set's input: as given when it holds the key, else with what the person enters. */
export async function keyInput(
  input: unknown,
  { run, prompt, say }: KeyEntry,
): Promise<{ readonly ok: true; readonly input: unknown } | Failure> {
  const wanted = keyRequestOf(input);
  if (wanted === undefined) {
    return { ok: true, input };
  }
  if (prompt === undefined) {
    return failure(
      "invalid_input",
      "There is no terminal to ask for the key on. Pass the whole input with --input-file, or on standard input with --input-file -.",
    );
  }
  const opened = await run("source.key.form", wanted);
  if (!opened.ok) {
    return opened;
  }
  const form = parseKeyForm(opened.result);
  if (form.sources.length > 1) {
    say(`This key is shared by ${form.sources.join(", ")}.`);
  }
  const entered = await askFor(form, prompt);
  if ("ok" in entered) {
    return entered;
  }
  const { values, hosts } = entered;
  return { ok: true, input: { ...wanted, values, confirmed: { file: form.file, hosts } } };
}
