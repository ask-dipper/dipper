// Called only after the owning domain accepts the write. A note link is never a reason
// to block removal, nor a grant to the surviving object's audience.
import { unlinkItems } from "../discover/links.ts";
import { personOf } from "../commands/person.ts";
import { working, discardWorking } from "./working-store.ts";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { canEdit, canSee } from "../apps/permissions.ts";
import { appAccess } from "./restrictions.ts";
import { placedComponents } from "../apps/tree.ts";
import type { App } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { changeLibrary } from "../library/db.ts";
import { notes, edges, edgeKey, pending, broken, wordings, latestChanges } from "./records.ts";
import type { Retained, NoteRecord } from "./schema.ts";

type Rights = Omit<Retained, "home">;
type Restrictions = Rights | ((home: string) => Rights);
function retained(home: string, rights: Restrictions): Retained {
  return { home, ...(typeof rights === "function" ? rights(home) : rights) };
}
export function ownedBy(owner: string): Restrictions {
  return { private: true, readers: [owner], editors: [owner], audience: "Original owner only" };
}
export async function appRestrictions(ctx: Context, app: App): Promise<Restrictions> {
  const { people } = parseAccess(await readAccessFile(ctx.repoDir));
  const components = new Map(
    placedComponents(app).map(({ component }) => [
      `component:${app.id}:${component.id}`,
      component.requires ?? [],
    ]),
  );
  return (home) => {
    const requires = components.get(home) ?? [];
    const readers = people.filter(
      (p) => canSee(app, p) && requires.every((name) => p.groups.includes(name)),
    );
    return {
      ...(requires.length > 0 ? { requires } : {}),
      readers: readers.map((p) => p.email.toLowerCase()),
      editors: readers.filter((p) => canEdit(app, p)).map((p) => p.email.toLowerCase()),
      audience: `Former readers of ${app.title}`,
      app: appAccess(app),
    };
  };
}
export function appHomes(app: App): string[] {
  return [
    `app:${app.id}`,
    ...placedComponents(app).map(({ component }) => `component:${app.id}:${component.id}`),
    ...Object.keys(app.datasets ?? {}).map((name) => `dataset:${app.id}:${name}`),
  ];
}
export function unlinkTargets(db: DatabaseSync, ids: ReadonlySet<string>): void {
  for (const id of ids) {
    latestChanges.remove(db, id);
  }
  for (const summary of wordings.all(db)) {
    if (summary.sources.some((id) => ids.has(id))) {
      wordings.remove(db, summary.slot);
    }
  }
  clearReviews(db, ids);
  unlinkRemoved(db, ids);
}
function clearReviews(db: DatabaseSync, ids: ReadonlySet<string>): void {
  for (const row of pending.all(db)) {
    if (ids.has(row.proposed.home) || (row.target && ids.has(row.target.id))) {
      pending.remove(db, row.id);
    }
  }
  for (const previous of broken.all(db)) {
    if (ids.has(previous.from)) {
      broken.remove(db, previous.id);
    }
  }
}
function unlinkRemoved(db: DatabaseSync, ids: ReadonlySet<string>): void {
  for (const edge of edges.all(db)) {
    if (edge.owner !== undefined && !ids.has(edge.from) && ids.has(edge.to)) {
      const id = `broken:${randomUUID()}`;
      broken.put(db, id, { id, from: edge.from, owner: edge.owner });
    }
    if (ids.has(edge.from) || ids.has(edge.to)) {
      edges.remove(db, edgeKey(edge));
    }
  }
}
function keep(note: NoteRecord, rights: Restrictions): NoteRecord {
  return {
    ...note,
    version: note.version + 1,
    retained: retained(note.current.home, rights),
    // Always include was scoped to the deleted home. Moving to the library
    // must not turn that choice into guidance for every future conversation.
    current: { ...note.current, home: "standalone", onChange: false, inclusion: "Reference" },
    reviewReason:
      note.current.inclusion === "Always include"
        ? "The original item was deleted. Check who can read this note. It now uses Reference so it won’t apply to every chat."
        : "The original item was deleted. Check this surviving reference and its audience.",
  };
}
function retainedIds(
  db: DatabaseSync,
  removed: ReadonlySet<string>,
  owned: NoteRecord[],
): Set<string> {
  // Follow surviving inbound references, including note chains. A cycle entirely inside
  // the deletion set is not a surviving reference.
  const candidates = new Set(owned.map((n) => n.id));
  const links = edges.all(db);
  const keepIds = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const { from, to } of links) {
      if (removed.has(from) || keepIds.has(to) || !candidates.has(to)) {
        continue;
      }
      if (!candidates.has(from) || keepIds.has(from)) {
        keepIds.add(to);
        changed = true;
      }
    }
  }
  return keepIds;
}
export function removeHomes(ctx: Context, ids: string[], rights: Restrictions): void {
  if (ctx.libraryDir === undefined || ids.length === 0) {
    return;
  }
  changeLibrary(ctx, (db) => {
    removeOwned(db, ids, rights);
  });
}

