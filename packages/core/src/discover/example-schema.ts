import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { AlertSettings } from "../alerts/schema.ts";
import { Audience, Versioned } from "./share-schema.ts";
const member = Type.String({
  pattern: "^[a-zA-Z_][a-zA-Z0-9_]*\\.[a-zA-Z_][a-zA-Z0-9_]*$",
  maxLength: 240,
});
const common = {
  title: AlertSettings.name,
  schedule: AlertSettings.schedule,
  sample: Type.String({
    pattern: "\\S",
    maxLength: 1000,
    description: "A short invented example result. Never include actual query results.",
  }),
  intendedAudience: Type.String({ pattern: "\\S", maxLength: 300 }),
};
const prompt = Type.String({ pattern: "\\S", maxLength: 4000 });
export const Condition = Type.Object(
  {
    measure: member,
    comparison: Type.Enum(["above", "below", "reaches"] as const),
    threshold: Type.Number(),
    period: Type.Optional(
      Type.Object({ dimension: member, days: Type.Integer({ minimum: 1, maximum: 365 }) }, strict),
    ),
    split: Type.Optional(member),
  },
  strict,
);
export type Condition = Static<typeof Condition>;
export const DraftExample = Type.Union([
  Type.Object(
    {
      ...common,
      category: Type.Literal("Routines"),
      prompt,
      requires: Type.Array(member, { maxItems: 40, uniqueItems: true }),
    },
    strict,
  ),
  Type.Object({ ...common, category: Type.Literal("Alerts"), condition: Condition }, strict),
]);
export type DraftExample = Static<typeof DraftExample>;
export const SavedExample = Type.Object(
  { ...Versioned.properties, draft: DraftExample, owner: Type.String(), audience: Audience },
  strict,
);
export type SavedExample = Static<typeof SavedExample>;
export const ExampleView = Type.Object(
  {
    ...Versioned.properties,
    title: Type.String(),
    sample: Type.String(),
    category: Type.Enum(["Alerts", "Routines"] as const),
    description: Type.String(),
    audience: Type.String(),
    author: Type.String(),
    ready: Type.Boolean(),
    requirements: Type.Array(Type.String()),
    schedule: Type.String(),
    scheduleInWords: Type.String(),
    condition: Type.Optional(Condition),
    conditionInWords: Type.Optional(Type.String()),
    prompt: Type.Optional(prompt),
    requires: Type.Optional(Type.Array(member)),
    intendedAudience: Type.Optional(Type.String()),
    sharing: Type.Optional(Audience),
  },
  strict,
);
export type ExampleView = Static<typeof ExampleView>;

// Only fields needed to create something new. No previous grant, run, recipient or conversation.
const settings = { name: AlertSettings.name, schedule: AlertSettings.schedule };
export const ExamplePlan = Type.Union([
  Type.Object(
    {
      command: Type.Literal("routine.create"),
      input: Type.Object({ ...settings, prompt }, strict),
    },
    strict,
  ),
  Type.Object(
    {
      command: Type.Literal("alert.create"),
      input: Type.Object(
        { ...settings, query: AlertSettings.query, sql: AlertSettings.sql },
        strict,
      ),
    },
    strict,
  ),
]);
export type ExamplePlan = Static<typeof ExamplePlan>;
