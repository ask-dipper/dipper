// What a template says of itself on the New app page (concept/interface.md, "New app"). Browser
// code reads these, so nothing here reaches a Node built-in module.
import Type, { type Static } from "typebox";

export const TemplateId = Type.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The template's ID, which app.template.list returns.",
});

/** The teams the gallery can be narrowed to, in its order. */
export const TEMPLATE_TEAMS = [
  "leadership",
  "finance",
  "marketing",
  "operations",
  "sales",
] as const;
export type TemplateTeam = (typeof TEMPLATE_TEAMS)[number];

/** What a template's SKILL.md says for the gallery, beside a skill's own fields. */
export const TemplateHeader = Type.Object({
  title: Type.String({ minLength: 1, maxLength: 60 }),
  kind: Type.Enum(["dashboard", "spreadsheet", "notebook", "tree", "custom", "slides"], {
    description: "The kind of app it makes. tree is a full-page driver tree.",
  }),
  teams: Type.Array(Type.Enum([...TEMPLATE_TEAMS]), {
    minItems: 1,
    uniqueItems: true,
    description: "Every team it suits. sales covers support too.",
  }),
  description: Type.String({ minLength: 1, maxLength: 100, description: "One line on it." }),
  about: Type.String({
    minLength: 1,
    maxLength: 300,
    description: "Who it's for and what's in it.",
  }),
});

export const TemplateSummary = Type.Object(
  {
    id: TemplateId,
    skill: Type.String({ description: "The skill that builds it, for skill.get." }),
    ...TemplateHeader.properties,
  },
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
