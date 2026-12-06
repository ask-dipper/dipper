// Callouts on a sketch (concept/apps.md#sketches): notes pinned to a component or to the page.
// They leave with the placeholder they explain, and all of them leave when the sketch is done.
import { isMap, isSeq, type Document, type YAMLMap, type YAMLSeq } from "yaml";
import { CommandError } from "../../errors.ts";
import type { AppOp } from "@dipper/contracts";

export type CalloutOp = Extract<AppOp, { op: `callout.${string}` }>;

export function isCalloutOp(op: AppOp): op is CalloutOp {
  return op.op.startsWith("callout.");
}

/** The app's callouts, made when there are none yet. */
function calloutList(doc: Document, make: boolean): YAMLSeq | undefined {
  const list = doc.get("callouts", true);
  if (isSeq(list)) {
    return list;
  }
  if (!make) {
    return undefined;
  }
  const made = doc.createNode([]);
  doc.set("callouts", made);
  return made;
}

function indexOf(list: YAMLSeq | undefined, id: string): number {
  return (list?.items ?? []).findIndex((node) => isMap(node) && node.get("id") === id);
}

function calloutNode(doc: Document, id: string): YAMLMap {
  const list = calloutList(doc, false);
  const node = list?.items[indexOf(list, id)];
  if (!isMap(node)) {
    throw new CommandError("invalid_input", `There is no callout ${id}.`);
  }
  return node;
}

/** Removes the list when it is left empty, so a finished sketch's file has no trace of it. */
function tidy(doc: Document): void {
  const list = calloutList(doc, false);
  if (list?.items.length === 0) {
    doc.delete("callouts");
  }
}

/** Applies a callout op. `setFields` is apply.ts's, so a change reads the same as anywhere. */
export function editCallout(
  doc: Document,
  op: CalloutOp,
  setFields: (doc: Document, node: YAMLMap, set: Readonly<Record<string, unknown>>) => void,
): void {
  switch (op.op) {
    case "callout.add": {
      const list = calloutList(doc, true);
      if (indexOf(list, op.callout.id) !== -1) {
        throw new CommandError("invalid_input", `A callout already has the id ${op.callout.id}.`);
      }
      list?.add(doc.createNode(op.callout, { flow: true }));
      return;
    }
    case "callout.update":
      setFields(doc, calloutNode(doc, op.callout), op.set);
      return;
    case "callout.remove": {
      calloutNode(doc, op.callout);
      const list = calloutList(doc, false);
      list?.delete(indexOf(list, op.callout));
      tidy(doc);
      return;
    }
  }
}

/** Removes the callouts pinned to a component, when it goes or stops being a placeholder. */
export function dropCalloutsOn(doc: Document, component: string): void {
  const list = calloutList(doc, false);
  if (list === undefined) {
    return;
  }
  list.items = list.items.filter((node) => !isMap(node) || node.get("on") !== component);
  tidy(doc);
}

/** The author a new callout records: Dipper when the agent says so, otherwise the person. */
export function withAuthor(op: AppOp, email: string): AppOp {
  if (op.op !== "callout.add") {
    return op;
  }
  const by = op.callout.by === "Dipper" ? "Dipper" : email;
  return { ...op, callout: { ...op.callout, by } };
}
