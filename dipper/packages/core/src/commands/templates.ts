// The templates on the New app page (concept/interface.md, "New app"): the page lists them, and
// picking one runs its skill in chat.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { previewOf, templateFor, templatesFor } from "../templates/library.ts";
import { TemplateId, TemplatePreview, TemplateSummary } from "../templates/schema.ts";

export const templateList = defineCommand({
  name: "app.template.list",
  description:
    "Lists the templates the person can start an app from, sorted by title. Read one's steps with skill.get and the name in skill.",
  input: NOTHING,
  output: Type.Array(TemplateSummary),
  effects: "read",
  mcp: false,
  role: "editor",
  run: async (_input, { person }) => ({
    result: (await templatesFor(person)).map(({ summary }) => summary),
  }),
});

export const templatePreview = defineCommand({
  name: "app.template.preview",
  description: "Returns a template's picture, drawn with sample data, for a light or a dark page.",
  input: Type.Object(
    { template: TemplateId, dark: Type.Optional(Type.Boolean()) },
    { additionalProperties: false },
  ),
  output: TemplatePreview,
  effects: "read",
  mcp: false,
  role: "editor",
  run: async ({ template, dark = false }, { person }) => ({
    result: await previewOf(await templateFor(person, template), dark),
  }),
});
