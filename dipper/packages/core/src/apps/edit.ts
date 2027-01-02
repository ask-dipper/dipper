// Changes to an app file's settings: its top-level keys, such as title and access. The `yaml`
// package's Document keeps comments and key order (concept/apps.md#app-file). The file prints as
// publishing prints it, so a hand-written file's spacing and quotes may change.
import { isDeepStrictEqual } from "node:util";
import type { App, Workbook } from "@dipper/contracts";
import { isMap, isNode, isScalar, parseDocument, type Document, type YAMLMap } from "yaml";
import { CommandError } from "../errors.ts";
import { keepFormat, WRITTEN_OUT } from "../repo/yaml-print.ts";
import { workbookDocument } from "./workbook/file.ts";

/** A setting's value: text, a flag, or who sees the app or archived it, written on one line. */
type SettingValue =
  string | boolean | Workbook | NonNullable<App["access"]> | NonNullable<App["archived"]>;

/** One top-level key's new value. Without a value, the key is removed. */
export interface KeyChange {
  readonly key: string;
  readonly value?: SettingValue | undefined;
}

/** Where a new key goes: after the keys listed before it here, as the spec's example orders them. */
const KEY_ORDER = [
  "id",
  "title",
  "description",
  "icon",
  "color",
  "folder",
  "owner",
  "locked",
  "archived",
  "access",
  "analysis",
  "inputs",
  "datasets",
  "layout",
];

/**
 * The app file's text with the changes made, or the same text when they change no value. Throws
 * unless the file is YAML with one top-level key on each line.
 */
export function editYaml(text: string, changes: readonly KeyChange[]): string {
  // A settings-only edit still needs every original cell node and comment.
  const doc = changes.some(({ key }) => key === "workbook")
    ? workbookDocument(text)
    : parseDocument(text);
  const settings = settingsOf(doc, changes);
  const before: unknown = doc.toJS();
  for (const change of changes) {
    applyChange(doc, settings, change);
  }
  if (isDeepStrictEqual(doc.toJS(), before)) {
    return text;
  }
  keepFormat(doc);
  return doc.toString();
}

function settingsOf(doc: Document, changes: readonly KeyChange[]): YAMLMap {
  const { contents } = doc;
  if (doc.errors.length === 0 && isMap(contents) && contents.flow !== true) {
    return contents;
  }
  const keys = changes.map(({ key }) => key).join(" and ");
  throw new CommandError(
    "invalid_file",
    `Dipper can't change ${keys} in this file. Write it as YAML, with each top-level key on its own line.`,
  );
}

function applyChange(doc: Document, settings: YAMLMap, { key, value }: KeyChange): void {
  const at = settings.items.findIndex((pair) => nameOf(pair.key) === key);
  if (value === undefined) {
    if (at !== -1) {
      remove(settings, at);
    }
    return;
  }
  const node = doc.createNode(value, { ...WRITTEN_OUT, flow: key !== "workbook" });
  const pair = settings.items[at];
  if (pair === undefined) {
    settings.items.splice(insertAt(settings, key), 0, doc.createPair(key, node));
    return;
  }
  // The comment on the value's line stays with the new value.
  node.comment = isNode(pair.value) ? (pair.value.comment ?? null) : null;
  // YAML stores a comment on the workbook: line before the block map.
  if (key === "workbook" && isNode(pair.value)) {
    node.commentBefore = pair.value.commentBefore ?? null;
  }
  pair.value = node;
}

/** Removes the pair and the comment on its line. Comments above it stay, above the next key. */
function remove(settings: YAMLMap, at: number): void {
  const [pair] = settings.items.splice(at, 1);
  const above = isNode(pair?.key) ? pair.key.commentBefore : undefined;
  if (above === undefined || above === null) {
    return;
  }
  const next = settings.items[at]?.key;
  if (isNode(next)) {
    next.commentBefore = [above, next.commentBefore].filter(Boolean).join("\n");
  } else {
    settings.comment = [above, settings.comment].filter(Boolean).join("\n");
  }
}

function nameOf(key: unknown): unknown {
  return isScalar(key) ? key.value : key;
}

/** After the last key that comes before the new one, or at the end. */
function insertAt(settings: YAMLMap, key: string): number {
  const ranks = settings.items.map((pair) => {
    const name = nameOf(pair.key);
    return typeof name === "string" ? KEY_ORDER.indexOf(name) : -1;
  });
  const earlier = Math.max(-1, ...ranks.filter((rank) => rank < KEY_ORDER.indexOf(key)));
  return earlier === -1 ? settings.items.length : ranks.indexOf(earlier) + 1;
}
