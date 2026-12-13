import { CommandError } from "../errors.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import { fileAt, fileLog, git, type FileCommit } from "../repo/git.ts";
import { parseClientYaml } from "./client-yaml.ts";
import type { PublishedBy } from "../discover/connector-schema.ts";

interface Enabled {
  path: string[];
  enabled?: PublishedBy;
}

async function readHistory(
  repoDir: string,
  revisions: FileCommit[],
  inputs: string[][],
): Promise<Map<string, PublishedBy>> {
  const pending = new Map<string, Enabled>(inputs.map((path) => [path.join("."), { path }]));
  const result = new Map<string, PublishedBy>();
  const shallow = (await git(repoDir, ["rev-parse", "--is-shallow-repository"])).trim() === "true";
  for (const { commit, at, by } of revisions) {
    if (!pending.size) {
      break;
    }
    const text = await fileAt(repoDir, commit, CLIENT_YAML);
    const doc = parseClientYaml(text ?? "{}");
    for (const [key, entry] of pending) {
      if (doc.hasIn(entry.path)) {
        entry.enabled = { by, at };
      } else {
        if (entry.enabled) {
          result.set(key, entry.enabled);
        }
        pending.delete(key);
      }
    }
  }
  if (!shallow) {
    for (const [key, { enabled }] of pending) {
      if (enabled) {
        result.set(key, enabled);
      }
    }
  }
  return result;
}

// Only a path's most recent uninterrupted stretch counts. A later schedule edit or a removed
// and re-added source has its own commit. Never hold settings, diffs or log messages in cache.
const cache = new Map<string, Map<string, PublishedBy>>();
export async function enabledBy(
  repoDir: string,
  inputs: string[][],
): Promise<Map<string, PublishedBy>> {
  if (!inputs.length) {
    return new Map();
  }
  try {
    const revisions = await fileLog(repoDir, CLIENT_YAML);
    if (!revisions[0]) {
      return new Map();
    }
    const key = JSON.stringify([repoDir, revisions[0].commit, inputs]);
    const found = cache.get(key);
    if (found) {
      return found;
    }
    const history = await readHistory(repoDir, revisions, inputs);
    if (cache.size >= 32) {
      cache.clear();
    }
    cache.set(key, history);
    return history;
  } catch (error) {
    // An unreadable revision cannot establish the author. Don't attribute it to a later editor.
    if (error instanceof CommandError) {
      return new Map();
    }
    throw error;
  }
}
