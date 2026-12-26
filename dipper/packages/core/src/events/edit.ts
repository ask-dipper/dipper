// Changes to events.yaml's text: one event added, replaced, or removed. The `yaml` package's
// Document keeps the file's comments and every other event as they were.
import {
  Document,
  isMap,
  isNode,
  isSeq,
  parseDocument,
  YAMLSeq,
  type Node,
  type YAMLMap,
} from "yaml";
import { CommandError } from "../errors.ts";
import type { Event } from "./event.ts";
import { EVENTS_FILE } from "./file.ts";
import { printYaml, WRITTEN_OUT } from "../repo/yaml-print.ts";

/** The file's text with the event in place of the one with its id, or added at the end. */
export function putEvent(text: string | undefined, event: Event): string {
  const doc = documentOf(text);
  const list = listIn(doc);
  const node = eventNode(doc, event);
  const index = indexOf(list, event.id);
  const old = index === undefined ? undefined : list.items[index];
  if (index === undefined) {
    list.items.push(node);
  } else {
    // A comment above the first event sits on that event, and stays above its replacement.
    if (isNode(old) && typeof old.commentBefore === "string") {
      node.commentBefore = old.commentBefore;
    }
    if (isNode(old) && old.spaceBefore === true) {
      node.spaceBefore = true;
    }
    list.items[index] = node;
  }
  return printYaml(doc);
}

/** The file's text without the event with this id. */
export function dropEvent(text: string, id: string): string {
  const doc = documentOf(text);
  const list = listIn(doc);
  const index = indexOf(list, id);
  if (index !== undefined) {
    const [old] = list.items.splice(index, 1);
    // The first event's comment may be the file's own, so it stays, above the next event's. A
    // later event's comment is about that event, and goes with it.
    if (index === 0 && isNode(old) && typeof old.commentBefore === "string") {
      keepComment(list, old.commentBefore, old.spaceBefore === true);
    }
  }
  return printYaml(doc);
}

/** Puts a removed first event's comment above the next event's own, or above an empty list. */
function keepComment(list: YAMLSeq, comment: string, spaceBefore: boolean): void {
  const next = list.items[0];
  if (!isNode(next)) {
    list.commentBefore = comment;
    return;
  }
  const own = next.commentBefore;
  next.commentBefore = typeof own === "string" ? `${comment}\n${own}` : comment;
  next.spaceBefore = spaceBefore;
}

function documentOf(text: string | undefined): Document {
  const doc = text === undefined || text.trim() === "" ? new Document([]) : parseDocument(text);
  doc.contents ??= new YAMLSeq();
  // A hand-written [] would hold the events on one line. They go one block each.
  if (isSeq(doc.contents) && doc.contents.items.length === 0) {
    doc.contents.flow = false;
  }
  return doc;
}

function listIn(doc: Document): YAMLSeq {
  const { contents } = doc;
  if (!isSeq(contents)) {
    throw new CommandError("invalid_file", `${EVENTS_FILE} isn't a list of events.`);
  }
  return contents;
}

function indexOf(list: YAMLSeq, id: string): number | undefined {
  const index = list.items.findIndex((item) => isMap(item) && item.get("id") === id);
  return index === -1 ? undefined : index;
}

/** An event as a block of keys, with its dates, scope, access, and who added it each on one line. */
function eventNode(doc: Document, event: Event): Node {
  const node = doc.createNode(event, WRITTEN_OUT);
  for (const item of isMap(node) ? node.items : []) {
    if (isMap(item.value)) {
      flowMap(item.value);
    }
  }
  return node;
}

function flowMap(map: YAMLMap): void {
  map.flow = true;
  for (const item of map.items) {
    if (isSeq(item.value)) {
      item.value.flow = true;
    }
  }
}
