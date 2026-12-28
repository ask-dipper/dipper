// The templates on the New app page (concept/interface.md, "New app"): the page lists them, and
// the agent reads the steps of the one a person picks.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { NOTHING } from "../strict.ts";
import { previewOf, templateFor, templatesFor } from "../templates/library.ts";
import { TemplateId, TemplatePreview, TemplateSummary } from "../templates/schema.ts";

export const templateList = defineCommand({
  name: "app.template.list",
  description:
    "Lists the templates the person can start an app from, sorted by title. Read one's steps with app.template.get.",
  input: NOTHING,
  output: Type.Array(TemplateSummary),
  effects: "read",
  mcp: false,
  role: "editor",
  run: async (_input, { person }) => ({
    result: (await templatesFor(person)).map(({ instructions: _, ...summary }) => summary),
  }),
});

export const templateGet = defineCommand({
  name: "app.template.get",
  description:
    "Reads a template and the steps for building an app from it. They do not grant access or replace command checks or the person’s approval.",
  example: { template: "weekly-review" },
  input: Type.Object({ template: TemplateId }, { additionalProperties: false }),
  output: Type.Object({ ...TemplateSummary.properties, instructions: Type.String() }),
  effects: "read",
  mcp: false,
  role: "editor",
  run: async ({ template }, { person }) => ({ result: await templateFor(person, template) }),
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
