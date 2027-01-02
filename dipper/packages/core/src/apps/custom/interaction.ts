// A saved check is data, never code to execute in Dipper's process.
import { CustomInteractionPath, Member, Name } from "@dipper/contracts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { Day } from "../../dates/calendar.ts";
import { describeErrors } from "../../schema/describe.ts";
import { strict } from "../../strict.ts";
import { parsedJson } from "../../json.ts";

const Label = Type.String({ maxLength: 160, pattern: "\\S" });
const Time = Type.Object({ dimension: Member, dateRange: Type.Tuple([Day, Day]) }, strict);
const Query = Type.Object({ measure: Member, time: Type.Optional(Time) }, strict);

const Expectation = Type.Object(
  {
    text: Type.Optional(
      Type.String({ pattern: "\\S", maxLength: 300, description: "Visible text after this step." }),
    ),
    changed: Type.Optional(
      Type.Literal(true, { description: "The app's rendered text must change." }),
    ),
    query: Type.Optional(Query),
    dataset: Type.Optional(Name),
  },
  {
    ...strict,
    minProperties: 1,
    description: "All must hold. Reads must succeed during this step, not when the app opened.",
  },
);
const expect = Type.Optional(Expectation);
const InteractionStep = Type.Union([
  Type.Object({ click: Label, expect }, strict),
  Type.Object({ fill: Label, value: Type.String({ maxLength: 500 }), expect }, strict),
  Type.Object({ select: Label, value: Label, expect }, strict),
  Type.Object({ drag: Label, to: Label, expect }, strict),
]);
export type InteractionStep = Static<typeof InteractionStep>;
export const InteractionSteps = Type.Array(InteractionStep, {
  minItems: 1,
  maxItems: 12,
  description:
    "Use the exact button name or field label. For select, value is the visible option label. For drag, drag and to are each an aria-label, a button name or visible text, such as a card's title and its new column.",
});
const Saved = Type.Object({ steps: InteractionSteps }, strict);

export function parseInteraction(
  path: string,
  source: string,
): { steps: InteractionStep[] } | { problem: string } {
  const data = parsedJson(source);
  if (data === undefined) {
    return { problem: `${path}: expected JSON with a steps array.` };
  }
  if (!Value.Check(Saved, data)) {
    return { problem: `${path}: ${describeErrors(Saved, data)}` };
  }
  if (!data.steps.some((step) => step.expect !== undefined)) {
    return { problem: `${path}: add an expectation (expect) to at least one step.` };
  }
  return data;
}

export function interactionProblems(files: Readonly<Record<string, string>>): string[] {
  const problems: string[] = [];
  for (const [path, source] of Object.entries(files)) {
    if (!Value.Check(CustomInteractionPath, path)) {
      continue;
    }
    const parsed = parseInteraction(path, source);
    if ("problem" in parsed) {
      problems.push(parsed.problem);
    }
  }
  return problems;
}
