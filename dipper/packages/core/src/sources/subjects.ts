// client.yaml's closed block schemas take no metadata. Anchor the installation's
// key, not its value (which can be null or replaced wholesale). YAML readers see
// exactly the original settings. A rewrite that drops anchors loses the link;
// only an explicit backfill can give that installation another ID.
import { isMap, isScalar, parseDocument, type Document, type Scalar } from "yaml";
import { CommandError } from "../errors.ts";
import { CLIENT_YAML } from "../loads/client-yaml.ts";
import type { RepoChange } from "../repo/files.ts";
import { newSubjectId, subjectIdOf, type SubjectEntry } from "../repo/subject.ts";
import type { StoredId } from "../repo/subject-check.ts";
import { parseClientYaml, withSource } from "../toolkit/client-yaml.ts";

const PREFIX = "dipper_source_";

function keyAt(doc: Document, path: readonly string[]): Scalar | undefined {
  const parent: unknown = doc.getIn(path.slice(0, -1), true);
  if (!isMap(parent)) {
    return undefined;
  }
  const key = parent.items.find(
    (pair) => isScalar(pair.key) && pair.key.value === path.at(-1),
  )?.key;
  return isScalar(key) ? key : undefined;
}

/** A new listing gets a new identity. A failed removal restores the original anchor, if any. */
export function withInstallation(
  text: string | undefined,
  path: readonly string[],
  block: unknown,
  restore?: { readonly before: string | undefined },
): string {
  const added = withSource(text, path, block);
  const anchor =
    restore === undefined
      ? PREFIX + newSubjectId()
      : keyAt(parseClientYaml(restore.before), path)?.anchor;
  if (anchor === undefined) {
    return added;
  }
  const start = keyAt(parseClientYaml(added), path)?.range?.[0];
  if (start === undefined) {
    throw new CommandError("invalid_file", "Cannot identify the new source in client.yaml.");
  }
  return anchored(added, start, anchor);
}

/** Splice only the anchor, preserving unrelated comments, spelling and whitespace. */
function anchored(text: string, start: number, anchor: string): string {
  return `${text.slice(0, start)}&${anchor} ${text.slice(start)}`;
}

export interface Installation {
  readonly name: string;
  readonly key: Scalar;
  readonly visible: boolean;
  readonly configured: boolean;
}

export function installationAt(
  doc: Document,
  path: readonly string[],
  configured: boolean,
  allowed: boolean,
): Installation[] {
  const key = keyAt(doc, path);
  // Even without a usable contract, a previously assigned ID must count
  // against duplicates. Never guess which unmarked keys are installations.
  if (!key || (!configured && key.anchor?.startsWith(PREFIX) !== true)) {
    return [];
  }
  const name = path[0] === "pipes" ? `pipe.${path.slice(1).join(".")}` : path.slice(1).join(".");
  return [{ name, key, configured, visible: configured && allowed }];
}

export function installationSubject({ name, key, visible }: Installation): SubjectEntry {
  return {
    kind: "source",
    name,
    visible,
    id:
      key.anchor?.startsWith(PREFIX) === true
        ? subjectIdOf(key.anchor.slice(PREFIX.length))
        : undefined,
  };
}

/** Every ID client.yaml holds, for the repo check. Needs no contract: only Dipper writes these
 * anchors, so one marks an installation. */
export function storedSourceIds(text: string): StoredId[] {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    return [];
  }
  const under = (path: readonly string[], deeper: boolean): StoredId[] => {
    const map: unknown = doc.getIn(path, true);
    return (isMap(map) ? map.items : []).flatMap(({ key }) => {
      if (!isScalar(key)) {
        return [];
      }
      const at = [...path, String(key.value)];
      const held: StoredId[] =
        key.anchor?.startsWith(PREFIX) === true
          ? [
              {
                kind: "source",
                file: CLIENT_YAML,
                holder: at.join("."),
                value: key.anchor.slice(PREFIX.length),
              },
            ]
          : [];
      return deeper ? [...held, ...under(at, false)] : held;
    });
  };
  return [...under(["sources"], true), ...under(["pipes"], false)];
}

export function prepareInstallations(text: string, entries: readonly Installation[]): RepoChange[] {
  const starts = new Set<number>();
  for (const { key, configured } of entries) {
    // Never repurpose an existing anchor: an alias may refer to it.
    const start = key.range?.[0];
    if (configured && key.anchor === undefined && start !== undefined) {
      starts.add(start);
    }
  }
  if (!starts.size) {
    return [];
  }
  let updated = text;
  for (const start of [...starts].toSorted((a, b) => b - a)) {
    updated = anchored(updated, start, PREFIX + newSubjectId());
  }
  parseClientYaml(updated);
  return [{ file: CLIENT_YAML, text: updated }];
}
