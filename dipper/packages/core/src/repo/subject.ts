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

function sameName(kind: SubjectKind, left: string, right: string): boolean {
  return kind === "person" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** A name may be used to acquire a reference, never as a fallback for a missing ID. */
export function findSubject(
  entries: readonly SubjectEntry[],
  lookup: SubjectLookup,
): (SubjectRef & Pick<SubjectEntry, "name" | "revision" | "archived">) | undefined {
  const { kind } = lookup;
  const match = entries.find(
    (item) =>
      item.kind === kind &&
      ("id" in lookup ? item.id === lookup.id : sameName(kind, item.name, lookup.name)),
  );
  if (match?.visible !== true || subjectIdOf(match.id) === undefined) {
    return undefined;
  }
  const duplicate = entries.some(
    (item) =>
      item !== match &&
      namespace(item.kind) === namespace(kind) &&
      (item.id === match.id || sameName(kind, item.name, match.name)),
  );
  if (duplicate || match.id === undefined) {
    return undefined;
  }
  const { id, name, revision, archived } = match;
  return {
    kind,
    id,
    name,
    ...(revision === undefined ? {} : { revision }),
    ...(archived === true && { archived }),
  };
}
