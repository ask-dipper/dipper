// Setting fields on a node of an app file's YAML document, the same way for every kind of op.
import { isCollection, isNode, type Document, type YAMLMap } from "yaml";
import { CommandError } from "../../errors.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";

/** Sets each field, and removes a field set to null. A component's id never changes. */
export function setFields(
  doc: Document,
  node: YAMLMap,
  set: Readonly<Record<string, unknown>>,
): void {
  for (const [key, value] of Object.entries(set)) {
    if (key === "id") {
      throw new CommandError("invalid_input", "Ops find components by id, so it can't change.");
    }
    if (key === "at") {
      throw new CommandError(
        "invalid_input",
        "A component's place changes with layout.move and its size with layout.resize.",
      );
    }
    if (value === null) {
      node.delete(key);
    } else {
      node.set(key, replacement(doc, node.get(key, true), value));
    }
  }
}

/**
 * A plain value goes in as is, so the yaml library updates an old scalar in place. A list or map
 * keeps the old value's comments and flow form.
 */
function replacement(doc: Document, old: unknown, value: unknown): unknown {
  if (typeof value !== "object") {
    return value;
  }
  const node = doc.createNode(value, {
    ...WRITTEN_OUT,
    flow: isCollection(old) && old.flow === true,
  });
  if (isNode(old)) {
    node.comment = old.comment ?? null;
    node.commentBefore = old.commentBefore ?? null;
  }
  return node;
}
