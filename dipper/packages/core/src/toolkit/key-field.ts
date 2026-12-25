// One field of the form a person fills a source's settings file in with, as Dipper Connectors'
// contract describes it (concept/connectors.md#the-key). Browser code imports this module too, so
// keep it free of Node built-ins.
import Type, { type Static } from "typebox";

/** One value of a settings file, as the contract describes it. */
export const KeyField = Type.Object({
  name: Type.String({ description: "The field's name in the settings file." }),
  label: Type.String({ description: "What the form calls it." }),
  description: Type.String({ description: "Where to find it." }),
  secret: Type.Boolean({ description: "Whether the form hides what is typed." }),
  kind: Type.Enum(["text", "json"], {
    description: "text for one line, json for a JSON object such as a service account key.",
  }),
  required: Type.Boolean(),
  pattern: Type.Optional(Type.String({ description: "What the whole text must match." })),
  rule: Type.Optional(Type.String({ description: "The pattern in words." })),
});
export type KeyField = Static<typeof KeyField>;
