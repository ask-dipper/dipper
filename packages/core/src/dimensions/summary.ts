// What publishing a dimension's draft adds or changes, in Dipper's own words, for whoever is
// asked to allow it (concept/commands.md, "The in-app agent asks before a write"). The words come
// from the draft, never from the AI model.
import { summaryOf } from "../drafts/versioned.ts";
import { listed } from "../listed.ts";
import { planDimension } from "./plan.ts";
import { DIMENSION_DRAFTS } from "./stored.ts";

/**
 * The dimension the draft would add or change: its title, cube, what it reads, who would see it,
 * what uses it, and whether it moves the cube's date or shows a customer detail to more people.
 */
export const dimensionDraftSummary = summaryOf(
  DIMENSION_DRAFTS,
  async ({ definition }, context) => {
    const { title, cube, type, column, sql } = definition;
    const plan = await planDimension(context, definition);
    const does = plan.changes
      ? `Changes the dimension "${title}" in`
      : `Adds the dimension "${title}" to`;
    const used =
      plan.uses.length === 0
        ? ""
        : `, which ${listed(plan.uses)} ${plan.uses.length === 1 ? "uses" : "use"}`;
    const who = plan.visibleTo.includes("everyone") ? "everyone" : plan.visibleTo.join(", ");
    const cautions = plan.cautions.map((caution) => ` ${caution}`).join("");
    return `${does} ${cube}${used}, for ${who} to split and filter by. Reads ${column ?? sql ?? ""} as a ${type}.${cautions}`;
  },
);
