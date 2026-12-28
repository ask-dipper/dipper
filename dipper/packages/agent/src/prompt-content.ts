import { mcpServersSection } from "./mcp-servers.ts";
import type { PromptContent } from "./runtime.ts";
import {
  brandContextForModel,
  escapeClosingTag,
  fluencyOf,
  MAX_BRAND_WORDS,
  rememberedOf,
  skillsFor,
  type Context,
} from "@dipper/core";
import { skillsSection } from "./conversations/skill-run.ts";

/**
 * The brand context, cut at MAX_BRAND_WORDS, or undefined when the brand has none. A closing tag
 * inside the text can't end its section early.
 */
async function brandContext(owner: Context): Promise<string | undefined> {
  const whole = await brandContextForModel(owner);
  if (whole === undefined) {
    return undefined;
  }
  const text = escapeClosingTag(whole, "brand-context");
  const words = text.trim().split(/\s+/);
  if (words.length <= MAX_BRAND_WORDS) {
    return text.trim();
  }
  return `${words.slice(0, MAX_BRAND_WORDS).join(" ")}\n(The brand context is cut here, at ${String(MAX_BRAND_WORDS)} words.)`;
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
