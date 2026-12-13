// Both a hosted agent and the signed-in workspace for a developer's Mac can read
// this context. Keep it independent of Pi's prompt registration and runtime.
import { escapeClosingTag, readBrandContextForModel, type Context } from "@dipper/core";

/** How much of context.md the agent reads (concept/business-context.md#brand-context). */
const BRAND_WORDS = 1000;

/**
 * The brand's context.md, cut at BRAND_WORDS, or undefined when the repo has none. A closing tag
 * inside the file can't end its section early.
 */
export async function brandContext({ repoDir, person }: Context): Promise<string | undefined> {
  const file = await readBrandContextForModel(repoDir, person.groups);
  if (file === undefined) {
    return undefined;
  }
  const text = escapeClosingTag(file, "brand-context");
  const words = text.trim().split(/\s+/);
  if (words.length <= BRAND_WORDS) {
    return text.trim();
  }
  return `${words.slice(0, BRAND_WORDS).join(" ")}\n(context.md is cut here, at ${String(BRAND_WORDS)} words.)`;
}
