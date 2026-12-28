import { mcpServersSection } from "./mcp-servers.ts";
import type { PromptContent } from "./runtime.ts";
import {
  escapeClosingTag,
  fluencyOf,
  readBriefForModel,
  rememberedOf,
  skillsFor,
  type Context,
} from "@dipper/core";
import { skillsSection } from "./conversations/skill-run.ts";

/** How much of context.md the agent reads (concept/business-context.md#brand-context). */
const BRAND_WORDS = 1000;

/**
 * The brand's context.md, cut at BRAND_WORDS, or undefined when the repo has none. A closing tag
 * inside the file can't end its section early.
 */
async function brandContext(owner: Context): Promise<string | undefined> {
  const file = await readBriefForModel(owner);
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

export function promptContent(owner: Context): PromptContent {
  return {
    brand: async () => brandContext(owner),
    skills: async () => skillsSection(await skillsFor(owner)),
    mcpServers: async () => mcpServersSection(owner),
    fluency: async () => fluencyOf(owner),
    remembered: async () => rememberedOf(owner),
  };
}
