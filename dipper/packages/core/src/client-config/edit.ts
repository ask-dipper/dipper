// How a command changes dipper.config.yaml: the rest of the file and its comments stay, and a change
// Dipper couldn't read back is refused (concept/edit-lifecycle.md).
import { isMap, parseDocument, type Document } from "yaml";
import { canonical } from "../json.ts";
import { withRepoChange } from "../model/change-repo.ts";
import type { Context } from "../command.ts";
import { checkClientConfig, readClientConfig, type ClientConfig } from "../context.ts";
import { CommandError } from "../errors.ts";
import { printYaml } from "../repo/yaml-print.ts";

export const CONFIG_FILE = "dipper.config.yaml";

/** The text's settings. Throws a CommandError that says what is wrong with it, if anything is. */
export async function checkConfig(
  repoDir: string,
  text: string,
  about: string,
): Promise<ClientConfig> {
  try {
    return await checkClientConfig(repoDir, text);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw new CommandError("invalid_file", `${about} ${why}`);
  }
}

/** Removes what is at the path, if anything, and each map this leaves empty, but the top `keep`. */
export function removeIn(doc: Document, path: readonly string[], keep = path.length - 1): void {
  if (!doc.hasIn(path)) {
    return;
  }
  doc.deleteIn(path);
  for (let length = path.length - 1; length > keep; length -= 1) {
    const above = doc.getIn(path.slice(0, length));
    if (!isMap(above) || above.items.length > 0) {
      return;
    }
    doc.deleteIn(path.slice(0, length));
  }
}

/** What an edit did: the commit's one line, and what to return. */
interface ConfigEdited<T> {
  readonly message: string;
  readonly result: T;
}

/** What else a change does, with the write lock held. */
export interface Around<T> {
  /** Throws to refuse the settings the edit would leave. */
  readonly check?: (after: ClientConfig, before: ClientConfig, result: T) => Promise<void>;
  /** What is kept beside the file, such as a key, changes with it. */
  readonly afterWrite?: (result: T) => Promise<void>;
}

/**
 * Hands the file's document and its settings to `edit`, which changes the document or throws to
 * refuse, then commits it as the person.
 */
export async function editClientConfig<T>(
  context: Context,
  edit: (doc: Document, config: ClientConfig) => ConfigEdited<T> | Promise<ConfigEdited<T>>,
  { check, afterWrite }: Around<T> = {},
): Promise<T> {
  return withRepoChange(context, async (change) => {
    const result = await change(CONFIG_FILE, async (before = "") => {
      await checkConfig(context.repoDir, before, `Fix ${CONFIG_FILE} first.`);
      const doc = parseDocument(before);
      const was = canonical(doc.toJS());
      const config = await readClientConfig(context.repoDir);
      const edited = await edit(doc, config);
      if (canonical(doc.toJS()) === was) {
        return { text: before, ...edited };
      }
      const text = printYaml(doc);
      const after = await checkConfig(context.repoDir, text, "This can't be saved.");
      await check?.(after, config, edited.result);
      return { text, ...edited };
    });
    await afterWrite?.(result);
    return result;
  });
}
