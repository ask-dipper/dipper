// What a template says of itself on the New app page (concept/interface.md, "New app"). Browser
// code reads these, so nothing here reaches a Node built-in module.
import Type, { type Static } from "typebox";

export const TemplateId = Type.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The template's ID, which app.template.list returns.",
});

/** The front matter of a template's file. */
export const TemplateHeader = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 60 }),
    kind: Type.Enum(["dashboard", "spreadsheet", "notebook", "tree", "custom"], {
      description: "The kind of app it makes. tree is a full-page driver tree.",
    }),
    summary: Type.String({ minLength: 1, maxLength: 100, description: "One line on it." }),
    about: Type.String({
      minLength: 1,
      maxLength: 300,
      description: "Who it's for and what's in it.",
    }),
  },
  { additionalProperties: false },
);

export const TemplateSummary = Type.Object(
  { id: TemplateId, ...TemplateHeader.properties },
  { additionalProperties: false },
);
export type TemplateSummary = Static<typeof TemplateSummary>;

export const TemplatePreview = Type.Object(
  {
    type: Type.Literal("image/webp"),
    base64: Type.String({ description: "The picture, 1280 by 800 pixels." }),
  },
  { additionalProperties: false },
);
export type TemplatePreview = Static<typeof TemplatePreview>;
