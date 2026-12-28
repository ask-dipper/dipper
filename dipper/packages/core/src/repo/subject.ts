// Durable references are local to a workspace. Only owners may turn a name into an ID.
// This module is shared by owner schemas, so it must work in the browser too.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

export const SubjectId = Type.String({
  pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
});

export function newSubjectId(): string {
  return globalThis.crypto.randomUUID();
}

export function subjectIdOf(value: unknown): string | undefined {
  return Value.Check(SubjectId, value) ? value : undefined;
}

export const SubjectKind = Type.Enum([
  "app",
  "analysis",
  "source",
  "member",
  "event",
  "workspace",
  "person",
  "group",
]);
export type SubjectKind = Static<typeof SubjectKind>;

export const SubjectRef = Type.Object(
  { kind: SubjectKind, id: SubjectId },
  { additionalProperties: false },
);
export type SubjectRef = Static<typeof SubjectRef>;

export type SubjectLookup = SubjectRef | { readonly kind: SubjectKind; readonly name: string };

/** Internal to an owner. Include inaccessible records for ambiguity checks, never for display. */
export interface SubjectEntry {
  readonly kind: SubjectKind;
  readonly id: string | undefined;
  readonly name: string;
  readonly visible: boolean;
  readonly revision?: string;
  readonly archived?: boolean;
  /** The file holds something that isn't an ID. This is never a definition without one yet. */
  readonly damaged?: boolean;
}

/** Kinds in one namespace can't share an ID. */
export function namespace(kind: SubjectKind): SubjectKind {
  return kind === "analysis" ? "app" : kind;
}

type Found = SubjectRef & Pick<SubjectEntry, "name" | "revision" | "archived">;
export type SubjectIndex = (lookup: SubjectLookup) => Found | undefined;

function nameOf({ kind, name }: Pick<SubjectEntry, "kind" | "name">) {
  return kind === "person" ? name.toLowerCase() : name;
}

/** A second claimant makes the key unusable, even if only one is visible. */
function claims(entries: SubjectEntry[], keyOf: (entry: SubjectEntry) => string | undefined) {
  const index = new Map<string, SubjectEntry | null>();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (key !== undefined) {
      const previous = index.get(key);
      index.set(key, previous === undefined || previous === entry ? entry : null);
    }
  }
  return index;
}

function inNamespace(entries: SubjectEntry[]): SubjectIndex {
  const ids = claims(entries, (entry) => entry.id);
  const names = claims(entries, nameOf);
  return (lookup) => {
    const { kind } = lookup;
    const match = "id" in lookup ? ids.get(lookup.id) : names.get(nameOf(lookup));
    if (match?.visible !== true || match.kind !== kind) {
      return undefined;
    }
    // Both keys must identify this entry, whichever one the caller used.
    const id = subjectIdOf(match.id);
    if (id === undefined || ids.get(id) !== match || names.get(nameOf(match)) !== match) {
      return undefined;
    }
    const { name, revision, archived } = match;
    return {
      kind,
      id,
      name,
      ...(revision === undefined ? {} : { revision }),
      ...(archived === true && { archived }),
    };
  };
}

/** One owner's current entries. Never fall back to a name for a missing ID. */
export function subjectIndex(entries: readonly SubjectEntry[]): SubjectIndex {
  const spaces = new Map<SubjectKind, SubjectIndex>();
  for (const [kind, items] of Map.groupBy(entries, (item) => namespace(item.kind))) {
    spaces.set(kind, inNamespace(items));
  }
  return (lookup) => spaces.get(namespace(lookup.kind))?.(lookup);
}
