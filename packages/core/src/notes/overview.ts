import { createHash } from "node:crypto";
import { CommandError } from "../errors.ts";
import { visibleNotes } from "./access.ts";
import { latestChanges } from "./records.ts";
import type { NoteContext, ObjectEntry } from "./objects.ts";
import type { Overview } from "./overview-schema.ts";

interface Hop {
  entry: ObjectEntry;
  via: string;
}
function upstream(ctx: NoteContext, root: ObjectEntry): Hop[] {
  const seen = new Set([root.object.id]);
  const queue = [root];
  const out: Hop[] = [];
  for (const parent of queue) {
    for (const key of parent.dependencies) {
      const entry = ctx.objects.get(key);
      if (!entry || seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push({ entry, via: parent.object.id });
      queue.push(entry);
    }
  }
  return out;
}
function snapshot(ctx: NoteContext, root: ObjectEntry) {
  const id = root.object.id;
  const dependencies = upstream(ctx, root);
  const usedBy = [...ctx.objects.values()]
    .filter((e) => e.dependencies.includes(id))
    .map((e) => e.object);
  const scope = new Map([root, ...dependencies.map((s) => s.entry)].map((e) => [e.object.id, e]));
  const parent = root.object.parent === undefined ? undefined : ctx.objects.get(root.object.parent);
  if (parent) {
    scope.set(parent.object.id, parent);
  }
  const notes = visibleNotes(ctx).filter((note) => scope.has(note.home));
  const edits = latestChanges.list(ctx).flatMap((change) => {
    const entry = scope.get(change.id);
    return entry ? [{ at: change.at, title: entry.object.title }] : [];
  });
  return { root, dependencies, usedBy, notes, edits };
}

type Snapshot = ReturnType<typeof snapshot>;
function keyOf(ctx: NoteContext, { root, dependencies, usedBy, notes, edits }: Snapshot): string {
  const describe = ({ object, fingerprint, definition }: ObjectEntry) => [
    object,
    fingerprint,
    definition,
  ];
  // Resolve the user's full projection *before* looking for a hit. Counts, object
  // permissions, freshness and history all affect the visible facts.
  const key = [
    ctx.libraryDir,
    ctx.repoDir,
    ctx.person,
    ctx.surface,
    describe(root),
    dependencies.map(({ via, entry }) => [via, describe(entry)]),
    usedBy,
    notes,
    edits,
  ];
  return createHash("sha256").update(JSON.stringify(key)).digest("hex");
}

function changes({ edits, notes }: Snapshot): string[] {
  const facts = edits.map(({ at, title }) => ({ at, text: `${title} changed` }));
  for (const note of notes) {
    facts.push({ at: note.at, text: `${note.title} · revision ${String(note.revision)} approved` });
    const check = note.checks.at(-1);
    if (check) {
      facts.push({ at: check.at, text: `${note.title} · ${check.kind.toLowerCase()}` });
    }
  }
  return facts
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8)
    .map(({ at, text }) => `${at.slice(0, 10)} · ${text}`);
}

function generate(data: Snapshot, evidenceKey: string): Overview {
  const { root, dependencies, usedBy, notes } = data;
  return {
    object: root.object,
    definition: root.definition,
    usedBy,
    notes,
    evidenceKey,
    cached: false,
    dependencies: dependencies.map(({ entry, via }) => ({
      ...entry.object,
      definition: entry.definition,
      via,
    })),
    changes: changes(data),
  };
}

// Keep a bounded number of immutable, small views in this process. Never persist
// a second searchable copy of a note. Check a fresh projection even on a hit.
const views = new Map<string, Overview>();
export function overview(ctx: NoteContext, id: string): Overview {
  const root = ctx.objects.get(id);
  if (!root) {
    throw new CommandError("not_found", "This item is unavailable.");
  }
  const data = snapshot(ctx, root);
  const evidenceKey = keyOf(ctx, data);
  const found = views.get(evidenceKey);
  if (found) {
    return { ...structuredClone(found), cached: true };
  }
  const result = generate(data, evidenceKey);
  if (JSON.stringify(result).length <= 120000) {
    const [oldest] = views.keys();
    if (oldest !== undefined && views.size >= 64) {
      views.delete(oldest);
    }
    views.set(evidenceKey, structuredClone(result));
  }
  return result;
}
