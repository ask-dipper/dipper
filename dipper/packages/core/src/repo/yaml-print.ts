// Prints a YAML Document that a command changed, such as an app file, events.yaml, or a skill's front matter,
// the way the client repo's files are written, so lines the change didn't touch stay as they were.
import { visit, YAMLSeq, type Document } from "yaml";

/**
 * For making YAML from data. The yaml library writes a list or map that appears twice as an anchor
 * and an alias, &a1 and *a1, which people don't expect in a file. This writes it in full each time.
 */
export const WRITTEN_OUT = { aliasDuplicateObjects: false } as const;

/** Prints flow lists without padding, [a, b], as Prettier writes them, so other lines stay. */
export function printYaml(doc: Document): string {
  visit(doc, {
    Seq: (_, node) =>
      node.flow !== true || node instanceof FlowSeq
        ? undefined
        : Object.assign(new FlowSeq(), node),
  });
  return doc.toString({ lineWidth: 100 });
}

/**
 * Prints as Prettier writes YAML, so lines an op doesn't touch stay the same: lines up to 100
 * characters, a trailing comma in a flow collection that spans lines, and [a, b] but { a: b }.
 * Unlike printYaml, it sets the document's own print options, as app and hub files are written.
 */
export function keepFormat(doc: Document): void {
  doc.schema.toStringOptions = { lineWidth: 100, trailingComma: true };
  visit(doc, {
    Seq: (_, node) =>
      node instanceof FlowSeq ? undefined : Object.assign(new FlowSeq(doc.schema), node),
  });
}

/** The yaml library pads every flow collection or none. This list leaves out the padding: [a, b]. */
class FlowSeq extends YAMLSeq {
  override toString(...args: Parameters<YAMLSeq["toString"]>): string {
    const text = super.toString(...args);
    return text.startsWith("[ ") ? `[${text.slice(2, -2)}]` : text;
  }
}

/** A part of the file's YAML, with where its text starts and ends. */
interface Ranged {
  readonly range?: readonly number[] | null;
}

/** Where the line that holds the node's last character ends, past its newline. */
export function lineEnd(text: string, node: Ranged): number {
  let last = node.range?.[1] ?? text.length;
  while (last > 0 && /\s/.test(text.charAt(last - 1))) {
    last -= 1;
  }
  const newline = text.indexOf("\n", last);
  return newline === -1 ? text.length : newline + 1;
}
