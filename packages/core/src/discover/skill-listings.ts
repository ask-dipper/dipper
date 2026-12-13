import type { Context } from "../command.ts";
import { skillDetails } from "../skills/inspect.ts";
import type { SkillDetail } from "../skills/personal-schema.ts";
import { listing, type Listing, type LibraryFilter } from "./schema.ts";

function library(skill: SkillDetail): LibraryFilter[] {
  if (skill.kind === "client") {
    return ["Workspace", "Shared with me"];
  }
  if (skill.kind === "built-in") {
    return [];
  }
  const filters: LibraryFilter[] = skill.canReview ? ["For review"] : [];
  if (skill.hasAccess) {
    filters.push(skill.canEdit ? "Mine" : "Shared with me");
  }
  return filters;
}
function status(s: SkillDetail) {
  if (s.pending) {
    return "Awaiting approval";
  }
  return s.enabled ? "Ready" : "Off";
}
function skillListing(s: SkillDetail): Listing {
  const { id, title, description, author, audience, inputs } = s;
  return listing({
    id,
    category: "Skills",
    title,
    description,
    author,
    audience,
    requirements: inputs.filter((i) => i.required).map((i) => i.prompt),
    ready: s.canRun,
    action: s.canRun ? "Run skill" : "View method",
    ...(s.canRun ? { prompt: `/${s.name}` } : {}),
    status: status(s),
    method: s.instructions.trim(),
    library: library(s),
    ...(!s.hasAccess ? { libraryOnly: true } : {}),
  });
}
export async function skillListings(ctx: Context): Promise<Listing[]> {
  return (await skillDetails(ctx)).filter((s) => s.name !== "shopify-sales").map(skillListing);
}
