// What publishing a dimension's draft adds or changes, in Dipper's own words, for whoever is
// asked to allow it (concept/commands.md, "The in-app agent asks before a write"). The words come
// from the draft, never from the AI model.
import { summaryOf } from "../drafts/versioned.ts";
import { subjectOf } from "../metrics/summary.ts";
import { planDimension } from "./plan.ts";
import { DIMENSION_DRAFTS } from "./stored.ts";

/**
 * The dimension the draft would add or change: its title, cube, what it reads, who would see it,
 * what uses it, and whether it moves the cube's date or shows a customer detail to more people.
 */
export const dimensionDraftSummary = summaryOf(
  DIMENSION_DRAFTS,
  async ({ definition }, context) => {
    const { type, column, sql } = definition;
    const plan = await planDimension(context, definition);
    const cautions = plan.cautions.map((caution) => ` ${caution}`).join("");
    const subject = subjectOf({ ...plan, ...definition, noun: "dimension" });
    return {
      summary: `${subject} to split and filter by.${cautions}`,
      details: `Reads ${column ?? sql ?? ""} as a ${type}.`,
    };
  },
);
