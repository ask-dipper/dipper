// Two templates and a plain picture, for stories and tests of the New app page.
import type { TemplateSummary } from "@dipper/core/browser";
import type { Api } from "../src/client/api.ts";

const TEMPLATES: TemplateSummary[] = [
  {
    id: "support-load",
    skill: "template-support-load",
    title: "Support load",
    kind: "spreadsheet",
    teams: ["operations", "sales"],
    description: "How many people each week will take.",
    about: "A model of tickets and hours. Change an assumption and every week recalculates.",
  },
  {
    id: "weekly-numbers",
    skill: "template-weekly-numbers",
    title: "Weekly numbers",
    kind: "dashboard",
    teams: ["leadership", "operations"],
    description: "What moved this week, and where it came from.",
    about: "One page for the Monday meeting, with the headline numbers first.",
  },
];

/** One gray pixel, which the page stretches to a picture's size. */
const PIXEL = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";

export const templatesApi: Pick<Api, "listTemplates" | "templatePreview"> = {
  listTemplates: async () => Promise.resolve(TEMPLATES),
  templatePreview: async () => Promise.resolve({ type: "image/webp" as const, base64: PIXEL }),
};
