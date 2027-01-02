// A client's own pipe as it is published (concept/connectors.md#a-published-pipe): the file the
// client repo holds, pipes/<pipe>.yaml, which Dipper Connectors reads at each load, with pipes/<pipe>.py
// where a resource names a Python function. A pipe names its secrets and never holds one, so the
// file reads back whole. A file someone wrote by hand may break that rule: then what looks like a
// secret is masked and the broken rules are named.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import type { Context } from "../command.ts";
import { repoText } from "../repo/files.ts";
import { ifMissing } from "../errors.ts";
import { readDocument } from "../parse.ts";
import { redacted } from "../privacy/redact.ts";
import { PIPES_FOLDER, pipeCodeFile, pipeFile, pipeProblems } from "./draft.ts";
import { PipeDraft, secretsOf } from "./schema.ts";

/** What the pipe's file holds: a draft without its name, description, key form, and code. */
const Written = Type.Omit(PipeDraft, ["pipe", "description", "keys", "code"]);

/** A published pipe, as source.pipe.get returns it. */
export interface Published {
  readonly pipe: string;
  readonly file: string;
  readonly description?: string;
  readonly text: string;
  readonly hosts: string[];
  readonly settings: string[];
  readonly code_file?: string;
  readonly code?: string;
  readonly problems?: string[];
}

/** The file's settings and its leading comment, or nothing where it isn't YAML's mapping. */
function parsed(text: string): { written: unknown; description?: string } {
  const document = parseDocument(text);
  const description = document.commentBefore?.trim();
  const read = readDocument(document);
  return {
    written: "problems" in read ? undefined : read.value,
    ...(description === undefined || description === "" ? {} : { description }),
  };
}

/** What the file says, checked against Dipper Connectors' rules, as far as it can be read. */
function understood(
  pipe: string,
  { written, description }: ReturnType<typeof parsed>,
  code: string | undefined,
): Pick<Published, "hosts" | "settings" | "problems"> {
  if (!Value.Check(Written, written)) {
    return {
      hosts: [],
      settings: [],
      problems: [
        `${pipeFile(pipe)} doesn't read as a pipe's settings, so Dipper Connectors refuses it.`,
      ],
    };
  }
  const named = { ...written, pipe, description: description ?? pipe, keys: [] };
  const settings = secretsOf(named);
  // A published file has no key form: every setting it names had a field when it was drafted.
  const keys = settings.map((name) => ({ name, label: name, description: name }));
  const problems = pipeProblems({ ...named, keys, ...(code === undefined ? {} : { code }) });
  return { hosts: written.hosts, settings, ...(problems.length > 0 ? { problems } : {}) };
}

/** The pipe as the client repo holds it, or undefined when it holds none by that name. */
export async function readPublished(
  { repoDir }: Pick<Context, "repoDir">,
  pipe: string,
): Promise<Published | undefined> {
  const text = await repoText(repoDir, pipeFile(pipe));
  if (text === undefined) {
    return undefined;
  }
  const code = await repoText(repoDir, pipeCodeFile(pipe));
  const read = parsed(text);
  const found = understood(pipe, read, code);
  const sound = found.problems === undefined;
  return {
    pipe,
    file: pipeFile(pipe),
    ...(read.description === undefined ? {} : { description: read.description }),
    text: sound ? text : redacted(text),
    ...found,
    ...(code === undefined
      ? {}
      : { code_file: pipeCodeFile(pipe), code: sound ? code : redacted(code) }),
  };
}

/** The names of the pipes the client repo holds, in order. */
export async function publishedPipes({ repoDir }: Pick<Context, "repoDir">): Promise<string[]> {
  const files = await readdir(join(repoDir, PIPES_FOLDER)).catch(ifMissing<string[]>([]));
  return files
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => file.slice(0, -".yaml".length))
    .filter((name) => Value.Check(PipeDraft.properties.pipe, name))
    .sort();
}
