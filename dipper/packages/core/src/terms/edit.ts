// A term's file as Dipper writes it. The `yaml` package's Document keeps the comments a person
// left in its front matter.
import { Document, isMap, isSeq, parseDocument } from "yaml";
import { MARKDOWN_PARTS } from "../parse.ts";
import { printYaml } from "../repo/yaml-print.ts";
import type { Term } from "./term.ts";

/** The term's file, over the one it has. `comment` goes above a new file's fields. */
export function printTerm(
  before: string | undefined,
  { title, topics, aliases, activation, audience, alwaysFor, description }: Omit<Term, "id">,
  comment?: string,
): string {
  const header = before === undefined ? undefined : MARKDOWN_PARTS.exec(before)?.[1];
  const doc = header === undefined ? new Document({}) : parseDocument(header);
  const fields = { type: "term", title, topics, aliases, activation, audience, alwaysFor };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) {
      doc.delete(key);
      continue;
    }
    const node = doc.createNode(value);
    if (isSeq(node) || isMap(node)) {
      node.flow = true;
    }
    doc.set(key, node);
  }
  const above = comment === undefined ? "" : `${comment.replaceAll(/^/gmu, "#")}\n`;
  return `---\n${above}${printYaml(doc)}---\n\n${description}\n`;
}