export function removeOwned(db: DatabaseSync, ids: string[], rights: Restrictions): void {
  const removed = new Set(ids);
  unlinkItems(db, removed);
  discardWorking(
    db,
    working.all(db).filter((row) => row.evidence.some((id) => removed.has(id))),
  );
  const all = notes.all(db);
  const owned = all.filter((note) => removed.has(note.current.home));
  const preserved = retainedIds(db, removed, owned);
  for (const note of all) {
    if (removed.has(note.current.home) && !preserved.has(note.id)) {
      notes.remove(db, note.id);
      removed.add(note.id);
      continue;
    }
    const restricted = protectHistory(note, removed, rights);
    if (preserved.has(note.id)) {
      notes.put(db, note.id, keep(restricted, rights));
    } else if (restricted !== note) {
      notes.put(db, note.id, restricted);
    }
  }
  unlinkTargets(db, removed);
}

function protectHistory(
  note: NoteRecord,
  removed: ReadonlySet<string>,
  rights: Restrictions,
): NoteRecord {
  const history = note.history.map((revision) => {
    if (revision.priorAccess || !removed.has(revision.home)) {
      return revision;
    }
    return { ...revision, priorAccess: retained(revision.home, rights) };
  });
  return history.some((row, i) => row !== note.history[i]) ? { ...note, history } : note;
}

function invalidate(note: NoteRecord, at: string): NoteRecord | undefined {
  const { current } = note;
  const check = current.checks.at(-1);
  if (!current.onChange || check?.kind !== "Verified" || check.invalidatedAt !== undefined) {
    return undefined;
  }
  return {
    ...note,
    version: note.version + 1,
    current: {
      ...current,
      checks: [...current.checks.slice(0, -1), { ...check, invalidatedAt: at }],
    },
  };
}
/** Invalidation is durable even when a subsequent edit restores the old text. */
export function changeHomes(ctx: Context, ids: string[]): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  changeLibrary(ctx, (db) => {
    const at = ctx.now().toISOString();
    for (const id of ids) {
      latestChanges.put(db, id, { id, at });
    }
    for (const note of notes.all(db)) {
      if (ids.includes(note.current.home)) {
        const next = invalidate(note, at);
        if (next) {
          notes.put(db, next.id, next);
        }
      }
    }
  });
}

export async function updatePublishedHomes(ctx: Context, before: App, after: App): Promise<void> {
  if (ctx.libraryDir === undefined) {
    return;
  }
  const active = appHomes(after);
  const removed = appHomes(before).filter((id) => !active.includes(id));
  if (removed.length > 0) {
    removeHomes(ctx, removed, await appRestrictions(ctx, before));
  }
  changeHomes(ctx, active);
}

/** A deleted conversation loses all of its temporary leads. Only approved notes may
 * be preserved by inbound references, with the original private audience. */
export function clearConversation(ctx: Context, conversation: string): void {
  if (ctx.libraryDir === undefined) {
    return;
  }
  const owner = personOf(ctx);
  changeLibrary(ctx, (db) => {
    discardWorking(
      db,
      working.all(db).filter((row) => row.owner === owner && row.conversation === conversation),
    );
    removeOwned(db, [`conversation:${conversation}`], ownedBy(owner));
  });
}
