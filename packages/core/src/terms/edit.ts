// Changes to terms.yml's text: one term added, replaced, or removed. The `yaml` package's Document
// keeps the file's comments and every other term as they were.
import { Document, isMap, isNode, isSeq, parseDocument, YAMLMap } from "yaml";
import { CommandError } from "../errors.ts";
import type { Term } from "./term.ts";
import { TERMS_FILE } from "./file.ts";
import { printYaml } from "../repo/yaml-print.ts";

/** The file's text with the term in place of the one with its id, or added at the end. */
export function putTerm(
  text: string | undefined,
  { id, title, aliases, description }: Term,
): string {
  const doc = documentOf(text);
  const node = doc.createNode({
    title,
    ...(aliases === undefined ? {} : { aliases }),
    description,
  });
  for (const item of node.items) {
    if (isSeq(item.value)) {
      item.value.flow = true;
    }
  }
  // A term already there keeps its key, and the comment above it.
  mapIn(doc).set(id, node);
  return printYaml(doc);
}

/** The file's text without the term with this id, or its comment. */
export function dropTerm(text: string, id: string): string {
  const doc = documentOf(text);
  const map = mapIn(doc);
  const first = map.items[0]?.key;
  map.delete(id);
  const next = map.items[0]?.key;
  // The first term's comment may be the file's own, so it stays, above the next term's.
  if (isNode(first) && first !== next && typeof first.commentBefore === "string" && isNode(next)) {
    const own = next.commentBefore;
    next.commentBefore =
      typeof own === "string" ? `${first.commentBefore}\n${own}` : first.commentBefore;
    next.spaceBefore = first.spaceBefore === true;
  }
  return printYaml(doc);
}

function documentOf(text: string | undefined): Document {
  const doc = text === undefined ? new Document({}) : parseDocument(text);
  doc.contents ??= new YAMLMap();
  return doc;
}

function mapIn(doc: Document): YAMLMap {
  const { contents } = doc;
  if (!isMap(contents)) {
    throw new CommandError("invalid_file", `${TERMS_FILE} isn't a list of terms by id.`);
  }
  return contents;
}
