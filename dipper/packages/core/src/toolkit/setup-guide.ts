// The steps a person takes in another tool to get the key a form asks for, as Dipper Connectors'
// contract describes them (concept/connectors.md#the-key). Browser code imports this module too, so
// keep it free of Node built-ins.
import Type, { type Static } from "typebox";

const Choice = Type.Object({
  id: Type.String(),
  label: Type.String(),
  about: Type.String(),
  sources: Type.Array(Type.String(), { description: "The sources that load it." }),
  copies: Type.Record(Type.String(), Type.Array(Type.String()), {
    description: "What each step has the person paste for it, by the step's id.",
  }),
});

const Step = Type.Object({
  id: Type.String(),
  title: Type.String(),
  about: Type.String(),
  lines: Type.Array(Type.String(), {
    description: "What to do, in order. ** marks what to click, and {copy} what to paste.",
  }),
  choices: Type.Array(Type.String(), { description: "The data it is for. Empty: all of it." }),
});

export const SetupGuide = Type.Object({
  link: Type.Object({ label: Type.String(), url: Type.String({ pattern: "^https://" }) }),
  choices: Type.Array(Choice, { description: "The data a person can ask for." }),
  steps: Type.Array(Step),
  ways: Type.Array(Type.Object({ label: Type.String(), fields: Type.Array(Type.String()) }), {
    description: "Each set of fields that is enough. The steps lead to the first.",
    minItems: 1,
  }),
  readings: Type.Array(
    Type.Object({ field: Type.String(), pattern: Type.String(), value: Type.String() }),
    { description: "What may be pasted for a field, and the value it stands for." },
  ),
  check: Type.String({ description: "The job that tests the saved key." }),
});
export type SetupGuide = Static<typeof SetupGuide>;

/** The value to save for what a person typed or pasted, or the text itself when no reading fits. */
export function readField(guide: SetupGuide | undefined, field: string, text: string): string {
  const clean = text.trim();
  for (const { pattern, value } of guide?.readings.filter((each) => each.field === field) ?? []) {
    const found = new RegExp(pattern, "u").exec(clean.toLowerCase())?.[1];
    if (found !== undefined) {
      return value.replace("{}", found);
    }
  }
  return clean;
}
