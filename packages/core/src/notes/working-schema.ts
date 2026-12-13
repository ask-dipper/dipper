import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { NoteObject } from "./object-schema.ts";

// The only free identifiers are live object keys. Never accept a transcript, an inferred
// preference, or prose that could turn into a standing instruction or a conclusion.
export const topics = [
  "Refunds",
  "Payouts",
  "Orders",
  "Revenue",
  "Inventory",
  "Customers",
  "Advertising",
  "Data freshness",
  "Discrepancy",
] as const;
export const nextChecks = [
  "Compare processing dates",
  "Check the next load",
  "Reconcile totals",
  "Check for missing rows",
  "Check for duplicates",
  "Compare definitions",
  "Inspect a breakdown",
  "Compare periods",
] as const;
const Topic = Type.Enum([...topics]);
const Lead = {
  next: Type.Enum([...nextChecks]),
  date: Type.Optional(
    Type.String({
      pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
      description: "Which day or load to check, as YYYY-MM-DD.",
    }),
  ),
};
const Evidence = Type.Array(
  Type.String({
    pattern: "^(?:app|component|dataset|metric|source|connector):[^\\s]+$",
    maxLength: 320,
  }),
  { minItems: 1, maxItems: 8, uniqueItems: true },
);
export const SaveWorking = Type.Object({ topic: Topic, ...Lead, evidence: Evidence }, strict);
export type SaveWorking = Static<typeof SaveWorking>;
export const WorkingKey = Type.Object(
  {
    id: Type.String({ pattern: "^working:[0-9a-f-]{36}$" }),
    version: Type.Integer({ minimum: 1 }),
  },
  strict,
);
export type WorkingKey = Static<typeof WorkingKey>;
export const ChangeWorking = Type.Object({ ...WorkingKey.properties, ...Lead }, strict);
export type ChangeWorking = Static<typeof ChangeWorking>;
export const ResumeWorking = Type.Union([WorkingKey, Type.Object({ topic: Topic }, strict)]);
export type ResumeWorking = Static<typeof ResumeWorking>;
const saved = {
  ...WorkingKey.properties,
  topic: Topic,
  ...Lead,
  conversation: Type.String(),
  createdAt: Type.String(),
  expiresAt: Type.String(),
};
export const WorkingRow = Type.Object(
  { ...saved, owner: Type.String(), evidence: Evidence },
  strict,
);
export type WorkingRow = Static<typeof WorkingRow>;
export const WorkingNote = Type.Object({ ...saved, evidence: Type.Array(NoteObject) }, strict);
export type WorkingNote = Static<typeof WorkingNote>;
export const WorkingNotes = Type.Array(WorkingNote);
export function workingTitle(topic: WorkingNote["topic"]): string {
  return topic === "Refunds" ? "Where did the refunds go?" : `Investigate ${topic.toLowerCase()}`;
}
