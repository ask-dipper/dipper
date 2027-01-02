// Changes single values in a settings file and leaves the rest, comments included, as it was.
import {
  type Alias,
  type Document,
  isCollection,
  isMap,
  isScalar,
  type Node,
  parseDocument,
  Scalar,
  Schema,
  visit,
} from "yaml";
import { CommandError } from "../errors.ts";
import { printYaml, WRITTEN_OUT } from "./yaml-print.ts";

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

// Connectors reads YAML 1.1, where headings such as No and 10:20 are a boolean and a
// number. Quote just the strings being written, not other settings in the same file.
const LOADER_TYPES = new Schema({ schema: "yaml-1.1" }).tags.flatMap((tag) =>
  tag.default === true && tag.test !== undefined ? [tag.test] : [],
);

function quoteText(scalar: Scalar): void {
  const { value } = scalar;
  if (
    typeof value === "string" &&
    (/^\d{4}-\d{2}-\d{2}/u.test(value) || LOADER_TYPES.some((pattern) => pattern.test(value)))
  ) {
    scalar.type = Scalar.QUOTE_DOUBLE;
  }
}

/** The block as a YAML node, with text kept as text by both YAML readers. */
export function quoted(doc: Document, block: unknown): Node {
  const node = doc.createNode(block, WRITTEN_OUT);
  visit(node, {
    Scalar(_key, scalar) {
      quoteText(scalar);
    },
  });
  return node;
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

function put(doc: Document, path: readonly string[], value: unknown): void {
  openParents(doc, path);
  const before: unknown = doc.getIn(path, true);
  if (isScalar(before) && typeof value !== "object") {
    // Setting a plain value over one keeps the comment beside it.
    doc.setIn(path, value);
    quoteText(before);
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

/** Refuses a change that took out a value the file uses again by its anchor, which can't be written. */
function mustKeepAnchors(doc: Document): void {
  const lost: Alias[] = [];
  visit(doc, {
    Alias(_key, alias) {
      if (alias.resolve(doc) === undefined) {
        lost.push(alias);
      }
    },
  });
  const [first] = lost;
  if (first !== undefined) {
    throw new CommandError(
      "conflict",
      `The file uses a value this changes again, as *${first.source}. Write that value out where *${first.source} is, then try again.`,
    );
  }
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
  mustKeepAnchors(doc);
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
