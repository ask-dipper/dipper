import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CreatedApp } from "../apps/drafts/schema.ts";
import { strict } from "../strict.ts";
import { Listing, ListingId } from "../discover/schema.ts";
import {
  CreateTemplate,
  ShareTemplate,
  TemplateView,
  TemplateDays,
} from "../discover/template-schema.ts";
import { newTemplate, shareTemplate, preview, useDashboard } from "../discover/templates.ts";
import { created } from "./app-drafts.ts";

export const templatesCommands = [
  defineCommand({
    name: "template.get",
    description:
      "Shows an app template’s layout, intended metrics and audience. The preview uses sample data only.",
    role: "viewer",
    effects: "read",
    mcp: false,
    input: Type.Object({ id: ListingId }, strict),
    output: TemplateView,
    run: async ({ id }, ctx) => Promise.resolve({ result: preview(ctx, id) }),
  }),
  defineCommand({
    name: "template.create",
    description:
      "Creates a private dashboard template from an accessible published app’s layout or from scratch with up to three metric labels. Leaves the original unchanged.",
    role: "editor",
    effects: "write",
    mcp: false,
    input: CreateTemplate,
    output: Listing,
    run: async (input, ctx) => ({ result: await newTemplate(ctx, input) }),
  }),
  defineCommand({
    name: "template.share",
    description:
      "Changes whether the workspace can use your app template. Review its current version, layout and audience with the owner first.",
    role: "editor",
    effects: "write",
    mcp: false,
    input: ShareTemplate,
    output: Listing,
    run: async (input, ctx) => Promise.resolve({ result: shareTemplate(ctx, input) }),
  }),
  defineCommand({
    name: "template.use",
    description:
      "Starts a private editable sketch from a template with the chosen period. Use app.edit to connect real metrics and app.publish only after review.",
    role: "editor",
    effects: "write",
    draft: true,
    mcp: false,
    input: Type.Object({ id: ListingId, days: TemplateDays }, strict),
    output: CreatedApp,
    run: async ({ id, days }, ctx) => ({
      result: await created(ctx, await useDashboard(ctx, id, days)),
    }),
  }),
];
