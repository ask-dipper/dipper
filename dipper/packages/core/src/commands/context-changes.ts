// Build changes after masking. Compare the reader's permitted versions, never the store's raw rows.
import {
  changesBetween,
  type ContextChange,
  type ContextDocument,
  type ContextItem,
} from "../chat/context-documents.ts";
import { listing, pageOf, type Search } from "./context-page.ts";

function status(item: ContextItem, action: "withdrawn" | "replaced", after: string): ContextChange {
  return {
    ...item,
    action,
    state: action,
    changes: [{ field: "state", before: "Published", after }],
  };
}

function change(
  doc: ContextDocument,
  previous: ContextDocument | undefined,
  item: ContextItem,
): ContextChange {
  if (doc.type === "event" && doc.state === "withdrawn" && !doc.event) {
    return {
      ...status(item, "withdrawn", "Removed"),
      ...(previous && { previous: previous.revision }),
    };
  }
  if (previous) {
    return {
      ...item,
      previous: previous.revision,
      action: "updated",
      changes: changesBetween(previous, doc),
    };
  }
  return { ...item, action: doc.corrects !== undefined ? "corrected" : "added", changes: [] };
}

/** A withdrawal or a replacement is an action on the last publication, not new authored text. */
function markers(doc: ContextDocument, q: Search): ContextChange[] {
  const changes: ContextChange[] = [];
  const { withdrawn, supersededBy } = doc.note ?? {};
  if (withdrawn) {
    const item = listing({ ...doc, at: withdrawn.at, author: withdrawn.by }, q);
    if (item) {
      changes.push(status(item, "withdrawn", "Withdrawn"));
    }
  }
  if (supersededBy) {
    const item = listing({ ...doc, at: supersededBy.markedAt, author: supersededBy.markedBy }, q);
    if (item) {
      changes.push(status(item, "replaced", `Replaced by ${supersededBy.title}`));
    }
  }
  return changes;
}

export function changesIn(
  documents: ContextDocument[],
  q: Search,
): { items: ContextChange[]; next?: string } {
  const entries: ContextChange[] = [];
  for (const history of Map.groupBy(documents, (doc) => doc.id).values()) {
    for (const [i, doc] of history.entries()) {
      entries.push(...markers(doc, q));
      const item = listing(doc, q);
      if (item) {
        const entry = change(doc, history[i + 1], item);
        // Formatting, access-only edits and differences hidden by masking are still in history.
        if (entry.action !== "updated" || entry.changes.length > 0) {
          entries.push(entry);
        }
      }
    }
  }
  return pageOf(entries, q);
}
