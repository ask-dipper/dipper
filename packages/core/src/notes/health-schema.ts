import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteView, NoteHome, NoteTarget, NoteType, type NoteInput } from "./schema.ts";
import { Suggestion } from "./suggestion-schema.ts";

export const reviewReasons = [
  "Stale",
  "Disputed",
  "Unverified",
  "Broken link",
  "Suggested",
  "Preserved",
] as const;
const Issue = Type.Enum([...reviewReasons]);
export const HealthFilter = Type.Object(
  {
    issue: Type.Optional(Issue),
    type: Type.Optional(NoteType),
    text: Type.Optional(Type.String()),
  },
  strict,
);
export type HealthFilter = Static<typeof HealthFilter>;
export const HealthEntry = Type.Object(
  {
    id: NoteHome,
    title: Type.String(),
    homeTitle: Type.String(),
    canEdit: Type.Boolean(),
    issues: Type.Array(Issue),
    reason: Type.String(),
    type: Type.Optional(NoteType),
    note: Type.Optional(NoteView),
    suggestion: Type.Optional(Suggestion),
    from: Type.Optional(NoteHome),
  },
  strict,
);
export type HealthEntry = Static<typeof HealthEntry>;
export const HealthEntries = Type.Array(HealthEntry);
export function needsReview(row: HealthEntry, filter: HealthFilter): boolean {
  if (filter.issue !== undefined && !row.issues.includes(filter.issue)) {
    return false;
  }
  if (filter.type !== undefined && row.type !== filter.type) {
    return false;
  }
  return [row.title, row.homeTitle, row.reason, row.note?.body, row.suggestion?.proposed.body]
    .join(" ")
    .toLowerCase()
    .includes(filter.text?.trim().toLowerCase() ?? "");
}
const BrokenId = Type.String({ pattern: "^broken:[0-9a-f-]{36}$" });
export const Broken = Type.Object({ id: BrokenId, from: NoteHome, owner: Type.String() }, strict);
export const Acknowledge = Type.Union([
  Type.Object({ brokenId: BrokenId }, strict),
  Type.Object(NoteTarget, strict),
]);
export type Acknowledge = Static<typeof Acknowledge>;
export const FieldRef = Type.Object(
  { source: Type.String(), table: Type.String(), column: Type.String() },
  strict,
);
export type FieldRef = Static<typeof FieldRef>;
export const FieldRefs = Type.Array(FieldRef);
export function fieldClaim(home: string, { source, table, column }: FieldRef): NoteInput {
  return {
    home,
    type: "Reference",
    title: `Field · ${column}`,
    body: `${source} supplies ${table}.${column}.`,
    onChange: true,
    inclusion: "Reference",
    days: 30,
  };
}
/** An automatic check can verify only this precise fact, never any extra prose. */
export function fieldOf(note: NoteInput): FieldRef | undefined {
  if (note.type !== "Reference" || !note.home.startsWith("connector:")) {
    return undefined;
  }
  const [, source, table, column] =
    /^([\w.-]+) supplies ([\w-]+)\.([\w-]+)\.$/u.exec(note.body) ?? [];
  if (source === undefined || table === undefined || column === undefined) {
    return undefined;
  }
  const fields = { source, table, column };
  const claim = fieldClaim(note.home, fields);
  return note.title === claim.title && note.body === claim.body ? fields : undefined;
}
