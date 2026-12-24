// Changes single values in a settings file and leaves the rest, comments included, as it was.
import { type Document, isCollection, isScalar, parseDocument } from "yaml";
import { removeIn } from "../client-config.ts";
import { CommandError } from "../errors.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { quoted } from "../sources/client-yaml.ts";

function documentOf(text: string, file: string): Document {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new CommandError("invalid_file", `${file} isn't YAML Dipper can read.`);
  }
  return doc;
}

/** A key with nothing under it, such as `alerts:`, holds null, which can't take a setting. */
function openParents(doc: Document, path: readonly string[]): void {
  for (let end = 1; end < path.length; end += 1) {
    const parent: unknown = doc.getIn(path.slice(0, end), true);
    if (isScalar(parent) && parent.value === null) {
      doc.setIn(path.slice(0, end), doc.createNode({}));
    }
  }
}

function put(doc: Document, path: readonly string[], value: unknown): void {
  openParents(doc, path);
  const before: unknown = doc.getIn(path, true);
  if (isScalar(before) && typeof value !== "object") {
    // Setting a plain value over one keeps the comment beside it.
    doc.setIn(path, value);
    return;
  }
  const node = quoted(doc, value);
  if (isCollection(node)) {
    node.flow = isCollection(before) ? before.flow === true : Array.isArray(value);
  }
  if (isCollection(before)) {
    node.comment = before.comment ?? null;
    node.commentBefore = before.commentBefore ?? null;
  }
  doc.setIn(path, node);
}

/** Sets each dotted key in the document, or takes it out for undefined, as withValues does. */
export function setValues(doc: Document, values: ReadonlyMap<string, unknown>, kept = 0): void {
  for (const [key, value] of values) {
    const path = key.split(".");
    if (value === undefined) {
      removeIn(doc, path, kept);
    } else {
      put(doc, path, value);
    }
  }
}

/**
 * The file with each dotted key set to its value, or taken out for undefined. The mapping at the
 * first `kept` steps of each key stays even when it is left empty, such as a source that is on.
 */
export function withValues(
  text: string,
  file: string,
  values: ReadonlyMap<string, unknown>,
  kept = 0,
): string {
  const doc = documentOf(text, file);
  setValues(doc, values, kept);
  return printYaml(doc);
}
